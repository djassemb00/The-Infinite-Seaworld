import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BuildingPartKit } from '../src/world/building-kit.js';
import {
  BUILDING_VARIANTS,
  addBuildingVariantDetails,
  buildingVariantFor,
} from '../src/world/building-variants.js';
import { createSpawnVerticalSlice } from '../src/world/blueprints.js';
import { SettlementField } from '../src/world/Settlements.js';
import { getDoorSpec } from '../src/world/building-interior.js';
import { localToWorld } from '../src/world/building-geometry.js';

const VARIANT_MARKERS = {
  shop: 'shop-awning',
  workshop: 'workshop-chimney',
  villa: 'villa-balcony',
  bathhouse: 'bath-basin',
  watchtower: 'watch-balcony',
  boathouse: 'boat-door',
  lighthouse: 'lighthouse-light',
  tavern: 'tavern-awning',
  granary: 'granary-bin',
  inn: 'inn-porch',
  factory: 'factory-chimney',
  observatory: 'observatory-telescope',
  castle: 'castle-battlement',
};

function testBuilding(variant) {
  return {
    id: `test-${variant}`,
    type: variant === 'watchtower' || variant === 'lighthouse' ? 'tower' : 'flat',
    variant,
    style: 'island',
    width: 3,
    depth: 2.4,
    height: variant === 'watchtower' || variant === 'lighthouse' ? 4.2 : 3,
    roofHeight: 0.9,
    roofStyle: variant === 'watchtower' || variant === 'lighthouse' ? 'hip' : 'flat',
    floors: 1,
    doorOffset: 0,
  };
}

function testMaterials() {
  const material = (color) => new THREE.MeshStandardMaterial({ color });
  return {
    wall: material(0xf3e6c8),
    walls: [material(0xf3e6c8)],
    roof: material(0xd57b52),
    roofVariants: { tile: material(0xd57b52) },
    dome: material(0x4f9b91),
    foundation: material(0xb87960),
    plinth: material(0xd49a76),
    trunk: material(0x65452f),
    door: material(0x6b4930),
    window: material(0x5b9ba4),
    shutter: material(0x3f8f8a),
    water: material(0x4c9ca5),
    light: material(0xffd37a),
    leaf: material(0x477b4c),
  };
}

test('building roles are deterministic and never change the structural layout', () => {
  const first = createSpawnVerticalSlice('SEA-2026');
  const second = createSpawnVerticalSlice('SEA-2026');
  assert.deepEqual(first, second);
  assert.ok(first.settlement.buildings.length > 0);
  for (const building of first.settlement.buildings) {
    assert.ok(BUILDING_VARIANTS[building.variant], `unknown role ${building.variant}`);
    assert.equal(
      buildingVariantFor(building, { style: building.style, settlementType: 'village' }),
      building.variant,
    );
  }
  const original = first.settlement.buildings[0];
  const snapshot = structuredClone(original);
  buildingVariantFor(original, { style: original.style, settlementType: 'village' });
  assert.deepEqual(original, snapshot, 'role selection must not mutate layout data');
});

test('every specialised role emits finite modular geometry with its own silhouette', (context) => {
  const kit = new BuildingPartKit();
  const materials = testMaterials();
  const materialList = [...new Set(Object.values(materials).flatMap((value) => {
    if (value?.isMaterial) return [value];
    if (Array.isArray(value)) return value;
    return Object.values(value ?? {});
  }))].filter((material) => material?.isMaterial);
  context.after(() => {
    kit.dispose();
    for (const material of materialList) material.dispose();
  });

  for (const [variant, marker] of Object.entries(VARIANT_MARKERS)) {
    const group = new THREE.Group();
    addBuildingVariantDetails(kit, group, testBuilding(variant), materials);
    assert.equal(group.userData.buildingVariant, variant);
    assert.ok(group.children.length > 0, `${variant} needs distinctive parts`);
    const meshes = [];
    group.traverse((child) => { if (child.isMesh) meshes.push(child); });
    assert.ok(meshes.some((child) => child.name.includes(marker)), `${variant} is missing ${marker}`);
    for (const child of meshes) {
      const positions = child.geometry.getAttribute('position');
      assert.ok(positions, `${variant} part needs positions`);
      for (let index = 0; index < positions.count; index += 1) {
        assert.ok(Number.isFinite(positions.getX(index)));
        assert.ok(Number.isFinite(positions.getY(index)));
        assert.ok(Number.isFinite(positions.getZ(index)));
      }
    }
  }
});

test('the authored village renders varied roles with solid walls and enterable rooms', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const buildings = field.blueprint.settlement.buildings;
  const roles = new Set(buildings.map((building) => building.variant));
  assert.ok(roles.has('shop'));
  assert.ok(roles.has('workshop'));
  assert.ok(roles.has('villa'));
  assert.ok(roles.has('bathhouse'));
  assert.ok(roles.has('boathouse'));
  assert.ok(roles.has('watchtower'));
  for (const variant of ['tavern', 'granary', 'inn', 'factory', 'observatory', 'castle']) {
    assert.ok(roles.has(variant), `authored village should include ${variant}`);
  }
  assert.ok(field.buildingKit.stats.parts['shop-awning'] > 0);
  assert.ok(field.buildingKit.stats.parts['workshop-chimney'] > 0);
  assert.ok(field.buildingKit.stats.parts['lighthouse-light'] === undefined);
  for (const building of buildings) {
    const door = getDoorSpec(building);
    const wall = localToWorld(building, building.width / 2 - 0.09, 0);
    const inside = localToWorld(building, door.x, door.z - 0.4);
    assert.equal(field.isBlocked(wall.x, wall.z, building.position.y + 1.65), true, `${building.id} needs a solid exterior wall`);
    assert.equal(field.isBlocked(inside.x, inside.z, building.position.y + 1.65), false, `${building.id} needs an enterable room`);
  }
});
