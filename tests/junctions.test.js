import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSpawnVerticalSlice, createIslandSettlementBlueprint } from '../src/world/blueprints.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import { SettlementField } from '../src/world/Settlements.js';
import {
  roadPath, findRoadJunctions, extendRoadPath, nearestPointOnPath,
} from '../src/world/building-geometry.js';

const road = (id, points, width) => ({ id, points, width });

test('detector: a lane dying on a through road gets an overshoot and a pad', () => {
  const through = road('through', [{ x: -10, z: 0 }, { x: 10, z: 0 }], 2);
  const branch = road('branch', [{ x: 0, z: 9 }, { x: 0, z: 0 }], 1);
  const { pads, endExtensions } = findRoadJunctions([through, branch], []);
  assert.equal(pads.length, 1);
  assert.equal(pads[0].kind, 'road');
  assert.ok(Math.hypot(pads[0].x, pads[0].z) < 0.5, 'pad on the meeting point');
  assert.ok(pads[0].radius >= 1.6, 'pad covers the widest incident road');
  assert.ok((endExtensions.get('1:end') || 0) >= 1.29, 'branch end overshoots past the centreline');
});

test('detector: a plaza-rim entry buries its end in the disc and pads the seam', () => {
  const plaza = { id: 'square', x: 0, z: 0, radius: 5 };
  const entry = road('entry', [{ x: 0, z: 14 }, { x: 0, z: 5.3 }], 2);
  const { pads, endExtensions } = findRoadJunctions([entry], [plaza]);
  assert.equal(pads.length, 1);
  assert.equal(pads[0].kind, 'plaza');
  assert.ok((endExtensions.get('0:end') || 0) >= 1.69, 'end extends well inside the disc');
});

test('detector: shared endpoints form one cluster pad with overshoots', () => {
  const west = road('west', [{ x: -8, z: 0 }, { x: 0, z: 0 }], 2);
  const north = road('north', [{ x: 0, z: 0 }, { x: 0, z: 8 }], 1.2);
  const east = road('east', [{ x: 0, z: 0 }, { x: 9, z: 0 }], 1.6);
  const { pads, endExtensions } = findRoadJunctions([west, north, east], []);
  assert.equal(pads.length, 1, 'one pad for the shared point');
  assert.ok(Math.hypot(pads[0].x, pads[0].z) < 0.5);
  assert.ok((endExtensions.get('0:end') || 0) >= 1.29);
  assert.ok((endExtensions.get('1:start') || 0) >= 1.29);
  assert.ok((endExtensions.get('2:start') || 0) >= 1.29);
});

/** Extended ribbons + pads + plaza discs as one coverage oracle. */
function junctionScene(blueprint) {
  const roads = blueprint.roads;
  const plazas = blueprint.plazas || [];
  const { pads, endExtensions } = findRoadJunctions(roads, plazas);
  const extended = roads.map((item, index) => ({
    path: extendRoadPath(
      roadPath(item),
      endExtensions.get(`${index}:start`) || 0,
      endExtensions.get(`${index}:end`) || 0,
    ),
    half: item.width / 2,
  }));
  const covered = (x, z, skipRoad = -1) => {
    for (let i = 0; i < extended.length; i += 1) {
      if (i === skipRoad) continue;
      if (nearestPointOnPath(extended[i].path, x, z)?.distance <= extended[i].half + 0.02) return true;
    }
    for (const pad of pads) {
      if (Math.hypot(x - pad.x, z - pad.z) <= pad.radius) return true;
    }
    for (const plaza of plazas) {
      if (Math.hypot(x - plaza.x, z - plaza.z) <= plaza.radius) return true;
    }
    return false;
  };
  return { pads, endExtensions, extended, covered };
}

function assertJunctionsTreated(blueprint, label) {
  const { pads, endExtensions, extended, covered } = junctionScene(blueprint);
  const roads = blueprint.roads;
  const plazas = blueprint.plazas || [];
  assert.ok(pads.length >= 8, `${label}: junction pads placed (${pads.length})`);

  // Every terminating end overshoots, and its buried tip corners stay
  // under pads/plazas/other roads (no spikes into the grass).
  roads.forEach((item, roadIndex) => {
    for (const end of ['start', 'end']) {
      const ext = endExtensions.get(`${roadIndex}:${end}`) || 0;
      if (!ext) continue;
      const path = extended[roadIndex].path;
      const tip = end === 'start' ? path[0] : path[path.length - 1];
      const inward = end === 'start' ? path[1] : path[path.length - 2];
      let dx = tip.x - inward.x;
      let dz = tip.z - inward.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      for (const side of [1, -1]) {
        const cx = tip.x + (-dz) * (item.width / 2) * side;
        const cz = tip.z + dx * (item.width / 2) * side;
        assert.ok(covered(cx, cz, roadIndex), `${label}: ${item.id}:${end} tip corner escapes the junction treatment`);
      }
    }
  });

  // Plaza entries: the corridor beside the road stays paved across
  // the rim (no grass notch biting between road edge and disc arc).
  for (const plaza of plazas) {
    roads.forEach((item) => {
      const path = roadPath(item);
      for (const endpoint of [path[0], path[path.length - 1]]) {
        const distance = Math.hypot(endpoint.x - plaza.x, endpoint.z - plaza.z);
        if (!(distance > plaza.radius * 0.45 && distance < plaza.radius + 1.5)) continue;
        let ax = plaza.x - endpoint.x;
        let az = plaza.z - endpoint.z;
        const axisLen = Math.hypot(ax, az) || 1;
        ax /= axisLen;
        az /= axisLen;
        const half = item.width / 2;
        for (let t = -0.6; t <= 1.0; t += 0.25) {
          for (const lateral of [half + 0.3, -(half + 0.3), half * 0.5, -half * 0.5]) {
            const x = endpoint.x + ax * t + (-az) * lateral;
            const z = endpoint.z + az * t + ax * lateral;
            assert.ok(covered(x, z), `${label}: rim notch beside ${item.id} entry`);
          }
        }
      }
    });
  }
  return pads;
}

test('spawn junctions: every meeting is treated (pads, overshoots, sealed rims)', () => {
  const blueprint = createSpawnVerticalSlice('SEA-2026').settlement;
  const pads = assertJunctionsTreated(blueprint, 'spawn');
  assert.ok(pads.length >= 11, `spawn pads (${pads.length})`);
});

test('spawn field meshes render the junction pads', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const blueprint = field.blueprint.settlement;
  const expected = findRoadJunctions(blueprint.roads, blueprint.plazas || []).pads.length;
  let rendered = 0;
  field.group.traverse((object) => {
    if (object.userData?.junctionPad) rendered += 1;
  });
  assert.equal(rendered, expected, 'one pad mesh per detected junction');
  assert.ok(rendered >= 11);
});

test('streamed settlements: junctions treated too', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeLand: true, includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const sample = registry.descriptors.filter((_, i) => i % 2222 === 0).slice(0, 2);
  assert.equal(sample.length, 2);
  for (const descriptor of sample) {
    const blueprint = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
    assertJunctionsTreated(blueprint, descriptor.id);
  }
});
