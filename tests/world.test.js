import test from 'node:test';
import assert from 'node:assert/strict';
import { hash32, hashUnit, seededRandom } from '../src/world/random.js';
import {
  CHUNK_SIZE,
  CHUNK_SEGMENTS,
  EARTH_SURFACE_AREA_KM2,
  MAX_DEPTH_METERS,
  MAX_ELEVATION_METERS,
  WORLD_AREA_KM2,
  WORLD_AREA_M2,
  WORLD_AREA_SCALE,
  WORLD_BOUNDS,
  WORLD_SIDE_METERS,
  chunkIntersectsWorld,
  chunkKey,
  clampToWorld,
  createTerrainChunk,
  disposeTerrainChunk,
  getChunkSeed,
  getExtremeFeatures,
  isInsideWorld,
  mapHeightToWorld,
  sampleHeight,
  sampleTerrain,
  worldToChunk,
} from '../src/world/terrain.js';
import * as THREE from 'three';
import { World, layerForHeight } from '../src/world/World.js';

test('hashes and seeded random are reproducible', () => {
  assert.equal(hash32('SEA-2026', 4, -9), hash32('SEA-2026', 4, -9));
  assert.notEqual(hash32('SEA-2026', 4, -9), hash32('SEA-2027', 4, -9));
  assert.equal(hashUnit('sky', 2, 3), hashUnit('sky', 2, 3));
  const first = seededRandom('same-seed');
  const second = seededRandom('same-seed');
  assert.deepEqual([first(), first(), first()], [second(), second(), second()]);
});

test('chunk coordinates include negative positions correctly', () => {
  assert.equal(chunkKey(-2, 7), '-2,7');
  assert.deepEqual(worldToChunk({ x: -1, z: CHUNK_SIZE + 1 }), { x: -1, z: 1 });
  assert.notEqual(getChunkSeed('seed', 0, 0), getChunkSeed('seed', 1, 0));
});

test('finite world area is ten times the reference Earth surface area', () => {
  assert.equal(EARTH_SURFACE_AREA_KM2, 510072000);
  assert.equal(WORLD_AREA_SCALE, 10);
  assert.equal(WORLD_AREA_KM2, EARTH_SURFACE_AREA_KM2 * WORLD_AREA_SCALE);
  assert.equal(WORLD_AREA_M2, WORLD_AREA_KM2 * 1000000);
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ;
  assert.ok(Math.abs(width * depth - WORLD_AREA_M2) / WORLD_AREA_M2 < 1e-12);
  assert.ok(Number.isFinite(WORLD_SIDE_METERS));
  assert.equal(isInsideWorld(0, 0), true);
  assert.equal(isInsideWorld(WORLD_BOUNDS.maxX + 1, 0), false);
  assert.deepEqual(
    clampToWorld(WORLD_BOUNDS.maxX + 100, WORLD_BOUNDS.minZ - 100),
    { x: WORLD_BOUNDS.maxX, z: WORLD_BOUNDS.minZ },
  );
});

test('streaming chunks are restricted to the finite world bounds', () => {
  const edge = worldToChunk({ x: WORLD_BOUNDS.maxX - 1, z: 0 });
  assert.equal(chunkIntersectsWorld(edge.x, edge.z), true);
  assert.equal(chunkIntersectsWorld(edge.x + 1, edge.z), false);
  const outside = worldToChunk({ x: WORLD_BOUNDS.maxX + CHUNK_SIZE * 2, z: 0 });
  assert.equal(chunkIntersectsWorld(outside.x, outside.z), false);
});

test('terrain height is deterministic, finite, and spans sea and land', () => {
  const heights = [];
  for (let x = -500; x <= 500; x += 50) {
    for (let z = -500; z <= 500; z += 50) {
      const height = sampleHeight(x, z, 'SEA-2026');
      assert.ok(Number.isFinite(height));
      assert.equal(height, sampleHeight(x, z, 'SEA-2026'));
      heights.push(height);
    }
  }
  assert.ok(Math.min(...heights) < 0, 'ocean floor should exist');
  assert.ok(Math.max(...heights) > 0, 'islands should exist');
});

test('terrain vertical scale reaches the limits without flat limit shelves', () => {
  assert.equal(MAX_DEPTH_METERS, 100000);
  assert.equal(MAX_ELEVATION_METERS, 200000);
  const deepestMapped = mapHeightToWorld(-35.5);
  const highestMapped = mapHeightToWorld(36.5);
  assert.ok(deepestMapped >= -MAX_DEPTH_METERS && deepestMapped < -99000);
  assert.ok(highestMapped <= MAX_ELEVATION_METERS && highestMapped > 199000);
  assert.notEqual(mapHeightToWorld(-29), deepestMapped, 'deep water must retain variation');
  assert.notEqual(mapHeightToWorld(29), highestMapped, 'high land must retain variation');
  assert.equal(mapHeightToWorld(13), 13, 'the spawn band must remain unchanged');
  assert.equal(mapHeightToWorld(5.6328888888889), 5.6328888888889);
  assert.equal(sampleHeight(0, 60, 'SEA-2026'), 5.6328888888889);
  for (const seed of ['SEA-2026', 'other-seed', 'abc', '123']) {
    const [abyss, peak] = getExtremeFeatures(seed);
    assert.ok(abyss.height >= -MAX_DEPTH_METERS && abyss.height < -99000);
    assert.ok(peak.height <= MAX_ELEVATION_METERS && peak.height > 199000);
    assert.equal(sampleHeight(abyss.x, abyss.z, seed), abyss.height);
    assert.equal(sampleHeight(peak.x, peak.z, seed), peak.height);
  }
});

test('broad lowlands retain local relief across world seeds', () => {
  for (const seed of ['SEA-2026', 'other-seed', 'abc', '123']) {
    let ordinarySamples = 0;
    let variedSamples = 0;
    for (let x = -30000; x <= 30000; x += 2000) {
      for (let z = -30000; z <= 30000; z += 2000) {
        const height = sampleHeight(x, z, seed);
        if (Math.abs(height) >= 17) continue;
        ordinarySamples += 1;
        const neighbours = [
          sampleHeight(x + 100, z, seed),
          sampleHeight(x - 100, z, seed),
          sampleHeight(x, z + 100, seed),
          sampleHeight(x, z - 100, seed),
        ];
        if (Math.max(...neighbours.map((value) => Math.abs(value - height))) > 1) {
          variedSamples += 1;
        }
      }
    }
    assert.ok(ordinarySamples > 0);
    assert.ok(
      variedSamples / ordinarySamples > 0.75,
      `${seed} lowlands should vary instead of forming broad flat shelves`,
    );
  }
});

test('terrain relief remains finite and does not clamp into limit plateaus', () => {
  const heights = [];
  for (let x = -30000; x <= 30000; x += 1000) {
    for (let z = -30000; z <= 30000; z += 1000) {
      const height = sampleHeight(x, z, 'SEA-2026');
      assert.ok(Number.isFinite(height));
      assert.ok(height > -MAX_DEPTH_METERS && height < MAX_ELEVATION_METERS);
      heights.push(height);
    }
  }
  assert.ok(Math.min(...heights) < -99000);
  assert.ok(Math.max(...heights) > 199000);
  assert.equal(heights.filter((height) => height === -MAX_DEPTH_METERS || height === MAX_ELEVATION_METERS).length, 0);
});

test('terrain sampling exposes deterministic biome, moisture, and finite slope', () => {
  let biomeCount = 0;
  for (let x = -400; x <= 400; x += 80) {
    for (let z = -400; z <= 400; z += 80) {
      const terrain = sampleTerrain(x, z, 'SEA-2026');
      assert.equal(terrain.height, sampleHeight(x, z, 'SEA-2026'));
      assert.ok(Number.isFinite(terrain.slope));
      assert.ok(terrain.slope >= 0);
      assert.ok(terrain.moisture >= 0 && terrain.moisture <= 1);
      assert.ok(['abyss', 'ocean', 'shore', 'mountain', 'forest', 'dryland', 'grassland'].includes(terrain.biome));
      assert.deepEqual(terrain, sampleTerrain(x, z, 'SEA-2026'));
      biomeCount += 1;
    }
  }
  assert.equal(biomeCount, 121);
});

test('terrain queries expose depth, land/water state, gradients, and unit normals', () => {
  let underwater = false;
  let land = false;
  for (let x = -400; x <= 400; x += 100) {
    for (let z = -400; z <= 400; z += 100) {
      const terrain = sampleTerrain(x, z, 'SEA-2026');
      assert.equal(terrain.depth, Math.max(0, -terrain.height));
      assert.equal(terrain.isUnderwater, terrain.height < 0);
      assert.equal(terrain.isLand, terrain.height >= 0);
      assert.equal(terrain.isCoast, terrain.height >= 0 && terrain.height < 2.2);
      assert.ok(Number.isFinite(terrain.gradient.x));
      assert.ok(Number.isFinite(terrain.gradient.z));
      const normalLength = Math.hypot(terrain.normal.x, terrain.normal.y, terrain.normal.z);
      assert.ok(Math.abs(normalLength - 1) < 1e-9);
      underwater ||= terrain.isUnderwater;
      land ||= terrain.isLand;
    }
  }
  assert.equal(underwater, true);
  assert.equal(land, true);
  assert.equal(sampleTerrain(-500, 110, 'SEA-2026').isCoast, true);
});

test('terrain chunks reject invalid tessellation without allocating a mesh', () => {
  assert.throws(() => createTerrainChunk(0, 0, 'SEA-2026', 0), /positive integer/);
  assert.throws(() => createTerrainChunk(0, 0, 'SEA-2026', 2.5), /positive integer/);
});

test('a standalone terrain chunk disposes its owned detail textures', () => {
  const mesh = createTerrainChunk(0, 0, 'SEA-2026', 24);
  let disposed = 0;
  const textureCount = Object.keys(mesh.userData.textureSet).length;
  for (const texture of Object.values(mesh.userData.textureSet)) {
    texture.addEventListener('dispose', () => { disposed += 1; });
  }
  disposeTerrainChunk(mesh);
  assert.equal(disposed, textureCount);
});

test('adjacent terrain chunks agree on their shared boundary vertices', (context) => {
  const first = createTerrainChunk(-1, 0, 'SEA-2026', 4);
  const second = createTerrainChunk(0, 0, 'SEA-2026', 4);
  context.after(() => {
    disposeTerrainChunk(first);
    disposeTerrainChunk(second);
  });
  const firstPositions = first.geometry.getAttribute('position');
  const secondPositions = second.geometry.getAttribute('position');
  const row = 5;
  for (let z = 0; z < row; z += 1) {
    const right = z * row + row - 1;
    const left = z * row;
    assert.ok(Math.abs(firstPositions.getX(right) + first.position.x - (second.position.x + secondPositions.getX(left))) < 1e-9);
    assert.ok(Math.abs(firstPositions.getY(right) - secondPositions.getY(left)) < 1e-9);
    assert.ok(Math.abs(firstPositions.getZ(right) + first.position.z - (second.position.z + secondPositions.getZ(left))) < 1e-9);
    assert.deepEqual(
      [first.geometry.getAttribute('color').getX(right), first.geometry.getAttribute('color').getY(right), first.geometry.getAttribute('color').getZ(right)],
      [second.geometry.getAttribute('color').getX(left), second.geometry.getAttribute('color').getY(left), second.geometry.getAttribute('color').getZ(left)],
    );
    assert.equal(first.geometry.getAttribute('uv').getX(right), second.geometry.getAttribute('uv').getX(left));
    assert.equal(first.geometry.getAttribute('uv').getY(right), second.geometry.getAttribute('uv').getY(left));
  }
});

test('north/south chunk edges also preserve vertices and colors', (context) => {
  const back = createTerrainChunk(0, -1, 'SEA-2026', 7);
  const front = createTerrainChunk(0, 0, 'SEA-2026', 7);
  context.after(() => {
    disposeTerrainChunk(back);
    disposeTerrainChunk(front);
  });
  const backPositions = back.geometry.getAttribute('position');
  const frontPositions = front.geometry.getAttribute('position');
  const backColors = back.geometry.getAttribute('color');
  const frontColors = front.geometry.getAttribute('color');
  const row = 8;
  for (let x = 0; x < row; x += 1) {
    const backIndex = 7 * row + x;
    const frontIndex = x;
    assert.ok(Math.abs(backPositions.getX(backIndex) + back.position.x - (front.position.x + frontPositions.getX(frontIndex))) < 1e-9);
    assert.ok(Math.abs(backPositions.getY(backIndex) - frontPositions.getY(frontIndex)) < 1e-9);
    assert.ok(Math.abs(backPositions.getZ(backIndex) + back.position.z - (front.position.z + frontPositions.getZ(frontIndex))) < 1e-9);
    for (const component of ['X', 'Y', 'Z']) {
      assert.ok(Math.abs(backColors[`get${component}`](backIndex) - frontColors[`get${component}`](frontIndex)) < 1e-9);
    }
  }
});

test('terrain mesh has altitude-based snow and preserves sampled heights', (context) => {
  const mesh = createTerrainChunk(-4, -1, 'SEA-2026', 24);
  context.after(() => disposeTerrainChunk(mesh));
  const positions = mesh.geometry.getAttribute('position');
  const colors = mesh.geometry.getAttribute('color');
  assert.ok(mesh.geometry.getAttribute('uv'));
  assert.ok(mesh.material.map);
  assert.equal(mesh.material.map.image.width, 1024);
  assert.equal(mesh.material.bumpMap, null);
  const row = 25;
  let snowVertices = 0;
  let minimumLuminance = Infinity;
  let maximumLuminance = -Infinity;
  for (let index = 0; index < positions.count; index += 1) {
    const xIndex = index % row;
    const zIndex = Math.floor(index / row);
    const worldX = -4 * CHUNK_SIZE + (xIndex / 24) * CHUNK_SIZE;
    const worldZ = -1 * CHUNK_SIZE + (zIndex / 24) * CHUNK_SIZE;
    // Terrain positions use Three.js Float32 attributes; compare at that precision.
    assert.equal(positions.getY(index), Math.fround(sampleHeight(worldX, worldZ, 'SEA-2026')));
    const color = new THREE.Color(colors.getX(index), colors.getY(index), colors.getZ(index));
    const luminance = (color.r + color.g + color.b) / 3;
    minimumLuminance = Math.min(minimumLuminance, luminance);
    maximumLuminance = Math.max(maximumLuminance, luminance);
    if (positions.getY(index) > 20 && luminance > 0.55) snowVertices += 1;
  }
  assert.ok(snowVertices > 0, 'high peaks should include snow-colored vertices');
  assert.ok(maximumLuminance - minimumLuminance > 0.2, 'terrain should retain varied natural shading');
  assert.equal(mesh.userData.gridStep, CHUNK_SIZE / 24);
});

test('terrain quality changes rebuild chunks at the requested resolution', (context) => {
  const scene = new THREE.Scene();
  const world = new World(scene, 'SEA-2026', { renderRadius: 1, segments: CHUNK_SEGMENTS });
  context.after(() => world.dispose());
  world.update({ x: 0, y: 18, z: 60 }, { instant: true });
  assert.equal(world.loadedChunkCount, 9);
  for (const mesh of world.chunks.values()) {
    assert.equal(mesh.userData.segments, CHUNK_SEGMENTS);
    assert.equal(mesh.geometry.getAttribute('position').count, (CHUNK_SEGMENTS + 1) ** 2);
    assert.ok(mesh.material.bumpMap);
  }

  const previousMeshes = [...world.chunks.values()];
  let disposedGeometries = 0;
  for (const mesh of previousMeshes) {
    mesh.geometry.addEventListener('dispose', () => { disposedGeometries += 1; });
  }

  world.setTerrainSegments(24);
  assert.equal(disposedGeometries, previousMeshes.length);
  assert.equal(world.loadedChunkCount, 9);
  for (const mesh of world.chunks.values()) {
    assert.equal(mesh.userData.segments, 24);
    assert.equal(mesh.geometry.getAttribute('position').count, 25 * 25);
    assert.equal(mesh.material.bumpMap, null);
  }
  assert.throws(() => world.setTerrainSegments(0), /positive integer/);
  assert.equal(CHUNK_SEGMENTS, 48);
});

test('world precompile disposes only its temporary low mesh', (context) => {
  const scene = new THREE.Scene();
  const world = new World(scene, 'SEA-2026', { renderRadius: 1 });
  context.after(() => world.dispose());
  const high = world.getTerrainMaterial(true);
  const low = world.getTerrainMaterial(false);
  let highDisposed = 0;
  let lowDisposed = 0;
  high.addEventListener('dispose', () => { highDisposed += 1; });
  low.addEventListener('dispose', () => { lowDisposed += 1; });

  const camera = {};
  let renders = 0;
  let temporaryMesh = null;
  let geometryDisposed = 0;
  const renderer = {
    render(renderedScene, renderedCamera) {
      renders += 1;
      assert.equal(renderedCamera, camera);
      temporaryMesh = renderedScene.children.find((object) => object.isMesh && object.userData.segments === 24);
      assert.ok(temporaryMesh, 'precompile must render a temporary low-detail mesh');
      assert.equal(temporaryMesh.frustumCulled, false);
      temporaryMesh.geometry.addEventListener('dispose', () => { geometryDisposed += 1; });
    },
  };
  world.precompile(renderer, camera);
  assert.equal(renders, 1);
  assert.ok(temporaryMesh);
  assert.equal(temporaryMesh.parent, null);
  assert.equal(geometryDisposed, 1);
  assert.equal(highDisposed, 0);
  assert.equal(lowDisposed, 0, 'the cached low material must survive precompile cleanup');

  world.dispose();
  assert.equal(highDisposed, 1);
  assert.equal(lowDisposed, 1);
});

test('terrain quality windows share materials without disposing them with chunks', (context) => {
  const scene = new THREE.Scene();
  const world = new World(scene, 'SEA-2026', { renderRadius: 1, segments: CHUNK_SEGMENTS });
  context.after(() => world.dispose());
  world.update({ x: 0, y: 18, z: 60 }, { instant: true });
  const high = world.getTerrainMaterial(true);
  let highDisposed = 0;
  high.addEventListener('dispose', () => { highDisposed += 1; });
  assert.ok([...world.chunks.values()].every((mesh) => mesh.material === high));

  world.setTerrainSegments(24);
  const low = world.getTerrainMaterial(false);
  let lowDisposed = 0;
  low.addEventListener('dispose', () => { lowDisposed += 1; });
  assert.notEqual(low, high);
  assert.ok([...world.chunks.values()].every((mesh) => mesh.material === low));
  assert.equal(highDisposed, 0, 'unloading high chunks must not dispose the cached high material');

  world.setTerrainSegments(CHUNK_SEGMENTS);
  assert.ok([...world.chunks.values()].every((mesh) => mesh.material === high));
  assert.equal(highDisposed, 0, 'switching back must reuse the cached high material');
  assert.equal(lowDisposed, 0, 'unloading low chunks must not dispose the cached low material');

  world.dispose();
  assert.equal(highDisposed, 1, 'world disposal must release the high material once');
  assert.equal(lowDisposed, 1, 'world disposal must release the low material once');
  world.dispose();
  assert.equal(highDisposed, 1);
  assert.equal(lowDisposed, 1, 'world disposal must be idempotent');
});

test('world layers distinguish underwater, surface, and sky', () => {
  assert.equal(layerForHeight(-2), 'underwater');
  assert.equal(layerForHeight(2), 'surface');
  assert.equal(layerForHeight(50), 'sky');
});

test('streaming window loads nearby chunks and unloads distant ones', () => {
  const scene = new THREE.Scene();
  const world = new World(scene, 'stream-test', { renderRadius: 1 });
  world.update({ x: 0, y: 10, z: 0 }, { instant: true });
  assert.equal(world.loadedChunkCount, 9);

  world.update({ x: CHUNK_SIZE * 10, y: 10, z: 0 }, { instant: true });
  assert.equal(world.loadedChunkCount, 9);
  for (const mesh of world.chunks.values()) {
    assert.ok(Math.abs(mesh.userData.chunkX - 10) <= 2);
  }
  world.dispose();
  assert.equal(world.loadedChunkCount, 0);
});
