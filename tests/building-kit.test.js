import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BuildingPartKit, BUILDING_KIT_VERSION } from '../src/world/building-kit.js';
import { SettlementField } from '../src/world/Settlements.js';

test('building kit caches reusable geometries and disposes its pack', () => {
  const kit = new BuildingPartKit();
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial();
  try {
    const first = kit.box(group, material, [1, 2, 3], [0, 0, 0], 'first');
    const second = kit.box(group, material, [1, 2, 3], [2, 0, 0], 'second');
    assert.strictEqual(first.geometry, second.geometry);
    assert.equal(first.userData.sharedGeometry, true);
    assert.equal(kit.stats.version, BUILDING_KIT_VERSION);
    assert.equal(kit.stats.geometries, 1);
    assert.equal(kit.stats.parts.box, 2);
  } finally {
    kit.dispose();
    material.dispose();
  }
  assert.equal(kit.geometryCache.size, 0);
});

test('merging kit parts preserves shared geometries until pack disposal', () => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  const geometries = [...field.buildingKit.geometryCache.values()];
  let disposed = 0;
  for (const geometry of geometries) geometry.addEventListener('dispose', () => { disposed += 1; });
  assert.equal(disposed, 0, 'merging must not dispose shared source geometries');
  field.dispose();
  assert.equal(disposed, geometries.length);
});

test('settlement interior batches retain ownership and restore near rooms', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const buildings = field.blueprint.settlement.buildings;
  const ids = new Set(buildings.map((building) => building.id));
  const interiorBatches = [];
  field.group.traverse((object) => {
    if (!object.isMesh || !object.userData.interior) return;
    interiorBatches.push(object);
    assert.equal(object.userData.buildingIds.length, 1);
    assert.ok(ids.has(object.userData.buildingIds[0]));
  });
  assert.ok(interiorBatches.length > 0);

  field.setViewPosition({ x: 10_000, z: 10_000 });
  for (const batch of interiorBatches) assert.equal(batch.visible, false);
  let visibleFoundation = false;
  field.group.traverse((object) => {
    if (object.name.endsWith('-foundation') && object.visible) visibleFoundation = true;
  });
  assert.ok(visibleFoundation, 'distance LOD must not remove structural foundations');

  const target = buildings[0];
  field.setViewPosition(target.position);
  const targetBatches = interiorBatches.filter((batch) => batch.userData.buildingIds.includes(target.id));
  assert.ok(targetBatches.length > 0);
  for (const batch of targetBatches) assert.equal(batch.visible, true, batch.name);

  field.setQuality(false);
  for (const batch of targetBatches) {
    assert.equal(batch.visible, batch.userData.kitDetail !== 'high');
  }
  field.setQuality(true);
  for (const batch of targetBatches) assert.equal(batch.visible, true);
});

test('settlement kit exposes modular details and quality toggles only high detail', (context) => {
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => field.dispose());
  const buildingGroup = field.group.children.find((object) => object.name === field.blueprint.settlement.buildings[0].id);
  assert.equal(buildingGroup.userData.buildingKitModular, true);
  assert.equal(buildingGroup.userData.buildingKitVersion, BUILDING_KIT_VERSION);
  // Consolidated kit: decorative corner/floor-band trim was removed and each
  // window is one authored unit (or a 3-part fallback), so loose trim parts
  // must stay well below the window count instead of dwarfing it.
  const parts = field.buildingKit.stats.parts;
  assert.equal(parts.quoins || 0, 0);
  assert.equal(parts.cornice || 0, 0);
  assert.equal(parts['foundation-trim'] || 0, 0);
  assert.equal(parts['floor-detail'] || 0, 0);
  assert.ok(parts.window > 0);
  assert.ok((parts['window-trim'] || 0) < parts.window * 3);

  let highDetail = 0;
  let structuralDetail = 0;
  field.group.traverse((object) => {
    if (!object.isMesh) return;
    if (object.userData.kitDetail === 'high') highDetail += 1;
    else structuralDetail += 1;
  });
  assert.ok(highDetail > 0);
  assert.ok(structuralDetail > 0);

  field.setQuality(false);
  field.group.traverse((object) => {
    if (object.userData.kitDetail === 'high') assert.equal(object.visible, false);
  });
  field.setQuality(true);
  field.group.traverse((object) => {
    if (object.userData.kitDetail === 'high') assert.equal(object.visible, true);
  });
});
