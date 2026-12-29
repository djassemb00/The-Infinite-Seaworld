import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getDoorStepSpec } from '../src/world/building-interior.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { SettlementField } from '../src/world/Settlements.js';

const building = (overrides = {}) => ({
  id: 'steps-test', type: 'flat', variant: 'house', width: 6, depth: 5,
  height: 3.2, roofHeight: 0.9, floors: 1, wallTone: 0, style: 'island',
  doorOffset: 0.5, position: { x: 0, y: 10, z: 0 }, rotation: 0,
  ...overrides,
});

test('door step spec bridges downhill thresholds and bows out when level', () => {
  assert.equal(getDoorStepSpec(building(), -0.05), null, 'level ground needs no steps');
  assert.equal(getDoorStepSpec(building(), 0.4), null, 'ground above threshold needs no steps');
  assert.equal(getDoorStepSpec(building(), NaN), null, 'bad sample ignored');
  assert.equal(getDoorStepSpec(null, -1), null, 'no building, no steps');

  const spec = getDoorStepSpec(building(), -1.2);
  assert.ok(spec, 'a 1.2m drop gets steps');
  assert.equal(spec.steps.length, 5, 'five treads for 1.2m');
  assert.ok(Math.abs(spec.steps[0].topY - -0.02) < 1e-9, 'first tread at the threshold');
  for (let i = 1; i < spec.steps.length; i++) {
    assert.ok(Math.abs(spec.steps[i].topY - (spec.steps[i - 1].topY - 0.26)) < 1e-9, 'treads descend evenly');
    assert.ok(spec.steps[i].z > spec.steps[i - 1].z, 'treads march outward');
  }
  const last = spec.steps[spec.steps.length - 1];
  assert.ok(last.topY > -1.2 && last.topY < -0.8, 'last tread lands near the ground');
  assert.ok(last.y - last.h / 2 <= -1.2 + 0.05, 'lowest step buried into the slope');
  assert.ok(spec.steps.every((s) => s.z > building().depth / 2), 'steps sit outside the front wall');
  assert.ok(Math.abs(spec.steps[0].x - 0.5) < 0.6, 'steps centred on the door');

  const tiny = getDoorStepSpec(building({ width: 1.2 }), -2);
  assert.ok(tiny.steps[0].w <= 0.9 + 1e-9, 'width clamps to narrow facades');

  const cliff = getDoorStepSpec(building(), -9);
  assert.ok(cliff.steps.length <= 8, 'step count clamped on extreme drops');
});

test('kit builds entrance steps only when the ground falls away', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const kit = new BuildingPartKit();
  context.after(() => kit.dispose());
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  context.after(() => mat.dispose());

  const spec = { ...field.blueprint.settlement.buildings[0] };
  const stepNames = (sampler) => {
    const group = new THREE.Group();
    kit.addDetails(group, spec, {
      trim: mat, plinth: mat, foundation: mat, windowLit: mat, window: mat,
      light: mat, metal: mat, wall: mat, roof: mat, door: mat,
      roofStyle: spec.roofStyle, lotHeightSampler: sampler,
    });
    return group.children.map((c) => c.name).filter((n) => n.includes('-door-step-'));
  };

  const downhill = stepNames(() => spec.position.y - 1.4);
  assert.ok(downhill.length >= 3, `steps built for a downhill door (${downhill.length})`);
  const level = stepNames(() => spec.position.y + 0.3);
  assert.equal(level.length, 0, 'no steps when ground meets the threshold');
  const absent = stepNames(undefined);
  assert.equal(absent.length, 0, 'no sampler, no steps (and no crash)');
});

// Regression for the floating-door observation: in the real spawn
// village most doors sat above their downhill ground; the spec must
// cover those buildings so the steps appear in the live field.
test('spawn village downhill doors all receive entrance steps', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const stepBuilds = field.buildingKit.stats.parts['door-steps'] || 0;
  assert.ok(stepBuilds > 20, `live field built entrance steps (${stepBuilds} parts)`);
});
