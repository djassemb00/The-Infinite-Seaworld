import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpawnVerticalSlice, createIslandSettlementBlueprint } from '../src/world/blueprints.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import { roadPath, localToWorld } from '../src/world/building-geometry.js';
import { getDoorSpec, getLotSpec } from '../src/world/building-interior.js';
import { MIN_FRONTAGE_SETBACK } from '../src/world/settlement-layout.js';

function nearestEdgeGap(blueprint, x, z) {
  let best = Infinity;
  for (const road of blueprint.roads) {
    const path = roadPath(road);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const c = path[i + 1];
      const dx = c.x - a.x;
      const dz = c.z - a.z;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)) - road.width / 2);
    }
  }
  for (const plaza of blueprint.plazas) {
    best = Math.min(best, Math.hypot(x - plaza.x, z - plaza.z) - plaza.radius);
  }
  return best;
}

function pathEndGaps(blueprint) {
  const gaps = [];
  for (const building of blueprint.buildings) {
    const lot = getLotSpec(building);
    if (!lot?.path) continue;
    const door = getDoorSpec(building);
    const end = localToWorld(building, door.x, lot.path.z0 + lot.path.length);
    gaps.push(nearestEdgeGap(blueprint, end.x, end.z));
  }
  return gaps.sort((a, b) => a - b);
}

test('spawn village door paths reach their streets', () => {
  const settlement = createSpawnVerticalSlice('SEA-2026').settlement;
  assert.equal(settlement.buildings.length, 49, 'curated roster unchanged');
  for (const building of settlement.buildings) {
    assert.ok(Number.isFinite(building.frontageGap), `${building.id} door-to-street distance measured`);
    assert.ok(building.frontageGap >= 0, 'gap is a distance');
  }
  const gaps = pathEndGaps(settlement);
  assert.ok(gaps.length > 20, 'lots present');
  const median = gaps[Math.floor(gaps.length / 2)];
  assert.ok(median > -0.45 && median < -0.15, `paths end with a small apron overlap (median ${median.toFixed(2)}m)`);
  assert.ok(gaps[gaps.length - 1] < 0.8, `no stub dying on the grass (worst ${gaps[gaps.length - 1].toFixed(2)}m short)`);
  assert.ok(gaps[0] > -1.2, `no path stabbing across the road (worst ${gaps[0].toFixed(2)}m)`);
});

test('lot path length: frontage-aware when measured, legacy otherwise', () => {
  const base = {
    id: 'lot-reach-test', type: 'rect', variant: 'house',
    position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, doorOffset: 0.8, floors: 1,
    lotClearance: { front: 3.5, rear: 3, left: 3, right: 3 },
  };
  const legacy = getLotSpec(base);
  assert.ok(Math.abs(legacy.path.length - 3.35) < 1e-9, 'unmeasured buildings keep the legacy reach');

  const measured = getLotSpec({ ...base, frontageGap: 1.0 });
  assert.ok(Math.abs(measured.path.length - 1.3) < 1e-9, 'path ends 0.3m past the street edge');

  const far = getLotSpec({ ...base, frontageGap: 5.2 });
  assert.ok(Math.abs(far.path.length - 5.5) < 1e-9, 'long yards stretch the path to the road');
});

test('streamed settlements: paths connect and plaza rings fill', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeLand: true, includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  let plazaHouses = 0;
  let buildingsTotal = 0;
  for (const descriptor of registry.descriptors.slice(0, 6)) {
    const blueprint = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
    plazaHouses += blueprint.buildings.filter((b) => b.frontagePlazaId).length;
    buildingsTotal += blueprint.buildings.length;
    const gaps = pathEndGaps(blueprint);
    for (const gap of gaps) {
      assert.ok(gap < 0.8, `${descriptor.id}: path reaches its street (gap ${gap.toFixed(2)})`);
      assert.ok(gap > -1.2, `${descriptor.id}: path does not stab across (gap ${gap.toFixed(2)})`);
    }
  }
  assert.ok(
    plazaHouses >= buildingsTotal * 0.3,
    `plaza rings are populated (${plazaHouses}/${buildingsTotal})`,
  );
});

test('buildings keep a real front yard between facade and street', () => {
  // Regression: facades were planted 0.18-0.4m from the road edge,
  // leaving nowhere for entrance steps or a door path. Placement now
  // enforces a scaled minimum setback (relaxed tier still >1m in the
  // spawn village), so steps and paths live in the lot, not the road.
  const spawn = createSpawnVerticalSlice('SEA-2026').settlement;
  const gaps = spawn.buildings.map((b) => b.frontageGap).filter(Number.isFinite).sort((a, b) => a - b);
  assert.ok(gaps.length >= 40, 'spawn frontages measured');
  assert.ok(gaps[0] >= 1.0, `tightest spawn frontage ${gaps[0].toFixed(2)}m`);
  assert.ok(gaps[Math.floor(gaps.length / 2)] >= 1.8, 'median spawn frontage gives steps room');

  const catalog = new IslandCatalog('SEA-2026', { includeLand: true, includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const sample = registry.descriptors.filter((_, i) => i % 1543 === 0).slice(0, 8);
  for (const descriptor of sample) {
    const blueprint = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
    for (const building of blueprint.buildings) {
      assert.ok(
        building.frontageGap >= MIN_FRONTAGE_SETBACK * 0.3,
        `${building.id} facade-to-street ${building.frontageGap?.toFixed(2)}m`,
      );
    }
  }
});
