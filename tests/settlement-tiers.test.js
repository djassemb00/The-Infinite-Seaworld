import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import {
  SETTLEMENT_TIERS,
  TIER_LABELS,
  TIER_TYPE_CYCLES,
  settlementTierFor,
} from '../src/world/settlement-tiers.js';
import { createOrganicSettlementLayout } from '../src/world/settlement-layout.js';
import { getCollisionRects, getDoorSpec, getWallRects } from '../src/world/building-interior.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { hash32, seededRandom } from '../src/world/random.js';
import { CIVILIZATION_IDS } from '../src/world/civilizations.js';

test('tier bands split villages and cities at the census gaps', () => {
  assert.equal(SETTLEMENT_TIERS.length, 7);
  for (const tier of SETTLEMENT_TIERS) assert.ok(TIER_LABELS[tier], `${tier} has an Arabic label`);
  const village = (n) => settlementTierFor({ settlementType: 'village', buildingCount: n });
  assert.equal(village(4), 'small-village');
  assert.equal(village(6), 'small-village');
  assert.equal(village(7), 'medium-village');
  assert.equal(village(12), 'medium-village');
  assert.equal(village(13), 'large-village');
  assert.equal(village(40), 'large-village');
  const city = (n) => settlementTierFor({ settlementType: 'city', buildingCount: n });
  assert.equal(city(40), 'small-city');
  assert.equal(city(60), 'small-city');
  assert.equal(city(61), 'medium-city');
  assert.equal(city(74), 'medium-city');
  assert.equal(city(75), 'large-city');
  assert.equal(city(80), 'large-city');
});

test('registry stamps all seven tiers across the 11,110 census', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeLand: true, includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  assert.equal(registry.descriptors.length, 11110);
  assert.deepEqual(registry.tierCounts, {
    'small-village': 1908,
    'medium-village': 8087,
    'large-village': 1011,
    'small-city': 12,
    'medium-city': 10,
    'large-city': 77,
    capital: 5,
  });
  for (const d of registry.descriptors) {
    assert.ok(SETTLEMENT_TIERS.includes(d.tier), `${d.id} tier valid`);
    if (d.tier !== 'capital') {
      assert.equal(d.tier, settlementTierFor(d), `${d.id} tier matches its counts`);
    }
  }
});

test('exactly one capital per civilization: its grandest city', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeLand: true, includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const capitals = registry.descriptors.filter((d) => d.tier === 'capital');
  assert.equal(capitals.length, 5);
  assert.equal(registry.capitalIds.size, 5);
  assert.deepEqual(new Set(capitals.map((d) => d.civilization)), new Set(CIVILIZATION_IDS));
  for (const capital of capitals) {
    assert.equal(capital.settlementType, 'city');
    assert.ok(registry.capitalIds.has(capital.id));
    const rivals = registry.descriptors.filter(
      (d) => d.civilization === capital.civilization && d.settlementType === 'city' && d.id !== capital.id,
    );
    for (const rival of rivals) {
      const capitalWins = capital.buildingCount > rival.buildingCount
        || (capital.buildingCount === rival.buildingCount
          && (capital.capacity > rival.capacity
            || (capital.capacity === rival.capacity && capital.id < rival.id)));
      assert.ok(capitalWins, `${capital.id} outranks rival ${rival.id}`);
    }
  }
});

function makeLayout(id, options) {
  return createOrganicSettlementLayout(
    'SEA-2026', id, { x: 0, z: 0 }, 'island',
    seededRandom(hash32('SEA-2026', id)),
    { targetBuildings: 28, heightSampler: () => 5, ...options },
  );
}

const TIER_LAYOUT_OPTIONS = {
  'small-village': { settlementType: 'village', settlementTier: 'small-village' },
  'medium-village': { settlementType: 'village', settlementTier: 'medium-village' },
  'large-village': { settlementType: 'village', settlementTier: 'large-village' },
  'small-city': { settlementType: 'city', settlementTier: 'small-city', targetBuildings: 36 },
  'medium-city': { settlementType: 'city', settlementTier: 'medium-city', targetBuildings: 40 },
  'large-city': { settlementType: 'city', settlementTier: 'large-city', targetBuildings: 48 },
  capital: { settlementType: 'city', settlementTier: 'capital', targetBuildings: 56 },
};

test('each tier builds only with its own structural palette', () => {
  for (const tier of SETTLEMENT_TIERS) {
    const layout = makeLayout(`tier-${tier}`, TIER_LAYOUT_OPTIONS[tier]);
    assert.ok(layout.buildings.length > 8, `${tier} settlement generated`);
    const allowed = new Set(TIER_TYPE_CYCLES[tier]);
    for (const building of layout.buildings) {
      assert.ok(allowed.has(building.type), `${tier} must not raise ${building.type} (${building.id})`);
    }
  }
});

test('hamlets never see towers, halls, terraces, spires, or manors', () => {
  const layout = makeLayout('tier-hamlet', TIER_LAYOUT_OPTIONS['small-village']);
  const types = new Set(layout.buildings.map((b) => b.type));
  for (const forbidden of ['tower', 'hall', 'terrace', 'spire', 'manor']) {
    assert.ok(!types.has(forbidden), `small village raised a ${forbidden}`);
  }
  const medium = makeLayout('tier-medium-check', TIER_LAYOUT_OPTIONS['medium-village']);
  const mediumTypes = new Set(medium.buildings.map((b) => b.type));
  for (const forbidden of ['terrace', 'spire', 'manor', 'tower']) {
    assert.ok(!mediumTypes.has(forbidden), `medium village raised a ${forbidden}`);
  }
  assert.ok(mediumTypes.has('hall'), 'medium villages gain the civic hall');
});

test('new structural types carry sound dimensions, walls, and roofs', () => {
  const capital = makeLayout('tier-capital-types', TIER_LAYOUT_OPTIONS.capital);
  const largeCity = makeLayout('tier-large-types', TIER_LAYOUT_OPTIONS['large-city']);
  const pool = [...capital.buildings, ...largeCity.buildings];
  const byType = new Map();
  for (const building of pool) {
    if (!byType.has(building.type)) byType.set(building.type, []);
    byType.get(building.type).push(building);
  }
  for (const type of ['hall', 'terrace', 'spire', 'manor']) {
    assert.ok(byType.get(type)?.length > 0, `capital tiers raise ${type}s`);
  }
  for (const type of ['hall', 'terrace', 'spire', 'manor']) {
    for (const building of byType.get(type)) {
      assert.ok(Number.isFinite(building.width) && building.width > 0, `${building.id} width`);
      assert.ok(Number.isFinite(building.depth) && building.depth > 0, `${building.id} depth`);
      assert.ok(Number.isFinite(building.height) && building.height > 0, `${building.id} height`);
      assert.ok(building.floors >= 1, `${building.id} floors`);
      assert.ok(getWallRects(building).length > 0, `${building.id} walls`);
      assert.ok(Array.isArray(getCollisionRects(building)), `${building.id} collision`);
    }
  }
  // Roof intentions with no civilization override.
  assert.ok(byType.get('hall').every((b) => b.roofStyle === 'gable'), 'halls wear steep gables');
  assert.ok(byType.get('terrace').every((b) => b.roofStyle === 'flat'), 'terraces wear flat urban roofs');
  assert.ok(byType.get('spire').every((b) => b.roofStyle === 'hip'), 'spires wear the monumental hip cap');
  for (const spire of byType.get('spire')) assert.ok(spire.floors >= 4, `${spire.id} spire rises`);
  // Manor is the grand courtyard plan: centered door, ring of wings.
  for (const manor of byType.get('manor')) {
    assert.equal(getDoorSpec(manor).x, 0, `${manor.id} manor door centered`);
  }
});

test('spireCap dresses a spire with pyramid mass and finial', () => {
  const capital = makeLayout('tier-spire-cap', TIER_LAYOUT_OPTIONS.capital);
  const spire = capital.buildings.find((b) => b.type === 'spire');
  assert.ok(spire, 'capital layout raises a spire');
  const kit = new BuildingPartKit();
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial();
  kit.spireCap(group, spire, material, material);
  const names = group.children.map((child) => child.name);
  assert.ok(names.includes(`${spire.id}-spire-cap`), 'pyramid cap present');
  assert.ok(names.includes(`${spire.id}-spire-finial`), 'finial present');
  kit.dispose?.();
});
