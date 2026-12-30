import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSpawnVerticalSlice } from './blueprints.js';
import {
  buildingCorners,
  buildingContains,
  extendRoadPath,
  findRoadJunctions,
  nearestPointOnPath,
  pathLength,
  pointAtDistance,
  roadPath,
} from './building-geometry.js';
import { sampleHeight, sampleTerrain } from './terrain.js';
import { GREET_RADIUS, advanceWalker, buildRoadGraph, createWalkers, pickGreeting } from './villagers.js';
import { ChimneySmoke, chimneyEmitters } from './smoke.js';
import { sampleWind } from './wind.js';
import { createBuildingTextureLibrary, createRadialGlowTexture, disposeBuildingTextureLibrary } from './textures.js';
import { createBuildingMaterialPalette, registerGlowMaterial, resolveBuildingPalette, unregisterGlowMaterial } from './building-materials.js';
import { BuildingPartKit } from './building-kit.js';
import { shellPartsFor } from './building-models.js';
import { updateBuildingDetailVisibility } from './building-lod.js';
import {
  addBuildingInterior,
  getAnnexSpec,
  getInteriorWallMaterial,
  getAnnexWallRects,
  getWindowSpecs,
  createLighthouseWallGeometry,
  courtyardDimensions,
  getBuildingFloor,
  EMBEDDED_INTERIOR_LIGHT_RADIUS,
  getCourtyardWallRects,
  getCourtyardWingSpec,
  getBaySpec,
  getPenthouseSpec,
  getEmbeddedInteriorLightSpecs,
  getGtaRoomLampSpecs,
  lampKeyFor,
  lampVisibleFactor,
  registerLampLight,
  getWallRects,
  isBuildingBlocked,
} from './building-interior.js';

export { buildingCorners, buildingContains };

const DUNGEON_WORMHOLE_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DUNGEON_WORMHOLE_FRAGMENT_SHADER = `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vec2 point = vUv * 2.0 - 1.0;
    float radius = length(point);
    if (radius > 1.0) discard;

    float angle = atan(point.y, point.x);
    float spiralA = sin(angle * 3.0 + radius * 18.0 - uTime * 2.4);
    float spiralB = sin(angle * 5.0 - radius * 24.0 + uTime * 1.7);
    float arms = pow(0.5 + 0.5 * spiralA, 3.0);
    float fineArms = pow(0.5 + 0.5 * spiralB, 5.0);
    float falloff = 1.0 - smoothstep(0.0, 1.0, radius);
    float core = exp(-radius * radius * 10.0);
    // The alpha reaches zero before the geometry edge, so there is no rim.
    float edgeFade = 1.0 - smoothstep(0.68, 1.0, radius);
    float body = 1.0 - smoothstep(0.0, 0.98, radius);

    vec3 deep = vec3(0.015, 0.025, 0.09);
    vec3 violet = vec3(0.22, 0.08, 0.55);
    vec3 cyan = vec3(0.12, 0.85, 1.0);
    vec3 color = mix(deep, violet, arms * falloff);
    color = mix(color, cyan, fineArms * falloff * 0.8 + core * 0.65);

    float alpha = edgeFade * (0.55 + body * 0.35 + arms * 0.1 + fineArms * 0.08);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.94));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function sampleRoad(road, worldSeed, segments = 16) {
  const count = Number.isFinite(segments) ? Math.max(1, Math.floor(segments)) : 16;
  const path = road.points?.length >= 2 ? roadPath(road) : [road.from, road.to];
  const length = pathLength(path);
  return Array.from({ length: count + 1 }, (_, index) => {
    const point = pointAtDistance(path, length * (index / count));
    return { x: point.x, y: sampleHeight(point.x, point.z, worldSeed) + 0.18, z: point.z };
  });
}

function createRoadGeometry(road, worldSeed, pathOverride = null) {
  const path = pathOverride || roadPath(road);
  const length = pathLength(path);
  const segments = Math.max(16, Math.ceil(length / 1.5));
  const points = Array.from({ length: segments + 1 }, (_, index) => {
    const point = pointAtDistance(path, length * (index / segments));
    return { x: point.x, z: point.z };
  });
  const positions = [];
  const uvs = [];
  const indices = [];
  const halfWidth = (road.width || 3.6) / 2;

  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const directionLength = Math.hypot(dx, dz) || 1;
    const normalX = -dz / directionLength;
    const normalZ = dx / directionLength;
    const leftX = point.x + normalX * halfWidth;
    const leftZ = point.z + normalZ * halfWidth;
    const rightX = point.x - normalX * halfWidth;
    const rightZ = point.z - normalZ * halfWidth;
    // Sample both edges so the ribbon follows slopes across its full width.
    const leftY = sampleHeight(leftX, leftZ, worldSeed) + 0.22;
    const rightY = sampleHeight(rightX, rightZ, worldSeed) + 0.22;
    positions.push(leftX, leftY, leftZ, rightX, rightY, rightZ);
    const distance = length * index / (points.length - 1);
    uvs.push(-halfWidth / 4, distance / 4, halfWidth / 4, distance / 4);
  }

  for (let index = 0; index < points.length - 1; index += 1) {
    const a = index * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function createJunctionPadGeometry(pad, worldSeed) {
  const segments = 24;
  const rings = 3;
  const positions = [pad.x, sampleHeight(pad.x, pad.z, worldSeed) + 0.26, pad.z];
  const uvs = [0, 0];
  const indices = [];

  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = pad.radius * (ring / rings);
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      const x = pad.x + Math.cos(angle) * radius;
      const z = pad.z + Math.sin(angle) * radius;
      positions.push(x, sampleHeight(x, z, worldSeed) + 0.26, z);
      uvs.push(Math.cos(angle) * radius / 4, Math.sin(angle) * radius / 4);
    }
  }
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    indices.push(0, 1 + next, 1 + index);
  }
  for (let ring = 1; ring < rings; ring += 1) {
    const inner = 1 + (ring - 1) * segments;
    const outer = 1 + ring * segments;
    for (let index = 0; index < segments; index += 1) {
      const next = (index + 1) % segments;
      const a = inner + index;
      const b = inner + next;
      const c = outer + index;
      const d = outer + next;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function createPlazaGeometry(plaza, worldSeed) {
  const segments = 48;
  const rings = 4;
  const positions = [plaza.x, sampleHeight(plaza.x, plaza.z, worldSeed) + 0.25, plaza.z];
  const uvs = [0, 0];
  const indices = [];

  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = plaza.radius * (ring / rings);
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      const x = plaza.x + Math.cos(angle) * radius;
      const z = plaza.z + Math.sin(angle) * radius;
      positions.push(x, sampleHeight(x, z, worldSeed) + 0.25, z);
      uvs.push(
      Math.cos(angle) * radius / 4,
      Math.sin(angle) * radius / 4,
    );
    }
  }

  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    indices.push(0, 1 + next, 1 + index);
  }
  for (let ring = 1; ring < rings; ring += 1) {
    const inner = 1 + (ring - 1) * segments;
    const outer = 1 + ring * segments;
    for (let index = 0; index < segments; index += 1) {
      const next = (index + 1) % segments;
      const a = inner + index;
      const b = inner + next;
      const c = outer + index;
      const d = outer + next;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function scaleGeometryUVs(geometry, uScale, vScale = uScale) {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, uv.getX(index) * uScale, uv.getY(index) * vScale);
  }
  uv.needsUpdate = true;
}

function scaleBoxUVs(geometry, metersPerTile = 2) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let index = 0; index < position.count; index += 1) {
    const nx = Math.abs(normal.getX(index));
    const ny = Math.abs(normal.getY(index));
    const nz = Math.abs(normal.getZ(index));
    let u;
    let v;
    if (nx >= ny && nx >= nz) {
      u = position.getZ(index) / metersPerTile;
      v = position.getY(index) / metersPerTile;
    } else if (ny >= nx && ny >= nz) {
      u = position.getX(index) / metersPerTile;
      v = position.getZ(index) / metersPerTile;
    } else {
      u = position.getX(index) / metersPerTile;
      v = position.getY(index) / metersPerTile;
    }
    uv.setXY(index, u, v);
  }
  uv.needsUpdate = true;
}

function addBox(group, material, dimensions, position, name = '') {
  const geometry = new THREE.BoxGeometry(...dimensions);
  // Box UVs are in metres rather than one stretched image per face. Shared
  // textures therefore keep a consistent scale across different buildings.
  scaleBoxUVs(geometry);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  if (name) mesh.name = name;
  group.add(mesh);
  return mesh;
}

function addParapets(group, building, material) {
  const thickness = 0.16;
  const height = 0.48;
  const y = building.height + 0.34;
  addBox(group, material, [thickness, height, building.depth + 0.2], [-building.width / 2, y, 0]);
  addBox(group, material, [thickness, height, building.depth + 0.2], [building.width / 2, y, 0]);
  addBox(group, material, [building.width + 0.2, height, thickness], [0, y, -building.depth / 2]);
  addBox(group, material, [building.width + 0.2, height, thickness], [0, y, building.depth / 2]);
}

function addCourtyardWalls(group, building, wallMaterial, roofMaterial, materials) {
  const { openingWidth, openingDepth, sideWidth, endDepth } = courtyardDimensions(building);
  const sideOffset = building.width / 2 - sideWidth / 2;
  const endOffset = building.depth / 2 - endDepth / 2;
  // Shell walls mirror getCourtyardWallRects exactly: hollow enterable
  // wing rooms (court doorways + outer windows) or solid blocks for
  // undersized wings; wing window glass sits in the exterior scope.
  for (const wall of getCourtyardWallRects(building)) {
    addBox(
      group,
      wallMaterial,
      [wall.w, wall.maxY - wall.minY, wall.d],
      [wall.x, (wall.minY + wall.maxY) / 2, wall.z],
      `${building.id}-courtyard-wall`,
    );
  }
  const wingSpec = getCourtyardWingSpec(building);
  if (wingSpec) {
    const glassMaterial = materials.interiorGlass || materials.window || materials.glass || roofMaterial;
    for (const win of wingSpec.windows) {
      addBox(
        group,
        glassMaterial,
        [win.w, win.maxY - win.minY, win.d],
        [win.x, (win.minY + win.maxY) / 2, win.z],
        `${building.id}-courtyard-wing-glass`,
      );
    }
  }
  for (const side of [-1, 1]) {
    addBox(group, roofMaterial, [sideWidth + 0.18, 0.14, building.depth + 0.26], [side * sideOffset, building.height + 0.07, 0]);
    addBox(group, roofMaterial, [openingWidth + 0.1, 0.14, endDepth + 0.18], [0, building.height + 0.07, side * endOffset]);
    // Low inner parapets make the open courtyard legible from above.
    addBox(group, wallMaterial, [0.12, 0.34, openingDepth], [side * openingWidth / 2, building.height + 0.27, 0]);
    addBox(group, wallMaterial, [openingWidth, 0.34, 0.12], [0, building.height + 0.27, side * openingDepth / 2]);
  }
  addParapets(group, building, wallMaterial);
  addBox(group, materials.trunk, [0.12, 0.8, 0.12], [0, 0.65, 0]);
  const foliage = new THREE.Mesh(new THREE.IcosahedronGeometry(0.48, 1), materials.leaf);
  foliage.position.set(0, 1.35, 0);
  foliage.scale.set(1, 0.8, 1);
  group.add(foliage);
}

function mergeSettlementBuildingParts(root) {
  const buildingGroups = root.children.filter((child) => child.userData.buildingKitModular);
  if (!buildingGroups.length) return;
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const buckets = new Map();

  for (const group of buildingGroups) {
    for (const child of [...group.children]) {
      // Foundations retain their terrain-specific placement and names. Hip
      // roofs stay identifiable for debugging and for the existing LOD audit.
      if (!child.isMesh || Array.isArray(child.material)
        || child.name.endsWith('-foundation') || child.userData.assetPart === 'foundation'
        || child.name.endsWith('-hip-roof')) continue;
      const detail = child.userData.kitDetail || 'base';
      const interior = Boolean(child.userData.interior);
      // Exterior parts share settlement-wide batches. Interior parts are
      // scoped to one building so distance LOD can hide an entire room without
      // hiding the exterior wall or doorway beside it.
      const scope = interior ? `interior:${group.name}` : 'exterior';
      const bucketKey = `${child.material.uuid}:${detail}:${scope}`;
      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, {
          material: child.material,
          detail,
          interior,
          entries: [],
          assetParts: new Set(),
          buildingIds: new Set(),
        });
      }
      const bucket = buckets.get(bucketKey);
      const transform = rootInverse.clone().multiply(child.matrixWorld);
      // Keep indexed parts indexed and give non-indexed parts a sequential
      // index. mergeGeometries can then offset indices without duplicating
      // every vertex, which matters for the open-world vertex budget.
      const part = child.geometry.clone();
      if (!part.index) {
        const count = part.getAttribute('position').count;
        const indices = count > 65_535 ? new Uint32Array(count) : new Uint16Array(count);
        for (let index = 0; index < count; index += 1) indices[index] = index;
        part.setIndex(new THREE.BufferAttribute(indices, 1));
      }
      part.applyMatrix4(transform);
      if (!part.getAttribute('normal')) part.computeVertexNormals();
      if (!part.getAttribute('uv')) {
        const count = part.getAttribute('position').count;
        part.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
      }
      for (const attribute of Object.keys(part.attributes)) {
        if (!['position', 'normal', 'uv'].includes(attribute)) part.deleteAttribute(attribute);
      }
      // gltf-transform packs attributes interleaved, and three's interleaved
      // attributes carry no gpuType, which makes mergeGeometries reject any
      // bucket mixing them with plain attributes. De-interleave the kept
      // attributes into plain BufferAttributes before merging.
      for (const name of ['position', 'normal', 'uv']) {
        const attribute = part.getAttribute(name);
        if (!attribute?.isInterleavedBufferAttribute) continue;
        const TypedArray = attribute.array.constructor;
        const data = new TypedArray(attribute.count * attribute.itemSize);
        for (let index = 0; index < attribute.count; index += 1) {
          for (let component = 0; component < attribute.itemSize; component += 1) {
            data[index * attribute.itemSize + component] = attribute.getComponent(index, component);
          }
        }
        const plain = new THREE.BufferAttribute(data, attribute.itemSize, attribute.normalized);
        if (attribute.gpuType !== undefined) plain.gpuType = attribute.gpuType;
        part.setAttribute(name, plain);
      }
      bucket.entries.push({ mesh: child, part });
      bucket.buildingIds.add(group.name);
      for (const id of child.userData.assetParts || []) bucket.assetParts.add(id);
      if (child.userData.assetPart) bucket.assetParts.add(child.userData.assetPart);
    }
  }

  const usedNames = new Set();
  for (const { material, detail, interior, entries, assetParts, buildingIds } of buckets.values()) {
    const parts = entries.map((entry) => entry.part);
    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
    if (!merged) {
      for (const part of parts) part.dispose();
      continue;
    }
    if (parts.length > 1) for (const part of parts) part.dispose();
    merged.computeBoundingSphere();
    const firstName = entries[0].mesh.name;
    const baseName = assetParts.size ? `${firstName}-asset-batch` : firstName;
    let name = baseName;
    let suffix = 2;
    while (usedNames.has(name)) name = `${baseName}-batch-${suffix++}`;
    usedNames.add(name);
    const batch = new THREE.Mesh(merged, material);
    batch.name = name;
    batch.userData.kitDetail = detail;
    batch.userData.kitPart = 'merged';
    batch.userData.merged = true;
    batch.userData.interior = interior;
    batch.userData.sharedGeometry = false;
    batch.userData.assetParts = [...assetParts];
    batch.userData.buildingIds = [...buildingIds];
    if (assetParts.size === 1) batch.userData.assetPart = [...assetParts][0];
    root.add(batch);
    for (const { mesh } of entries) {
      mesh.removeFromParent();
      if (!mesh.userData.sharedGeometry) mesh.geometry.dispose();
    }
  }
}

function disposeGroup(group, materials) {
  group.traverse((object) => {
    if ((object.isMesh || object.isLine) && !object.userData.sharedGeometry) object.geometry?.dispose();
  });
  for (const material of materials) material.dispose();
  group.removeFromParent();
}

function selectBuildingMaterials(materials, building, worldSeed) {
  const terrain = sampleTerrain(building.position.x, building.position.z, worldSeed);
  return resolveBuildingPalette(materials, building, {
    biome: terrain.biome,
    slope: terrain.slope,
    style: building.style,
  });
}

/** Visual adapter for the generator-neutral vertical-slice blueprints. */
export class SettlementField {
  constructor(scene, worldSeed, textureOverrides = {}, {
    assetLibrary = null,
    cloneTextureOverrides = false,
    textureLibrary = null,
  } = {}) {
    this.scene = scene;
    this.worldSeed = worldSeed;
    this.textureOverrides = textureOverrides;
    this.cloneTextureOverrides = cloneTextureOverrides;
    this.sharedTextureLibrary = textureLibrary;
    this.assetLibrary = assetLibrary;
    this.group = new THREE.Group();
    this.group.name = 'spawn-settlement';
    this.scene.add(this.group);
    this.materials = [];
    this.blueprint = createSpawnVerticalSlice(worldSeed);
    this.roadPaths = this.blueprint.settlement.roads.map((road) => roadPath(road));
    this.dungeonEntrance = null;
    this.wormholeMaterial = null;
    this.textureLibrary = null;
    this.buildingMaterials = null;
    this.highQuality = true;
    this.viewPosition = null;
    this.buildingKit = new BuildingPartKit(assetLibrary);
    this.interiorLights = new Map();
    this.embeddedLights = [];
    this.build();
  }

  material(options) {
    const material = new THREE.MeshStandardMaterial(options);
    this.materials.push(material);
    return material;
  }

  texturedMaterial(textureSet, surface, options) {
    const materialOptions = {
      ...options,
      map: textureSet.map,
      bumpMap: textureSet.normalMap ? null : textureSet.bumpMap,
      normalMap: textureSet.normalMap ?? null,
      roughnessMap: textureSet.roughnessMap ?? null,
      bumpScale: options.bumpScale ?? 0.08,
    };
    if (textureSet.normalMap) materialOptions.normalScale = new THREE.Vector2(0.7, 0.7);
    if (textureSet.roughnessMap) materialOptions.roughness = 1;
    const material = this.material(materialOptions);
    material.userData.buildingSurface = surface;
    return material;
  }

  getBuildingMaterials(building) {
    return selectBuildingMaterials(this.buildingMaterials, building, this.worldSeed);
  }

  buildBuilding(building, materials) {
    const group = new THREE.Group();
    group.name = building.id;
    group.position.set(building.position.x, building.position.y, building.position.z);
    group.rotation.y = building.rotation;
    const palette = this.getBuildingMaterials(building);
    const detailMaterials = {
      ...materials,
      ...palette,
      walls: [palette.wall],
      roofStyle: building.variant === 'lighthouse' ? 'flat' : palette.roofStyle,
      lotHeightSampler: (x, z) => sampleHeight(x, z, this.worldSeed),
    };
    if (!building.gtaInterior) {
      detailMaterials.window = detailMaterials.windowClear || detailMaterials.window;
    }

    const cornerHeights = buildingCorners(building).map((point) => sampleHeight(point.x, point.z, this.worldSeed));
    // The blueprint base is at the highest corner; extend the foundation
    // down to the lowest ground it meets — footprint corners plus the
    // ground just outside them, where downhill edges can dip lower.
    const expandedHeights = buildingCorners(building).map((point) => sampleHeight(
      building.position.x + (point.x - building.position.x) * 1.18,
      building.position.z + (point.z - building.position.z) * 1.18,
      this.worldSeed,
    ));
    const lowestCorner = Math.min(...cornerHeights, ...expandedHeights);
    const foundationBottom = Math.min(-0.25, lowestCorner - building.position.y - 0.25);
    const foundationTop = 0.25;
    const foundationHeight = foundationTop - foundationBottom;
    // Terrain foundation as the shared GLB slab (inset shaft, top band,
    // string course); the plain box remains only until the part loads.
    const foundationPlaced = this.buildingKit.asset(group, 'foundation', {
      position: [0, foundationBottom, 0],
      size: [building.width + 0.35, foundationHeight, building.depth + 0.35],
      name: `${building.id}-foundation`,
      detail: 'base',
      part: 'foundation',
      materials: detailMaterials,
    });
    if (!foundationPlaced) {
      addBox(
        group,
        palette.foundation,
        [building.width + 0.35, foundationHeight, building.depth + 0.35],
        [0, (foundationTop + foundationBottom) / 2, 0],
        `${building.id}-foundation`,
      );
    }

    const wallMaterial = palette.wall;
    // Civilization GLB shell replaces the procedural
    // walls/roof/details when the asset library carries the model; the
    // interior and collision specs are unchanged and entrance steps
    // still dress the threshold. Missing parts fall back to procedural.
    const shellPartIds = shellPartsFor(building);
    const shelled = shellPartIds.length > 0
      && this.buildingKit.shell(group, building, shellPartIds, detailMaterials);
    if (!shelled) {
      if (building.type === 'courtyard' || building.type === 'manor') {
        addCourtyardWalls(group, building, wallMaterial, palette.roof, detailMaterials);
      } else if (building.variant === 'lighthouse') {
        wallMaterial.side = THREE.DoubleSide;
        for (const inner of [false, true]) {
          const wall = new THREE.Mesh(createLighthouseWallGeometry(building, inner), wallMaterial);
          wall.name = `${building.id}-lighthouse-${inner ? 'inner' : 'outer'}`;
          wall.position.y = building.height / 2;
          group.add(wall);
        }
      } else {
        for (const wall of getWallRects(building)) {
          addBox(
            group,
            wallMaterial,
            [wall.w, wall.maxY - wall.minY, wall.d],
            [wall.x, (wall.minY + wall.maxY) / 2, wall.z],
            `${building.id}-wall`,
          );
        }
        if (building.type === 'spire' && palette.roofStyle === 'hip') {
          this.buildingKit.spireCap(group, building, palette.roof, palette.trim);
        } else if (palette.roofStyle === 'hip') {
          this.buildingKit.hipRoof(group, building, palette.roof);
        } else if (palette.roofStyle === 'gable') {
          this.buildingKit.gableRoof(group, building, palette.roof, wallMaterial, detailMaterials);
        } else if (palette.roofStyle === 'spire') {
          this.buildingKit.spireRoof(group, building, palette.roof);
        } else if (palette.roofStyle === 'pagoda') {
          this.buildingKit.pagodaRoof(group, building, palette.roof);
        } else if (palette.roofStyle === 'sweep') {
          this.buildingKit.sweepRoof(group, building, palette.roof, palette.trim);
        } else if (palette.roofStyle === 'jagged') {
          this.buildingKit.jaggedRoof(group, building, palette.roof);
        } else if (palette.roofStyle === 'onion') {
          this.buildingKit.onionRoof(group, building, palette.dome, palette.trim);
        } else {
          addBox(group, palette.roof, [building.width + 0.34, 0.14, building.depth + 0.34], [0, building.height + 0.07, 0]);
          addParapets(group, building, wallMaterial);
        }
      }

      if (building.type === 'dome' && building.variant !== 'observatory' && palette.roofStyle !== 'onion') {
        const radius = building.domeRadius || Math.min(building.width, building.depth) * 0.3;
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.35, 32), palette.roof);
        scaleGeometryUVs(drum.geometry, 4, 1);
        drum.position.y = building.height + 0.25;
        group.add(drum);
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(radius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
          palette.dome,
        );
        scaleGeometryUVs(dome.geometry, 4, 2);
        dome.scale.y = 0.8;
        dome.position.y = building.height + 0.4;
        group.add(dome);
      }

      this.buildingKit.addDetails(group, building, detailMaterials);
    }
    this.group.add(group);
    // Walk-in buildings (courtyard, lighthouse, observatory) carry real
    // warm point lights at their fixtures, gated by player distance in
    // update() so a whole village of courts never lights up at once.
    const embeddedSpecs = getEmbeddedInteriorLightSpecs(building);
    if (embeddedSpecs.length) {
      const lights = embeddedSpecs.map((spec, index) => {
        const light = new THREE.PointLight(spec.color ?? 0xffc98a, spec.intensity, spec.distance, spec.decay);
        light.position.set(...spec.position);
        light.visible = false;
        group.add(light);
        registerLampLight(lampKeyFor(building, index), light);
        return light;
      });
      this.embeddedLights.push({
        lights,
        keys: embeddedSpecs.map((_, index) => lampKeyFor(building, index)),
        x: building.position.x, z: building.position.z,
      });
    }

    if (building.gtaInterior) {
      // GTA-style separate room: built at the pseudo-building anchor far
      // below the facade (same xz/rotation, independent dimensions) and
      // merged with the settlement parts under the facade's interior scope.
      // The pseudo shell walls/glass enclose the room; the interior pass
      // adds floor, ceiling, partition and furniture inside it.
      const pseudo = building.gtaInterior;
      const interiorGroup = new THREE.Group();
      interiorGroup.name = building.id;
      interiorGroup.position.set(pseudo.position.x, pseudo.position.y, pseudo.position.z);
      interiorGroup.rotation.y = pseudo.rotation;
      interiorGroup.userData.buildingKitModular = true;
      const glassMaterial = detailMaterials.interiorGlass || detailMaterials.window || detailMaterials.glass || palette.roof;
      const interiorWallMat = getInteriorWallMaterial(palette.wall);
      const shellBox = (rect, name) => {
        const mesh = addBox(interiorGroup, interiorWallMat,
          [rect.w, rect.maxY - rect.minY, rect.d],
          [rect.x, (rect.minY + rect.maxY) / 2, rect.z], name);
        mesh.userData.interior = true;
        return mesh;
      };
      const glassBox = (rect) => {
        const mesh = addBox(interiorGroup, glassMaterial,
          [rect.w, rect.maxY - rect.minY, rect.d],
          [rect.x, (rect.minY + rect.maxY) / 2, rect.z], `${pseudo.id}-glass`);
        mesh.userData.interior = true;
        return mesh;
      };
      for (const rect of getWallRects(pseudo)) shellBox(rect, `${pseudo.id}-wall`);
      const annexSpec = getAnnexSpec(pseudo);
      if (annexSpec) {
        for (const rect of getAnnexWallRects(pseudo)) shellBox(rect, `${pseudo.id}-annex-wall`);
        for (const win of annexSpec.windows) glassBox(win);
        if (annexSpec.junction.windowRect) glassBox(annexSpec.junction.windowRect);
      }
      const baySpec = getBaySpec(pseudo);
      if (baySpec) {
        for (const rect of baySpec.walls) shellBox(rect, `${pseudo.id}-bay-wall`);
        for (const win of baySpec.windows) glassBox(win);
      }
      const penthouseSpec = getPenthouseSpec(pseudo);
      if (penthouseSpec) {
        for (const rect of penthouseSpec.walls) shellBox(rect, `${pseudo.id}-penthouse-wall`);
        for (const win of penthouseSpec.windows) glassBox(win);
      }
      for (const spec of getWindowSpecs(pseudo)) {
        if (!spec.balconyDoor) glassBox(spec);
      }
      addBuildingInterior(this.buildingKit, interiorGroup, pseudo, detailMaterials, { entranceSteps: false });
      // Warm point lights at the main room lamp and in the entry zone in
      // front of the partition, lit only while the player occupies this
      // interior (toggled by the door transition); invisible lights are
      // skipped by the renderer, so other rooms cost nothing.
      const lampSpecs = getGtaRoomLampSpecs(pseudo);
      const interiorLight = new THREE.PointLight(0xffc98a, lampSpecs[0].intensity, lampSpecs[0].distance, lampSpecs[0].decay);
      interiorLight.position.set(...lampSpecs[0].position);
      interiorLight.visible = false;
      interiorGroup.add(interiorLight);
      const entryLight = new THREE.PointLight(0xffc98a, lampSpecs[1].intensity, lampSpecs[1].distance, lampSpecs[1].decay);
      entryLight.position.set(...lampSpecs[1].position);
      entryLight.visible = false;
      interiorGroup.add(entryLight);
      registerLampLight(lampKeyFor(building, 0), interiorLight);
      registerLampLight(lampKeyFor(building, 1), entryLight);
      this.interiorLights.set(building.id, [interiorLight, entryLight]);
      this.group.add(interiorGroup);
    }
  }

  buildWell(plaza, materials) {
    if (plaza.kind !== 'plaza') return;
    const x = plaza.x + 2.3;
    const z = plaza.z + 1.4;
    const well = new THREE.Group();
    well.name = 'central-well';
    well.position.set(x, sampleHeight(x, z, this.worldSeed) + 0.27, z);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1, 0.65, 16, 1, true), materials.stone);
    ring.position.y = 0.33;
    well.add(ring);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.11, 6, 16), materials.stone);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.67;
    well.add(rim);
    const water = new THREE.Mesh(new THREE.CircleGeometry(0.72, 16), materials.water);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.68;
    well.add(water);
    this.group.add(well);
  }

  build() {
    this.textureLibrary = this.sharedTextureLibrary ?? createBuildingTextureLibrary(128, this.textureOverrides, {
      cloneOverrides: this.cloneTextureOverrides,
    });
    const textures = this.textureLibrary;
    const materials = createBuildingMaterialPalette(textures, {
      overrides: this.textureOverrides,
      createMaterial: (options, surface) => {
        const material = this.material(options);
        if (options.map || options.normalMap || options.bumpMap || options.roughnessMap) {
          material.userData.buildingSurface = surface;
        }
        return material;
      },
    });
    this.buildingMaterials = materials;

    for (const building of this.blueprint.settlement.buildings) this.buildBuilding(building, materials);
    mergeSettlementBuildingParts(this.group);
    // Junction treatment: terminating ends overshoot into the
    // crossing surface and a sampled pad skins the meeting core, so
    // no wedge notches, seam cracks, or rim steps show at meetings.
    const junctions = findRoadJunctions(this.blueprint.settlement.roads, this.blueprint.settlement.plazas || []);
    for (const [roadIndex, road] of this.blueprint.settlement.roads.entries()) {
      const path = extendRoadPath(
        roadPath(road),
        junctions.endExtensions.get(`${roadIndex}:start`) || 0,
        junctions.endExtensions.get(`${roadIndex}:end`) || 0,
      );
      const geometry = createRoadGeometry(road, this.worldSeed, path);
      const roadMesh = new THREE.Mesh(geometry, road.kind === 'alley' ? materials.alleyRoad : materials.road);
      roadMesh.name = road.id;
      roadMesh.userData.road = true;
      roadMesh.userData.roadId = road.id;
      roadMesh.userData.roadKind = road.kind;
      roadMesh.renderOrder = 1;
      this.group.add(roadMesh);
    }
    junctions.pads.forEach((pad, padIndex) => {
      const padMesh = new THREE.Mesh(
        createJunctionPadGeometry(pad, this.worldSeed),
        pad.kind === 'plaza' ? materials.plaza : materials.road,
      );
      padMesh.name = `junction-pad-${padIndex}`;
      padMesh.userData.junctionPad = true;
      padMesh.renderOrder = 3;
      this.group.add(padMesh);
    });
    this._buildVillagers(materials);
    this._buildSmoke();
    this._buildLampGlows();
    for (const plaza of this.blueprint.settlement.plazas || []) {
      const plazaMesh = new THREE.Mesh(createPlazaGeometry(plaza, this.worldSeed), materials.plaza);
      plazaMesh.name = plaza.id;
      plazaMesh.userData.plaza = true;
      plazaMesh.renderOrder = 2;
      this.group.add(plazaMesh);
      this.buildWell(plaza, materials);
    }

    // The merged exterior batches cast/receive shadows; roads, plazas and
    // interior furniture receive them without adding shadow-pass geometry.
    this.group.traverse((object) => {
      if (!object.isMesh) return;
      const ground = Boolean(object.userData.road || object.userData.plaza);
      object.receiveShadow = true;
      object.castShadow = !ground && !object.userData.interior && !object.userData.wormhole;
    });

    this.buildDungeonEntrance();
  }

  buildDungeonEntrance() {
    const settlement = this.blueprint.settlement;
    const center = settlement.center;
    const distanceFromCenter = (point) => Math.hypot(point.x - center.x, point.z - center.z);
    const settlementExtent = Math.max(
      0,
      ...settlement.buildings.map((building) => (
        distanceFromCenter(building.position) + Math.hypot(building.width, building.depth) / 2
      )),
      ...settlement.roads.flatMap((road) => road.points.map(distanceFromCenter)),
      ...(settlement.plazas || []).map((plaza) => distanceFromCenter(plaza) + plaza.radius),
    );
    // Keep the gameplay trigger beyond the outer lanes and houses. Starting
    // west also keeps it away from the player's initial southern spawn.
    const minimumRadius = Math.max(64, settlementExtent + 24);
    let entrancePosition = null;
    for (let ring = minimumRadius; ring <= minimumRadius + 96 && !entrancePosition; ring += 16) {
      for (let step = 0; step < 16; step += 1) {
        const angle = Math.PI + (step / 16) * Math.PI * 2;
        const x = center.x + Math.cos(angle) * ring;
        const z = center.z + Math.sin(angle) * ring;
        const y = sampleHeight(x, z, this.worldSeed);
        const nearInitialSpawn = Math.hypot(x, z - 60) < 24;
        if (!nearInitialSpawn && y > 2.2 && y < 28
          && !this.isBlocked(x, z, y) && !this.isRoad(x, z, 2)) {
          entrancePosition = new THREE.Vector3(x, y, z);
          break;
        }
      }
    }
    if (!entrancePosition) {
      const x = center.x - minimumRadius;
      const z = center.z;
      entrancePosition = new THREE.Vector3(x, sampleHeight(x, z, this.worldSeed), z);
    }

    const entrance = new THREE.Group();
    entrance.name = 'dungeon-entrance';
    entrance.position.copy(entrancePosition);
    // Face the village without adding a physical frame around the portal.
    entrance.rotation.y = Math.atan2(
      center.x - entrancePosition.x,
      center.z - entrancePosition.z,
    );

    this.wormholeMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: DUNGEON_WORMHOLE_VERTEX_SHADER,
      fragmentShader: DUNGEON_WORMHOLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.materials.push(this.wormholeMaterial);
    const wormhole = new THREE.Mesh(
      new THREE.CircleGeometry(3.4, 64),
      this.wormholeMaterial,
    );
    wormhole.name = 'dungeon-wormhole';
    wormhole.userData.wormhole = true;
    wormhole.position.y = 3.5;
    wormhole.renderOrder = 3;
    entrance.add(wormhole);

    this.group.add(entrance);
    this.dungeonEntrance = entrance;
  }

  setInteriorLit(buildingId, lit) {
    const lights = this.interiorLights?.get(buildingId);
    if (!lights) return;
    (Array.isArray(lights) ? lights : [lights]).forEach((light, index) => {
      light.visible = Boolean(lit) && lampVisibleFactor(`${buildingId}#lamp${index}`) === 1;
    });
  }

  _updateEmbeddedLights() {
    if (!this.viewPosition || !this.embeddedLights.length) return;
    const radius2 = EMBEDDED_INTERIOR_LIGHT_RADIUS * EMBEDDED_INTERIOR_LIGHT_RADIUS;
    const { x, z } = this.viewPosition;
    // Lamp visibility is purely positional; recompute only after the
    // viewer has moved a few metres instead of every frame.
    const gate = this._embeddedLightGate;
    if (gate && Math.hypot(x - gate.x, z - gate.z) < 3) return;
    this._embeddedLightGate = { x, z };
    for (const entry of this.embeddedLights) {
      const dx = entry.x - x;
      const dz = entry.z - z;
      const lit = dx * dx + dz * dz < radius2;
      entry.lights.forEach((light, index) => {
        const visible = lit && lampVisibleFactor(entry.keys?.[index]) === 1;
        if (light.visible !== visible) light.visible = visible;
        const sprite = entry.sprites?.[index];
        if (sprite && sprite.visible !== visible) sprite.visible = visible;
      });
    }
  }

  isBlocked(x, z, y = 0) {
    return this.blueprint.settlement.buildings.some((building) => isBuildingBlocked(building, x, z, y));
  }

  floorAt(x, z, eyeY = null) {
    let floor = -Infinity;
    for (const building of this.blueprint.settlement.buildings) {
      const candidate = getBuildingFloor(building, x, z, eyeY);
      if (candidate !== null) floor = Math.max(floor, candidate);
    }
    return floor;
  }

  isRoad(x, z, margin = 0) {
    const plazas = this.blueprint.settlement.plazas || [];
    if (plazas.some((plaza) => Math.hypot(x - plaza.x, z - plaza.z) <= plaza.radius + margin)) return true;
    return this.blueprint.settlement.roads.some((road, index) => {
      const nearest = nearestPointOnPath(this.roadPaths[index], x, z);
      const radius = (road.width || 3.6) / 2 + margin;
      return nearest !== null && nearest.distance <= radius;
    });
  }

  isEnvironmentBlocked(x, z, y = 0) {
    // Roads remain walkable for the player, but plants and rocks must not
    // grow through the planned street surface, public squares, or the clear
    // space in front of the frameless dungeon wormhole.
    const nearWormhole = this.dungeonEntrance
      && Math.hypot(
        x - this.dungeonEntrance.position.x,
        z - this.dungeonEntrance.position.z,
      ) < 7;
    const insideBuilding = this.blueprint.settlement.buildings.some((building) => buildingContains(building, x, z, 0.10));
    return Boolean(nearWormhole) || insideBuilding || this.isRoad(x, z, 0.35);
  }

  // Robed villagers walking the road graph (see villagers.js). Figures
  // are simple articulated groups; the pure walker state drives them.
  _buildVillagers() {
    this.roadGraph = buildRoadGraph(this.roadPaths);
    this.walkers = [];
    this.greetingQueue = [];
    this.villagerFigures = [];
    this._lastVillagerTime = null;
    const buildingCount = this.blueprint.settlement.buildings.length;
    const count = Math.min(10, Math.max(3, Math.round(buildingCount / 6)));
    const walkers = createWalkers(this.roadGraph, count, this.worldSeed);
    if (!walkers.length) return;
    const robeTones = [0x7a5c42, 0x5d6b5a, 0x6b4a5a, 0x54606e].map((color) => (
      this.material({ color, roughness: 0.95 })
    ));
    const skin = this.material({ color: 0xc79b78, roughness: 0.85 });
    const dark = this.material({ color: 0x3d2f24, roughness: 0.9 });
    walkers.forEach((walker, index) => {
      const group = new THREE.Group();
      group.name = `villager-${index}`;
      const robe = robeTones[index % robeTones.length];
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.31, 1.18, 9), robe);
      body.position.y = 0.62;
      body.castShadow = true;
      group.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), skin);
      head.position.y = 1.42;
      head.castShadow = true;
      group.add(head);
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.12, 9), robe);
      wrap.position.y = 1.55;
      wrap.rotation.z = 0.12;
      group.add(wrap);
      const armGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.55, 7);
      armGeo.translate(0, -0.26, 0);
      const arms = [];
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(armGeo.clone(), robe);
        arm.position.set(side * 0.27, 1.18, 0);
        group.add(arm);
        arms.push(arm);
      }
      if (index % 3 === 0) {
        const basket = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.3), dark);
        basket.position.set(0.4, 0.92, 0);
        basket.castShadow = true;
        group.add(basket);
      }
      this.group.add(group);
      this.villagerFigures.push({ walker, group, arms });
    });
    this.walkers = walkers;
  }

  // Additive halo sprites at embedded lamp positions; opacity is
  // driven centrally by updateBuildingGlow (night factor).
  _buildLampGlows() {
    if (!this.embeddedLights?.length) return;
    this._glowTexture = createRadialGlowTexture(128);
    this._glowMaterial = registerGlowMaterial(new THREE.SpriteMaterial({
      map: this._glowTexture,
      color: 0xffb45c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    for (const entry of this.embeddedLights) {
      entry.sprites = (entry.lights || []).map((light) => {
        const sprite = new THREE.Sprite(this._glowMaterial);
        sprite.position.copy(light.position);
        sprite.scale.set(2.4, 2.4, 1);
        sprite.visible = false;
        (light.parent || this.group).add(sprite);
        return sprite;
      });
    }
  }

  _flickerEmbeddedLights(time) {
    if (!this.embeddedLights?.length) return;
    const t = Number.isFinite(time) ? time : 0;
    for (const entry of this.embeddedLights) {
      (entry.lights || []).forEach((light, index) => {
        if (!light.visible) return;
        if (light.userData.baseIntensity === undefined) light.userData.baseIntensity = light.intensity;
        const phase = light.userData.flickerPhase
          ??= index * 1.37 + (entry.x || 0) * 0.13 + (entry.z || 0) * 0.07;
        const flicker = 0.88 + 0.10 * Math.sin(t * 11 + phase)
          + 0.06 * Math.sin(t * 23.7 + phase * 1.7);
        light.intensity = Math.max(0, light.userData.baseIntensity * flicker);
      });
    }
  }

  _buildSmoke() {
    const emitters = chimneyEmitters(this.blueprint.settlement.buildings);
    this.smoke = emitters.length
      ? new ChimneySmoke(this.group, emitters, { seed: `${this.worldSeed}:smoke` })
      : null;
  }

  _updateVillagers(time) {
    if (!this.walkers?.length) return;
    const now = Number.isFinite(time) ? time : 0;
    const dt = this._lastVillagerTime === null
      ? 0
      : Math.max(0, Math.min(0.1, now - this._lastVillagerTime));
    this._lastVillagerTime = now;
    const playerX = this.viewPosition?.x;
    const playerZ = this.viewPosition?.z;
    const hasPlayer = Number.isFinite(playerX) && Number.isFinite(playerZ);
    for (const figure of this.villagerFigures) {
      const { walker, group, arms } = figure;
      if (walker.greetCooldown > 0) walker.greetCooldown -= dt;
      let greeting = false;
      if (walker.greetTimer > 0) {
        walker.greetTimer -= dt;
        greeting = true;
      } else {
        advanceWalker(walker, this.roadGraph, dt);
      }
      if (!greeting && hasPlayer && walker.greetCooldown <= 0) {
        const dx = playerX - walker.x;
        const dz = playerZ - walker.z;
        if (dx * dx + dz * dz < GREET_RADIUS * GREET_RADIUS) {
          walker.greetTimer = 1.4;
          walker.greetCooldown = 18 + walker.rand() * 12;
          greeting = true;
          this.greetingQueue.push({ text: pickGreeting(walker.rand), x: walker.x, z: walker.z });
        }
      }
      const groundY = sampleHeight(walker.x, walker.z, this.worldSeed);
      const moving = walker.pause <= 0 && !greeting;
      const bob = moving ? Math.abs(Math.sin(walker.phase)) * 0.045 : 0;
      group.position.set(walker.x, groundY + 0.2 + bob, walker.z);
      group.rotation.y = greeting && hasPlayer
        ? Math.atan2(playerX - walker.x, playerZ - walker.z)
        : walker.heading;
      const swing = moving ? Math.sin(walker.phase) * 0.45 : 0;
      arms[0].rotation.x = swing;
      arms[1].rotation.x = -swing;
      arms[1].rotation.z = greeting ? -2.0 + Math.sin(now * 9 + walker.phase) * 0.35 : 0;
    }
    if (this.smoke) {
      const center = this.blueprint.settlement.center;
      const wind = sampleWind(center.x, 12, center.z, now, `${this.worldSeed}:wind`);
      this.smoke.update(dt, wind);
    }
  }

  update(time, position = null) {
    if (this.wormholeMaterial) {
      this.wormholeMaterial.uniforms.uTime.value = Number.isFinite(time) ? time : 0;
    }
    if (Number.isFinite(position?.x) && Number.isFinite(position?.z)) {
      this.viewPosition = { x: position.x, z: position.z };
    }
    updateBuildingDetailVisibility(
      this.group,
      this.blueprint.settlement.buildings,
      this.viewPosition,
      this.highQuality,
    );
    this._updateEmbeddedLights();
    this._flickerEmbeddedLights(time);
    this._updateVillagers(time);
  }

  setViewPosition(position) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    this.viewPosition = { x: position.x, z: position.z };
    updateBuildingDetailVisibility(
      this.group,
      this.blueprint.settlement.buildings,
      this.viewPosition,
      this.highQuality,
    );
    this._updateEmbeddedLights();
  }

  setQuality(highQuality) {
    // Structural parts stay visible at every quality level. Small kit details
    // are separate draw batches so the low preset can hide them cheaply.
    this.highQuality = Boolean(highQuality);
    updateBuildingDetailVisibility(
      this.group,
      this.blueprint.settlement.buildings,
      this.viewPosition,
      this.highQuality,
    );
    this._updateEmbeddedLights();
  }

  nearestDungeonDistance(position) {
    if (!this.dungeonEntrance) return Infinity;
    return this.dungeonEntrance.position.distanceTo(position);
  }

  get stats() {
    return {
      buildings: this.blueprint.settlement.buildings.length,
      foundations: this.blueprint.settlement.buildings.length,
      roads: this.blueprint.settlement.roads.length,
      plazas: (this.blueprint.settlement.plazas || []).length,
      rooms: this.blueprint.dungeon.rooms.length,
      villagers: this.walkers?.length || 0,
      smoke: this.smoke?.count || 0,
    };
  }

  dispose() {
    this.smoke?.dispose();
    this.smoke = null;
    if (this._glowMaterial) {
      unregisterGlowMaterial(this._glowMaterial);
      this._glowMaterial.dispose();
      this._glowMaterial = null;
    }
    this._glowTexture?.dispose();
    this._glowTexture = null;
    disposeGroup(this.group, this.materials);
    this.buildingKit?.dispose();
    this.buildingKit = null;
    if (!this.sharedTextureLibrary) disposeBuildingTextureLibrary(this.textureLibrary);
    this.textureLibrary = null;
    this.buildingMaterials = null;
    this.materials = [];
    this.dungeonEntrance = null;
    this.wormholeMaterial = null;
  }
}
