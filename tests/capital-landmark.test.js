import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrganicSettlementLayout } from '../src/world/settlement-layout.js';
import { buildingFootprintsOverlap } from '../src/world/building-geometry.js';
import { shellPartsFor } from '../src/world/building-models.js';
import { hash32, seededRandom } from '../src/world/random.js';

const CIVS = ['sacred', 'demon', 'magic', 'xianxia', 'tech'];

function makeLayout(civilization, tier, extra = {}) {
  const id = `capital-test-${civilization}-${tier}`;
  const random = seededRandom(hash32('SEA-2026', 'island-settlement-layout-v1', id));
  return createOrganicSettlementLayout('SEA-2026', id, { x: 0, z: 0 }, 'island', random, {
    targetBuildings: 60,
    settlementType: 'city',
    settlementTier: tier,
    civilization,
    islandRadius: 420,
    ...extra,
  });
}

test('each capital reserves exactly one giant landmark', () => {
  for (const civ of CIVS) {
    const { buildings } = makeLayout(civ, 'capital');
    const landmarks = buildings.filter((b) => b.capitalLandmark);
    assert.equal(landmarks.length, 1, `${civ} capital has exactly one landmark`);
    const lm = landmarks[0];
    assert.equal(lm.variant, 'capital-landmark', `${civ} landmark variant`);
    assert.equal(lm.massing, null, `${civ} landmark carries no massing appendage`);
    assert.ok(lm.width >= 19 && lm.depth >= 19, `${civ} landmark is giant (${lm.width.toFixed(1)}m)`);
    assert.ok(lm.height + lm.roofHeight >= 52, `${civ} landmark towers (${(lm.height + lm.roofHeight).toFixed(1)}m)`);
    assert.equal(lm.doorOffset, 0, `${civ} landmark door meets the shell pivot`);
    assert.equal(shellPartsFor(lm)[0], `shell-${civ}-capital-landmark`, `${civ} landmark shell resolves`);
    assert.ok(lm.gtaInterior, `${civ} landmark gets a GTA pseudo-room interior`);
    for (const other of buildings) {
      if (other === lm) continue;
      assert.equal(buildingFootprintsOverlap(lm, other, 0), false,
        `${civ} landmark must not overlap ${other.id}`);
    }
  }
});

test('non-capital tiers and preserved plans get no capital landmark', () => {
  for (const tier of ['small-village', 'medium-village', 'large-village', 'small-city', 'medium-city', 'large-city']) {
    const { buildings } = makeLayout('magic', tier);
    assert.equal(buildings.filter((b) => b.capitalLandmark).length, 0, `${tier} has no landmark`);
  }
  const preserved = makeLayout('demon', 'capital', { preserveStructure: true });
  assert.equal(preserved.buildings.filter((b) => b.capitalLandmark).length, 0,
    'structure-preserved plans keep their authored roster');
});
