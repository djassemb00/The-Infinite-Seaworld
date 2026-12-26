import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  INTERIOR_DETAIL_DISTANCE,
  updateBuildingDetailVisibility,
} from '../src/world/building-lod.js';

function mesh(userData) {
  const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  object.userData = userData;
  return object;
}

test('interior LOD restores nearby rooms without hiding exterior quality parts', () => {
  const group = new THREE.Group();
  const buildings = [
    { id: 'near', position: { x: 0, z: 0 } },
    { id: 'far', position: { x: 100, z: 0 } },
  ];
  const nearBase = mesh({ interior: true, buildingIds: ['near'], kitDetail: 'base' });
  const nearHigh = mesh({ interior: true, buildingIds: ['near'], kitDetail: 'high' });
  const farBase = mesh({ interior: true, buildingIds: ['far'], kitDetail: 'base' });
  const exteriorHigh = mesh({ kitDetail: 'high' });
  group.add(nearBase, nearHigh, farBase, exteriorHigh);

  updateBuildingDetailVisibility(group, buildings, { x: 0, z: 0 }, true);
  assert.equal(nearBase.visible, true);
  assert.equal(nearHigh.visible, true);
  assert.equal(farBase.visible, false);
  assert.equal(exteriorHigh.visible, true);

  updateBuildingDetailVisibility(group, buildings, { x: 1000, z: 1000 }, true);
  assert.equal(nearBase.visible, false);
  assert.equal(nearHigh.visible, false);
  assert.equal(farBase.visible, false);
  assert.equal(exteriorHigh.visible, true, 'exterior detail is not distance-culled by room LOD');

  updateBuildingDetailVisibility(group, buildings, { x: 0, z: 0 }, false);
  assert.equal(nearBase.visible, true);
  assert.equal(nearHigh.visible, false, 'quality and distance LOD combine');
  assert.equal(exteriorHigh.visible, false);

  updateBuildingDetailVisibility(group, buildings, { x: 0, z: INTERIOR_DETAIL_DISTANCE + 1 }, true);
  assert.equal(nearBase.visible, false, 'the distance threshold is explicit');
});

test('interior batches without an owning building fail closed while positioned', () => {
  const group = new THREE.Group();
  const interior = mesh({ interior: true, buildingIds: [], kitDetail: 'base' });
  const exterior = mesh({ kitDetail: 'base' });
  group.add(interior, exterior);
  updateBuildingDetailVisibility(group, [], { x: 0, z: 0 }, true);
  assert.equal(interior.visible, false);
  assert.equal(exterior.visible, true);
});
