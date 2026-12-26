import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import {
  AREA_PER_RESIDENT_M2,
  InhabitedIslandRegistry,
  carryingCapacity,
  isHabitat,
  settlementTypeFor,
  visualBuildingCount,
} from '../src/world/InhabitedIslands.js';
import { createIslandSettlementBlueprint } from '../src/world/blueprints.js';
import { buildingCorners, localToWorld } from '../src/world/building-geometry.js';
import { getDoorSpec } from '../src/world/building-interior.js';
import { InhabitedSettlementField } from '../src/world/InhabitedSettlementField.js';

test('inhabited registry selects ten percent of habitable land deterministically', () => {
  const catalog = new IslandCatalog('SEA-2026', { includeFlying: false });
  const first = new InhabitedIslandRegistry('SEA-2026', catalog);
  const second = new InhabitedIslandRegistry('SEA-2026', catalog);
  let third = null;
  try {
    assert.equal(catalog.landCount, 111_100);
    assert.equal(first.stats.habitable, 111_100);
    assert.equal(first.stats.inhabited, 11_110);
    assert.equal(first.stats.ratio, 0.1);
    assert.equal(first.stats.villages + first.stats.cities, first.size);
    assert.equal(first.stats.uninhabitedHabitable, 99_990);
    assert.deepEqual(first.descriptors, second.descriptors);
    catalog.resolve(catalog.get(first.descriptors[0].islandId));
    third = new InhabitedIslandRegistry('SEA-2026', catalog);
    assert.deepEqual(first.descriptors, third.descriptors, 'terrain resolution must not change registry identity');
    assert.equal(new Set(first.descriptors.map((item) => item.islandId)).size, first.size);
    for (const item of first.descriptors) {
      assert.equal(item.kind, 'land');
      assert.ok(item.capacity > 0);
      assert.equal(item.settlementType, settlementTypeFor(catalog.get(item.islandId)));
      assert.equal(item.buildingCount, visualBuildingCount(item.capacity, item.settlementType));
      assert.ok(item.buildingCount > 0 && item.buildingCount <= 80);
    }
    assert.equal(first.stats.populationCapacity, first.descriptors.reduce((sum, item) => sum + item.capacity, 0));
    const nearest = first.descriptors[0];
    assert.ok(first.nearby(nearest, 0).some((item) => item.id === nearest.id));
    assert.ok(first.inRect({
      minX: nearest.x + 1, maxX: nearest.x - 1,
      minZ: nearest.z + 1, maxZ: nearest.z - 1,
    }).some((item) => item.id === nearest.id));
  } finally {
    third?.dispose();
    first.dispose();
    second.dispose();
    catalog.dispose();
  }
});

test('capacity and settlement rules distinguish land, area, and size', () => {
  assert.equal(AREA_PER_RESIDENT_M2, 250);
  assert.equal(carryingCapacity({ area: 0 }), 0);
  assert.equal(carryingCapacity({ area: 249 }), 0);
  assert.equal(carryingCapacity({ area: 250 }), 1);
  assert.equal(carryingCapacity({ area: 1_000 }), 4);
  assert.equal(isHabitat({ kind: 'land', area: 250 }), true);
  assert.equal(isHabitat({ kind: 'land', area: 249 }), false);
  assert.equal(isHabitat({ kind: 'flying', area: 1_000_000 }), false);
  assert.equal(settlementTypeFor({ kind: 'land', area: 1_000, category: 'small' }), 'village');
  assert.equal(settlementTypeFor({ kind: 'land', area: 100_000, category: 'large' }), 'city');
  assert.equal(settlementTypeFor({ kind: 'land', area: 1_000_000, category: 'giant' }), 'city');
  assert.equal(visualBuildingCount(0), 0);
  assert.ok(visualBuildingCount(16_000, 'city') <= 80);
});

test('island blueprints use the island top and fit every building footprint', (context) => {
  const catalog = new IslandCatalog('SEA-2026', { includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  context.after(() => {
    registry.dispose();
    catalog.dispose();
  });
  const descriptor = registry.descriptors.find((item) => item.category === 'small');
  const blueprint = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
  const repeated = createIslandSettlementBlueprint('SEA-2026', descriptor, catalog);
  assert.deepEqual(blueprint, repeated);
  assert.equal(blueprint.islandId, descriptor.islandId);
  assert.ok(blueprint.buildings.length > 0);
  assert.equal(blueprint.buildings.length, descriptor.buildingCount);
  const island = catalog.get(descriptor.islandId);
  for (const building of blueprint.buildings) {
    const corners = buildingCorners(building, 0.15);
    for (const corner of corners) {
      assert.ok(Math.hypot(corner.x - island.x, corner.z - island.z) <= island.radius + 0.2);
      assert.equal(catalog.heightAt(corner.x, corner.z), island.topY);
    }
    assert.ok(building.position.y >= Math.max(...corners.map((corner) => catalog.heightAt(corner.x, corner.z))));
  }
});

test('detailed settlements stream, collide, and dispose without changing the registry', (context) => {
  const scene = new THREE.Scene();
  const catalog = new IslandCatalog('SEA-2026', { includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const village = registry.descriptors.find((item) => item.settlementType === 'village');
  const city = registry.descriptors.find((item) => item.settlementType === 'city');
  const field = new InhabitedSettlementField(scene, 'SEA-2026', {
    registry,
    catalog,
    position: village,
    renderRadius: 100,
    maxLoaded: 1,
  });
  context.after(() => {
    field.dispose();
    registry.dispose();
    catalog.dispose();
  });
  assert.equal(field.loadedCount, 1);
  assert.equal(field.items.has(village.id), true);
  assert.equal(field.stats.total, registry.size);
  assert.ok(field.stats.buildings > 0);
  assert.ok(field.textureLibrary, 'streaming keeps procedural textures when overrides are absent');
  assert.ok(field.materials.villageWall.map, 'streamed walls retain their procedural colour map');
  assert.ok(field.materials.villageRoof.map || field.materials.villageRoof.bumpMap, 'streamed roofs retain a procedural fallback');
  let meshes = 0;
  field.group.traverse((object) => { if (object.isMesh) meshes += 1; });
  assert.ok(meshes > 0, 'a streamed settlement must contain real 3D meshes');
  const item = field.items.get(village.id);
  assert.ok(item.blueprint.buildings.every((building) => Boolean(building.variant)));
  assert.deepEqual(
    item.group.userData.buildingVariants,
    [...new Set(item.blueprint.buildings.map((building) => building.variant))].sort(),
  );
  let interiorBatches = 0;
  item.group.traverse((object) => {
    if (!object.isMesh || !object.userData.interior) return;
    interiorBatches += 1;
    assert.equal(object.userData.buildingIds.length, 1);
    assert.ok(item.blueprint.buildings.some((building) => building.id === object.userData.buildingIds[0]));
  });
  assert.ok(interiorBatches > 0, 'streamed interiors retain per-building LOD ownership');
  const building = item.blueprint.buildings[0];
  const door = getDoorSpec(building);
  const wall = localToWorld(building, building.width / 2 - 0.09, 0);
  const inside = localToWorld(building, door.x, door.z - 0.4);
  assert.equal(field.isBlocked(wall.x, wall.z, building.position.y + 1.65), true);
  assert.equal(field.isBlocked(inside.x, inside.z, building.position.y + 1.65), false);
  assert.equal(field.isBlocked(building.position.x + 1000, building.position.z + 1000), false);
  assert.equal(field.isRoad(village.x, village.z), true);
  assert.equal(field.nearestSettlement(village, 10).descriptor.id, village.id);

  let disposedGeometries = 0;
  item.group.traverse((object) => {
    if (object.isMesh) object.geometry.addEventListener('dispose', () => { disposedGeometries += 1; });
  });
  field.update(1, city, { instant: true });
  assert.equal(field.items.has(village.id), false);
  assert.equal(field.items.has(city.id), true);
  assert.equal(field.stats.cities, 1);
  assert.ok(disposedGeometries > 0);
  assert.ok(field.loadedCount <= 1);
  const cityItem = field.items.get(city.id);
  assert.ok(cityItem.blueprint.buildings.every((building) => Boolean(building.variant)));
  assert.ok(cityItem.group.userData.buildingVariants.length > 0);
  assert.equal(cityItem.group.position.x, city.x);
  assert.equal(cityItem.group.position.z, city.z);
  cityItem.group.traverse((object) => {
    if (!object.isMesh) return;
    const positions = object.geometry.getAttribute('position');
    for (let index = 0; index < positions.count; index += 1) {
      assert.ok(Math.abs(positions.getX(index)) < city.radius * 2 + 100, 'vertices must remain island-local');
      assert.ok(Math.abs(positions.getZ(index)) < city.radius * 2 + 100, 'vertices must remain island-local');
    }
  });
  field.setQuality(false);
  field.group.traverse((object) => {
    if (object.userData.kitDetail === 'high') assert.equal(object.visible, false);
  });
  field.setQuality(true);
  field.group.traverse((object) => {
    if (object.userData.kitDetail === 'high') assert.equal(object.visible, true);
  });
  field.setViewPosition({ x: city.x + 10_000, z: city.z + 10_000 });
  cityItem.group.traverse((object) => {
    if (object.isMesh && object.userData.interior) assert.equal(object.visible, false);
  });
  field.setViewPosition(cityItem.blueprint.buildings[0].position);
  let visibleInterior = 0;
  cityItem.group.traverse((object) => {
    if (object.isMesh && object.userData.interior && object.visible) visibleInterior += 1;
  });
  assert.ok(visibleInterior > 0, 'approaching a streamed building restores its interior batches');
  field.dispose();
  assert.equal(field.items.size, 0);
  assert.equal(field.group.parent, null);
  assert.equal(registry.size, 11_110);
  assert.ok(Number.isFinite(catalog.heightAt(city.x, city.z)));
});
