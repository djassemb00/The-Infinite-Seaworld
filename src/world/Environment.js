import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CHUNK_SIZE,
  chunkIntersectsWorld,
  chunkKey,
  clampToWorld,
  isInsideWorld,
  sampleTerrain,
  worldToChunk,
} from './terrain.js';
import { hash32, seededRandom } from './random.js';
import { createEnvironmentTextures, disposeEnvironmentTextures } from './textures.js';
import { windUniforms } from './wind.js';

/**
 * Bend instanced vegetation with the wind: vertices lean leeward by a
 * height-weighted sway, phased per instance so neighbouring trees
 * never move in lockstep. Shared windUniforms keep every chunk in
 * sync with the ocean/sand wind (see wind.js updateWindUniforms).
 */
export function applyWindSway(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindDir3 = windUniforms.uWindDir3;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.vertexShader = `
      uniform float uWindTime;
      uniform vec3 uWindDir3;
      uniform float uWindStrength;
      ${shader.vertexShader}
    `.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        {
          vec3 windPhasePos = vec3(instanceMatrix[3]);
          float bendW = smoothstep(0.5, 5.5, position.y);
          float sway = sin(uWindTime * 1.7 + windPhasePos.x * 0.35 + windPhasePos.z * 0.29)
            + 0.5 * sin(uWindTime * 3.1 + windPhasePos.z * 0.51);
          float instScale = max(0.001, length(instanceMatrix[0].xyz));
          vec3 windOff = uWindDir3 * (0.10 + sway * 0.09) * uWindStrength * bendW * bendW;
          transformed += transpose(mat3(instanceMatrix)) * windOff / instScale;
        }
      #endif`,
    );
  };
  material.customProgramCacheKey = () => 'vegetation-wind-sway-v1';
  return material;
}

const CANDIDATES = Object.freeze({
  tree: 36,
  shrub: 28,
  grass: 52,
  rock: 24,
  outcrop: 144,
  reef: 28,
});
// Metre-scale props belong to the ordinary playable band. On kilometre-high
// relief they read as visual noise rather than landscape detail.
const MAX_ENVIRONMENT_HEIGHT = 1000;

const ownedChunkAssets = new WeakMap();

function coloredPart(geometry, color, {
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
} = {}) {
  const part = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  geometry.dispose();
  part.deleteAttribute('uv1');
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale),
  );
  part.applyMatrix4(matrix);
  const count = part.attributes.position.count;
  if (!part.getAttribute('uv')) {
    const fallbackUVs = new Float32Array(count * 2);
    const positions = part.getAttribute('position');
    for (let index = 0; index < count; index += 1) {
      fallbackUVs[index * 2] = positions.getX(index) * 0.5 + 0.5;
      fallbackUVs[index * 2 + 1] = positions.getZ(index) * 0.5 + 0.5;
    }
    part.setAttribute('uv', new THREE.BufferAttribute(fallbackUVs, 2));
  }
  const colors = new Float32Array(count * 3);
  const partColor = new THREE.Color(color);
  for (let index = 0; index < count; index += 1) {
    partColor.toArray(colors, index * 3);
  }
  part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return part;
}

function mergeParts(parts) {
  const geometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!geometry) throw new Error('Could not merge environmental geometry');
  geometry.computeBoundingSphere();
  return geometry;
}

function broadleafGeometry() {
  return mergeParts([
    coloredPart(new THREE.CylinderGeometry(0.14, 0.23, 2.5, 6), 0x65452f, { position: [0, 1.25, 0] }),
    coloredPart(new THREE.IcosahedronGeometry(1.25, 2), 0x2f7048, {
      position: [0, 3.15, 0], scale: [1.15, 0.9, 1.05],
    }),
    coloredPart(new THREE.IcosahedronGeometry(0.82, 1), 0x43865a, { position: [0.72, 3.5, 0.18] }),
    coloredPart(new THREE.IcosahedronGeometry(0.72, 1), 0x285f42, { position: [-0.62, 3.3, -0.28] }),
    coloredPart(new THREE.IcosahedronGeometry(0.58, 1), 0x35734b, {
      position: [0.88, 2.95, -0.42], scale: [1.1, 0.85, 1],
    }),
    coloredPart(new THREE.IcosahedronGeometry(0.54, 1), 0x4a8655, { position: [-0.88, 3.0, 0.42] }),
    coloredPart(new THREE.IcosahedronGeometry(0.5, 1), 0x285f42, { position: [0.18, 4.02, -0.48] }),
  ]);
}

function coniferGeometry() {
  return mergeParts([
    coloredPart(new THREE.CylinderGeometry(0.13, 0.22, 2.3, 6), 0x59402e, { position: [0, 1.15, 0] }),
    coloredPart(new THREE.ConeGeometry(1.35, 3.1, 10), 0x285b46, { position: [0, 2.75, 0] }),
    coloredPart(new THREE.ConeGeometry(1.02, 2.7, 9), 0x347053, { position: [0, 4.15, 0] }),
    coloredPart(new THREE.ConeGeometry(0.68, 2.2, 8), 0x3e7b57, { position: [0, 5.35, 0] }),
  ]);
}

function palmGeometry() {
  const parts = [
    coloredPart(new THREE.CylinderGeometry(0.12, 0.2, 2.5, 8), 0x806044, { position: [0, 1.25, 0] }),
    coloredPart(new THREE.CylinderGeometry(0.09, 0.13, 1.8, 8), 0x806044, {
      position: [0.25, 2.95, 0], rotation: [0, 0, -0.28],
    }),
    coloredPart(new THREE.IcosahedronGeometry(0.22, 1), 0x4c8152, { position: [0.48, 3.75, 0] }),
  ];
  // Flattened, drooping ellipsoids read as palm fronds instead of a propeller.
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * Math.PI * 2;
    const length = 1.4 + (index % 3) * 0.18;
    const droop = 0.2 + (index % 2) * 0.16;
    parts.push(coloredPart(new THREE.SphereGeometry(1, 8, 4), index % 2 ? 0x4b8b55 : 0x2f7048, {
      position: [0.48 + Math.cos(angle) * length * 0.65, 3.75 - droop, Math.sin(angle) * length * 0.65],
      rotation: [0, -angle, droop],
      scale: [length * 0.85, 0.09, 0.24],
    }));
  }
  return mergeParts(parts);
}

function shrubGeometry() {
  return mergeParts([
    coloredPart(new THREE.IcosahedronGeometry(0.72, 1), 0x477b4c, { position: [0, 0.55, 0], scale: [1.2, 0.8, 1] }),
    coloredPart(new THREE.IcosahedronGeometry(0.52, 1), 0x65934f, { position: [0.55, 0.48, 0.15] }),
    coloredPart(new THREE.IcosahedronGeometry(0.46, 1), 0x355f42, { position: [-0.48, 0.42, -0.2] }),
  ]);
}

function grassGeometry() {
  return mergeParts([
    coloredPart(new THREE.ConeGeometry(0.13, 0.95, 5), 0x6f9652, { position: [0, 0.47, 0], rotation: [0, 0, -0.15] }),
    coloredPart(new THREE.ConeGeometry(0.11, 0.75, 5), 0x8ca45b, { position: [0.2, 0.37, 0.1], rotation: [0.15, 0, 0.25] }),
    coloredPart(new THREE.ConeGeometry(0.1, 0.65, 5), 0x527c49, { position: [-0.18, 0.32, -0.08], rotation: [-0.2, 0, -0.28] }),
  ]);
}

function rockGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 2);
  const positions = geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const variation = 1 + Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 0.13;
    positions.setXYZ(index, x * variation, y * variation, z * variation);
  }
  geometry.computeVertexNormals();
  return mergeParts([
    coloredPart(geometry, 0x687372, {
      scale: [1, 0.72, 0.9], rotation: [0.1, 0.25, -0.08],
    }),
  ]);
}

function coralGeometry() {
  const parts = [
    coloredPart(new THREE.CylinderGeometry(0.34, 0.48, 0.35, 6), 0x8e5c59, { position: [0, 0.17, 0] }),
  ];
  const branches = [
    { position: [0, 0.85, 0], rotation: [0, 0, 0], color: 0xd98678 },
    { position: [0.28, 0.72, 0.08], rotation: [0, 0, -0.55], color: 0xe6a06f },
    { position: [-0.25, 0.68, -0.08], rotation: [0.25, 0, 0.55], color: 0xc76f78 },
  ];
  for (const branch of branches) {
    parts.push(coloredPart(new THREE.CylinderGeometry(0.07, 0.13, 1.25, 5), branch.color, branch));
    parts.push(coloredPart(new THREE.IcosahedronGeometry(0.18, 1), branch.color, {
      position: [branch.position[0] * 1.5, 1.42, branch.position[2] * 1.5],
    }));
  }
  return mergeParts(parts);
}

function kelpGeometry() {
  return mergeParts([
    coloredPart(new THREE.ConeGeometry(0.14, 2.8, 6), 0x397b67, { position: [0, 1.4, 0], rotation: [0, 0, -0.12] }),
    coloredPart(new THREE.ConeGeometry(0.11, 2.2, 6), 0x4c9270, { position: [0.22, 1.1, 0.1], rotation: [0.15, 0, 0.2] }),
    coloredPart(new THREE.ConeGeometry(0.1, 1.8, 6), 0x2e6758, { position: [-0.2, 0.9, -0.1], rotation: [-0.15, 0, -0.22] }),
  ]);
}

/** Shared geometries/materials keep the streaming detail layer inexpensive. */
export function createEnvironmentAssets(overrides = {}) {
  const textures = createEnvironmentTextures(overrides);
  return {
    textures,
    geometries: {
      broadleaf: broadleafGeometry(),
      conifer: coniferGeometry(),
      palm: palmGeometry(),
      shrub: shrubGeometry(),
      grass: grassGeometry(),
      rock: rockGeometry(),
      coral: coralGeometry(),
      kelp: kelpGeometry(),
    },
    materials: {
      vegetation: applyWindSway(new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.vegetation.map,
        bumpMap: textures.vegetation.bumpMap,
        bumpScale: 0.15,
        roughness: 0.94,
        metalness: 0,
      })),
      rock: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.rock.map,
        bumpMap: textures.rock.bumpMap,
        bumpScale: 0.32,
        roughness: 1,
        metalness: 0,
        flatShading: true,
      }),
      reef: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: textures.reef.map,
        bumpMap: textures.reef.bumpMap,
        bumpScale: 0.18,
        roughness: 0.86,
        metalness: 0,
        flatShading: true,
      }),
    },
  };
}

export function disposeEnvironmentAssets(assets) {
  for (const geometry of new Set(Object.values(assets.geometries))) geometry.dispose();
  for (const material of new Set(Object.values(assets.materials))) material.dispose();
  disposeEnvironmentTextures(assets.textures);
}

function addInstances(group, geometry, material, name, transforms, { castShadow = false, receiveShadow = false } = {}) {
  if (transforms.length === 0) return;
  const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  transforms.forEach((transform, index) => {
    dummy.position.set(transform.x, transform.y, transform.z);
    dummy.rotation.set(transform.rx || 0, transform.ry || 0, transform.rz || 0);
    dummy.scale.set(transform.sx, transform.sy, transform.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    color.set(transform.color ?? 0xffffff);
    mesh.setColorAt(index, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.computeBoundingSphere();
  group.add(mesh);
}

function candidateRandom(worldSeed, chunkX, chunkZ, kind, index) {
  return seededRandom(hash32(worldSeed, 'environment-v2', chunkX, chunkZ, kind, index));
}

function tint(random, base = 0xffffff, amount = 0.12) {
  const color = new THREE.Color(base);
  const factor = 1 - amount + random() * amount * 2;
  color.multiplyScalar(factor);
  return color;
}

/**
 * Build deterministic vegetation, rocks, and reefs for one terrain chunk.
 * Assets are shared by the EnvironmentField and must be disposed by its owner.
 * If assets are omitted, the chunk owns them and disposes them with the chunk.
 */
export function createEnvironmentChunk(
  chunkX,
  chunkZ,
  worldSeed,
  assets = null,
  isBlocked = null,
) {
  const ownsAssets = assets === null;
  const environmentAssets = assets ?? createEnvironmentAssets();
  const group = new THREE.Group();
  if (ownsAssets) ownedChunkAssets.set(group, environmentAssets);
  group.name = `environment:${chunkKey(chunkX, chunkZ)}`;

  const transforms = {
    broadleaf: [], conifer: [], palm: [], shrub: [], grass: [], rock: [], outcrop: [], coral: [], kelp: [],
  };
  const placements = [];

  const positionIsFree = (x, y, z) => !isBlocked?.(x, y, z);
  const spacedFrom = (kind, x, z, distance) => !placements.some((placement) => (
    placement.kind === kind && Math.hypot(placement.x - x, placement.z - z) < distance
  ));

  const addCandidate = (kind, index) => {
    const random = candidateRandom(worldSeed, chunkX, chunkZ, kind, index);
    const x = (chunkX + random()) * CHUNK_SIZE;
    const z = (chunkZ + random()) * CHUNK_SIZE;
    if (!isInsideWorld(x, z)) return;
    const terrain = sampleTerrain(x, z, worldSeed);
    if (!positionIsFree(x, terrain.height, z)) return;
    if (terrain.height < -MAX_ENVIRONMENT_HEIGHT || terrain.height > MAX_ENVIRONMENT_HEIGHT) return;
    const rotation = random() * Math.PI * 2;

    if (kind === 'tree') {
      if (!['forest', 'grassland', 'dryland', 'mountain'].includes(terrain.biome)
        || terrain.height < 2.2 || terrain.slope > 0.72 || terrain.moisture < 0.16
        || !spacedFrom('tree', x, z, 2.1)) return;
      const speciesRoll = random();
      let species = 'broadleaf';
      if (terrain.height < 11 && terrain.moisture < 0.46 && speciesRoll < 0.42) species = 'palm';
      else if ((terrain.height > 10 || terrain.moisture > 0.56) && speciesRoll < 0.72) species = 'conifer';
      if (species === 'palm' && (terrain.height > 14 || terrain.slope > 0.42)) return;
      const scale = 0.72 + random() * 0.72;
      transforms[species].push({
        x, y: terrain.height, z, ry: rotation,
        sx: scale, sy: scale * (0.88 + random() * 0.28), sz: scale,
        color: tint(random, 0xffffff, 0.28),
      });
      placements.push({ kind, species, x, y: terrain.height, z, biome: terrain.biome });
      return;
    }

    if (kind === 'shrub') {
      if (!terrain.isLand || terrain.height < 1 || terrain.slope > 0.8 || !spacedFrom('shrub', x, z, 1.1)) return;
      const scale = 0.55 + random() * 0.85;
      transforms.shrub.push({
        x, y: terrain.height, z, ry: rotation,
        sx: scale, sy: scale * (0.75 + random() * 0.45), sz: scale,
        color: tint(random, 0xffffff, 0.26),
      });
      placements.push({ kind, x, y: terrain.height, z, biome: terrain.biome });
      return;
    }

    if (kind === 'grass') {
      if (!terrain.isLand || terrain.height < 0.8 || terrain.slope > 0.72 || random() < 0.18) return;
      const scale = 0.5 + random() * 0.85;
      transforms.grass.push({
        x, y: terrain.height, z, ry: rotation,
        sx: scale, sy: scale * (0.75 + random() * 0.5), sz: scale,
        color: tint(random, 0xffffff, 0.28),
      });
      placements.push({ kind, x, y: terrain.height, z, biome: terrain.biome });
      return;
    }

    if (kind === 'rock') {
      const rockRoll = random();
      if (terrain.height < 0 || (terrain.slope < 0.16 && rockRoll > 0.32)) return;
      const sx = 0.35 + random() * 1.35;
      const sy = 0.25 + random() * 0.95;
      const sz = 0.35 + random() * 1.35;
      transforms.rock.push({
        x, y: terrain.height + sy * 0.35, z,
        rx: (random() - 0.5) * 0.5, ry: rotation, rz: (random() - 0.5) * 0.5,
        sx, sy, sz, color: tint(random, 0xffffff, 0.3),
      });
      placements.push({ kind, x, y: terrain.height, z, biome: terrain.biome });
      return;
    }

    if (kind === 'outcrop') {
      if (terrain.height < 0 || terrain.slope < 0.24 || !spacedFrom('outcrop', x, z, 3.5)) return;
      const scale = 1.4 + random() * 2.8;
      transforms.outcrop.push({
        x, y: terrain.height + scale * 0.22, z,
        rx: (random() - 0.5) * 0.35, ry: rotation, rz: (random() - 0.5) * 0.35,
        sx: scale * (0.8 + random() * 0.5), sy: scale * (0.65 + random() * 0.65), sz: scale,
        color: tint(random, 0xffffff, 0.28),
      });
      placements.push({ kind, x, y: terrain.height, z, biome: terrain.biome });
      return;
    }

    if (!terrain.isUnderwater || terrain.depth < 1 || terrain.depth > 18 || terrain.slope > 0.9) return;
    const species = terrain.depth < 10 && random() < 0.62 ? 'coral' : 'kelp';
    const scale = 0.55 + random() * 0.95;
    transforms[species].push({
      x, y: terrain.height, z, ry: rotation,
      sx: scale, sy: scale * (0.8 + random() * 0.5), sz: scale,
      color: tint(random, 0xffffff, 0.25),
    });
    placements.push({ kind: 'reef', species, x, y: terrain.height, z, biome: terrain.biome, depth: terrain.depth });
  };

  for (let index = 0; index < CANDIDATES.tree; index += 1) addCandidate('tree', index);
  for (let index = 0; index < CANDIDATES.shrub; index += 1) addCandidate('shrub', index);
  for (let index = 0; index < CANDIDATES.grass; index += 1) addCandidate('grass', index);
  for (let index = 0; index < CANDIDATES.rock; index += 1) addCandidate('rock', index);
  for (let index = 0; index < CANDIDATES.outcrop; index += 1) addCandidate('outcrop', index);
  for (let index = 0; index < CANDIDATES.reef; index += 1) addCandidate('reef', index);

  addInstances(group, environmentAssets.geometries.broadleaf, environmentAssets.materials.vegetation, 'broadleaf-trees', transforms.broadleaf, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.conifer, environmentAssets.materials.vegetation, 'conifer-trees', transforms.conifer, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.palm, environmentAssets.materials.vegetation, 'palm-trees', transforms.palm, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.shrub, environmentAssets.materials.vegetation, 'shrubs', transforms.shrub, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.grass, environmentAssets.materials.vegetation, 'grass', transforms.grass);
  addInstances(group, environmentAssets.geometries.rock, environmentAssets.materials.rock, 'rocks', transforms.rock, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.rock, environmentAssets.materials.rock, 'outcrops', transforms.outcrop, { castShadow: true, receiveShadow: true });
  addInstances(group, environmentAssets.geometries.coral, environmentAssets.materials.reef, 'coral-reefs', transforms.coral);
  addInstances(group, environmentAssets.geometries.kelp, environmentAssets.materials.reef, 'kelp-reefs', transforms.kelp);
  const treeCount = transforms.broadleaf.length + transforms.conifer.length + transforms.palm.length;
  const reefCount = transforms.coral.length + transforms.kelp.length;
  group.userData = {
    chunkX,
    chunkZ,
    counts: {
      trees: treeCount,
      rocks: transforms.rock.length,
      outcrops: transforms.outcrop.length,
      reefs: reefCount,
      shrubs: transforms.shrub.length,
      grass: transforms.grass.length,
    },
    placements,
  };
  return group;
}

export function disposeEnvironmentChunk(group) {
  for (const child of group.children) child.dispose?.();
  group.removeFromParent();
  const ownedAssets = ownedChunkAssets.get(group);
  if (ownedAssets) {
    disposeEnvironmentAssets(ownedAssets);
    ownedChunkAssets.delete(group);
  }
}

function clampRadius(radius, fallback = 2) {
  return Number.isFinite(radius) ? Math.max(1, Math.min(3, Math.round(radius))) : fallback;
}

/** Streams the environmental detail layer with the terrain window. */
export class EnvironmentField {
  constructor(scene, worldSeed, { renderRadius = 2, isBlocked = null, environmentMaps = null } = {}) {
    this.scene = scene;
    this.worldSeed = worldSeed;
    this.renderRadius = clampRadius(renderRadius);
    this.isBlocked = isBlocked;
    this.chunks = new Map();
    this.assets = createEnvironmentAssets(environmentMaps ?? {});
    this.group = new THREE.Group();
    this.group.name = 'environment-details';
    this.scene.add(this.group);
    this.disposed = false;
  }

  setRenderRadius(radius) {
    this.renderRadius = clampRadius(radius, this.renderRadius);
  }

  /** Rebuild loaded detail chunks after a streamed settlement changes. */
  refresh() {
    if (this.disposed) return;
    for (const group of this.chunks.values()) disposeEnvironmentChunk(group);
    this.chunks.clear();
  }

  update(position, { instant = false } = {}) {
    if (this.disposed || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
    const bounded = clampToWorld(position.x, position.z);
    const current = worldToChunk(bounded);
    const radius = this.renderRadius;
    for (const [key, group] of this.chunks) {
      const { chunkX, chunkZ } = group.userData;
      if (!chunkIntersectsWorld(chunkX, chunkZ)
        || Math.abs(chunkX - current.x) > radius || Math.abs(chunkZ - current.z) > radius) {
        disposeEnvironmentChunk(group);
        this.chunks.delete(key);
      }
    }

    const desired = [];
    for (let z = current.z - radius; z <= current.z + radius; z += 1) {
      for (let x = current.x - radius; x <= current.x + radius; x += 1) {
        if (!chunkIntersectsWorld(x, z)) continue;
        const key = chunkKey(x, z);
        if (!this.chunks.has(key)) {
          desired.push({ key, x, z, distance: (x - current.x) ** 2 + (z - current.z) ** 2 });
        }
      }
    }
    desired.sort((a, b) => a.distance - b.distance);
    const budget = instant ? desired.length : 2;
    for (let index = 0; index < Math.min(budget, desired.length); index += 1) {
      const item = desired[index];
      const group = createEnvironmentChunk(
        item.x,
        item.z,
        this.worldSeed,
        this.assets,
        this.isBlocked,
      );
      this.group.add(group);
      this.chunks.set(item.key, group);
    }
  }

  get loadedChunkCount() {
    return this.chunks.size;
  }

  get stats() {
    const stats = { trees: 0, rocks: 0, outcrops: 0, reefs: 0, shrubs: 0, grass: 0 };
    for (const group of this.chunks.values()) {
      for (const key of Object.keys(stats)) stats[key] += group.userData.counts[key] || 0;
    }
    return stats;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const group of this.chunks.values()) disposeEnvironmentChunk(group);
    this.chunks.clear();
    disposeEnvironmentAssets(this.assets);
    this.group.removeFromParent();
  }
}
