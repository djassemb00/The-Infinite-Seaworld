import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerController } from '../src/world/PlayerController.js';
import { localToWorld } from '../src/world/building-geometry.js';
import {
  INTERIOR_FLOOR_HEIGHT,
  PLAYER_FURNITURE_CATALOG,
  addPlayerFurniture,
  createLighthouseWallGeometry,
  findPlayerFurnitureAt,
  findSeatSpec,
  getBuildingFloor,
  getDoorSpec,
  getFurnitureSpecs,
  getGtaRoomLampSpecs,
  getInteriorCeilingHeight,
  getLampRecordFor,
  getLampStatesSnapshot,
  getPartitionRects,
  getPartitionSpec,
  getRoomDividerRects,
  getRoomDividerSpec,
  getPlayerFurnitureSnapshot,
  getPlayerFurnitureSpecs,
  getWindowSpecs,
  getWallRects,
  isBuildingBlocked,
  isDoorPassable,
  isLampOn,
  lampKeyFor,
  lampVisibleFactor,
  makePlayerFurnitureSpec,
  partitionDoorKeyFor,
  registerDoorPivot,
  registerLampLight,
  removePlayerFurnitureAt,
  resetLampStates,
  resetPlayerFurniture,
  restoreLampStates,
  restorePlayerFurniture,
  seatEyeHeight,
  setDoorOpen,
  toggleDoor,
  toggleLamp,
  updateDoorPivots,
  validatePlayerFurniturePlacement,
  worldToBuildingLocal,
} from '../src/world/building-interior.js';

function makeBuilding(overrides = {}) {
  return {
    id: 'test-enterable-house',
    type: 'flat',
    variant: 'house',
    position: { x: 10, y: 4, z: 20 },
    width: 4,
    depth: 3.2,
    height: 2.8,
    roofHeight: 0.6,
    roofStyle: 'flat',
    rotation: 0.35,
    floors: 1,
    doorOffset: 0,
    ...overrides,
  };
}

function worldPoint(building, x, z, relativeY = 1.65) {
  const point = localToWorld(building, x, z);
  return { x: point.x, y: building.position.y + relativeY, z: point.z };
}

test('hollow shells have a traversable door, solid walls, glass and a ceiling', () => {
  const building = makeBuilding();
  const door = getDoorSpec(building);
  const outside = worldPoint(building, door.x, door.z + 0.45);
  const inside = worldPoint(building, door.x, door.z - 0.45);
  const wall = worldPoint(building, building.width / 2 - 0.09, 0);
  assert.equal(isBuildingBlocked(building, outside.x, outside.z, outside.y), false);
  assert.equal(isBuildingBlocked(building, inside.x, inside.z, inside.y), false);
  assert.equal(isBuildingBlocked(building, wall.x, wall.z, wall.y), true);

  const window = getWindowSpecs(building).find((spec) => spec.side === 'front');
  assert.ok(window, 'the facade needs a real window opening');
  const windowPoint = worldPoint(building, window.x, window.z, window.centerY);
  assert.equal(isBuildingBlocked(building, windowPoint.x, windowPoint.z, windowPoint.y), true, 'glass is not a doorway');
  assert.ok(getWallRects(building).some((part) => part.minY > 0), 'wall segments must form a lintel/opening');

  const ceiling = worldPoint(building, 0, 0, getInteriorCeilingHeight(building));
  assert.equal(isBuildingBlocked(building, ceiling.x, ceiling.z, ceiling.y), true);
  const aboveRoof = worldPoint(building, 0, 0, building.height + building.roofHeight + 2);
  assert.equal(isBuildingBlocked(building, aboveRoof.x, aboveRoof.z, aboveRoof.y), false);

  const floor = getBuildingFloor(building, inside.x, inside.z);
  assert.equal(floor, building.position.y + INTERIOR_FLOOR_HEIGHT);
  const approach = localToWorld(building, door.x, door.z + 0.4);
  const approachFloor = getBuildingFloor(building, approach.x, approach.z);
  assert.ok(Number.isFinite(approachFloor), 'the entrance needs a walkable approach');
  assert.ok(approachFloor < floor && approachFloor > building.position.y - INTERIOR_FLOOR_HEIGHT);
});

test('wide buildings have a second room with a clear connecting doorway', () => {
  const building = makeBuilding({ width: 5, depth: 4, id: 'test-two-rooms' });
  const partition = getPartitionSpec(building);
  assert.ok(partition);
  assert.equal(getPartitionRects(building).length, 3);
  const opening = worldPoint(building, partition.openingX, partition.z);
  assert.equal(isBuildingBlocked(building, opening.x, opening.z, opening.y), false);
  const wall = worldPoint(building, partition.innerW / 2 - 0.06, partition.z);
  assert.equal(isBuildingBlocked(building, wall.x, wall.z, wall.y), true);
});

test('lighthouse walls keep a real entrance and a closed cylindrical shell', () => {
  const building = makeBuilding({
    id: 'test-lighthouse',
    type: 'tower',
    variant: 'lighthouse',
    width: 3,
    depth: 3,
    height: 4.2,
    roofStyle: 'hip',
  });
  const door = getDoorSpec(building);
  const outside = worldPoint(building, 0, door.z + 0.4);
  const inside = worldPoint(building, 0, door.z - 0.4);
  const wall = worldPoint(building, door.radius, 0);
  assert.equal(isBuildingBlocked(building, outside.x, outside.z, outside.y), false);
  assert.equal(isBuildingBlocked(building, inside.x, inside.z, inside.y), false);
  assert.equal(isBuildingBlocked(building, wall.x, wall.z, wall.y), true);
  const ceiling = worldPoint(building, 0, 0, building.height - 0.12);
  assert.equal(isBuildingBlocked(building, ceiling.x, ceiling.z, ceiling.y), true, 'the lighthouse needs a solid ceiling collider');
  const geometry = createLighthouseWallGeometry(building);
  const positions = geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 1) {
    assert.ok(Number.isFinite(positions.getX(index)));
    assert.ok(Number.isFinite(positions.getY(index)));
    assert.ok(Number.isFinite(positions.getZ(index)));
  }
  geometry.dispose();
});

test('architecture queries do not mutate deterministic blueprint data', () => {
  const building = makeBuilding();
  const snapshot = structuredClone(building);
  getWallRects(building);
  getWindowSpecs(building);
  getPartitionRects(building);
  isBuildingBlocked(building, building.position.x, building.position.z, building.position.y + 1.65);
  assert.deepEqual(building, snapshot);
});

test('player can walk through the doorway and back out without tunnelling', (context) => {
  const previousWindow = globalThis.window;
  const previousInput = globalThis.HTMLInputElement;
  globalThis.window = { addEventListener() {} };
  globalThis.HTMLInputElement = class {};
  context.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousInput === undefined) delete globalThis.HTMLInputElement;
    else globalThis.HTMLInputElement = previousInput;
  });
  const building = makeBuilding({ position: { x: 0, y: 0, z: 0 }, rotation: 0 });
  const player = new PlayerController(
    new THREE.PerspectiveCamera(),
    { addEventListener() {}, setPointerCapture() {} },
    'SEA-2026',
  );
  player.setWorldCollision((x, z, y) => isBuildingBlocked(building, x, z, y));
  player.setWorldHeightSampler((x, z) => {
    const floor = getBuildingFloor(building, x, z);
    return Number.isFinite(floor) ? floor : 0;
  });
  player.setFloorSnap(true);
  const door = getDoorSpec(building);
  const start = localToWorld(building, door.x, door.z + 0.65);
  player.position.set(start.x, 1.65, start.z);
  player.yaw = building.rotation;
  player.keys.add('KeyW');
  player.update(0.05);
  const inside = worldToBuildingLocal(building, player.position.x, player.position.z);
  assert.ok(inside.z < door.z - 0.1, 'W must carry the player through the open door');
  assert.equal(isBuildingBlocked(building, player.position.x, player.position.z, player.position.y), false);

  player.keys.clear();
  player.yaw = building.rotation + Math.PI;
  player.keys.add('KeyW');
  player.update(0.05);
  const outside = worldToBuildingLocal(building, player.position.x, player.position.z);
  assert.ok(outside.z > door.z + 0.1, 'the same doorway must allow exit');
});

test('interactive embedded door can be shut and reopened', () => {
  const building = makeBuilding({ id: 'test-interactive-door-house' });
  const door = getDoorSpec(building);
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  scene.add(pivot);
  registerDoorPivot(building.id, pivot, Math.PI * 0.46, true);
  const atDoor = worldPoint(building, door.x, door.z);
  assert.equal(isBuildingBlocked(building, atDoor.x, atDoor.z, atDoor.y), false, 'default-open door stays traversable');
  setDoorOpen(building.id, false);
  updateDoorPivots(1);
  assert.equal(pivot.rotation.y, 0);
  assert.equal(isBuildingBlocked(building, atDoor.x, atDoor.z, atDoor.y), true, 'shut door blocks the doorway');
  setDoorOpen(building.id, true);
  updateDoorPivots(1);
  assert.ok(Math.abs(pivot.rotation.y - Math.PI * 0.46) < 1e-9);
  assert.equal(isDoorPassable(building.id), true);
  assert.equal(isBuildingBlocked(building, atDoor.x, atDoor.z, atDoor.y), false);
});

test('GTA facade door defaults shut and only passes once swung open', () => {
  const building = makeBuilding({ id: 'test-gta-door-house', gtaInterior: { id: 'test-gta-door-house-interior' } });
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  scene.add(pivot);
  registerDoorPivot(building.id, pivot, -Math.PI * 0.52, false);
  assert.equal(isDoorPassable(building.id), false);
  toggleDoor(building.id);
  updateDoorPivots(0.3);
  assert.equal(isDoorPassable(building.id), false, 'mid-swing door is not passable yet');
  updateDoorPivots(0.3);
  assert.equal(isDoorPassable(building.id), true);
});

test('sitting lookup finds nearby chairs on the same floor', () => {
  const building = makeBuilding({ id: 'test-seat-house', width: 6, depth: 5 });
  const specs = getFurnitureSpecs(building);
  const chair = specs.find((spec) => spec.kind === 'chair');
  assert.ok(chair, 'house layout includes a chair');
  const found = findSeatSpec(building, { x: chair.x + 0.4, z: chair.z }, INTERIOR_FLOOR_HEIGHT + 1.4);
  assert.equal(found?.kind, 'chair');
  assert.ok(seatEyeHeight(chair) > 1.1 && seatEyeHeight(chair) < 1.4);
});

test('partition door defaults open and blocks its opening when shut', () => {
  const building = makeBuilding({ id: 'test-partition-door-house', width: 7, depth: 6, height: 3 });
  const partition = getPartitionSpec(building);
  assert.ok(partition, 'wide house has a partition with a doorway');
  const key = partitionDoorKeyFor(building);
  assert.equal(key, 'test-partition-door-house#partition');
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  scene.add(pivot);
  registerDoorPivot(key, pivot, Math.PI * 0.46, true);
  const atOpening = worldPoint(building, partition.openingX, partition.z);
  assert.equal(isBuildingBlocked(building, atOpening.x, atOpening.z, atOpening.y), false, 'default-open partition door stays traversable');
  setDoorOpen(key, false);
  updateDoorPivots(1);
  assert.equal(pivot.rotation.y, 0);
  assert.equal(isBuildingBlocked(building, atOpening.x, atOpening.z, atOpening.y), true, 'shut partition door blocks the opening');
  toggleDoor(key);
  updateDoorPivots(1);
  assert.equal(isBuildingBlocked(building, atOpening.x, atOpening.z, atOpening.y), false, 'reopened partition door clears the opening');
});

test('furniture variation is deterministic and overlap-free', () => {
  const building = makeBuilding({ id: 'test-variation-house', width: 8, depth: 7, height: 3.2 });
  const first = getFurnitureSpecs(building);
  assert.deepEqual(first, getFurnitureSpecs(building), 'same building id yields the same variation');
  for (let i = 0; i < first.length; i += 1) {
    for (let j = i + 1; j < first.length; j += 1) {
      const a = first[i]; const b = first[j];
      if (Math.round(a.baseY || 0) !== Math.round(b.baseY || 0)) continue;
      const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
      const oz = Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2);
      assert.ok(!(ox > 0.02 && oz > 0.02 && a.kind !== 'goods' && b.kind !== 'goods'),
        `${a.kind} overlaps ${b.kind}`);
    }
  }
});

test('interior lamps toggle, persist via snapshot, and prune disposed lights', () => {
  const building = { id: 'test-lamp-house' };
  const pseudo = { facadeId: 'test-lamp-house' };
  assert.equal(lampKeyFor(building, 0), 'test-lamp-house#lamp0');
  assert.equal(lampKeyFor(pseudo, 1), 'test-lamp-house#lamp1');
  assert.equal(lampKeyFor(null, 0), null);

  // GTA room lamp specs match the long-standing field constants.
  const specs = getGtaRoomLampSpecs({ depth: 8 });
  assert.deepEqual(specs[0].position, [0, 2.5, 0]);
  assert.deepEqual(specs[1].position, [0, 2.35, 2.08]);
  assert.equal(specs[0].intensity, 14);
  assert.equal(specs[1].intensity, 10);

  const scene = new THREE.Scene();
  const light = new THREE.PointLight(0xffc98a, 12, 15, 1.7);
  scene.add(light);
  const key = lampKeyFor(building, 0);
  registerLampLight(key, light);
  assert.equal(isLampOn(key), true);
  assert.equal(lampVisibleFactor(key), 1);

  // F-toggle flips the gating factor and lands in the save snapshot.
  assert.equal(toggleLamp(key), false);
  assert.equal(lampVisibleFactor(key), 0);
  assert.deepEqual(getLampStatesSnapshot()[key], false);
  assert.equal(toggleLamp(key), true);
  assert.equal(lampVisibleFactor(key), 1);
  assert.deepEqual(getLampStatesSnapshot()[key], true);

  // Restore + reset round-trip the registry like doors.
  setLampOffViaRestore(key);
  assert.equal(isLampOn(key), false);
  resetLampStates();
  assert.equal(isLampOn(key), true);
  assert.equal(getLampStatesSnapshot()[key], undefined);

  // Lights of disposed fields are pruned on access.
  scene.remove(light);
  assert.equal(lampVisibleFactor(key), 1);
  assert.equal(getLampRecordFor(key).lights.size, 0);
});

function setLampOffViaRestore(key) {
  restoreLampStates({ [key]: false });
}

test('player furniture placement validates, collides, seats, and persists', () => {
  resetPlayerFurniture();
  const building = makeBuilding({
    id: 'test-player-furniture-house',
    width: 8,
    depth: 7,
    height: 3.2,
    rotation: 0,
    position: { x: 0, y: 0, z: 0 },
  });

  // Catalog sanity + rotation swaps footprint dims.
  for (const [kind, entry] of Object.entries(PLAYER_FURNITURE_CATALOG)) {
    assert.ok(entry.price > 0 && entry.w > 0 && entry.d > 0 && entry.h > 0, kind);
    assert.ok(makePlayerFurnitureSpec(kind, 0, 0), `catalog kind ${kind} must produce a spec`);
  }
  const rotated = makePlayerFurnitureSpec('sofa', 0, 0, 1);
  const plain = makePlayerFurnitureSpec('sofa', 0, 0, 0);
  assert.equal(rotated.w, plain.d);
  assert.equal(rotated.d, plain.w);
  assert.equal(makePlayerFurnitureSpec('not-a-kind', 0, 0), null);

  // Find a legal spot against the real template layout.
  let spot = null;
  for (let x = -3; x <= 3 && !spot; x += 0.25) {
    for (let z = -3; z <= 3 && !spot; z += 0.25) {
      const candidate = makePlayerFurnitureSpec('chair', x, z, 0, 0);
      if (validatePlayerFurniturePlacement(building, candidate).ok) spot = candidate;
    }
  }
  assert.ok(spot, 'a free placement spot must exist in the test house');

  // Bounds and partition rejections carry reasons.
  const far = makePlayerFurnitureSpec('chair', 100, 100, 0, 0);
  assert.equal(validatePlayerFurniturePlacement(building, far).reason, 'bounds');
  const partition = getPartitionSpec(building);
  if (partition) {
    const segStart = partition.openingX + partition.openingWidth / 2;
    const segEnd = partition.innerW / 2;
    if (segEnd - segStart > 1.2) {
      const onWall = makePlayerFurnitureSpec('bench', (segStart + segEnd) / 2, partition.z, 0, 0);
      assert.equal(validatePlayerFurniturePlacement(building, onWall).reason, 'partition');
    }
  }

  // Place: joins the shared spec stream, collides, and seats the player.
  const placed = addPlayerFurniture(building, spot);
  assert.ok(placed);
  assert.ok(getFurnitureSpecs(building).some((s) => s.playerOwned && s.kind === 'chair' && s.x === spot.x));
  const seat = findSeatSpec(building, { x: spot.x + 0.3, z: spot.z }, INTERIOR_FLOOR_HEIGHT + 1.4);
  assert.ok(seat && seat.kind === 'chair', 'a placed chair must be sittable');
  const blockedPoint = worldPoint(building, spot.x, spot.z);
  assert.equal(isBuildingBlocked(building, blockedPoint.x, blockedPoint.z, blockedPoint.y), true);

  // Same spot again overlaps the placed piece.
  const again = makePlayerFurnitureSpec('chair', spot.x, spot.z, 0, 0);
  assert.equal(validatePlayerFurniturePlacement(building, again).reason, 'overlap');
  assert.equal(addPlayerFurniture(building, again), null);
  assert.equal(getPlayerFurnitureSpecs(building).length, 1);

  // Snapshot / reset / restore round-trip.
  const snapshot = getPlayerFurnitureSnapshot();
  assert.equal(snapshot['test-player-furniture-house'][0].kind, 'chair');
  resetPlayerFurniture();
  assert.equal(getPlayerFurnitureSpecs(building).length, 0);
  restorePlayerFurniture(snapshot);
  assert.equal(getPlayerFurnitureSpecs(building).length, 1);

  // Pickup targeting + removal (gathering the piece back).
  const found = findPlayerFurnitureAt(building, spot.x + 0.4, spot.z, 0, 1.8);
  assert.ok(found && found.spec.kind === 'chair');
  const removed = removePlayerFurnitureAt(building, found.index);
  assert.equal(removed.kind, 'chair');
  assert.equal(getPlayerFurnitureSpecs(building).length, 0);
  resetPlayerFurniture();
});

test('rear room divider splits the back zone with a reachable doorway', () => {
  const building = makeBuilding({ id: 'test-divider-house', width: 11, depth: 9, height: 3.2 });
  const divider = getRoomDividerSpec(building);
  assert.ok(divider, 'a deep house rear zone gets a second room divider');
  const rects = getRoomDividerRects(building);
  assert.ok(rects.length >= 2, 'divider has wall segments around its doorway');
  // Solid on the wall line, open at the doorway.
  const wallPoint = worldPoint(building, divider.x, divider.zTo + 0.4);
  assert.equal(isBuildingBlocked(building, wallPoint.x, wallPoint.z, wallPoint.y), true, 'divider wall blocks');
  const doorPoint = worldPoint(building, divider.x, divider.openingZ);
  assert.equal(isBuildingBlocked(building, doorPoint.x, doorPoint.z, doorPoint.y), false, 'divider doorway is passable');
  // Both rear sub-rooms stay reachable from the main partition opening:
  // walk the clearance corridor from the partition opening to the divider
  // doorway, then into each side.
  const partition = getPartitionSpec(building);
  const lanePoints = [
    [partition.openingX, partition.z - 0.5],
    [partition.openingX * 0.5, partition.z - 1.0],
    [divider.x, divider.openingZ],
    [divider.x - 1.7, divider.openingZ - 1.6],
    [divider.x + 1.7, divider.openingZ - 1.6],
  ];
  for (const [lx, lz] of lanePoints) {
    const p = worldPoint(building, lx, lz);
    assert.equal(isBuildingBlocked(building, p.x, p.z, p.y), false, `rear route point (${lx}, ${lz}) is clear`);
  }
});

test('room program fixtures land in residential and bathhouse plans', () => {
  const house = makeBuilding({ id: 'test-program-house', width: 11, depth: 9, height: 3.2 });
  const houseKinds = new Set(getFurnitureSpecs(house).map((s) => s.kind));
  for (const kind of ['kitchen-counter', 'stove', 'bathtub', 'toilet']) {
    assert.ok(houseKinds.has(kind), `house plan includes ${kind}`);
  }
  const bath = makeBuilding({ id: 'test-program-bath', variant: 'bathhouse', width: 13, depth: 10, height: 3.2 });
  assert.equal(getRoomDividerSpec(bath), null, 'bathhouse keeps one open pool hall');
  const bathKinds = new Set(getFurnitureSpecs(bath).map((s) => s.kind));
  assert.ok(bathKinds.has('shower'), 'bathhouse plan includes showers');
  assert.ok(bathKinds.has('toilet'), 'bathhouse plan includes WC');
  // Fixtures are player-placeable catalog kinds too.
  for (const kind of ['kitchen-counter', 'stove', 'toilet', 'bathtub', 'shower', 'wardrobe']) {
    assert.ok(PLAYER_FURNITURE_CATALOG[kind], `catalog includes ${kind}`);
    assert.ok(makePlayerFurnitureSpec(kind, 0, 0), `catalog kind ${kind} produces a spec`);
  }
});

test('commercial roles get shopfront glazing on the facade', () => {
  const shop = makeBuilding({ id: 'test-shopfront', variant: 'shop', width: 7, depth: 5.5, height: 6.4, floors: 2 });
  const fronts = getWindowSpecs(shop).filter((s) => s.side === 'front');
  const wide = fronts.filter((s) => s.alongWidth >= 2.2);
  assert.ok(wide.length >= 1, 'shop front has a wide shopfront window');
  assert.ok(wide.every((s) => s.minY < 1.0), 'shopfront sill sits low (display glazing)');
  const house = makeBuilding({ id: 'test-house-front', variant: 'house', width: 7, depth: 5.5, height: 3.2 });
  const houseFronts = getWindowSpecs(house).filter((s) => s.side === 'front');
  assert.ok(houseFronts.every((s) => s.alongWidth < 1.6), 'houses keep domestic window sizes');
});
