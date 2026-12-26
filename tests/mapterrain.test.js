import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTerrainRaster } from '../src/world/MapTerrain.js';
import { WORLD_SIDE_METERS } from '../src/world/terrain.js';

const rect = { minX: 0, maxX: 100, minZ: -50, maxZ: 50 };

test('terrain raster is deterministic and samples only the requested world rectangle', () => {
  const calls = [];
  const sampler = (x, z, seed) => {
    calls.push({ x, z, seed });
    return Math.sin(x * 0.1) * 20 + Math.cos(z * 0.1) * 10;
  };
  const first = generateTerrainRaster(rect, 'terrain-test', { resolution: 8, sampler });
  calls.length = 0;
  const second = generateTerrainRaster(rect, 'terrain-test', { resolution: 8, sampler });
  assert.equal(first.width, 8);
  assert.equal(first.height, 8);
  assert.equal(first.data.length, 8 * 8 * 4);
  assert.deepEqual(first.data, second.data);
  assert.equal(calls.length, 9 * 9);
  for (const call of calls) {
    assert.ok(call.x >= rect.minX && call.x <= rect.maxX);
    assert.ok(call.z >= rect.minZ && call.z <= rect.maxZ);
    assert.equal(call.seed, 'terrain-test');
  }
  for (let index = 3; index < first.data.length; index += 4) assert.equal(first.data[index], 255);
});

test('terrain raster distinguishes ocean and land and handles invalid input', () => {
  const raster = generateTerrainRaster(rect, 'palette-test', {
    resolution: 8,
    sampler: (x) => (x < 50 ? -1000 : 1000),
  });
  const firstPixel = [...raster.data.slice(0, 3)];
  const lastPixel = [...raster.data.slice(-4, -1)];
  assert.notDeepEqual(firstPixel, lastPixel);
  assert.equal(generateTerrainRaster(null, 'x').width, 0);
  assert.equal(generateTerrainRaster({ ...rect, maxX: rect.minX }, 'x').width, 0);
  assert.equal(generateTerrainRaster({ minX: NaN, maxX: 1, minZ: 0, maxZ: 1 }, 'x').width, 0);
});

test('non-finite terrain samples fall back safely without changing alpha', () => {
  const raster = generateTerrainRaster(rect, 'fallback-test', {
    resolution: 8,
    sampler: () => NaN,
  });
  assert.equal(raster.width, 8);
  assert.ok(raster.data.every((value, index) => index % 4 !== 3 || value === 255));
});

test('terrain raster cross-fades between continental and sampled local detail', () => {
  const span = WORLD_SIDE_METERS * 0.01;
  const crossFadeRect = {
    minX: -span / 2,
    maxX: span / 2,
    minZ: -span / 2,
    maxZ: span / 2,
  };
  let samples = 0;
  const sampled = generateTerrainRaster(crossFadeRect, 'cross-fade-test', {
    resolution: 8,
    sampler: () => {
      samples += 1;
      return 1000;
    },
  });
  const withoutSample = generateTerrainRaster(crossFadeRect, 'cross-fade-test', {
    resolution: 8,
    sampler: () => NaN,
  });
  assert.ok(samples > 0, 'intermediate zoom uses the real height sampler');
  assert.notDeepEqual(sampled.data, withoutSample.data, 'sample contributes during the cross-fade');

  const worldSpan = WORLD_SIDE_METERS;
  let wholeWorldSamples = 0;
  generateTerrainRaster({
    minX: -worldSpan / 2,
    maxX: worldSpan / 2,
    minZ: -worldSpan / 2,
    maxZ: worldSpan / 2,
  }, 'cross-fade-test', {
    resolution: 8,
    sampler: () => {
      wholeWorldSamples += 1;
      return 1000;
    },
  });
  assert.equal(wholeWorldSamples, 0, 'whole-world view avoids aliasing metre-scale samples');
});
