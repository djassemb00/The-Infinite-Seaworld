import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getDoorSpec, getDoorStepSpec } from '../src/world/building-interior.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { SettlementField } from '../src/world/Settlements.js';
import { sampleHeight } from '../src/world/terrain.js';
import { roadPath, localToWorld } from '../src/world/building-geometry.js';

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
  assert.equal(spec.steps.length, 6, 'six treads for 1.2m at the even-riser rhythm');
  const riser = -spec.steps[0].topY;
  assert.ok(riser > 0.15 && riser < 0.2, 'first riser shares the rhythm, not a token 0.02 lip');
  for (let i = 1; i < spec.steps.length; i++) {
    assert.ok(Math.abs((spec.steps[i - 1].topY - spec.steps[i].topY) - riser) < 1e-9, 'risers descend evenly');
    assert.ok(spec.steps[i].z > spec.steps[i - 1].z, 'treads march outward');
  }
  assert.ok(Math.abs((spec.steps[spec.steps.length - 1].topY + 1.2) - riser) < 0.02,
    'landing riser to the ground matches the rhythm');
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

  const spec = { ...field.blueprint.settlement.buildings[0], frontageGap: 9 };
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
  assert.ok(stepBuilds > 0, `live field built entrance steps (${stepBuilds} parts)`);
});

function segmentDistance(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let t = ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
}

// Regression for "door steps corrupt the road": treads used to march
// up to 3m past the facade regardless of the street, stone slabs
// sitting in the roadway. The toe must now stop inside the edge of
// the road/plaza the door serves (frontageGap clamp in the spec).
test('spawn entrance steps never cross the road edge or plaza rim', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const blueprint = field.blueprint.settlement;
  const paths = blueprint.roads.map((road) => ({ path: roadPath(road), half: road.width / 2 }));
  let stepped = 0;
  for (const building of blueprint.buildings) {
    if (building.variant === 'lighthouse' || building.type === 'courtyard') continue;
    const doorX = getDoorSpec(building).x;
    const groundAt = (lz) => {
      const world = localToWorld(building, doorX, lz);
      const y = sampleHeight(world.x, world.z, 'SEA-2026');
      return Number.isFinite(y) ? y - building.position.y : NaN;
    };
    const spec = getDoorStepSpec(building, groundAt);
    if (!spec) continue;
    stepped++;
    const w = spec.steps[0].w;
    const lastStep = spec.steps[spec.steps.length - 1];
    const toeZ = lastStep.z + lastStep.d / 2;
    const toeFromFacade = toeZ - building.depth / 2;
    assert.ok(toeFromFacade <= (building.frontageGap ?? Infinity) - 0.25 + 0.02,
      `${building.id} toe ${toeFromFacade.toFixed(2)}m past facade vs frontage ${building.frontageGap}`);
    for (const lx of [doorX - w / 2, doorX, doorX + w / 2]) {
      const point = localToWorld(building, lx, toeZ);
      for (const { path, half } of paths) {
        for (let i = 0; i < path.length - 1; i++) {
          const gap = segmentDistance(point.x, point.z, path[i], path[i + 1]) - half;
          assert.ok(gap >= -0.001, `${building.id} step toe ${gap.toFixed(2)}m into a road`);
        }
      }
      for (const plaza of blueprint.plazas) {
        const gap = Math.hypot(point.x - plaza.x, point.z - plaza.z) - plaza.radius;
        assert.ok(gap >= -0.001, `${building.id} step toe ${gap.toFixed(2)}m into a plaza`);
      }
    }
  }
  assert.ok(stepped > 0, 'spawn village still gets entrance steps where the lot allows');
});

test('door steps clamp to the lot frontage: treads, lip, or nothing', () => {
  const toeFromFacade = (spec, b) => {
    const last = spec.steps[spec.steps.length - 1];
    return last.z + last.d / 2 - b.depth / 2;
  };
  // Room for four treads before the street edge margin.
  const roomy = building({ frontageGap: 2.0 });
  const clamped = getDoorStepSpec(roomy, -1.2);
  assert.equal(clamped.steps.length, 4, 'five wanted treads clamp to the four that fit');
  assert.ok(toeFromFacade(clamped, roomy) <= 2.0 - 0.25 + 1e-9, 'toe stops inside the edge margin');
  // A sliver of frontage: one threshold stone flush with the wall.
  const tight = building({ frontageGap: 0.45 });
  const lip = getDoorStepSpec(tight, -1.2);
  assert.equal(lip.steps.length, 1, 'tight frontage keeps a single threshold stone');
  assert.ok(Math.abs(lip.steps[0].z - lip.steps[0].d / 2 - tight.depth / 2) < 1e-9, 'lip sits flush with the facade');
  assert.ok(Math.abs(lip.steps[0].topY - -0.02) < 1e-9, 'lip top at the threshold');
  assert.ok(toeFromFacade(lip, tight) <= 0.45 - 0.25 + 1e-9, 'lip toe inside the edge margin');
  // Facade effectively at the street edge: project nothing.
  assert.equal(getDoorStepSpec(building({ frontageGap: 0.24 }), -1.2), null);
  assert.equal(getDoorStepSpec(building({ frontageGap: 0 }), -1.2), null);
});
