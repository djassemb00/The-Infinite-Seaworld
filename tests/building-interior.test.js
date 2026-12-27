import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerController } from '../src/world/PlayerController.js';
import { localToWorld } from '../src/world/building-geometry.js';
import {
  INTERIOR_FLOOR_HEIGHT,
  INTERIOR_PLAYER_HEIGHT,
  PLAYER_FURNITURE_CATALOG,
  addPlayerFurniture,
  createLighthouseWallGeometry,
  findPlayerFurnitureAt,
  findSeatSpec,
  getBalconySpec,
  getBaySpec,
  getBuildingFloor,
  getChimneySpec,
  getCourtyardGallerySpec,
  getCourtyardWingSpec,
  getDoorSpec,
  getFurnitureSpecs,
  getGtaRoomLampSpecs,
  getInteriorCeilingHeight,
  getInteriorStairSpec,
  getLampRecordFor,
  getLampStatesSnapshot,
  getLotSpec,
  getPartitionRects,
  getPartitionSpec,
  getPenthouseSpec,
  getRoomDividerRects,
  getRoomDividerSpec,
  getPlayerFurnitureSnapshot,
  getPlayerFurnitureSpecs,
  getServiceDoorSpec,
  getWindowSpecs,
  getWallRects,
  isBuildingBlocked,
  isDoorPassable,
  lotCollisionRects,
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
  maxStairFloorsForDepth,
  seatEyeHeight,
  serviceDoorKeyFor,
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

test('courtyard wings are enterable rooms reached from the court', () => {
  const court = makeBuilding({
    id: 'test-court-wings', type: 'courtyard', variant: 'inn',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 8.5, depth: 7.5, height: 3.4, floors: 1, doorOffset: 0,
  });
  const spec = getCourtyardWingSpec(court);
  assert.ok(spec.left.active && spec.right.active && spec.rear.active, 'wings hollow at this size');
  assert.ok(spec.windows.length >= 6, 'every wing has window glass rects');
  const eye = INTERIOR_FLOOR_HEIGHT + 1.4;
  const door = getDoorSpec(court);
  const key = (x, z) => `${Math.round(x * 2.5)},${Math.round(z * 2.5)}`;
  const seen = new Set([key(door.x, door.z - 0.6)]);
  const queue = [[door.x, door.z - 0.6]];
  const inBounds = (x, z) => Math.abs(x) <= court.width / 2 + 0.4 && Math.abs(z) <= court.depth / 2 + 0.4;
  while (queue.length) {
    const [x, z] = queue.pop();
    for (const [dx, dz] of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
      const nx = x + dx; const nz = z + dz; const k = key(nx, nz);
      if (seen.has(k) || !inBounds(nx, nz) || isBuildingBlocked(court, nx, nz, eye)) continue;
      seen.add(k); queue.push([nx, nz]);
    }
  }
  const reach = (x, z) => seen.has(key(x, z));
  const centre = (inner) => [(inner.minX + inner.maxX) / 2, (inner.minZ + inner.maxZ) / 2];
  assert.ok(reach(...centre(spec.left.inner)), 'left wing reachable from the court');
  assert.ok(reach(...centre(spec.right.inner)) || reach(spec.right.inner.minX + 0.3, spec.right.door.along),
    'right wing reachable');
  assert.ok(reach(0, (spec.rear.inner.minZ + spec.rear.inner.maxZ) / 2), 'rear wing reachable');
  const furniture = getFurnitureSpecs(court);
  const inRightWing = (s) => s.x > spec.ow / 2 + 0.05 && s.x < court.width / 2;
  assert.ok(furniture.some((s) => inRightWing(s) && s.kind === 'bed'), 'inn guest bed sits in the right wing');
  assert.ok(furniture.some((s) => Math.abs(s.x) <= spec.ow / 2 + 0.3 && s.z < -spec.od / 2 - 0.05),
    'rear wing is furnished');
  // Undersized courtyards keep solid wings (no phantom rooms).
  const small = makeBuilding({
    id: 'test-court-small', type: 'courtyard', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 4.2, depth: 3.8, height: 3.0, floors: 1, doorOffset: 0,
  });
  const smallSpec = getCourtyardWingSpec(small);
  assert.equal(smallSpec.left.active, false, 'tiny side wings stay solid');
  assert.equal(smallSpec.left.door, null, 'no doorway into a solid wing');
});

test('front bay is an enterable alcove with a window seat', () => {
  const house = makeBuilding({
    id: 'test-bay', position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, doorOffset: -0.8,
    massing: { kind: 'bay-front', side: 1, extension: 0.9 },
  });
  const bay = getBaySpec(house);
  assert.ok(bay, 'bay spec exists for an embedded host');
  const eye = INTERIOR_FLOOR_HEIGHT + 1.4;
  assert.equal(isBuildingBlocked(house, bay.cx, bay.inner.minZ + 0.3, eye), false, 'bay standing room open');
  assert.equal(isBuildingBlocked(house, bay.cx, house.depth / 2, eye), false, 'main-wall opening open');
  assert.equal(
    isBuildingBlocked(house, bay.cx, house.depth / 2, INTERIOR_FLOOR_HEIGHT + bay.bayH), true,
    'lintel above the bay opening stays solid',
  );
  assert.equal(
    getBuildingFloor(house, bay.cx, bay.inner.maxZ - 0.3),
    house.position.y + INTERIOR_FLOOR_HEIGHT, 'bay floor resolves beyond the main footprint',
  );
  const seat = getFurnitureSpecs(house).find((s) => s.kind === 'bench' && s.z > house.depth / 2);
  assert.ok(seat, 'window seat furnished inside the bay');
  const frontWindows = getWindowSpecs(house).filter((s) => s.side === 'front');
  assert.ok(
    frontWindows.every((s) => Math.abs(s.along - bay.cx) > bay.bayW / 2),
    'no facade window remains inside the bay span',
  );
  const clash = makeBuilding({
    id: 'test-bay-clash', position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, doorOffset: 1.65,
    massing: { kind: 'bay-front', side: 1, extension: 0.9 },
  });
  assert.equal(getBaySpec(clash), null, 'door-axis clash falls back to the solid bay');
});

test('rear service door opens, closes and keeps its lane clear', () => {
  const house = makeBuilding({
    id: 'test-service-door', position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 9, depth: 7, height: 3.2, doorOffset: 1.2,
  });
  const sd = getServiceDoorSpec(house);
  assert.ok(sd, 'service door spec exists for a walk-in house');
  assert.ok(sd.x < 0, 'service door sits opposite the entrance side');
  const eye = INTERIOR_FLOOR_HEIGHT + 1.4;
  assert.equal(isBuildingBlocked(house, sd.x, sd.z, eye), false, 'open by default');
  assert.equal(isBuildingBlocked(house, sd.x + 1.3, sd.z, eye), true, 'back wall beside the door is solid');
  const pivot = new THREE.Group();
  registerDoorPivot(serviceDoorKeyFor(house), pivot, -Math.PI * 0.46, true);
  setDoorOpen(serviceDoorKeyFor(house), false);
  updateDoorPivots(1);
  assert.equal(isBuildingBlocked(house, sd.x, sd.z, eye), true, 'shut service door blocks');
  setDoorOpen(serviceDoorKeyFor(house), true);
  updateDoorPivots(1);
  assert.equal(isBuildingBlocked(house, sd.x, sd.z, eye), false, 'reopened service door passes');
  const inLane = makePlayerFurnitureSpec('crate', sd.x, -house.depth / 2 + 0.65);
  assert.equal(validatePlayerFurniturePlacement(house, inLane).ok, false, 'service lane kept clear');
  const castle = makeBuilding({
    id: 'test-service-castle', variant: 'castle', width: 9, depth: 7, height: 4,
  });
  assert.equal(getServiceDoorSpec(castle), null, 'landmark variants get no service door');
});

test('stair spec caps levels to the room depth instead of vanishing', () => {
  const tall = makeBuilding({
    id: 'test-stair-cap', type: 'rect', gtaInterior: null,
    width: 7, depth: 7, height: 12, floors: 4,
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
  });
  const spec = getInteriorStairSpec(tall);
  assert.ok(spec, 'stair survives on a shallow tall building');
  assert.equal(spec.levels, maxStairFloorsForDepth(7), 'levels capped by depth');
  assert.ok(spec.levels >= 2 && spec.levels < 4, 'capped below the facade count');
  const deep = makeBuilding({ ...tall, id: 'test-stair-deep', depth: 12 });
  assert.equal(getInteriorStairSpec(deep).levels, 4, 'deep rooms keep all four levels');
});

test('penthouse is reachable by its flight in a walk-in building', () => {
  const house = makeBuilding({
    id: 'test-penthouse-emb', type: 'rect', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 9, depth: 10, height: 3.2, floors: 1, doorOffset: 0.4,
    massing: { kind: 'penthouse', side: -1 },
  });
  const spec = getPenthouseSpec(house);
  assert.ok(spec, 'penthouse spec exists when the flight fits');
  const stripCx = (spec.stripMinX + spec.stripMaxX) / 2;
  let surf = getBuildingFloor(house, stripCx, spec.zBottom + 0.45, spec.lowerY + INTERIOR_PLAYER_HEIGHT);
  assert.ok(Math.abs(surf - spec.lowerY) < 0.05, 'flight foot starts at the lower floor');
  let z = spec.zBottom + 0.45;
  while (z > spec.zTop - 0.05) {
    z -= 0.22;
    const next = getBuildingFloor(house, stripCx, z, surf + INTERIOR_PLAYER_HEIGHT);
    assert.ok(next !== null, `surface resolves mid-flight at z=${z.toFixed(2)}`);
    assert.equal(
      isBuildingBlocked(house, stripCx, z, next + INTERIOR_PLAYER_HEIGHT), false,
      `flight path open at z=${z.toFixed(2)} (hatch cut)`,
    );
    surf = next;
  }
  assert.ok(Math.abs(surf - spec.floorY) < 0.05, 'climb arrives at the penthouse floor');
  const furn = getFurnitureSpecs(house).filter((s) => Math.abs((s.baseY ?? 0) - spec.floorY) < 0.1);
  assert.ok(furn.length >= 1, 'penthouse is furnished');
  // Shallow penthouses keep the solid roof volume (flight cannot fit).
  const shallow = makeBuilding({
    id: 'test-penthouse-shallow', type: 'rect', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 5, depth: 4.5, height: 3.2, floors: 1,
    massing: { kind: 'penthouse', side: 1 },
  });
  assert.equal(getPenthouseSpec(shallow), null, 'flight that cannot fit falls back to solid');
  // Embedded multi-story rooms have no stair to reach the penthouse.
  const embeddedTall = makeBuilding({
    id: 'test-penthouse-embedded-tall', type: 'rect', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 9, depth: 10, height: 6.4, floors: 2,
    massing: { kind: 'penthouse', side: 1 },
  });
  assert.equal(getPenthouseSpec(embeddedTall), null, 'no stair, no enterable penthouse');
});

test('lot cladding: door path, fenced yard with gate, and planting stay on the plot', () => {
  const base = {
    type: 'rect', variant: 'house', position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, doorOffset: 0.8, floors: 1,
    lotClearance: { front: 3.5, rear: 3, left: 3, right: 3 },
  };
  // Fence presence is hash-rolled per building id; find a fenced plot.
  let house = null;
  let spec = null;
  for (let i = 0; i < 40 && !spec?.fence; i++) {
    house = makeBuilding({ ...base, id: `test-lot-house-${i}` });
    spec = getLotSpec(house);
  }
  assert.ok(spec?.fence, 'a fenced garden plot exists among the hashed ids');

  // The path runs from the threshold out past the front plot edge.
  assert.equal(spec.path.x, 0.8, 'path follows the door axis');
  assert.equal(spec.path.z0, 2.5, 'path starts at the front wall');
  assert.ok(spec.path.z0 + spec.path.length > 2.5 + 2.5, 'path runs well past the fence line toward the street');
  assert.equal(isBuildingBlocked(house, spec.path.x, 4.2, 10.6), false, 'path is walkable');

  // Fence segments block; the gate gap and the open rear do not.
  const { fence } = spec;
  assert.equal(isBuildingBlocked(house, -fence.sideX + 0.4, fence.frontZ, 10.6), true, 'front fence left of gate blocks');
  assert.equal(isBuildingBlocked(house, fence.sideX - 0.4, fence.frontZ, 10.6), true, 'front fence right of gate blocks');
  assert.equal(isBuildingBlocked(house, fence.gateX, fence.frontZ, 10.6), false, 'gate gap is passable');
  assert.equal(isBuildingBlocked(house, -fence.sideX, 0, 10.6), true, 'left fence blocks');
  assert.equal(isBuildingBlocked(house, fence.sideX, 0, 10.6), true, 'right fence blocks');
  assert.equal(isBuildingBlocked(house, 0, -3.7, 10.6), false, 'rear stays open');
  assert.ok(lotCollisionRects(house).length >= 3, 'collision rects mirror the fence runs');

  // Planting spots stay inside the plot extents and never repeat a spot.
  if (spec.planting) {
    const seen = new Set();
    for (const spot of spec.planting.spots) {
      assert.ok(Math.abs(spot.x) <= 3 + 3, 'planting within side clearances');
      assert.ok(spot.z >= -2.5 - 3 && spot.z <= 2.5 + 3.5, 'planting within front/rear clearances');
      const key = `${spot.x}:${spot.z}`;
      assert.ok(!seen.has(key), 'no duplicate planting spot');
      seen.add(key);
    }
  }

  // Tight urban plots get only a short path; shops get no lot at all.
  const tight = makeBuilding({ ...base, id: 'test-lot-tight', lotClearance: { front: 0.8, rear: 0.8, left: 0.7, right: 0.7 } });
  const tightSpec = getLotSpec(tight);
  assert.ok(tightSpec?.path, 'tight plot still gets a door path');
  assert.equal(tightSpec.fence, null, 'tight plot is unfenced');
  const shop = makeBuilding({ ...base, id: 'test-lot-shop', variant: 'shop' });
  assert.equal(getLotSpec(shop), null, 'shops open straight onto the street');
  const pseudo = makeBuilding({ ...base, id: 'test-lot-house-0-interior', facadeId: 'test-lot-house-0' });
  assert.equal(getLotSpec(pseudo), null, 'underground GTA rooms have no street lot');
});

test('lot cladding respects annex massing: annex side unfenced, path skirts a street bay', () => {
  const base = {
    type: 'rect', variant: 'house', position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, doorOffset: 0.8, floors: 1,
    lotClearance: { front: 3.5, rear: 3, left: 3, right: 3 },
  };
  let annexHouse = null;
  let annexSpec = null;
  for (let i = 0; i < 60 && !annexSpec?.fence; i++) {
    annexHouse = makeBuilding({
      ...base, id: `test-lot-annex-${i}`,
      massing: { kind: 'side-annex', side: 1, extension: 1.8 },
    });
    annexSpec = getLotSpec(annexHouse);
  }
  assert.ok(annexSpec?.fence, 'a fenced annex plot exists among the hashed ids');
  assert.equal(annexSpec.fence.right, false, 'annex side stays unfenced');
  assert.equal(annexSpec.fence.left, true, 'opposite side is fenced');
  assert.equal(isBuildingBlocked(annexHouse, annexSpec.fence.sideX, 0, 10.6), false, 'annex yard stays walkable');
  assert.equal(isBuildingBlocked(annexHouse, -annexSpec.fence.sideX, 0, 10.6), true, 'fenced side still blocks');

  // A street bay beside the door pushes the path start past the bay box.
  const bayHouse = makeBuilding({
    ...base, id: 'test-lot-bay', doorOffset: 1.62,
    massing: { kind: 'bay-front', side: 1, extension: 0.85 },
  });
  const baySpec = getLotSpec(bayHouse);
  assert.equal(baySpec.path.z0, 2.5 + 0.85, 'path starts beyond the bay front face');
});

test('facade alignment: balcony door opens onto the slab, rails contain it', () => {
  const base = {
    type: 'rect', variant: 'house', position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 7, depth: 9, height: 6.4, floors: 2, roofStyle: 'gable',
    doorOffset: 0.5, wallTone: 0, gtaInterior: null,
  };
  let house = null;
  let balcony = null;
  for (let i = 0; i < 40 && !balcony; i++) {
    house = makeBuilding({ ...base, id: `test-align-balcony-${i}` });
    balcony = getBalconySpec(house);
  }
  assert.ok(balcony, 'a balcony plot exists among the hashed ids');

  // The upper front window at the balcony centre became a door whose
  // sill sits exactly on the upper floor surface.
  const windows = getWindowSpecs(house);
  const doorWindow = windows.find((spec) => spec.balconyDoor);
  assert.ok(doorWindow, 'balcony door opening exists');
  assert.equal(Math.abs(doorWindow.along - balcony.x), 0, 'door centred on the balcony');
  const stair = getInteriorStairSpec(house);
  assert.ok(stair, 'deep two-story house has a stair');
  assert.ok(
    doorWindow.minY <= stair.flights[0].topY && doorWindow.minY > stair.flights[0].topY - 0.1,
    'door sill sits just under the upper floor surface',
  );

  // Walk out: door inside, threshold, and slab are open; rails and the
  // wall beside the door block.
  const doorEye = 10 + stair.flights[0].topY + 1.4; // eye height standing on the upper floor
  assert.equal(isBuildingBlocked(house, balcony.x, house.depth / 2 - 0.3, doorEye), false, 'inside the balcony door');
  assert.equal(isBuildingBlocked(house, balcony.x, house.depth / 2, doorEye), false, 'through the doorway');
  const slabEye = 10 + balcony.y + 1.4;
  assert.equal(isBuildingBlocked(house, balcony.x, house.depth / 2 + balcony.depth / 2, slabEye), false, 'standing on the slab');
  assert.equal(isBuildingBlocked(house, balcony.x, house.depth / 2 + balcony.depth - 0.02, slabEye), true, 'front rail blocks');
  assert.equal(isBuildingBlocked(house, balcony.x + balcony.width / 2, house.depth / 2 + balcony.depth / 2, slabEye), true, 'side rail blocks');
  assert.equal(isBuildingBlocked(house, balcony.x + 1.3, house.depth / 2 - 0.05, doorEye), true, 'wall beside the door blocks');

  // The floor sampler supports the slab only at balcony eye level.
  const slabFloor = getBuildingFloor(house, balcony.x, house.depth / 2 + balcony.depth / 2, slabEye);
  assert.ok(Math.abs(slabFloor - (10 + balcony.y)) < 0.01, 'slab is a standing surface');
});

test('facade alignment: pseudo windows map proportionally; chimney sits over the hearth', () => {
  const facade = {
    id: 'test-align-facade', type: 'rect', variant: 'house',
    position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 6.2, floors: 2, roofStyle: 'gable',
    doorOffset: 0.5, wallTone: 0,
  };
  // Mirrors the pseudo record assignGtaInteriors produces.
  const pseudo = {
    id: 'test-align-facade-interior', facadeId: facade.id,
    variant: 'house', type: 'rect', roofStyle: 'flat',
    width: 12.7, depth: 10.4, height: 6.0, floors: 2,
    doorOffset: 0.5 * (12.7 / 6),
    position: { x: 0, y: -80, z: 0 }, rotation: 0,
    massing: null, gtaInterior: null,
    facadeWidth: 6, facadeDepth: 5, facadeHeight: 6.2, facadeFloors: 2,
    facadeType: 'rect', facadeRoofStyle: 'gable', facadeWallTone: 0, facadeMassing: null,
  };
  facade.gtaInterior = pseudo;

  const facadeWindows = getWindowSpecs(facade).filter((spec) => spec.side === 'front');
  const pseudoWindows = getWindowSpecs(pseudo).filter((spec) => spec.side === 'front');
  assert.ok(facadeWindows.length >= 2 && pseudoWindows.length >= 2, 'both shells have front windows');
  for (const fw of facadeWindows) {
    const fu = fw.along / facade.width;
    const match = pseudoWindows.some((pw) => Math.abs(pw.along / pseudo.width - fu) < 0.03);
    assert.ok(match, `facade window at u=${fu.toFixed(2)} has a proportional pseudo twin`);
  }
  // Same-story correspondence: ground windows stay low, upper stay high.
  for (const pw of pseudoWindows) {
    assert.ok(pw.minY >= 0.28 && pw.maxY <= pseudo.height - 0.16 + 0.001, 'mapped band inside the room shell');
  }

  // Chimney: facade stack stands over the pseudo room's fireplace,
  // scaled by the facade/room width ratio.
  const fireplace = getFurnitureSpecs(pseudo).find((spec) => spec.kind === 'fireplace');
  assert.ok(fireplace, 'pseudo room has a fireplace');
  const chimney = getChimneySpec(facade);
  assert.ok(chimney, 'facade gets an aligned chimney');
  assert.ok(
    Math.abs(chimney.x - fireplace.x * (facade.width / pseudo.width)) < 0.05,
    'chimney x is the hearth x mapped to facade scale',
  );
  assert.ok(chimney.z < -facade.depth / 2 + 0.8, 'chimney rises through the rear slope');

  // Embedded buildings align trivially (same object), industrials none.
  const embedded = makeBuilding({
    id: 'test-align-embedded', type: 'rect', variant: 'house',
    position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 6, depth: 5, height: 3.2, floors: 1, roofStyle: 'flat', gtaInterior: null,
  });
  const embeddedFp = getFurnitureSpecs(embedded).find((spec) => spec.kind === 'fireplace');
  const embeddedChimney = getChimneySpec(embedded);
  assert.ok(embeddedFp && embeddedChimney, 'embedded house has hearth + chimney');
  assert.equal(embeddedChimney.x, embeddedFp.x, 'embedded chimney x = fireplace x');
  const workshop = makeBuilding({ ...embedded, id: 'test-align-workshop', variant: 'workshop' });
  assert.equal(getChimneySpec(workshop), null, 'workshops vent industrially, no hearth chimney');
});

test('placement zones: penthouse plate, balcony slab, courtyard wings and gallery', () => {
  const place = (kind, x, z, baseY) => makePlayerFurnitureSpec(kind, x, z, 0, baseY);
  const ok = (host, spec) => validatePlayerFurniturePlacement(host, spec).ok;

  // Penthouse floor is its own plate: furniture at roof level must sit
  // inside the penthouse inner, and the flight strip stays clear.
  const pentHouse = makeBuilding({
    id: 'test-place-penthouse', type: 'rect', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 9, depth: 10, height: 3.2, floors: 1, gtaInterior: null,
    massing: { kind: 'penthouse', side: 1 },
  });
  const pent = getPenthouseSpec(pentHouse);
  assert.ok(pent, 'penthouse spec exists');
  const innerCx = (pent.inner.minX + pent.inner.maxX) / 2;
  assert.equal(ok(pentHouse, place('chair', Math.min(innerCx, pent.stripMinX - 0.6), (pent.inner.minZ + pent.inner.maxZ) / 2, pent.floorY)), true, 'chair on the penthouse floor');
  assert.equal(ok(pentHouse, place('chair', 0, 2, pent.floorY)), false, 'no floating furniture over the main room at roof level');
  assert.equal(ok(pentHouse, place('chair', (pent.stripMinX + pent.stripMaxX) / 2, (pent.zTop + pent.zBottom) / 2, pent.floorY)), false, 'flight strip stays clear');
  assert.equal(ok(pentHouse, place('chair', (pent.stripMinX + pent.stripMaxX) / 2, pent.zBottom - 0.3, 0)), false, 'flight foot stays clear on the ground floor');

  // Balcony slab is a placement plate beside the door lane; the lane and
  // the inside doorway stay clear, ordinary upper rooms unaffected.
  const balBase = {
    type: 'rect', variant: 'house', position: { x: 0, y: 10, z: 0 }, rotation: 0,
    width: 7, depth: 9, height: 6.4, floors: 2, roofStyle: 'gable',
    doorOffset: 0.5, wallTone: 0, gtaInterior: null,
  };
  let balHouse = null;
  let balSpec = null;
  for (let i = 0; i < 40 && !balSpec; i++) {
    balHouse = makeBuilding({ ...balBase, id: `test-place-balcony-${i}` });
    balSpec = getBalconySpec(balHouse);
  }
  assert.ok(balSpec, 'a balcony plot exists among the hashed ids');
  const slabZ = balHouse.depth / 2 + balSpec.depth / 2;
  assert.equal(ok(balHouse, place('chair', balSpec.x + balSpec.width / 2 - 0.3, slabZ, balSpec.y)), true, 'chair fits beside the lane on the slab');
  assert.equal(ok(balHouse, place('chair', balSpec.x, slabZ, balSpec.y)), false, 'door lane on the slab stays clear');
  assert.equal(ok(balHouse, place('chair', balSpec.x, balHouse.depth / 2 - 0.55, 2.8)), false, 'inside doorway stays clear');
  assert.equal(ok(balHouse, place('chair', -2.2, 0, 2.8)), true, 'upper room placement unaffected');

  // Courtyard wings and the rear gallery are their own plates.
  const court = makeBuilding({
    id: 'test-place-court', type: 'courtyard', variant: 'house',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 11, depth: 10, height: 4.4, floors: 1, gtaInterior: null,
  });
  const wing = getCourtyardWingSpec(court);
  assert.ok(wing?.left.active, 'left wing active');
  const wi = wing.left.inner;
  assert.equal(ok(court, place('chair', (wi.minX + wi.maxX) / 2, 0, 0)), true, 'chair inside the wing');
  const gallery = getCourtyardGallerySpec(court);
  assert.ok(gallery, 'gallery spec exists');
  assert.equal(ok(court, place('chair', 1.5, gallery.stripCenterZ, gallery.galleryY)), true, 'chair on the gallery strip');
  assert.equal(ok(court, place('chair', 0, 0, gallery.galleryY)), false, 'no floating furniture over the court at gallery level');
});
