import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createIslandSettlementBlueprint } from './blueprints.js';
import {
  BuildingPartKit,
  makeGableEndGeometry,
  makeHipGeometry,
  makeSpireGeometry,
  scaleBoxUVs,
  scaleGeometryUVs,
} from './building-kit.js';
import { shellPartsFor } from './building-models.js';
import { updateBuildingDetailVisibility } from './building-lod.js';
import { hashUnit } from './random.js';
import {
  addBuildingInterior,
  getAnnexSpec,
  getInteriorWallMaterial,
  getAnnexWallRects,
  getWindowSpecs,
  createLighthouseWallGeometry,
  courtyardDimensions,
  EMBEDDED_INTERIOR_LIGHT_RADIUS,
  getBuildingFloor,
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
import { clampToWorld } from './terrain.js';
import { createBuildingTextureLibrary, createRadialGlowTexture, disposeBuildingTextureLibrary } from './textures.js';
import { createBuildingMaterialPalette, registerGlowMaterial, resolveBuildingPalette, unregisterGlowMaterial } from './building-materials.js';
import { GREET_RADIUS, advanceWalker, buildRoadGraph, createWalkers, pickGreeting } from './villagers.js';
import { ChimneySmoke, chimneyEmitters } from './smoke.js';
import { sampleWind } from './wind.js';

const DEFAULT_RENDER_RADIUS = 8_000;

function normalizeRenderRadius(radius) {
  return Number.isFinite(radius) ? Math.max(100, Math.min(20_000, radius)) : DEFAULT_RENDER_RADIUS;
}

function makeMaterials(textureLibrary = null, overrides = {}) {
  return createBuildingMaterialPalette(textureLibrary, { overrides });
}

function cleanGeometry(geometry) {
  // Keep indexed geometry indexed. Expanding every part to non-indexed vertices
  // multiplies vertex shading work in streamed settlements without adding
  // triangles or visual detail.
  const result = geometry.clone();
  if (!result.index) {
    const count = result.getAttribute('position').count;
    const indices = count > 65_535 ? new Uint32Array(count) : new Uint16Array(count);
    for (let index = 0; index < count; index += 1) indices[index] = index;
    result.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  if (!result.getAttribute('normal')) result.computeVertexNormals();
  if (!result.getAttribute('uv')) {
    const count = result.getAttribute('position').count;
    result.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const attribute of Object.keys(result.attributes)) {
    if (!['position', 'normal', 'uv'].includes(attribute)) result.deleteAttribute(attribute);
  }
  // gltf-transform packs attributes interleaved, and three's interleaved
  // attributes carry no gpuType, which makes mergeGeometries reject any
  // bucket mixing them with plain attributes. De-interleave the kept
  // attributes into plain BufferAttributes before merging (same guard as
  // the Settlements field batcher).
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = result.getAttribute(name);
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
    result.setAttribute(name, plain);
  }
  return result;
}

function addGeometry(bucket, geometry, matrix = null) {
  const part = cleanGeometry(geometry);
  if (matrix) part.applyMatrix4(matrix);
  bucket.geometries.push(part);
  geometry.dispose();
}

function localMatrix(position, rotation = null, scale = null) {
  const quaternion = rotation instanceof THREE.Quaternion
    ? rotation
    : new THREE.Quaternion().setFromEuler(rotation || new THREE.Euler());
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    quaternion,
    scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1),
  );
}

function box(bucket, dimensions, position, matrix, rotation = null) {
  const geometry = new THREE.BoxGeometry(...dimensions);
  scaleBoxUVs(geometry);
  const local = localMatrix(position, rotation);
  addGeometry(bucket, geometry, matrix ? matrix.clone().multiply(local) : local);
}

function cylinder(bucket, radii, height, segments, position, matrix, rotation = null) {
  const geometry = new THREE.CylinderGeometry(radii[0], radii[1] ?? radii[0], height, segments);
  scaleGeometryUVs(
    geometry,
    Math.max(1, Math.PI * Math.max(radii[0], radii[1] ?? radii[0])),
    Math.max(1, height),
  );
  addGeometry(bucket, geometry, matrix ? matrix.clone().multiply(localMatrix(position, rotation)) : localMatrix(position, rotation));
}

function createRoadGeometry(road, heightSampler, origin = { x: 0, y: 0, z: 0 }, pathOverride = null) {
  const path = pathOverride || roadPath(road);
  const length = pathLength(path);
  const segments = Math.max(4, Math.ceil(length / 1.5));
  const points = Array.from({ length: segments + 1 }, (_, index) => {
    const point = pointAtDistance(path, length * (index / segments));
    return {
      x: point.x - origin.x,
      z: point.z - origin.z,
      worldX: point.x,
      worldZ: point.z,
    };
  });
  const positions = [];
  const uvs = [];
  const indices = [];
  const halfWidth = (road.width || 1) / 2;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const directionLength = Math.hypot(dx, dz) || 1;
    const normalX = -dz / directionLength;
    const normalZ = dx / directionLength;
    const leftWorldX = point.worldX + normalX * halfWidth;
    const leftWorldZ = point.worldZ + normalZ * halfWidth;
    const rightWorldX = point.worldX - normalX * halfWidth;
    const rightWorldZ = point.worldZ - normalZ * halfWidth;
    positions.push(
      leftWorldX - origin.x, heightSampler(leftWorldX, leftWorldZ) - origin.y + 0.22, leftWorldZ - origin.z,
      rightWorldX - origin.x, heightSampler(rightWorldX, rightWorldZ) - origin.y + 0.22, rightWorldZ - origin.z,
    );
    const distance = length * index / segments;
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
  return geometry;
}

function createJunctionPadGeometry(pad, heightSampler, origin = { x: 0, y: 0, z: 0 }) {
  const segments = 24;
  const rings = 3;
  const positions = [
    pad.x - origin.x,
    heightSampler(pad.x, pad.z) - origin.y + 0.26,
    pad.z - origin.z,
  ];
  const uvs = [0, 0];
  const indices = [];
  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = pad.radius * (ring / rings);
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      const worldX = pad.x + Math.cos(angle) * radius;
      const worldZ = pad.z + Math.sin(angle) * radius;
      positions.push(
        worldX - origin.x,
        heightSampler(worldX, worldZ) - origin.y + 0.26,
        worldZ - origin.z,
      );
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
  return geometry;
}

function createPlazaGeometry(plaza, heightSampler, origin = { x: 0, y: 0, z: 0 }) {
  const segments = 32;
  const rings = 3;
  const positions = [
    plaza.x - origin.x,
    heightSampler(plaza.x, plaza.z) - origin.y + 0.25,
    plaza.z - origin.z,
  ];
  const uvs = [0, 0];
  const indices = [];
  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = plaza.radius * (ring / rings);
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      const worldX = plaza.x + Math.cos(angle) * radius;
      const worldZ = plaza.z + Math.sin(angle) * radius;
      positions.push(
        worldX - origin.x,
        heightSampler(worldX, worldZ) - origin.y + 0.25,
        worldZ - origin.z,
      );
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
  return geometry;
}

function addBuilding(buckets, building, heightSampler, city, origin, materials, buildingKit, bucketMap, interiorLights, embeddedLights) {
  // Shared hierarchical palette: estimate slope from the height sampler
  // (the streamed field has no biome sampler) and resolve the same way
  // the spawn renderer does, so a building reads identically in both.
  const probe = building.position;
  const probeStep = 2;
  const slope = Math.hypot(
    heightSampler(probe.x + probeStep, probe.z) - heightSampler(probe.x - probeStep, probe.z),
    heightSampler(probe.x, probe.z + probeStep) - heightSampler(probe.x, probe.z - probeStep),
  ) / (2 * probeStep);
  const palette = resolveBuildingPalette(materials, building, {
    style: city ? 'city' : 'island',
    slope,
    biome: slope > 0.9 ? 'mountain' : undefined,
  });
  const wallBucketSet = palette.wallKind === 'masonry' ? buckets.cityWalls : buckets.villageWalls;
  const wallTone = Number.isFinite(building.wallTone)
    ? Math.abs(Math.floor(building.wallTone)) % Math.max(1, wallBucketSet?.length || 1)
    : 0;
  const wall = wallBucketSet?.[wallTone] || (city ? buckets.cityWall : buckets.villageWall);
  const wallMaterial = palette.wall || (city ? materials.cityWall : materials.villageWall);
  const roof = city ? buckets.cityRoof : buckets.villageRoof;
  const matrix = localMatrix([
    building.position.x - origin.x,
    building.position.y - origin.y,
    building.position.z - origin.z,
  ], new THREE.Euler(0, building.rotation || 0, 0));
  const corners = buildingCorners(building);
  const lowest = Math.min(
    ...corners.map((point) => heightSampler(point.x, point.z)),
    ...corners.map((point) => heightSampler(
      building.position.x + (point.x - building.position.x) * 1.18,
      building.position.z + (point.z - building.position.z) * 1.18,
    )),
  );
  const foundationBottom = Math.min(-0.25, lowest - building.position.y - 0.25);
  const foundationTop = 0.25;
  const foundationHeight = Math.max(0.35, foundationTop - foundationBottom);
  // With a kit the terrain foundation is the shared GLB slab, merged
  // with the shell group below; the bucket box is the no-kit (and
  // not-yet-loaded) fallback.
  let foundationPlaced = false;
  if (!buildingKit) {
    box(buckets.foundation, [building.width + 0.3, foundationHeight, building.depth + 0.3], [0, (foundationTop + foundationBottom) / 2, 0], matrix);
  }

  // Civilization GLB shells (realistic sets) replace walls/roofs/details when
  // the model is loaded; the shell meshes merge into material buckets
  // exactly like kit details, and interiors/collision keep their specs.
  let shelled = false;
  let shellGroup = null;
  if (buildingKit) {
    const shellDetailMaterials = {
      ...materials,
      ...palette,
      walls: [palette.wall],
      roofStyle: building.variant === 'lighthouse' ? 'flat' : palette.roofStyle,
      lotHeightSampler: heightSampler,
    };
    if (!building.gtaInterior) {
      shellDetailMaterials.window = shellDetailMaterials.windowClear || shellDetailMaterials.window;
    }
    shellGroup = new THREE.Group();
    shelled = buildingKit.shell(shellGroup, building, shellPartsFor(building), shellDetailMaterials);
  }

  if (!shelled) {

    if (building.type === 'courtyard' || building.type === 'manor') {
      // Shell walls mirror getCourtyardWallRects: hollow enterable wing
      // rooms or solid blocks for undersized wings (glass added below).
      for (const wallRect of getCourtyardWallRects(building)) {
        box(
          wall,
          [wallRect.w, wallRect.maxY - wallRect.minY, wallRect.d],
          [wallRect.x, (wallRect.minY + wallRect.maxY) / 2, wallRect.z],
          matrix,
        );
      }
    } else if (building.variant === 'lighthouse') {
      for (const inner of [false, true]) {
        addGeometry(wall, createLighthouseWallGeometry(building, inner), matrix.clone().multiply(localMatrix([0, building.height / 2, 0])));
      }
    } else {
      for (const wallRect of getWallRects(building)) {
        box(
          wall,
          [wallRect.w, wallRect.maxY - wallRect.minY, wallRect.d],
          [wallRect.x, (wallRect.minY + wallRect.maxY) / 2, wallRect.z],
          matrix,
        );
      }
    }

    if (building.variant === 'lighthouse') {
      // The lighthouse kit adds its own lantern, cap, and beacon above the tower.
    } else if (building.roofStyle === 'onion') {
      // Sacred onion dome: squashed sphere over a drum, tipped in trim.
      const radius = Math.min(building.width, building.depth) * 0.34;
      cylinder(buckets.dome, [radius, radius], 0.45, 24, [0, building.height + 0.3, 0], matrix);
      const onionGeo = new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      addGeometry(buckets.dome, onionGeo, matrix.clone().multiply(localMatrix([0, building.height + 0.52, 0], null, [1, 1.3, 1])));
      cylinder(roof, [0.03, radius * 0.38], radius * 1.15, 12,
        [0, building.height + 0.52 + radius * 1.3 + radius * 0.5, 0], matrix);
    } else if (building.roofStyle === 'spire') {
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const height = Math.max(0.8, building.roofHeight || 1.2);
      addGeometry(roof, makeSpireGeometry(width, depth, height),
        matrix.clone().multiply(localMatrix([0, building.height + 0.08, 0])));
    } else if (building.roofStyle === 'pagoda') {
      const total = Math.max(0.9, building.roofHeight || 1.1);
      const tiers = [[1, 0.52], [0.72, 0.3], [0.46, 0.18]];
      let tierY = building.height + 0.08;
      for (const [tierScale, heightFrac] of tiers) {
        const tierH = Math.max(0.3, total * heightFrac);
        addGeometry(roof, makeHipGeometry((building.width + 0.36) * tierScale, (building.depth + 0.36) * tierScale, tierH),
          matrix.clone().multiply(localMatrix([0, tierY, 0])));
        tierY += tierH * 0.8;
      }
    } else if (building.roofStyle === 'sweep') {
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const height = Math.max(0.65, building.roofHeight || 0.9);
      addGeometry(roof, makeHipGeometry(width, depth, height),
        matrix.clone().multiply(localMatrix([0, building.height + 0.08, 0])));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          cylinder(roof, [0.03, 0.16], 0.8, 8,
            [sx * (width / 2 - 0.02), building.height + 0.38, sz * (depth / 2 - 0.02)],
            matrix, new THREE.Euler(sz * 0.85, 0, -sx * 0.85));
        }
      }
    } else if (building.roofStyle === 'jagged') {
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const baseH = Math.max(0.35, (building.roofHeight || 0.9) * 0.45);
      addGeometry(roof, makeHipGeometry(width, depth, baseH),
        matrix.clone().multiply(localMatrix([0, building.height + 0.08, 0])));
      const spikes = 3 + (hashUnit(building.id, 'civ-jagged-v1') * 3 | 0);
      for (let i = 0; i < spikes; i += 1) {
        const r = (n) => hashUnit(building.id, 'civ-jagged-v1', i, n);
        const spikeH = 0.9 + r(0) * 1.6;
        cylinder(roof, [0.02, 0.2 + r(1) * 0.22], spikeH, 7,
          [(r(2) - 0.5) * building.width * 0.62, building.height + baseH * 0.7 + spikeH / 2, (r(3) - 0.5) * building.depth * 0.62],
          matrix, new THREE.Euler((r(4) - 0.5) * 0.35, 0, (r(5) - 0.5) * 0.35));
      }
    } else if ((building.roofStyle === 'dome' || building.type === 'dome') && building.variant !== 'observatory') {
      const radius = building.domeRadius || Math.min(building.width, building.depth) * 0.3;
      cylinder(buckets.dome, [radius, radius], 0.35, 32, [0, building.height + 0.25, 0], matrix);
      const geometry = new THREE.SphereGeometry(radius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      addGeometry(buckets.dome, geometry, matrix.clone().multiply(localMatrix([0, building.height + 0.4, 0], null, [1, 0.8, 1])));
    } else if (building.type === 'spire' && building.roofStyle === 'hip') {
      // Tier spire: monumental pyramid cap with a finial ball, matching
      // the spawn renderer's spireCap silhouette.
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const height = Math.max(0.8, building.roofHeight || 1.2);
      addGeometry(roof, makeSpireGeometry(width, depth, height),
        matrix.clone().multiply(localMatrix([0, building.height + 0.08, 0])));
      addGeometry(roof, new THREE.SphereGeometry(0.16, 10, 8),
        matrix.clone().multiply(localMatrix([0, building.height + 0.08 + height, 0])));
    } else if (building.roofStyle === 'hip') {
      // Use the same hip geometry as BuildingPartKit rather than a four-sided
      // cone, so rectangular buildings keep a real ridge in streamed islands.
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const height = Math.max(0.65, building.roofHeight || 0.9);
      const geometry = makeHipGeometry(width, depth, height);
      addGeometry(roof, geometry, matrix.clone().multiply(localMatrix([0, building.height + 0.08, 0])));
    } else if (building.roofStyle === 'gable') {
      const width = building.width + 0.36;
      const depth = building.depth + 0.36;
      const roofHeight = Math.max(0.65, building.roofHeight || 0.9);
      const baseY = building.height + 0.08;
      const slope = Math.hypot(roofHeight, depth / 2);
      const angle = Math.atan2(roofHeight, depth / 2);
      for (const side of [-1, 1]) {
        box(roof, [width + 0.30, 0.12, slope], [0, baseY + roofHeight / 2, side * depth / 4], matrix, new THREE.Euler(side * angle, 0, 0));
      }
      const ends = makeGableEndGeometry(width, depth, roofHeight);
      addGeometry(wall, ends, matrix.clone().multiply(localMatrix([0, baseY, 0])));
    } else {
      box(roof, [building.width + 0.34, 0.14, building.depth + 0.34], [0, building.height + 0.07, 0], matrix);
      // Match the spawn village's flat-roof parapets exactly.
      const parapetY = building.height + 0.34;
      for (const side of [-1, 1]) {
        box(wall, [0.16, 0.48, building.depth + 0.2], [side * building.width / 2, parapetY, 0], matrix);
        box(wall, [building.width + 0.2, 0.48, 0.16], [0, parapetY, side * building.depth / 2], matrix);
      }
    }

  }

  if (buildingKit) {
    const detailMaterials = {
      ...materials,
      ...palette,
      walls: [palette.wall],
      roofStyle: building.variant === 'lighthouse' ? 'flat' : palette.roofStyle,
      lotHeightSampler: heightSampler,
    };
    if (!building.gtaInterior) {
      detailMaterials.window = detailMaterials.windowClear || detailMaterials.window;
    }
    const mergeKitGroup = (group, owner, baseMatrix) => {
      for (const mesh of group.children) {
        if (!mesh.isMesh) continue;
        const detail = mesh.userData.kitDetail || 'base';
        const interior = Boolean(mesh.userData.interior);
        const scope = interior ? `interior:${owner.id}` : 'exterior';
        const key = `${mesh.material.uuid}:${detail}:${scope}`;
        if (!bucketMap.has(key)) {
          bucketMap.set(key, {
            material: mesh.material,
            detail,
            interior,
            geometries: [],
            assetParts: new Set(),
            buildingIds: new Set(),
          });
        }
        const bucket = bucketMap.get(key);
        if (interior) bucket.buildingIds.add(owner.id);
        if (mesh.userData.assetPart) bucket.assetParts.add(mesh.userData.assetPart);
        mesh.updateMatrix();
        // The kit owns the source geometry. Clone it before merging so streaming
        // and disposal never invalidate geometries shared with the spawn village.
        addGeometry(bucket, mesh.geometry.clone(), baseMatrix.clone().multiply(mesh.matrix));
      }
    };
    const variantGroup = shellGroup || new THREE.Group();
    if (!shelled) buildingKit.addDetails(variantGroup, building, detailMaterials);
    mergeKitGroup(variantGroup, building, matrix);
    const foundationGroup = new THREE.Group();
    foundationPlaced = buildingKit.asset(foundationGroup, 'foundation', {
      position: [0, foundationBottom, 0],
      size: [building.width + 0.3, foundationHeight, building.depth + 0.3],
      name: `${building.id}-foundation`,
      detail: 'base',
      part: 'foundation',
      materials: detailMaterials,
    });
    if (foundationPlaced) {
      mergeKitGroup(foundationGroup, building, matrix);
    } else {
      box(buckets.foundation, [building.width + 0.3, foundationHeight, building.depth + 0.3], [0, (foundationTop + foundationBottom) / 2, 0], matrix);
    }
    if (!shelled && (building.type === 'courtyard' || building.type === 'manor')) {
      // Wing window glass in the exterior scope, from the shared spec.
      const wingSpec = getCourtyardWingSpec(building);
      if (wingSpec?.windows.length) {
        const glassGroup = new THREE.Group();
        const glassMat = detailMaterials.window || detailMaterials.interiorGlass
          || detailMaterials.glass || detailMaterials.roof;
        for (const win of wingSpec.windows) {
          const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(win.w, win.maxY - win.minY, win.d), glassMat);
          mesh.position.set(win.x, (win.minY + win.maxY) / 2, win.z);
          mesh.name = `${building.id}-courtyard-wing-glass`;
          glassGroup.add(mesh);
        }
        mergeKitGroup(glassGroup, building, matrix);
      }
    }
    if (building.gtaInterior) {
      // GTA-style separate room merged at the pseudo-building anchor far
      // below the facade, under the facade's interior scope. Shell walls
      // and window glass enclose the room before the interior pass adds
      // floor, ceiling, partition and furniture.
      const pseudo = building.gtaInterior;
      const interiorGroup = new THREE.Group();
      const glassMaterial = detailMaterials.interiorGlass || detailMaterials.window || detailMaterials.glass || materials.dome;
      const shellMesh = (material, dims, pos, name) => {
        const geometry = new THREE.BoxGeometry(...dims);
        scaleBoxUVs(geometry);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(...pos);
        mesh.name = name;
        mesh.userData.interior = true;
        interiorGroup.add(mesh);
        return mesh;
      };
      const rectMesh = (material, rect, name) => shellMesh(material,
        [rect.w, rect.maxY - rect.minY, rect.d],
        [rect.x, (rect.minY + rect.maxY) / 2, rect.z], name);
      const interiorWallMat = getInteriorWallMaterial(wallMaterial);
      for (const rect of getWallRects(pseudo)) rectMesh(interiorWallMat, rect, `${pseudo.id}-wall`);
      const annexSpec = getAnnexSpec(pseudo);
      if (annexSpec) {
        for (const rect of getAnnexWallRects(pseudo)) rectMesh(interiorWallMat, rect, `${pseudo.id}-annex-wall`);
        for (const win of annexSpec.windows) rectMesh(glassMaterial, win, `${pseudo.id}-glass`);
        if (annexSpec.junction.windowRect) rectMesh(glassMaterial, annexSpec.junction.windowRect, `${pseudo.id}-glass`);
      }
      const baySpec = getBaySpec(pseudo);
      if (baySpec) {
        for (const rect of baySpec.walls) rectMesh(interiorWallMat, rect, `${pseudo.id}-bay-wall`);
        for (const win of baySpec.windows) rectMesh(glassMaterial, win, `${pseudo.id}-glass`);
      }
      const penthouseSpec = getPenthouseSpec(pseudo);
      if (penthouseSpec) {
        for (const rect of penthouseSpec.walls) rectMesh(interiorWallMat, rect, `${pseudo.id}-penthouse-wall`);
        for (const win of penthouseSpec.windows) rectMesh(glassMaterial, win, `${pseudo.id}-glass`);
      }
      for (const spec of getWindowSpecs(pseudo)) {
        if (!spec.balconyDoor) rectMesh(glassMaterial, spec, `${pseudo.id}-glass`);
      }
      addBuildingInterior(buildingKit, interiorGroup, pseudo, detailMaterials, { entranceSteps: false });
      const pseudoMatrix = localMatrix([
        pseudo.position.x - origin.x,
        pseudo.position.y - origin.y,
        pseudo.position.z - origin.z,
      ], new THREE.Euler(0, pseudo.rotation || 0, 0));
      mergeKitGroup(interiorGroup, building, pseudoMatrix);
      // Warm lights at the main room lamp and in the entry zone in front
      // of the partition, so the partition face the player meets first is
      // not left dark. Specs come from the shared helper (same positions
      // and intensities the village field and interaction targeting use).
      const lampSpecs = getGtaRoomLampSpecs(pseudo);
      const entryRot = pseudo.rotation || 0;
      const lampSin = Math.sin(entryRot);
      const lampCos = Math.cos(entryRot);
      const roomLights = lampSpecs.map((spec, index) => {
        const light = new THREE.PointLight(0xffc98a, spec.intensity, spec.distance, spec.decay);
        const [lx, ly, lz] = spec.position;
        light.position.set(
          pseudo.position.x - origin.x + lx * lampCos + lz * lampSin,
          pseudo.position.y - origin.y + ly,
          pseudo.position.z - origin.z - lx * lampSin + lz * lampCos,
        );
        light.visible = false;
        registerLampLight(lampKeyFor(building, index), light);
        return light;
      });
      interiorLights?.set(building.id, roomLights);
    } else if (embeddedLights) {
      // Walk-in buildings (courtyard, lighthouse, observatory): real warm
      // point lights at their fixtures, stored group-local (origin-relative)
      // and gated by player distance in the field update.
      const embeddedSpecs = getEmbeddedInteriorLightSpecs(building);
      if (embeddedSpecs.length) {
        const rot = building.rotation || 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const bx = building.position.x - origin.x;
        const by = building.position.y - origin.y;
        const bz = building.position.z - origin.z;
        const lights = embeddedSpecs.map((spec, index) => {
          const [lx, ly, lz] = spec.position;
          const light = new THREE.PointLight(spec.color ?? 0xffc98a, spec.intensity, spec.distance, spec.decay);
          light.position.set(bx + lx * cos + lz * sin, by + ly, bz - lx * sin + lz * cos);
          light.visible = false;
          registerLampLight(lampKeyFor(building, index), light);
          return light;
        });
        embeddedLights.set(building.id, {
          lights,
          keys: embeddedSpecs.map((_, index) => lampKeyFor(building, index)),
          x: bx, z: bz,
        });
      }
    }
  }
}

function createSettlementGroup(blueprint, heightSampler, materials, buildingKit, interiorLights = new Map(), embeddedLights = new Map()) {
  // Keep Float32 vertex data local to the island. World coordinates can be tens
  // of millions of metres, where float32 would otherwise collapse road segments
  // and distort building footprints before the GPU ever sees them.
  const origin = {
    x: blueprint.center.x,
    y: Number.isFinite(blueprint.topY) ? blueprint.topY : 0,
    z: blueprint.center.z,
  };
  const buckets = new Map();
  const bucket = (material, detail = 'base') => {
    const key = `${material.uuid}:${detail}`;
    if (!buckets.has(key)) buckets.set(key, { material, detail, geometries: [], assetParts: new Set() });
    return buckets.get(key);
  };
  const named = {
    villageWall: bucket(materials.villageWall),
    cityWall: bucket(materials.cityWall),
    villageWalls: (materials.wallVariants?.plaster || [materials.villageWall]).map((material) => bucket(material)),
    cityWalls: (materials.wallVariants?.masonry || [materials.cityWall]).map((material) => bucket(material)),
    villageRoof: bucket(materials.villageRoof),
    cityRoof: bucket(materials.cityRoof),
    dome: bucket(materials.dome),
    foundation: bucket(materials.foundation),
    road: bucket(materials.road),
    plaza: bucket(materials.plaza),
    door: bucket(materials.door),
    window: bucket(materials.window, 'high'),
    stone: bucket(materials.stone),
    water: bucket(materials.water),
  };
  const city = blueprint.settlementType === 'city';
  const buildingVariants = new Set();
  for (const building of blueprint.buildings) {
    addBuilding(named, building, heightSampler, city, origin, materials, buildingKit, buckets, interiorLights, embeddedLights);
    buildingVariants.add(building.variant || 'house');
  }
  // Same junction treatment as the spawn field: overshoot ends
  // bury under crossing surfaces, pads skin the meeting cores.
  const junctions = findRoadJunctions(blueprint.roads, blueprint.plazas || []);
  blueprint.roads.forEach((road, roadIndex) => {
    const path = extendRoadPath(
      roadPath(road),
      junctions.endExtensions.get(`${roadIndex}:start`) || 0,
      junctions.endExtensions.get(`${roadIndex}:end`) || 0,
    );
    addGeometry(named.road, createRoadGeometry(road, heightSampler, origin, path));
  });
  for (const pad of junctions.pads) {
    addGeometry(pad.kind === 'plaza' ? named.plaza : named.road, createJunctionPadGeometry(pad, heightSampler, origin));
  }
  for (const plaza of blueprint.plazas || []) addGeometry(named.plaza, createPlazaGeometry(plaza, heightSampler, origin));

  const group = new THREE.Group();
  group.name = blueprint.id;
  group.position.set(origin.x, origin.y, origin.z);
  group.userData = {
    settlementId: blueprint.id,
    islandId: blueprint.islandId,
    settlementType: blueprint.settlementType,
    capacity: blueprint.capacity,
    buildingCount: blueprint.buildings.length,
    buildingVariants: [...buildingVariants].sort(),
  };
  group.userData.gtaLights = interiorLights;
  for (const lights of interiorLights.values()) {
    for (const light of Array.isArray(lights) ? lights : [lights]) group.add(light);
  }
  group.userData.embeddedLights = embeddedLights;
  for (const entry of embeddedLights.values()) {
    for (const light of entry.lights) group.add(light);
  }
  for (const { material, detail, interior = false, geometries, assetParts, buildingIds } of buckets.values()) {
    if (!geometries.length) continue;
    const merged = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
    if (!merged) {
      for (const geometry of geometries) geometry.dispose();
      continue;
    }
    if (geometries.length > 1) for (const geometry of geometries) geometry.dispose();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `${blueprint.id}-${detail}`;
    mesh.userData.kitDetail = detail;
    mesh.userData.settlementPart = true;
    mesh.userData.interior = interior;
    if (interior) mesh.userData.buildingIds = [...buildingIds];
    mesh.userData.assetParts = [...assetParts];
    if (assetParts.size === 1) mesh.userData.assetPart = [...assetParts][0];
    const ground = material === materials.road || material === materials.plaza || material === materials.water;
    mesh.receiveShadow = true;
    mesh.castShadow = !ground && !interior;
    group.add(mesh);
  }
  return group;
}

function disposeGroup(group) {
  group.traverse((object) => {
    if (object.isMesh && !object.userData.sharedGeometry) object.geometry?.dispose();
  });
  group.removeFromParent();
}

// Villager figures share module-level geometries across every streamed
// chunk (marked sharedGeometry so chunk disposal never frees them);
// robe materials live on the field palette and dispose with it.
let sharedVillagerGeometries = null;
function getVillagerGeometries() {
  if (!sharedVillagerGeometries) {
    const arm = new THREE.CylinderGeometry(0.045, 0.055, 0.55, 7);
    arm.translate(0, -0.26, 0);
    sharedVillagerGeometries = {
      body: new THREE.CylinderGeometry(0.19, 0.31, 1.18, 9),
      head: new THREE.SphereGeometry(0.16, 10, 8),
      wrap: new THREE.CylinderGeometry(0.17, 0.18, 0.12, 9),
      arm,
      basket: new THREE.BoxGeometry(0.36, 0.3, 0.3),
    };
  }
  return sharedVillagerGeometries;
}

function buildVillagerFigure(materials, index) {
  const geos = getVillagerGeometries();
  const robe = materials.villagerRobe[index % materials.villagerRobe.length];
  const group = new THREE.Group();
  group.name = `villager-${index}`;
  const part = (geometry, material, position) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.userData.sharedGeometry = true;
    group.add(mesh);
    return mesh;
  };
  part(geos.body, robe, [0, 0.62, 0]);
  part(geos.head, materials.villagerSkin, [0, 1.42, 0]);
  const wrap = part(geos.wrap, robe, [0, 1.55, 0]);
  wrap.rotation.z = 0.12;
  wrap.castShadow = false;
  const arms = [-1, 1].map((side) => part(geos.arm, robe, [side * 0.27, 1.18, 0]));
  if (index % 3 === 0) part(geos.basket, materials.villagerDark, [0.4, 0.92, 0]);
  return { group, arms };
}

/**
 * Streams detailed village/city meshes near the player. Registry descriptors
 * remain the complete inhabited roster; items contains loaded meshes only.
 */
export class InhabitedSettlementField {
  constructor(scene, worldSeed, {
    registry,
    catalog = registry?.catalog,
    renderRadius = DEFAULT_RENDER_RADIUS,
    position = { x: 0, y: 18, z: 60 },
    maxLoaded = 4,
    assetLibrary = null,
    textureOverrides = {},
    cloneTextureOverrides = false,
    textureLibrary = null,
  } = {}) {
    if (!registry?.nearby || !catalog?.get || !catalog?.heightAt) {
      throw new TypeError('InhabitedSettlementField needs a registry and IslandCatalog');
    }
    this.scene = scene;
    this.worldSeed = String(worldSeed ?? registry.worldSeed ?? 'SEA-2026');
    this.registry = registry;
    this.catalog = catalog;
    this.renderRadius = normalizeRenderRadius(renderRadius);
    this.maxLoaded = Math.max(1, Math.min(8, Math.floor(maxLoaded) || 4));
    this.assetLibrary = assetLibrary;
    this.textureOverrides = textureOverrides || {};
    this.cloneTextureOverrides = cloneTextureOverrides;
    this.sharedTextureLibrary = textureLibrary;
    this.highQuality = true;
    this.viewPosition = null;
    this.group = new THREE.Group();
    this.group.name = 'inhabited-settlements';
    this.scene.add(this.group);
    this.items = new Map();
    this.revision = 0;
    this.greetingQueue = [];
    // Usually the caller passes one library shared with the spawn village
    // (generating the procedural canvas textures twice at boot is costly).
    // Without one, create the procedural library here; if an optional image
    // fails to load, streamed islands retain the same textured fallback.
    this.textureLibrary = textureLibrary ?? createBuildingTextureLibrary(128, this.textureOverrides, {
      cloneOverrides: this.cloneTextureOverrides,
    });
    this.materials = makeMaterials(this.textureLibrary, this.textureOverrides);
    this.materials.villagerRobe = [0x7a5c42, 0x5d6b5a, 0x6b4a5a, 0x54606e]
      .map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.95 }));
    this.materials.villagerSkin = new THREE.MeshStandardMaterial({ color: 0xc79b78, roughness: 0.85 });
    this.materials.villagerDark = new THREE.MeshStandardMaterial({ color: 0x3d2f24, roughness: 0.9 });
    this.lastPosition = null;
    this.disposed = false;
    if (position) this.update(0, position, { instant: true });
  }

  get loadedCount() {
    return this.items.size;
  }

  get stats() {
    let buildings = 0;
    let roads = 0;
    let villages = 0;
    let cities = 0;
    for (const item of this.items.values()) {
      buildings += item.blueprint.buildings.length;
      roads += item.blueprint.roads.length;
      if (item.descriptor.settlementType === 'city') cities += 1;
      else villages += 1;
    }
    let villagers = 0;
    for (const item of this.items.values()) villagers += item.villagers?.figures?.length || 0;
    return { loaded: this.items.size, villages, cities, buildings, roads, villagers, total: this.registry.size };
  }

  setRenderRadius(radius) {
    this.renderRadius = normalizeRenderRadius(radius);
    if (this.lastPosition) this.update(0, this.lastPosition, { instant: true });
  }

  setMaxLoaded(value) {
    this.maxLoaded = Math.max(1, Math.min(8, Math.floor(value) || this.maxLoaded));
    if (this.lastPosition) this.update(0, this.lastPosition, { instant: true });
  }

  _loadDescriptor(descriptor) {
    if (this.disposed || this.items.has(descriptor.id)) return this.items.get(descriptor.id) ?? null;
    const island = this.catalog.get(descriptor.islandId);
    if (!island) return null;
    this.catalog.resolve(island);
    const blueprint = createIslandSettlementBlueprint(this.worldSeed, descriptor, this.catalog);
    const heightSampler = (x, z) => this.catalog.heightAt(x, z);
    // Variant parts are merged into the settlement's local batches. Dispose
    // the temporary kit afterwards so streaming across many islands cannot
    // grow an unbounded cache of unique box/cylinder geometries.
    const buildingKit = new BuildingPartKit(this.assetLibrary);
    let group;
    try {
      group = createSettlementGroup(blueprint, heightSampler, this.materials, buildingKit);
    } finally {
      buildingKit.dispose();
    }
    updateBuildingDetailVisibility(
      group,
      blueprint.buildings,
      this.viewPosition,
      this.highQuality,
    );
    const item = {
      descriptor,
      blueprint,
      group,
      heightSampler,
      roadPaths: blueprint.roads.map((road) => roadPath(road)),
    };
    const graph = buildRoadGraph(item.roadPaths);
    const walkerCount = Math.min(4, Math.max(2, Math.round(blueprint.buildings.length / 10)));
    const walkers = createWalkers(graph, walkerCount, `${this.worldSeed}:${descriptor.id}`);
    item.villagers = {
      graph,
      lastTime: null,
      figures: walkers.map((walker, index) => {
        const figure = buildVillagerFigure(this.materials, index);
        group.add(figure.group);
        return { walker, group: figure.group, arms: figure.arms };
      }),
    };
    const smokeEmitters = chimneyEmitters(blueprint.buildings, group.position);
    item.smoke = smokeEmitters.length
      ? new ChimneySmoke(group, smokeEmitters, { seed: `${this.worldSeed}:${descriptor.id}:smoke` })
      : null;
    this._buildLampGlows(item);
    this.group.add(group);
    this.items.set(descriptor.id, item);
    this.revision += 1;
    return item;
  }

  _ensureGlowMaterial() {
    if (this._glowMaterial) return this._glowMaterial;
    this._glowTexture = createRadialGlowTexture(128);
    this._glowMaterial = registerGlowMaterial(new THREE.SpriteMaterial({
      map: this._glowTexture,
      color: 0xffb45c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    return this._glowMaterial;
  }

  // Additive halo sprites at embedded lamp positions; opacity is
  // driven centrally by updateBuildingGlow (night factor).
  _buildLampGlows(item) {
    const entries = item.group?.userData.embeddedLights;
    if (!entries?.size) return;
    const material = this._ensureGlowMaterial();
    for (const entry of entries.values()) {
      entry.sprites = (entry.lights || []).map((light) => {
        const sprite = new THREE.Sprite(material);
        sprite.position.copy(light.position);
        sprite.scale.set(2.4, 2.4, 1);
        sprite.visible = false;
        (light.parent || item.group).add(sprite);
        return sprite;
      });
    }
  }

  _flickerEmbeddedLights(time) {
    const t = Number.isFinite(time) ? time : 0;
    for (const item of this.items.values()) {
      const entries = item.group?.userData.embeddedLights;
      if (!entries) continue;
      for (const entry of entries.values()) {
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
  }

  _unloadDescriptor(id) {
    const item = this.items.get(id);
    if (!item) return;
    item.smoke?.dispose();
    item.smoke = null;
    disposeGroup(item.group);
    this.items.delete(id);
    this.revision += 1;
  }

  update(time = 0, position = null, { instant = false } = {}) {
    if (this.disposed) return;
    if (time && typeof time === 'object' && position === null) {
      position = time;
      time = 0;
    }
    if (position) {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
      this.lastPosition = clampToWorld(position.x, position.z);
    } else if (this.lastPosition) {
      position = this.lastPosition;
    } else {
      position = { x: 0, z: 60 };
      this.lastPosition = position;
    }
    const desired = this.registry.nearby(position, this.renderRadius).slice(0, this.maxLoaded);
    const desiredIds = new Set(desired.map((descriptor) => descriptor.id));
    for (const id of [...this.items.keys()]) if (!desiredIds.has(id)) this._unloadDescriptor(id);
    const budget = instant ? desired.length : 1;
    let loaded = 0;
    for (const descriptor of desired) {
      if (loaded >= budget) break;
      if (this.items.has(descriptor.id)) continue;
      if (this._loadDescriptor(descriptor)) loaded += 1;
    }
    this._updateEmbeddedLights(position);
    this._flickerEmbeddedLights(time);
    this._updateVillagers(time, position);
  }

  _updateVillagers(time, position) {
    const now = Number.isFinite(time) ? time : 0;
    const playerX = position?.x;
    const playerZ = position?.z;
    const hasPlayer = Number.isFinite(playerX) && Number.isFinite(playerZ);
    for (const item of this.items.values()) {
      const state = item.villagers;
      if (!state?.figures?.length) continue;
      const dt = state.lastTime === null
        ? 0
        : Math.max(0, Math.min(0.1, now - state.lastTime));
      state.lastTime = now;
      const origin = item.group.position;
      for (const figure of state.figures) {
        const { walker, group, arms } = figure;
        if (walker.greetCooldown > 0) walker.greetCooldown -= dt;
        let greeting = false;
        if (walker.greetTimer > 0) {
          walker.greetTimer -= dt;
          greeting = true;
        } else {
          advanceWalker(walker, state.graph, dt);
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
        const moving = walker.pause <= 0 && !greeting;
        const bob = moving ? Math.abs(Math.sin(walker.phase)) * 0.045 : 0;
        group.position.set(
          walker.x - origin.x,
          item.heightSampler(walker.x, walker.z) - origin.y + 0.2 + bob,
          walker.z - origin.z,
        );
        group.rotation.y = greeting && hasPlayer
          ? Math.atan2(playerX - walker.x, playerZ - walker.z)
          : walker.heading;
        const swing = moving ? Math.sin(walker.phase) * 0.45 : 0;
        arms[0].rotation.x = swing;
        arms[1].rotation.x = -swing;
        arms[1].rotation.z = greeting ? -2.0 + Math.sin(now * 9 + walker.phase) * 0.35 : 0;
      }
      if (item.smoke) {
        const center = item.blueprint.center;
        const wind = sampleWind(center.x, (origin.y || 0) + 12, center.z, now, `${this.worldSeed}:wind`);
        item.smoke.update(dt, wind);
      }
    }
  }

  _updateEmbeddedLights(position) {
    // Lamp visibility is purely positional; recompute only after the
    // viewer has moved a few metres instead of every frame.
    const gate = this._embeddedLightGate;
    if (gate && Math.hypot(position.x - gate.x, position.z - gate.z) < 3) return;
    this._embeddedLightGate = { x: position.x, z: position.z };
    const radius2 = EMBEDDED_INTERIOR_LIGHT_RADIUS * EMBEDDED_INTERIOR_LIGHT_RADIUS;
    for (const item of this.items.values()) {
      const entries = item.group?.userData.embeddedLights;
      if (!entries) continue;
      const gx = item.group.position.x;
      const gz = item.group.position.z;
      for (const entry of entries.values()) {
        const dx = gx + entry.x - position.x;
        const dz = gz + entry.z - position.z;
        const lit = dx * dx + dz * dz < radius2;
        entry.lights.forEach((light, index) => {
          const visible = lit && lampVisibleFactor(entry.keys?.[index]) === 1;
          if (light.visible !== visible) light.visible = visible;
          const sprite = entry.sprites?.[index];
          if (sprite && sprite.visible !== visible) sprite.visible = visible;
        });
      }
    }
  }

  nearestSettlement(position, radius = 120) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return null;
    const reach = Number.isFinite(radius) ? Math.max(0, radius) : Infinity;
    let nearest = null;
    let nearestDistance = reach;
    for (const item of this.items.values()) {
      const center = item.blueprint.center;
      const distance = Math.hypot(center.x - position.x, center.z - position.z);
      if (distance <= nearestDistance) {
        nearest = item;
        nearestDistance = distance;
      }
    }
    return nearest ? { ...nearest, distance: nearestDistance } : null;
  }

  setInteriorLit(buildingId, lit) {
    for (const item of this.items.values()) {
      const lights = item.group?.userData.gtaLights?.get(buildingId);
      if (lights) {
        (Array.isArray(lights) ? lights : [lights]).forEach((light, index) => {
          light.visible = Boolean(lit) && lampVisibleFactor(`${buildingId}#lamp${index}`) === 1;
        });
        return;
      }
    }
  }

  isBlocked(x, z, y = 0) {
    for (const item of this.items.values()) {
      for (const building of item.blueprint.buildings) {
        if (isBuildingBlocked(building, x, z, y)) return true;
      }
    }
    return false;
  }

  floorAt(x, z, eyeY = null) {
    let floor = -Infinity;
    for (const item of this.items.values()) {
      for (const building of item.blueprint.buildings) {
        const candidate = getBuildingFloor(building, x, z, eyeY);
        if (candidate !== null) floor = Math.max(floor, candidate);
      }
    }
    return floor;
  }

  isRoad(x, z, margin = 0) {
    for (const item of this.items.values()) {
      const plazas = item.blueprint.plazas || [];
      if (plazas.some((plaza) => Math.hypot(x - plaza.x, z - plaza.z) <= plaza.radius + margin)) return true;
      for (let index = 0; index < item.blueprint.roads.length; index += 1) {
        const road = item.blueprint.roads[index];
        const nearest = nearestPointOnPath(item.roadPaths[index], x, z);
        const radius = (road.width || 1) / 2 + margin;
        if (nearest !== null && nearest.distance <= radius) return true;
      }
    }
    return false;
  }

  isEnvironmentBlocked(x, z, y = 0) {
    for (const item of this.items.values()) {
      if (item.blueprint.buildings.some((building) => buildingContains(building, x, z, 0.10))) return true;
    }
    return this.isRoad(x, z, 0.35);
  }

  setViewPosition(position) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    this.viewPosition = { x: position.x, z: position.z };
    for (const item of this.items.values()) {
      updateBuildingDetailVisibility(
        item.group,
        item.blueprint.buildings,
        this.viewPosition,
        this.highQuality,
      );
    }
  }

  setQuality(highQuality) {
    this.highQuality = Boolean(highQuality);
    for (const item of this.items.values()) {
      updateBuildingDetailVisibility(
        item.group,
        item.blueprint.buildings,
        this.viewPosition,
        this.highQuality,
      );
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._glowMaterial) {
      unregisterGlowMaterial(this._glowMaterial);
      this._glowMaterial.dispose();
      this._glowMaterial = null;
    }
    this._glowTexture?.dispose();
    this._glowTexture = null;
    for (const id of [...this.items.keys()]) this._unloadDescriptor(id);
    this.items.clear();
    this.scene.remove(this.group);
    const materials = new Set();
    const collectMaterials = (value) => {
      if (value?.isMaterial) materials.add(value);
      else if (Array.isArray(value)) value.forEach(collectMaterials);
      else if (value && typeof value === 'object') Object.values(value).forEach(collectMaterials);
    };
    collectMaterials(this.materials);
    for (const material of materials) material.dispose();
    if (!this.sharedTextureLibrary) disposeBuildingTextureLibrary(this.textureLibrary);
    this.textureLibrary = null;
    this.lastPosition = null;
  }
}
