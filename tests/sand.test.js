import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createTerrainMaterial,
  sampleHeight,
  sampleSandAmount,
  updateSandTime,
} from '../src/world/terrain.js';
import { SandSimulation } from '../src/world/sand.js';

const SEED = 'SEA-2026';

test('sand amount peaks on beaches, vanishes inland, and stays in range', () => {
  let beach = 0;
  let high = 0;
  let shallowSea = 0;
  for (let x = -600; x <= 600; x += 14) {
    for (let z = -600; z <= 600; z += 14) {
      const height = sampleHeight(x, z, SEED);
      const amount = sampleSandAmount(x, z, SEED);
      assert.ok(Number.isFinite(amount) && amount >= 0 && amount <= 1, 'amount in [0,1]');
      if (height > 0.2 && height < 2.0 && amount > 0.45) beach++;
      if (height > 25 && amount < 0.05) high++;
      if (height > -3 && height < -0.4 && amount > 0.25) shallowSea++;
    }
  }
  assert.ok(beach > 10, `beach points expose strong sand (found ${beach})`);
  assert.ok(high > 10, `high ground is sand-free (found ${high})`);
  assert.ok(shallowSea > 10, `shallow seabed keeps partial sand (found ${shallowSea})`);
});

test('wind drift stays in the focus box and fades with sand amount', () => {
  const scene = new THREE.Scene();
  const sim = new SandSimulation(scene, 'sand-test');
  const focus = new THREE.Vector3(10, 1.2, 20);
  sim.update(0.016, focus, 0.8);
  assert.ok(Math.abs(sim.driftMaterial.opacity - 0.48) < 1e-9, 'opacity follows sand amount');
  const positions = sim.driftPositions;
  for (let i = 0; i < positions.length; i += 3) {
    assert.ok(Math.abs(positions[i] - focus.x) <= 14.01, 'drift x inside box');
    assert.ok(Math.abs(positions[i + 2] - focus.z) <= 14.01, 'drift z inside box');
    assert.ok(positions[i + 1] >= focus.y && positions[i + 1] <= focus.y + 3.26, 'drift y above focus');
  }
  sim.update(0.016, focus, 0);
  assert.equal(sim.driftMaterial.opacity, 0, 'no sand underfoot, no airborne grains');
  // A teleporting focus re-wraps the whole field around the new anchor.
  const far = new THREE.Vector3(5000, 4, -3000);
  sim.update(0.016, far, 1);
  for (let i = 0; i < positions.length; i += 3) {
    assert.ok(Math.abs(positions[i] - far.x) <= 14.01, 'drift re-anchored after teleport');
  }
  sim.dispose();
  assert.equal(scene.children.length, 0, 'dispose removes the group');
});

test('footstep puffs spawn, fly, and park when their life ends', () => {
  const scene = new THREE.Scene();
  const sim = new SandSimulation(scene, 'puff-test');
  sim.spawnPuff(0, 0.5, 0, 8);
  assert.equal(sim.activePuffs, 8);
  const startY = sim.puffPositions[1];
  assert.ok(startY >= 0.5 && startY < 0.58);
  sim.update(0.1, new THREE.Vector3(0, 0.5, 0), 0.9);
  assert.ok(sim.puffPositions[1] !== startY || sim.puffPositions[0] !== 0, 'puff grains move');
  assert.ok(sim.puffPositions[0] > -1 && sim.puffPositions[0] < 1, 'puff stays near the step');
  for (let i = 0; i < 30; i++) sim.update(0.1, new THREE.Vector3(0, 0.5, 0), 0.9);
  assert.equal(sim.activePuffs, 0, 'all puffs expire');
  assert.equal(sim.puffPositions[1], -9999, 'expired puffs are parked');
  sim.dispose();
});

test('terrain shader carries the animated shoreline ripple on a shared clock', () => {
  const textures = { map: null, surfaceMap: null, bumpMap: null, surfaceBumpMap: null };
  const material = createTerrainMaterial(textures, false);
  const shader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <map_fragment>\n#include <bumpmap_pars_fragment>',
  };
  material.onBeforeCompile(shader);
  assert.ok(shader.uniforms.uSandTime, 'sand time uniform registered');
  assert.ok(shader.fragmentShader.includes('uSandTime'), 'fragment animates the shore band');
  assert.ok(shader.fragmentShader.includes('shoreBand'), 'ripple gated to the wet-sand band');
  assert.ok(shader.vertexShader.includes('vSandWorldPos'), 'vertex passes world position');
  updateSandTime(3.5);
  assert.equal(shader.uniforms.uSandTime.value, 3.5, 'shared uniform object tracks the clock');
});
