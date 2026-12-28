import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SettlementField } from '../src/world/Settlements.js';
import { ChimneySmoke, chimneyEmitters } from '../src/world/smoke.js';
import { applyWindSway } from '../src/world/Environment.js';
import { updateWindUniforms, windUniforms } from '../src/world/wind.js';

function meanPosition(smoke) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < smoke.positions.length; i += 3) {
    x += smoke.positions[i];
    y += smoke.positions[i + 1];
    z += smoke.positions[i + 2];
  }
  const n = smoke.count;
  return { x: x / n, y: y / n, z: z / n };
}

test('chimney smoke rises and bends leeward with the wind', () => {
  const parent = new THREE.Group();
  const east = new ChimneySmoke(parent, [{ x: 0, y: 5, z: 0 }], { seed: 'smoke-east' });
  for (let i = 0; i < 120; i++) east.update(0.05, { x: 6, z: 0 });
  const eastMean = meanPosition(east);
  assert.ok(eastMean.x > 1.5, `plume bends east (mean x=${eastMean.x.toFixed(2)})`);
  assert.ok(eastMean.y > 5.3, `plume rises above the stack (mean y=${eastMean.y.toFixed(2)})`);
  east.dispose();
  assert.equal(parent.children.length, 0, 'dispose removes smoke points');

  const west = new ChimneySmoke(parent, [{ x: 0, y: 5, z: 0 }], { seed: 'smoke-west' });
  for (let i = 0; i < 120; i++) west.update(0.05, { x: -6, z: 0 });
  assert.ok(meanPosition(west).x < -1.5, 'plume bends west under a west wind');
  west.dispose();

  const calm = new ChimneySmoke(parent, [{ x: 0, y: 5, z: 0 }], { seed: 'smoke-calm' });
  for (let i = 0; i < 120; i++) calm.update(0.05, { x: 0, z: 0 });
  assert.ok(Math.abs(meanPosition(calm).x) < 1.5, 'calm air keeps the plume near the stack');
  calm.dispose();
});

test('spawn settlement exposes chimney emitters above real stacks', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const emitters = chimneyEmitters(field.blueprint.settlement.buildings);
  assert.ok(emitters.length > 5, `several chimneys found (${emitters.length})`);
  for (const emitter of emitters) {
    assert.ok(Number.isFinite(emitter.x + emitter.y + emitter.z), 'emitter finite');
    assert.ok(emitter.y > 3, 'emitter sits above the eaves');
  }
  assert.ok(field.smoke, 'field builds a smoke system');
  assert.equal(field.smoke.count, emitters.length * 22);
  assert.ok(field.stats.smoke > 0);
  for (let i = 0; i < 60; i++) field.update(i / 60, { x: 0, z: 0 });
  assert.ok([...field.smoke.positions].every(Number.isFinite), 'smoke particles stay finite');
});

test('vegetation material sways on the shared wind uniforms', () => {
  const material = applyWindSway(new THREE.MeshStandardMaterial());
  const shader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>\nvoid main() {}',
    fragmentShader: '',
  };
  material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uWindTime, windUniforms.uWindTime, 'shares the wind clock');
  assert.equal(shader.uniforms.uWindDir3, windUniforms.uWindDir3, 'shares the wind direction');
  assert.ok(shader.vertexShader.includes('bendW'), 'height-weighted bend injected');
  assert.ok(shader.vertexShader.includes('USE_INSTANCING'), 'bend is per-instance phased');

  updateWindUniforms(2.5, { x: 3, z: 4, speed: 5 });
  assert.equal(windUniforms.uWindTime.value, 2.5);
  assert.deepEqual(windUniforms.uWindDir3.value.toArray(), [0.6, 0, 0.8]);
  assert.ok(Math.abs(windUniforms.uWindStrength.value - 5 / 9) < 1e-9);
  updateWindUniforms(NaN, null);
  assert.equal(windUniforms.uWindTime.value, 0, 'bad inputs reset to calm defaults');
  assert.ok(windUniforms.uWindStrength.value >= 0.2, 'strength floored, never negative');
});
