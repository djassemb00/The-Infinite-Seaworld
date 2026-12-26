import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILDING_SIZE_CLASSES,
  applyBuildingSize,
  isLargeBuilding,
  normalizeSizeClass,
  sizeClassFor,
} from '../src/world/building-sizes.js';
import { createSpawnVerticalSlice } from '../src/world/blueprints.js';
import {
  courtyardDimensions,
  getDoorSpec,
  getFurnitureSpecs,
  getGtaTransition,
  getPartitionSpec,
  isBuildingBlocked,
} from '../src/world/building-interior.js';
import { localToWorld } from '../src/world/building-geometry.js';

test('size classes are deterministic and scale footprints before placement', () => {
  const keys = Array.from({ length: 160 }, (_, index) => `candidate-${index}`);
  const classes = new Set(keys.map((key) => sizeClassFor(key, 'flat')));
  assert.deepEqual([...classes].sort(), ['landmark', 'large', 'medium', 'small']);
  for (const key of keys) assert.equal(sizeClassFor(key, 'flat'), sizeClassFor(key, 'flat'));

  const base = { width: 4, depth: 3, roofHeight: 0.45, domeRadius: 1, floors: 1 };
  const medium = applyBuildingSize(base, 'medium', 'flat');
  const large = applyBuildingSize(base, 'large', 'flat');
  const landmark = applyBuildingSize(base, 'landmark', 'flat');
  assert.ok(large.width > medium.width && large.depth > medium.depth);
  assert.ok(landmark.width > large.width && landmark.depth > large.depth);
  assert.ok(landmark.roofHeight > large.roofHeight);
  assert.equal(large.floors, 1, 'low-rise interiors do not gain inaccessible upper rooms');
  assert.equal(applyBuildingSize(base, 'small', 'tower').floors, 1);
  assert.equal(applyBuildingSize(base, 'large', 'tower').floors, 2);
  assert.equal(applyBuildingSize(base, 'landmark', 'tower').floors, 3);
  assert.equal(normalizeSizeClass('unknown'), 'medium');
  assert.equal(isLargeBuilding({ sizeClass: 'large' }), true);
  assert.equal(isLargeBuilding({}), false);
  assert.equal(BUILDING_SIZE_CLASSES.medium.footprint, 1);
});

test('generated settlements contain all size classes without changing blueprint version', () => {
  const first = createSpawnVerticalSlice('SEA-2026');
  const second = createSpawnVerticalSlice('SEA-2026');
  assert.deepEqual(first, second);
  assert.equal(first.version, 1);
  const buildings = first.settlement.buildings;
  assert.ok(buildings.length >= 16);
  assert.ok(buildings.some((building) => building.sizeClass === 'large'));
  assert.ok(buildings.some((building) => building.sizeClass === 'landmark'));
  assert.ok(buildings.every((building) => BUILDING_SIZE_CLASSES[building.sizeClass]));
  assert.ok(buildings.some((building) => building.height > 6), 'large towers remain tall landmarks');
});

test('larger generated rooms retain core furnishings and a walkable entrance route', () => {
  const buildings = createSpawnVerticalSlice('SEA-2026').settlement.buildings;
  const nonSolid = new Set(['rug', 'goods', 'towel', 'oars', 'star-chart', 'tool-rack', 'weapon-rack']);
  assert.ok(buildings.length >= 40);
  for (const building of buildings) {
    assert.ok(building.width >= 4 && building.depth >= 4, `${building.id} needs a usable interior footprint`);
    // GTA-style buildings keep their real room in the separate interior
    // pseudo-building; facade and room are checked against their own dims.
    const room = building.gtaInterior || building;
    const furniture = getFurnitureSpecs(room);
    assert.ok(furniture.length >= 3, `${building.id} needs more than a bare room`);
    for (let first = 0; first < furniture.length; first += 1) {
      for (let second = first + 1; second < furniture.length; second += 1) {
        const a = furniture[first];
        const b = furniture[second];
        if (nonSolid.has(a.kind) || nonSolid.has(b.kind)) continue;
        // Pieces on different floors (upper slab vs ground) share XZ freely.
        if (Math.abs((a.baseY ?? 0) - (b.baseY ?? 0)) > 0.1) continue;
        const overlaps = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.015
          && Math.abs(a.z - b.z) < (a.d + b.d) / 2 - 0.015;
        assert.equal(overlaps, false, `${building.id} has overlapping ${a.kind} and ${b.kind}`);
      }
    }
    const kinds = new Set(furniture.map((spec) => spec.kind));
    if (['house', 'villa'].includes(building.variant) && building.type !== 'courtyard') {
      assert.ok(kinds.has('bed') && kinds.has('table'), `${building.id} needs a bed and table`);
    }
    if (building.variant === 'inn') assert.ok(kinds.has('bed') && kinds.has('table'));
    if (building.variant === 'tavern') assert.ok(kinds.has('counter') && kinds.has('table'));
    if (building.type === 'courtyard') {
      const court = courtyardDimensions(building);
      assert.ok(court.openingWidth > building.width * 0.5);
      assert.ok(court.openingDepth > building.depth * 0.55);
    }
    const door = getDoorSpec(room);
    const partition = getPartitionSpec(room);
    const routeEnd = partition ? partition.z + 0.12 : -0.12;
    for (let z = door.z - 0.18; z >= routeEnd; z -= 0.12) {
      const point = localToWorld(room, door.x, z);
      assert.equal(
        isBuildingBlocked(room, point.x, point.z, room.position.y + 1.65),
        false,
        `${building.id} has furniture blocking its entrance route at z=${z}`,
      );
    }
    if (building.gtaInterior) {
      const facadeDoor = getDoorSpec(building);
      const facadePoint = localToWorld(building, facadeDoor.x, facadeDoor.z);
      assert.equal(
        isBuildingBlocked(building, facadePoint.x, facadePoint.z, building.position.y + 1.65),
        true,
        `${building.id} GTA facade door must stay shut (transition trigger instead)`,
      );
      const arrival = getGtaTransition(building, false);
      assert.equal(
        isBuildingBlocked(building, arrival.x, arrival.z, arrival.y),
        false,
        `${building.id} GTA entry arrival must be walkable inside the separate room`,
      );
    }
  }
});

test('new building roles keep furniture collision out of the entrance aisle', () => {
  for (const variant of ['tavern', 'granary', 'inn', 'factory', 'observatory', 'castle']) {
    const building = {
      id: `size-test-${variant}`,
      type: 'flat',
      variant,
      sizeClass: 'large',
      position: { x: 0, y: 0, z: 0 },
      width: 5,
      depth: 4,
      height: 3.2,
      roofHeight: 0.9,
      roofStyle: 'flat',
      floors: 1,
      doorOffset: 0,
      rotation: 0.35,
    };
    const door = getDoorSpec(building);
    const inside = localToWorld(building, door.x, door.z - 0.4);
    assert.ok(getFurnitureSpecs(building).length > 0, `${variant} needs interior furnishings`);
    assert.equal(
      isBuildingBlocked(building, inside.x, inside.z, building.position.y + 1.65),
      false,
      `${variant} must retain a traversable doorway`,
    );
  }
});
