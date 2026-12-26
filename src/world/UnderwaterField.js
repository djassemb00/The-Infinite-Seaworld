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
import { createEnvironmentAssets, disposeEnvironmentAssets } from './Environment.js';

const PROP_CANDIDATES = 48;
const FAUNA_CANDIDATES = 12;
const CAVE_CANDIDATES = 4;
const MAX_PROP_DEPTH = 300;
const MAX_FAUNA_DEPTH = 180;
const MAX_CAVE_DEPTH = 140;
const ownedChunkAssets = new WeakMap();

function coloredGeometry(geometry, color) {
  const part = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  geometry.dispose();
  part.deleteAttribute('uv1');
  if (!part.getAttribute('uv')) {
    const positions = part.getAttribute('position');
    const uvs = new Float32Array(positions.count * 2);
    for (let index = 0; index < positions.count; index += 1) {
      uvs[index * 2] = positions.getX(index) * 0.5 + 0.5;
      uvs[index * 2 + 1] = positions.getZ(index) * 0.5 + 0.5;
    }
    part.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  const colors = new Float32Array(part.getAttribute('position').count * 3);
  const partColor = new THREE.Color(color);
  for (let index = 0; index < part.getAttribute('position').count; index += 1) {
    partColor.toArray(colors, index * 3);
  }
  part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return part;
}

function mergeColored(parts) {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Could not merge underwater geometry');
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function fishGeometry() {
  const body = coloredGeometry(new THREE.SphereGeometry(0.45, 8, 6), 0x79c7c9);
  body.scale(1.65, 0.65, 0.55);
  const tail = coloredGeometry(new THREE.ConeGeometry(0.32, 0.75, 4), 0x4b9da7);
  tail.rotateZ(Math.PI / 2);
  tail.translate(-0.85, 0, 0);
  const fin = coloredGeometry(new THREE.ConeGeometry(0.18, 0.55, 4), 0x9bd8cf);
  fin.rotateZ(-Math.PI / 2);
  fin.translate(0.1, 0.3, 0);
  return mergeColored([body, tail, fin]);
}

function spongeGeometry() {
  const stalk = coloredGeometry(new THREE.CylinderGeometry(0.24, 0.38, 1.5, 7), 0xb77b68);
  stalk.translate(0, 0.75, 0);
  const crown = coloredGeometry(new THREE.CylinderGeometry(0.12, 0.22, 1.1, 6), 0xd49a79);
  crown.rotateZ(0.18);
  crown.translate(0.12, 1.35, 0);
  return mergeColored([stalk, crown]);
}

function glowPlantGeometry() {
  const stalk = coloredGeometry(new THREE.ConeGeometry(0.18, 1.8, 6), 0x58d6c9);
  stalk.translate(0, 0.9, 0);
  const cap = coloredGeometry(new THREE.IcosahedronGeometry(0.3, 1), 0x9b7bd4);
  cap.translate(0, 1.85, 0);
  const side = coloredGeometry(new THREE.ConeGeometry(0.12, 1.2, 5), 0x4ba8b8);
  side.rotateZ(0.35);
  side.translate(0.28, 0.65, 0);
  return mergeColored([stalk, cap, side]);
}

function caveShellGeometry() {
  const geometry = new THREE.CylinderGeometry(
    3.2,
    3.2,
    6,
    12,
    3,
    true,
    -Math.PI / 2,
    Math.PI,
  );
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const irregularity = Math.sin(x * 2.7 + z * 1.9 + y * 3.1) * 0.16
      + Math.sin(z * 4.2 - x * 1.3) * 0.08;
    positions.setXYZ(
      index,
      x * (1 + irregularity),
      Math.max(0, y * (1 + irregularity * 0.7)),
      z + Math.sin(x * 2.1 + y) * 0.22,
    );
  }
  geometry.computeVertexNormals();
  return coloredGeometry(geometry, 0x52666a);
}

function caveArchGeometry() {
  const geometry = new THREE.TorusGeometry(3.2, 0.62, 6, 12, Math.PI);
  const positions = geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const irregularity = Math.sin(x * 3.1 + y * 2.4 + z * 4.2) * 0.12;
    positions.setXYZ(index, x * (1 + irregularity), y * (1 + irregularity), z * (1 + irregularity));
  }
  geometry.computeVertexNormals();
  return coloredGeometry(geometry, 0x52666a);
}

function caveBackGeometry() {
  return coloredGeometry(new THREE.CircleGeometry(3.15, 12, 0, Math.PI), 0x071018);
}

/** Shared underwater assets; the field owns and disposes them once. */
export function createUnderwaterAssets(overrides = {}) {
  const base = createEnvironmentAssets(overrides);
  const geometries = {
    ...base.geometries,
    fish: fishGeometry(),
    sponge: spongeGeometry(),
    glowPlant: glowPlantGeometry(),
    caveShell: caveShellGeometry(),
    caveArch: caveArchGeometry(),
    caveBack: caveBackGeometry(),
  };
  const materials = {
    ...base.materials,
    caveRock: new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: base.textures.rock.map,
      bumpMap: base.textures.rock.bumpMap,
      bumpScale: 0.3,
      roughness: 1,
      metalness: 0,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
    caveInterior: new THREE.MeshBasicMaterial({
      color: 0x020910,
      side: THREE.DoubleSide,
    }),
    glow: new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x1b6570,
      emissiveIntensity: 0.65,
      roughness: 0.82,
      metalness: 0,
      flatShading: true,
    }),
  };
  return { ...base, geometries, materials };
}

function tint(random, base = 0xffffff, amount = 0.18) {
  const color = new THREE.Color(base);
  color.multiplyScalar(1 - amount + random() * amount * 2);
  return color;
}

function addInstances(group, geometry, material, name, transforms, animated = false) {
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
  mesh.userData.fauna = animated ? transforms : null;
  mesh.computeBoundingSphere();
  group.add(mesh);
}

function addCave(group, assets, x, y, z, rotation, scale) {
  const cave = new THREE.Group();
  cave.name = 'underwater-cave';
  cave.position.set(x, y - 0.25, z);
  cave.rotation.y = rotation;
  cave.scale.setScalar(scale);

  const shell = new THREE.Mesh(assets.geometries.caveShell, assets.materials.caveRock);
  shell.name = 'cave-rock-arch';
  const interior = new THREE.Mesh(assets.geometries.caveShell, assets.materials.caveInterior);
  interior.name = 'cave-dark-interior';
  interior.scale.set(0.86, 0.86, 0.94);
  const back = new THREE.Mesh(assets.geometries.caveBack, assets.materials.caveInterior);
  back.name = 'cave-back-wall';
  back.position.z = -2.95;
  const arch = new THREE.Mesh(assets.geometries.caveArch, assets.materials.caveRock);
  arch.name = 'cave-entrance-arch';
  arch.position.z = 3.05;
  cave.add(shell, interior, back, arch);

  // A pile of irregular boulders surrounds the opening. The short tunnel and
  // the mound keep the cave from reading as a exposed cylindrical pipe.
  const boulders = [
    { position: [-3.5, 0.65, 2.2], scale: [2.2, 1.5, 1.9], rotation: [0.2, 0.4, -0.15] },
    { position: [3.5, 0.75, 2.0], scale: [2.0, 1.65, 2.1], rotation: [-0.15, 1.1, 0.2] },
    { position: [-3.1, 0.8, -2.2], scale: [2.5, 1.8, 2.1], rotation: [0.35, 2.2, 0.1] },
    { position: [3.0, 0.55, -2.4], scale: [1.9, 1.3, 1.8], rotation: [-0.2, 2.8, -0.25] },
    { position: [0, 1.0, -2.7], scale: [4.1, 2.2, 3.2], rotation: [0.1, 1.7, 0.05] },
  ];
  for (const boulder of boulders) {
    const mesh = new THREE.Mesh(assets.geometries.rock, assets.materials.rock);
    mesh.name = 'cave-boulder';
    mesh.position.set(...boulder.position);
    mesh.scale.set(...boulder.scale);
    mesh.rotation.set(...boulder.rotation);
    cave.add(mesh);
  }
  group.add(cave);
  return { x, y, z, rotation, scale };
}

function candidateRandom(worldSeed, chunkX, chunkZ, kind, index) {
  return seededRandom(hash32(worldSeed, 'underwater-environment-v1', chunkX, chunkZ, kind, index));
}

/**
 * Build deterministic underwater rocks, plants, fish, and cave arches for one
 * terrain chunk. Benthic placements stay on the sampled seabed; fish are
 * deliberately placed in the water column instead of on the floor.
 */
export function createUnderwaterChunk(chunkX, chunkZ, worldSeed, assets = null) {
  const ownsAssets = assets === null;
  const underwaterAssets = assets ?? createUnderwaterAssets();
  const group = new THREE.Group();
  group.name = `underwater:${chunkKey(chunkX, chunkZ)}`;
  if (ownsAssets) ownedChunkAssets.set(group, underwaterAssets);

  const transforms = { rock: [], coral: [], kelp: [], sponge: [], glow: [], fish: [] };
  const placements = [];
  const spacedFrom = (kind, x, z, distance) => !placements.some((placement) => (
    placement.kind === kind && Math.hypot(placement.x - x, placement.z - z) < distance
  ));

  for (let index = 0; index < PROP_CANDIDATES; index += 1) {
    const random = candidateRandom(worldSeed, chunkX, chunkZ, 'prop', index);
    const x = (chunkX + random()) * CHUNK_SIZE;
    const z = (chunkZ + random()) * CHUNK_SIZE;
    if (!isInsideWorld(x, z)) continue;
    const terrain = sampleTerrain(x, z, worldSeed);
    if (!terrain.isUnderwater || terrain.depth < 2 || terrain.depth > MAX_PROP_DEPTH) continue;

    const roll = random();
    let kind;
    if (terrain.slope > 0.28 || roll < 0.2) kind = 'rock';
    else if (terrain.underwaterBiome === 'trench' && roll < 0.52) kind = 'rock';
    else if (terrain.depth < 28 && roll < 0.54) kind = 'coral';
    else if (terrain.depth < 80 && roll < 0.68) kind = 'kelp';
    else if (terrain.depth > 35 && roll < 0.86) kind = 'glow';
    else if (terrain.depth < 180) kind = 'sponge';
    else kind = 'rock';

    const spacing = kind === 'rock' ? 2.4 : 1.7;
    if (!spacedFrom(kind, x, z, spacing)) continue;
    const rotation = random() * Math.PI * 2;
    const scale = 0.55 + random() * 1.15;
    if (kind === 'rock') {
      const rockBoost = terrain.underwaterBiome === 'trench' ? 1.55 : 1;
      const sx = (0.45 + random() * 1.8) * rockBoost;
      const sy = (0.3 + random() * 1.35) * rockBoost;
      const sz = (0.45 + random() * 1.8) * rockBoost;
      transforms.rock.push({
        x, y: terrain.height + sy * 0.28, z, ry: rotation,
        sx, sy, sz, color: tint(random, 0xffffff, 0.24),
      });
    } else {
      transforms[kind].push({
        x, y: terrain.height, z, ry: rotation,
        sx: scale, sy: scale * (0.8 + random() * 0.5), sz: scale,
        color: tint(random, 0xffffff, 0.24),
      });
    }
    placements.push({ kind, x, y: terrain.height, z, biome: terrain.underwaterBiome });
  }

  for (let index = 0; index < FAUNA_CANDIDATES; index += 1) {
    const random = candidateRandom(worldSeed, chunkX, chunkZ, 'fauna', index);
    const x = (chunkX + random()) * CHUNK_SIZE;
    const z = (chunkZ + random()) * CHUNK_SIZE;
    if (!isInsideWorld(x, z)) continue;
    const terrain = sampleTerrain(x, z, worldSeed);
    if (!terrain.isUnderwater || terrain.depth < 5 || terrain.depth > MAX_FAUNA_DEPTH) continue;
    const y = Math.min(-1.2, terrain.height + 2 + random() * Math.min(12, terrain.depth - 2));
    if (y <= terrain.height + 0.5) continue;
    const scale = 0.55 + random() * 0.85;
    transforms.fish.push({
      x, y, z, ry: random() * Math.PI * 2,
      sx: scale, sy: scale, sz: scale,
      phase: random() * Math.PI * 2,
      speed: 0.35 + random() * 0.45,
      radius: 0.8 + random() * 2.2,
      color: tint(random, 0xffffff, 0.2),
    });
    placements.push({ kind: 'fish', x, y, z, biome: terrain.underwaterBiome });
  }

  let cave = null;
  for (let index = 0; index < CAVE_CANDIDATES && !cave; index += 1) {
    const random = candidateRandom(worldSeed, chunkX, chunkZ, 'cave', index);
    const x = (chunkX + random()) * CHUNK_SIZE;
    const z = (chunkZ + random()) * CHUNK_SIZE;
    if (!isInsideWorld(x, z)) continue;
    const terrain = sampleTerrain(x, z, worldSeed);
    if (!terrain.isUnderwater || terrain.depth < 18 || terrain.depth > MAX_CAVE_DEPTH
      || terrain.slope > 0.75 || random() > 0.14) continue;
    const rotation = random() * Math.PI * 2;
    const scale = 0.75 + random() * 0.85;
    cave = addCave(group, underwaterAssets, x, terrain.height, z, rotation, scale);
    placements.push({ kind: 'cave', x, y: terrain.height, z, biome: terrain.underwaterBiome });
  }

  addInstances(group, underwaterAssets.geometries.rock, underwaterAssets.materials.rock, 'underwater-rocks', transforms.rock);
  addInstances(group, underwaterAssets.geometries.coral, underwaterAssets.materials.reef, 'underwater-coral', transforms.coral);
  addInstances(group, underwaterAssets.geometries.kelp, underwaterAssets.materials.reef, 'underwater-kelp', transforms.kelp);
  addInstances(group, underwaterAssets.geometries.sponge, underwaterAssets.materials.reef, 'underwater-sponges', transforms.sponge);
  addInstances(group, underwaterAssets.geometries.glowPlant, underwaterAssets.materials.glow, 'underwater-glow-plants', transforms.glow);
  addInstances(group, underwaterAssets.geometries.fish, underwaterAssets.materials.reef, 'underwater-fish', transforms.fish, true);

  group.userData = {
    chunkX,
    chunkZ,
    counts: {
      rocks: transforms.rock.length,
      coral: transforms.coral.length,
      kelp: transforms.kelp.length,
      sponges: transforms.sponge.length,
      glow: transforms.glow.length,
      fish: transforms.fish.length,
      caves: cave ? 1 : 0,
    },
    placements,
    caves: cave ? [cave] : [],
  };
  return group;
}

export function disposeUnderwaterChunk(group) {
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

function updateFauna(group, time) {
  const dummy = new THREE.Object3D();
  for (const child of group.children) {
    const transforms = child.userData.fauna;
    if (!transforms) continue;
    transforms.forEach((transform, index) => {
      const phase = time * transform.speed + transform.phase;
      dummy.position.set(
        transform.x + Math.sin(phase) * transform.radius,
        transform.y + Math.sin(phase * 1.7) * 0.25,
        transform.z + Math.cos(phase * 0.8) * transform.radius,
      );
      dummy.rotation.set(0, transform.ry + Math.sin(phase * 0.5) * 0.25, 0);
      dummy.scale.set(transform.sx, transform.sy, transform.sz);
      dummy.updateMatrix();
      child.setMatrixAt(index, dummy.matrix);
    });
    child.instanceMatrix.needsUpdate = true;
  }
}

/** Streams the underwater environment layer with the terrain window. */
export class UnderwaterField {
  constructor(scene, worldSeed, { renderRadius = 2, environmentMaps = null } = {}) {
    this.scene = scene;
    this.worldSeed = worldSeed;
    this.renderRadius = clampRadius(renderRadius);
    this.chunks = new Map();
    this.assets = createUnderwaterAssets(environmentMaps ?? {});
    this.group = new THREE.Group();
    this.group.name = 'underwater-environments';
    this.scene.add(this.group);
    this.disposed = false;
  }

  setRenderRadius(radius) {
    this.renderRadius = clampRadius(radius, this.renderRadius);
  }

  update(position, { instant = false, time = 0 } = {}) {
    if (this.disposed || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
    const bounded = clampToWorld(position.x, position.z);
    const current = worldToChunk(bounded);
    const radius = this.renderRadius;
    for (const [key, group] of this.chunks) {
      const { chunkX, chunkZ } = group.userData;
      if (!chunkIntersectsWorld(chunkX, chunkZ)
        || Math.abs(chunkX - current.x) > radius || Math.abs(chunkZ - current.z) > radius) {
        disposeUnderwaterChunk(group);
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
      const group = createUnderwaterChunk(item.x, item.z, this.worldSeed, this.assets);
      this.group.add(group);
      this.chunks.set(item.key, group);
    }
    for (const group of this.chunks.values()) updateFauna(group, time);
  }

  get loadedChunkCount() {
    return this.chunks.size;
  }

  get stats() {
    const stats = { rocks: 0, coral: 0, kelp: 0, sponges: 0, glow: 0, fish: 0, caves: 0 };
    for (const group of this.chunks.values()) {
      for (const key of Object.keys(stats)) stats[key] += group.userData.counts[key] || 0;
    }
    return stats;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const group of this.chunks.values()) disposeUnderwaterChunk(group);
    this.chunks.clear();
    disposeEnvironmentAssets(this.assets);
    this.group.removeFromParent();
  }
}
