import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  EnvironmentField,
  createEnvironmentAssets,
  createEnvironmentChunk,
  disposeEnvironmentAssets,
  disposeEnvironmentChunk,
} from '../src/world/Environment.js';
import { CHUNK_SIZE, sampleTerrain } from '../src/world/terrain.js';

test('environment chunks are deterministic and place details on valid terrain', (context) => {
  const assets = createEnvironmentAssets();
  const first = createEnvironmentChunk(0, 0, 'SEA-2026', assets);
  const second = createEnvironmentChunk(0, 0, 'SEA-2026', assets);
  context.after(() => {
    disposeEnvironmentChunk(first);
    disposeEnvironmentChunk(second);
    disposeEnvironmentAssets(assets);
  });

  assert.deepEqual(first.userData.placements, second.userData.placements);
  assert.deepEqual(first.userData.counts, second.userData.counts);
  assert.deepEqual(
    first.children.map((child) => Array.from(child.instanceMatrix.array)),
    second.children.map((child) => Array.from(child.instanceMatrix.array)),
  );
  assert.ok(first.userData.counts.trees > 0);
  assert.ok(first.userData.counts.rocks > 0);
  assert.ok(first.userData.counts.reefs > 0);

  for (const placement of first.userData.placements) {
    const terrain = sampleTerrain(placement.x, placement.z, 'SEA-2026');
    assert.ok(Math.abs(placement.y - terrain.height) < 1e-9);
    assert.ok(Math.abs(terrain.height) <= 1000, 'metre-scale props stay in the playable altitude band');
    if (placement.kind === 'tree') {
      assert.ok(['forest', 'grassland', 'dryland', 'mountain'].includes(terrain.biome));
      assert.ok(terrain.height >= 2.2);
      assert.ok(['broadleaf', 'conifer', 'palm'].includes(placement.species));
    } else if (placement.kind === 'rock') {
      assert.ok(terrain.height >= 0);
    } else if (placement.kind === 'outcrop') {
      assert.ok(terrain.height >= 0);
      assert.ok(terrain.slope >= 0.24);
    } else if (placement.kind === 'reef') {
      assert.equal(terrain.isUnderwater, true);
      assert.ok(terrain.depth >= 1 && terrain.depth <= 18);
      assert.ok(['coral', 'kelp'].includes(placement.species));
    } else if (placement.kind === 'shrub' || placement.kind === 'grass') {
      assert.equal(terrain.isLand, true);
    }
  }
});

test('environment assets produce renderable instanced geometry with instance colors', (context) => {
  const assets = createEnvironmentAssets();
  const group = createEnvironmentChunk(0, 0, 'SEA-2026', assets);
  context.after(() => {
    disposeEnvironmentChunk(group);
    disposeEnvironmentAssets(assets);
  });

  assert.ok(group.children.length > 0);
  for (const mesh of group.children) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.ok(mesh.geometry.getAttribute('position').count > 0);
    assert.ok(mesh.geometry.getAttribute('color'));
    assert.ok(mesh.geometry.getAttribute('uv'));
    assert.ok(mesh.material.map);
    assert.ok(mesh.material.bumpMap);
    assert.equal(mesh.material.map.image.width, 512);
    assert.ok(mesh.instanceColor);
    assert.ok(mesh.boundingSphere);
    assert.ok(mesh.count > 0);
  }
});

test('environment generation honors blocked building positions', (context) => {
  const assets = createEnvironmentAssets();
  const group = createEnvironmentChunk(0, 0, 'SEA-2026', assets, () => true);
  context.after(() => {
    disposeEnvironmentChunk(group);
    disposeEnvironmentAssets(assets);
  });
  assert.equal(group.userData.placements.length, 0);
  assert.equal(group.children.length, 0);
});

test('environment details stream with the world and dispose shared assets', (context) => {
  const scene = new THREE.Scene();
  const field = new EnvironmentField(scene, 'SEA-2026', { renderRadius: 1 });
  let disposed = false;
  context.after(() => {
    if (!disposed) field.dispose();
  });

  field.update({ x: 0, y: 18, z: 60 }, { instant: true });
  assert.equal(field.loadedChunkCount, 9);
  assert.ok([...field.chunks.values()].some((group) => group.userData.placements.length > 0));
  assert.ok(field.stats.trees > 0);
  assert.ok(field.stats.reefs > 0);

  field.setRenderRadius(2);
  field.update({ x: 0, y: 18, z: 60 }, { instant: true });
  assert.equal(field.loadedChunkCount, 25);
  const meshNames = new Set();
  for (const group of field.chunks.values()) {
    for (const child of group.children) meshNames.add(child.name);
  }
  for (const name of ['broadleaf-trees', 'palm-trees', 'outcrops', 'coral-reefs', 'kelp-reefs']) {
    assert.ok(meshNames.has(name), `missing environmental mesh: ${name}`);
  }

  field.setRenderRadius(1);
  field.update({ x: CHUNK_SIZE * 10, y: 18, z: 60 }, { instant: true });
  assert.equal(field.loadedChunkCount, 9);
  for (const group of field.chunks.values()) {
    assert.ok(Math.abs(group.userData.chunkX - 10) <= 1);
    assert.ok(Math.abs(group.userData.chunkZ) <= 1);
  }

  field.dispose();
  disposed = true;
  assert.equal(field.loadedChunkCount, 0);
  assert.equal(field.group.parent, null);
});

test('disposing a chunk does not dispose shared assets', () => {
  const assets = createEnvironmentAssets();
  const group = createEnvironmentChunk(0, 0, 'SEA-2026', assets);
  let geometryDisposals = 0;
  let materialDisposals = 0;
  let textureDisposals = 0;
  for (const geometry of Object.values(assets.geometries)) {
    geometry.addEventListener('dispose', () => { geometryDisposals += 1; });
  }
  for (const material of Object.values(assets.materials)) {
    material.addEventListener('dispose', () => { materialDisposals += 1; });
  }
  for (const set of Object.values(assets.textures)) {
    for (const texture of Object.values(set)) {
      texture.addEventListener('dispose', () => { textureDisposals += 1; });
    }
  }

  disposeEnvironmentChunk(group);
  assert.equal(geometryDisposals, 0);
  assert.equal(materialDisposals, 0);
  assert.equal(textureDisposals, 0);
  disposeEnvironmentAssets(assets);
  assert.equal(geometryDisposals, Object.keys(assets.geometries).length);
  assert.equal(materialDisposals, Object.keys(assets.materials).length);
  assert.equal(textureDisposals, 6);
});

test('a chunk created without shared assets disposes its owned assets', () => {
  const group = createEnvironmentChunk(0, 0, 'SEA-2026');
  const geometry = group.children[0].geometry;
  const material = group.children[0].material;
  let geometryDisposed = false;
  let materialDisposed = false;
  geometry.addEventListener('dispose', () => { geometryDisposed = true; });
  material.addEventListener('dispose', () => { materialDisposed = true; });
  disposeEnvironmentChunk(group);
  assert.equal(geometryDisposed, true);
  assert.equal(materialDisposed, true);
});
