import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WindStream, baseWindAngle, compassName, sampleWind } from '../src/world/wind.js';
import { SandSimulation } from '../src/world/sand.js';

test('wind is deterministic, bounded, and stronger with altitude', () => {
  const a = sampleWind(120, 10, -40, 33.3, 'SEA-2026');
  const b = sampleWind(120, 10, -40, 33.3, 'SEA-2026');
  assert.deepEqual(a, b, 'same inputs, same wind');
  assert.ok(Math.abs(Math.hypot(a.x, a.z) - a.speed) < 1e-9, 'vector magnitude matches speed');
  assert.ok(a.speed >= 3.2 && a.speed <= 10, `sea-level speed in range (got ${a.speed})`);

  // Altitude factor: same x/z/t high above the sea must blow harder.
  const low = sampleWind(0, 0, 0, 10, 'SEA-2026');
  const high = sampleWind(0, 900, 0, 10, 'SEA-2026');
  assert.ok(high.speed > low.speed * 1.5, 'wind strengthens with altitude');

  // Gusts vary across space and time, and the prevailing flow veers.
  const speeds = new Set();
  for (let i = 0; i < 40; i++) speeds.add(sampleWind(i * 137, 5, i * 61, 20, 'SEA-2026').speed.toFixed(3));
  assert.ok(speeds.size > 30, 'gust field varies across space');
  const angles = [0, 500, 2000, 8000].map((t) => baseWindAngle(t, 'SEA-2026'));
  assert.ok(new Set(angles.map((v) => v.toFixed(3))).size > 1, 'prevailing direction veers over time');
});

test('wind degrades gracefully on non-finite inputs', () => {
  for (const args of [
    [NaN, 0, 0, 0], [0, NaN, 0, 0], [0, 0, undefined, 0],
    [undefined, undefined, undefined, undefined], [Infinity, -Infinity, NaN, Infinity],
  ]) {
    const wind = sampleWind(...args, 'SEA-2026');
    assert.ok(Number.isFinite(wind.x + wind.z + wind.speed + wind.gust), `finite for ${args}`);
    assert.ok(wind.speed >= 0, 'speed never negative');
  }
});

test('compass names the eight blowing directions', () => {
  assert.equal(compassName(0, 1), 'شمالية');
  assert.equal(compassName(1, 0), 'شرقية');
  assert.equal(compassName(0, -1), 'جنوبية');
  assert.equal(compassName(-1, 0), 'غربية');
  assert.equal(compassName(1, 1), 'شمالية شرقية');
  assert.equal(compassName(-1, -1), 'جنوبية غربية');
  assert.equal(compassName(0, 0), '—');
});

test('streaks advect with the wind, stay near focus, and point along it', () => {
  const scene = new THREE.Scene();
  const stream = new WindStream(scene, 'SEA-2026');
  const focus = new THREE.Vector3(0, 4, 0);
  for (let i = 0; i < 40; i++) stream.update(0.05, focus, i * 0.05);
  let aligned = 0;
  let checked = 0;
  for (let i = 0; i < stream.positions.length; i += 6) {
    const hx = stream.positions[i];
    const hy = stream.positions[i + 1];
    const hz = stream.positions[i + 2];
    assert.ok(Number.isFinite(hx + hy + hz), 'streak head is finite');
    const dist = Math.hypot(hx - focus.x, hz - focus.z);
    assert.ok(dist <= 46, 'streak head stays near the focus');
    // Tail lies behind the head relative to the local wind.
    const local = sampleWind(hx, hy, hz, 1.95, 'SEA-2026:wind');
    const dot = (stream.positions[i + 3] - hx) * local.x
      + (stream.positions[i + 5] - hz) * local.z;
    if (local.speed > 0.5) {
      checked++;
      if (dot < 0) aligned++;
    }
  }
  assert.ok(checked > 100 && aligned / checked > 0.7, 'tails trail opposite the wind');
  assert.ok(stream.material.opacity > 0.14, 'streaks fade in with wind strength');
  stream.dispose();
  assert.equal(scene.children.length, 0, 'dispose removes the stream group');
});

test('sand drift rides the supplied wind vector', () => {
  const scene = new THREE.Scene();
  const east = new SandSimulation(scene, 'wind-east');
  const west = new SandSimulation(scene, 'wind-west');
  const focus = new THREE.Vector3(0, 1, 0);
  const startEast = east.driftPositions.slice();
  const startWest = west.driftPositions.slice();
  for (let i = 0; i < 30; i++) {
    east.update(0.05, focus, 1, { x: 10, z: 0 });
    west.update(0.05, focus, 1, { x: -10, z: 0 });
  }
  // Median displacement: robust against grains wrapping the drift box.
  const medianDelta = (sim, start) => {
    const dxs = [];
    const dzs = [];
    for (let i = 0; i < sim.driftPositions.length; i += 3) {
      dxs.push(sim.driftPositions[i] - start[i]);
      dzs.push(sim.driftPositions[i + 2] - start[i + 2]);
    }
    dxs.sort((a, b) => a - b);
    dzs.sort((a, b) => a - b);
    const mid = Math.floor(dxs.length / 2);
    return { dx: dxs[mid], dz: dzs[mid] };
  };
  const eastDelta = medianDelta(east, startEast);
  const westDelta = medianDelta(west, startWest);
  assert.ok(eastDelta.dx > 1, `east wind pushes grains east (median ${eastDelta.dx.toFixed(2)})`);
  assert.ok(westDelta.dx < -1, `west wind pushes grains west (median ${westDelta.dx.toFixed(2)})`);
  assert.ok(Math.abs(eastDelta.dz) < Math.abs(eastDelta.dx), 'drift follows the wind axis');
  east.dispose();
  west.dispose();
});
