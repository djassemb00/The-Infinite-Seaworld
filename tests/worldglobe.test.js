import test from 'node:test';
import assert from 'node:assert/strict';
import {
  globeDisplayRadius,
  projectGlobeVector,
  rotateGlobeVector,
  rotationToCenter,
  unrotateGlobeVector,
  worldToGlobeVector,
} from '../src/world/WorldGlobe.js';
import { WORLD_SIDE_METERS } from '../src/world/terrain.js';

function close(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
}

test('globe vectors preserve orientation and inverse rotation', () => {
  const center = worldToGlobeVector(0, 0);
  close(center.x, 0);
  close(center.y, 0);
  close(center.z, 1);
  assert.ok(worldToGlobeVector(WORLD_SIDE_METERS * 0.1, 0).x > 0);
  assert.ok(worldToGlobeVector(0, WORLD_SIDE_METERS * 0.1).y < 0);

  const vector = { x: 0.3, y: -0.2, z: 0.9327379053 };
  const rotation = { yaw: 0.7, pitch: -0.4 };
  const rotated = rotateGlobeVector(vector, rotation);
  const restored = unrotateGlobeVector(rotated, rotation);
  close(restored.x, vector.x);
  close(restored.y, vector.y);
  close(restored.z, vector.z);
});

test('globe centering and projection put the requested world point in front', () => {
  const vector = worldToGlobeVector(12000, -8000);
  const rotation = rotationToCenter(vector);
  const centered = rotateGlobeVector(vector, rotation);
  close(centered.x, 0);
  close(centered.y, 0);
  assert.ok(centered.z > 0.999999);
  const point = projectGlobeVector(vector, rotation, 100, 200, 150);
  close(point.x, 200);
  close(point.y, 150);
  assert.equal(point.visible, true);
  assert.equal(projectGlobeVector({ x: 0, y: 0, z: -1 }, { yaw: 0, pitch: 0 }, 100, 0, 0).visible, false);
  assert.ok(globeDisplayRadius(800, 600, 1) > 0);
});
