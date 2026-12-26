import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  UnderwaterField,
  createUnderwaterAssets,
  createUnderwaterChunk,
  disposeUnderwaterChunk,
} from '../src/world/UnderwaterField.js';
import { disposeEnvironmentAssets } from '../src/world/Environment.js';
import { sampleTerrain, sampleUnderwaterRelief } from '../src/world/terrain.js';

test('underwater chunks are deterministic and place benthic props on the seabed', (context) => {
  const assets = createUnderwaterAssets();
  const first = createUnderwaterChunk(0, -3, 'SEA-2026', assets);
  const second = createUnderwaterChunk(0, -3, 'SEA-2026', assets);
  context.after(() => {
    disposeUnderwaterChunk(first);
    disposeUnderwaterChunk(second);
    disposeEnvironmentAssets(assets);
  });

  assert.deepEqual(first.userData.placements, second.userData.placements);
  assert.deepEqual(first.userData.counts, second.userData.counts);
  assert.ok(first.userData.counts.rocks > 0);
  assert.ok(first.userData.counts.kelp > 0);
  assert.ok(first.userData.counts.fish > 0);
  assert.ok(first.userData.counts.caves > 0);

  for (const placement of first.userData.placements) {
    const terrain = sampleTerrain(placement.x, placement.z, 'SEA-2026');
    assert.equal(terrain.isUnderwater, true);
    if (placement.kind === 'fish') {
      assert.ok(placement.y < 0);
      assert.ok(placement.y > terrain.height);
    } else {
      assert.ok(Math.abs(placement.y - terrain.height) < 1e-9);
    }
  }
  const cave = first.children.find((child) => child.name === 'underwater-cave');
  assert.ok(cave);
  assert.ok(cave.children.some((child) => child.name === 'cave-entrance-arch'));
  assert.ok(cave.children.some((child) => child.name === 'cave-dark-interior'));
});

test('underwater relief is deterministic and leaves land unchanged', () => {
  const landHeight = 5.6328888888889;
  assert.equal(sampleUnderwaterRelief(0, 60, 'SEA-2026', landHeight, 0), 0);
  const first = sampleUnderwaterRelief(200, -1100, 'SEA-2026', -30, 0);
  const second = sampleUnderwaterRelief(200, -1100, 'SEA-2026', -30, 0);
  assert.equal(first, second);
  assert.notEqual(first, 0);
  const terrain = sampleTerrain(200, -1100, 'SEA-2026');
  assert.ok(terrain.underwaterBiome);
  assert.equal(sampleTerrain(0, 60, 'SEA-2026').underwaterBiome, null);
});

test('underwater field streams, animates fish, and disposes shared assets', (context) => {
  const scene = new THREE.Scene();
  const field = new UnderwaterField(scene, 'SEA-2026', { renderRadius: 1 });
  let disposed = false;
  context.after(() => {
    if (!disposed) field.dispose();
  });

  field.update({ x: 0, y: -5, z: -300 }, { instant: true, time: 0 });
  assert.equal(field.loadedChunkCount, 9);
  assert.ok(field.stats.fish > 0);
  const fish = [...field.chunks.values()]
    .flatMap((group) => group.children)
    .find((child) => child.name === 'underwater-fish');
  assert.ok(fish);
  const before = Array.from(fish.instanceMatrix.array);
  field.update({ x: 0, y: -5, z: -300 }, { time: 2 });
  assert.notDeepEqual(Array.from(fish.instanceMatrix.array), before);

  field.dispose();
  disposed = true;
  assert.equal(field.loadedChunkCount, 0);
  assert.equal(field.group.parent, null);
});
