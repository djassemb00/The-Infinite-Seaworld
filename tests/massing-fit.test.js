import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpawnVerticalSlice, createIslandSettlementBlueprint } from '../src/world/blueprints.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import { roadPath, localToWorld, buildingFootprintsOverlap } from '../src/world/building-geometry.js';
import { getAnnexSpec } from '../src/world/building-interior.js';
import { assignBuildingVariants } from '../src/world/building-variants.js';

/** Protrusion rects in building-local coords, mirroring the kit builders. */
function protrusionRects(building) {
  const massing = building.massing;
  if (!massing || massing.kind === 'none' || massing.kind === 'penthouse') return [];
  const W = building.width;
  const D = building.depth;
  if (massing.kind === 'side-annex' || massing.kind === 'rear-annex') {
    const spec = getAnnexSpec(building);
    return spec ? [[spec.cx, spec.cz, spec.w, spec.d]] : [];
  }
  if (massing.kind === 'bay-front') {
    const bayW = Math.min(Math.max(W * 0.36, 1.6), 2.7);
    const bayD = massing.extension || 0.85;
    return [[massing.side * (W / 2 - bayW / 2 - 0.3), D / 2 + bayD / 2 - 0.06, bayW, bayD]];
  }
  if (massing.kind === 'arcade') return [[0, D / 2 + 0.45, W * 0.9, 1.0]];
  if (massing.kind === 'turret') {
    const tr = Math.min(Math.max(Math.min(W, D) * 0.105, 0.5), 0.8);
    return (massing.corners || []).map((side) => [side * (W / 2 - tr * 0.38), D / 2 - tr * 0.38, tr * 2.16, tr * 2.16]);
  }
  return [];
}

function segmentDistance(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let t = ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
}

/** Count massing protrusions that cross a road/plaza edge or a neighbour. */
function countMassingViolations(buildings, roads, plazas) {
  const paths = roads.map((road) => ({ path: roadPath(road), half: road.width / 2 }));
  let violations = 0;
  for (const building of buildings) {
    for (const [cx, cz, w, d] of protrusionRects(building)) {
      const center = localToWorld(building, cx, cz);
      const pseudo = {
        position: { x: center.x, y: building.position.y, z: center.z },
        width: Math.abs(w), depth: Math.abs(d), rotation: building.rotation || 0,
      };
      for (const other of buildings) {
        if (other !== building && buildingFootprintsOverlap(pseudo, other, 0.02)) violations++;
      }
      const probes = [[-w / 2, -d / 2], [0, -d / 2], [w / 2, -d / 2], [w / 2, 0], [w / 2, d / 2], [0, d / 2], [-w / 2, d / 2], [-w / 2, 0]];
      for (const [lx, lz] of probes) {
        const point = localToWorld(building, cx + lx, cz + lz);
        for (const { path, half } of paths) {
          for (let i = 0; i < path.length - 1; i++) {
            if (segmentDistance(point.x, point.z, path[i], path[i + 1]) - half < 0.03) violations++;
          }
        }
        for (const plaza of plazas) {
          if (Math.hypot(point.x - plaza.x, point.z - plaza.z) - plaza.radius < 0.03) violations++;
        }
      }
    }
  }
  return violations;
}

function fixture(id, type = 'flat', z = 0) {
  return {
    id, type, width: 7, depth: 6, height: 6.4, floors: 2, wallTone: 0.5,
    position: { x: 0, y: 0, z }, rotation: 0, material: 'stone',
  };
}

test('spawn massing never protrudes into roads, plazas, or neighbours', () => {
  const blueprint = createSpawnVerticalSlice('SEA-2026').settlement;
  const violations = countMassingViolations(blueprint.buildings, blueprint.roads, blueprint.plazas);
  assert.equal(violations, 0);
});

test('streamed settlements keep massing off the street plan', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const sample = registry.descriptors.filter((_, i) => i % 2222 === 0).slice(0, 3);
  assert.equal(sample.length, 3);
  for (const descriptor of sample) {
    const blueprint = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
    const violations = countMassingViolations(blueprint.buildings, blueprint.roads, blueprint.plazas);
    assert.equal(violations, 0, `${descriptor.settlementType} ${descriptor.islandId}`);
  }
});

test('an arcade that would hang over the roadway is refused', () => {
  const roadAhead = [{ points: [{ x: -12, z: 5 }, { x: 12, z: 5 }], width: 3.2 }];
  const [control] = assignBuildingVariants([fixture('smith-1', 'smith')], { roads: [], plazas: [] });
  assert.equal(control.massing?.kind, 'arcade');
  const [blocked] = assignBuildingVariants([fixture('smith-1', 'smith')], { roads: roadAhead, plazas: [] });
  assert.notEqual(blocked.massing?.kind, 'arcade');
});

test('a rear annex that would swallow the neighbour behind is refused', () => {
  const alone = assignBuildingVariants([fixture('probe-g')], { roads: [], plazas: [] })[0];
  assert.equal(alone.massing?.kind, 'rear-annex');
  const pair = assignBuildingVariants(
    [fixture('probe-g'), fixture('probe-g-back', 'flat', -6.6)],
    { roads: [], plazas: [] },
  );
  assert.notEqual(pair[0].massing?.kind, 'rear-annex');
  assert.equal(countMassingViolations(pair, [], []), 0);
});
