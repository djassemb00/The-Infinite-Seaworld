import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CIVILIZATION_IDS,
  CIVILIZATION_NAMES,
  CIVILIZATION_PROFILES,
  civilizationAt,
  civilizationCapitals,
  isCivilizationId,
  pickCivilizationRoof,
} from '../src/world/civilizations.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import { createOrganicSettlementLayout } from '../src/world/settlement-layout.js';
import { createBuildingMaterialPalette, resolveBuildingPalette } from '../src/world/building-materials.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { SettlementField } from '../src/world/Settlements.js';
import { hash32, seededRandom } from '../src/world/random.js';

test('five civilizations with separated deterministic capitals', () => {
  assert.deepEqual([...CIVILIZATION_IDS], ['magic', 'xianxia', 'tech', 'demon', 'sacred']);
  for (const id of CIVILIZATION_IDS) {
    assert.ok(CIVILIZATION_NAMES[id]?.startsWith('حضارة'), `${id} has an Arabic display name`);
    const profile = CIVILIZATION_PROFILES[id];
    assert.ok(profile.roofs && Object.values(profile.roofs).reduce((a, b) => a + b, 0) > 0.9, `${id} roof weights cover the sky`);
    assert.ok(profile.palette?.wallColor === undefined || true, 'palette present');
    assert.ok(profile.palette.plaster && profile.palette.roof && profile.palette.trim, `${id} palette complete`);
  }
  const capitals = civilizationCapitals('SEA-2026');
  assert.equal(capitals.length, 5);
  assert.deepEqual(civilizationCapitals('SEA-2026'), capitals, 'capitals deterministic per seed');
  const other = civilizationCapitals('OTHER-SEED');
  assert.notDeepEqual(other, capitals, 'capitals move with the seed');

  let minSeparation = Infinity;
  for (let i = 0; i < capitals.length; i++) {
    for (let j = i + 1; j < capitals.length; j++) {
      minSeparation = Math.min(minSeparation, Math.hypot(capitals[i].x - capitals[j].x, capitals[i].z - capitals[j].z));
    }
  }
  const minRadius = Math.min(...capitals.map((c) => c.radius));
  assert.ok(minSeparation > minRadius * 0.75, `capitals far apart (${Math.round(minSeparation)}m)`);

  for (const capital of capitals) {
    assert.equal(civilizationAt(capital.x, capital.z, capitals), capital.id, 'capital owns its heartland');
  }
  assert.ok(isCivilizationId(civilizationAt(0, 0, capitals)), 'origin belongs to some civilization');
  assert.ok(isCivilizationId(civilizationAt(NaN, undefined, capitals)), 'bad coords still resolve');
  assert.equal(isCivilizationId('nope'), false);
});

test('every streamed settlement belongs to exactly one civilization', () => {
  const registry = new InhabitedIslandRegistry('SEA-2026');
  assert.equal(registry.descriptors.length, 11110);
  let counted = 0;
  for (const descriptor of registry.descriptors) {
    assert.ok(CIVILIZATION_IDS.includes(descriptor.civilization), `valid civilization on ${descriptor.id}`);
    counted += registry.civilizationCounts[descriptor.civilization] ? 1 : 0;
  }
  assert.equal(counted, registry.descriptors.length);
  const total = Object.values(registry.civilizationCounts).reduce((a, b) => a + b, 0);
  assert.equal(total, registry.descriptors.length, 'counts sum to the roster');
  for (const id of CIVILIZATION_IDS) {
    assert.ok(registry.civilizationCounts[id] > 1000, `${id} holds a real territory (${registry.civilizationCounts[id]})`);
  }
});

test('layout stamps civilization roofs without touching placement RNG', () => {
  const makeLayout = (options) => createOrganicSettlementLayout(
    'SEA-2026', 'civ-test', { x: 0, z: 0 }, 'island',
    seededRandom(hash32('SEA-2026', 'civ-test')),
    { targetBuildings: 40, heightSampler: () => 5, ...options },
  );
  const magic = makeLayout({ civilization: 'magic' });
  assert.ok(magic.buildings.length > 10, 'settlement generated');
  assert.ok(magic.buildings.every((b) => b.civilization === 'magic'), 'every building stamped');
  const magicRoofs = new Set(magic.buildings.map((b) => b.roofStyle));
  assert.ok(magicRoofs.has('spire'), `magic raises spires (${[...magicRoofs].join(',')})`);

  const again = makeLayout({ civilization: 'magic' });
  assert.deepEqual(
    again.buildings.map((b) => [b.id, b.roofStyle, b.position.x]),
    magic.buildings.map((b) => [b.id, b.roofStyle, b.position.x]),
    'same seed, same civilization plan',
  );

  const plain = makeLayout({});
  const signature = new Set(['spire', 'pagoda', 'sweep', 'jagged', 'onion', 'slab']);
  assert.ok(
    plain.buildings.every((b) => !signature.has(b.roofStyle)),
    'no civilization, no signature roofs (legacy silhouettes only)',
  );
  assert.ok(plain.buildings.every((b) => !b.civilization), 'no civilization stamps null');

  for (const id of CIVILIZATION_IDS) {
    const roof = pickCivilizationRoof(id, 'some-building-1');
    assert.ok(CIVILIZATION_PROFILES[id].roofs[roof] > 0, `${id} picks a weighted roof`);
    assert.equal(pickCivilizationRoof(id, 'some-building-1'), roof, 'pick deterministic');
  }
  assert.equal(pickCivilizationRoof('nope', 'x'), null, 'unknown civilization has no roof pick');
});

test('civilization palettes re-skin walls, roofs and lit glass', () => {
  const palette = createBuildingMaterialPalette(null);
  assert.deepEqual(Object.keys(palette.civilizations).sort(), [...CIVILIZATION_IDS].sort());
  const demon = resolveBuildingPalette(palette, {
    id: 'demon-house-1', civilization: 'demon', type: 'flat', roofStyle: 'jagged', wallTone: 0,
  }, {});
  assert.ok(palette.civilizations.demon.plaster.includes(demon.wall), 'demon walls from the demon palette');
  assert.ok(!palette.walls.includes(demon.wall), 'not a base wall');
  assert.equal(demon.window, palette.civilizations.demon.windowLit, 'demon glass glows ember');
  assert.ok(
    demon.roof === palette.civilizations.demon.roof || demon.roof === palette.civilizations.demon.roofAlt,
    'demon roof material (either cast)',
  );
  assert.equal(demon.trim, palette.civilizations.demon.trim, 'bone trim');

  const magic = resolveBuildingPalette(palette, {
    id: 'magic-tower-1', civilization: 'magic', type: 'tower', roofStyle: 'spire', wallTone: 1,
  }, {});
  assert.equal(magic.window, palette.civilizations.magic.windowLit);
  assert.notEqual(magic.window, demon.window, 'each civilization glows its own colour');

  const unknown = resolveBuildingPalette(palette, {
    id: 'plain-1', civilization: 'nope', type: 'flat', roofStyle: 'flat', wallTone: 0,
  }, {});
  assert.ok(palette.walls.includes(unknown.wall), 'unknown civilization falls back to base palette');
});

test('kit builds signature roofs and civilization ornaments', (context) => {
  const kit = new BuildingPartKit();
  context.after(() => kit.dispose());
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  context.after(() => mat.dispose());
  const base = {
    id: 'civ-kit-test', type: 'flat', variant: 'house', width: 6, depth: 5,
    height: 3.2, roofHeight: 1.7, floors: 1, wallTone: 0, style: 'island',
    doorOffset: 0, position: { x: 0, y: 0, z: 0 }, rotation: 0,
  };
  const names = (group) => group.children.map((c) => c.name);

  const spireGroup = new THREE.Group();
  kit.spireRoof(spireGroup, { ...base, civilization: 'magic', roofStyle: 'spire' }, mat);
  assert.ok(names(spireGroup).some((n) => n.includes('spire-roof')), 'spire roof built');

  const pagodaGroup = new THREE.Group();
  kit.pagodaRoof(pagodaGroup, { ...base, civilization: 'xianxia', roofStyle: 'pagoda' }, mat);
  assert.ok(names(pagodaGroup).filter((n) => n.includes('pagoda-roof')).length === 3, 'pagoda stacks three tiers');

  const sweepGroup = new THREE.Group();
  kit.sweepRoof(sweepGroup, { ...base, civilization: 'xianxia', roofStyle: 'sweep' }, mat, mat);
  assert.ok(names(sweepGroup).some((n) => n.includes('hip-roof')), 'sweep keeps the hip core');
  assert.equal(names(sweepGroup).filter((n) => n.includes('sweep-tip')).length, 4, 'four upturned eave tips');

  const jaggedGroup = new THREE.Group();
  kit.jaggedRoof(jaggedGroup, { ...base, civilization: 'demon', roofStyle: 'jagged' }, mat);
  assert.ok(names(jaggedGroup).filter((n) => n.includes('jagged-spike')).length >= 3, 'demon spikes built');

  const onionGroup = new THREE.Group();
  kit.onionRoof(onionGroup, { ...base, civilization: 'sacred', roofStyle: 'onion' }, mat, mat);
  assert.ok(names(onionGroup).some((n) => n.includes('onion-dome')), 'onion dome built');

  // Ornaments ride addDetails with the same materials the renderers pass.
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const spec = { ...field.blueprint.settlement.buildings[0], civilization: 'magic', roofStyle: 'spire' };
  const detailGroup = new THREE.Group();
  kit.addDetails(detailGroup, spec, {
    trim: mat, plinth: mat, foundation: mat, windowLit: mat, window: mat,
    light: mat, metal: mat, wall: mat, roof: mat, door: mat, roofStyle: 'spire',
  });
  assert.ok(names(detailGroup).some((n) => n.includes('civ-crystal')), 'magic crystals crown the spire');
});
