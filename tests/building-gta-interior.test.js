import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSpawnVerticalSlice } from '../src/world/blueprints.js';
import { localToWorld } from '../src/world/building-geometry.js';
import { PlayerController } from '../src/world/PlayerController.js';
import { createBuildingMaterialPalette } from '../src/world/building-materials.js';
import { resolveBuildingAssetMaterial } from '../src/world/building-kit.js';
import {
  EMBEDDED_INTERIOR_LIGHT_RADIUS,
  INTERIOR_FLOOR_HEIGHT,
  INTERIOR_UPPER_FLOOR_Y,
  getBuildingFloor,
  getDoorSpec,
  getEmbeddedInteriorLightSpecs,
  getGtaInteriorBounds,
  getBaySpec,
  getCollisionRects,
  getCourtyardGallerySpec,
  getCourtyardWingSpec,
  getServiceDoorSpec,
  getFurnitureSpecs,
  getInteriorFloorSurfaceAt,
  getPenthouseSpec,
  getLighthouseStairSpec,
  getObservatoryDeckSpec,
  getInteriorStairSpec,
  getGtaTransition,
  isAtBuildingDoor,
  isBuildingBlocked,
} from '../src/world/building-interior.js';
import { assignGtaInteriors } from '../src/world/building-variants.js';

function makeFacade(overrides = {}) {
  const facade = {
    id: 'gta-test-house',
    type: 'flat',
    variant: 'house',
    position: { x: 0, y: 0, z: 0 },
    width: 5,
    depth: 4.2,
    height: 3.2,
    roofHeight: 0.7,
    roofStyle: 'flat',
    rotation: 0.3,
    floors: 1,
    doorOffset: 0,
    ...overrides,
  };
  facade.gtaInterior = {
    id: `${facade.id}-interior`,
    facadeId: facade.id,
    variant: facade.variant,
    type: facade.type,
    roofStyle: 'flat',
    width: 9,
    depth: 7,
    height: 3.2,
    position: { x: facade.position.x, y: facade.position.y - 80, z: facade.position.z },
    rotation: facade.rotation,
    gtaInterior: null,
  };
  return facade;
}

test('window glass roles: facade opaque, walk-in clear, GTA room frosted', () => {
  const palette = createBuildingMaterialPalette(null);
  assert.equal(palette.window.transparent, false, 'facade panes stay opaque');
  assert.equal(palette.windowClear.transparent, true);
  assert.ok(palette.windowClear.opacity < 0.6);
  assert.equal(palette.windowClear.side, THREE.DoubleSide);
  assert.equal(palette.interiorGlass.transparent, true);
  assert.ok(palette.interiorGlass.opacity > palette.windowClear.opacity, 'pseudo-room glass is frostier');
  assert.equal(palette.interiorGlass.side, THREE.DoubleSide);
  // GLB glass follows whichever role the host installed as `window`.
  assert.equal(resolveBuildingAssetMaterial({ name: 'asset-glass' }, { window: palette.windowClear }), palette.windowClear);
  assert.equal(resolveBuildingAssetMaterial({ name: 'asset-glass' }, { window: palette.window }), palette.window);
});

test('embedded walk-in interiors declare warm fixture lights', () => {
  const settlement = createSpawnVerticalSlice('SEA-2026').settlement;

  const courtyard = settlement.buildings.find((b) => b.type === 'courtyard');
  assert.ok(courtyard, 'spawn village keeps a courtyard');
  const courtSpecs = getEmbeddedInteriorLightSpecs(courtyard);
  assert.equal(courtSpecs.length, 1);
  assert.deepEqual(courtSpecs[0].position, [0, 2.45, 0]);

  const observatory = settlement.buildings.find((b) => b.variant === 'observatory');
  assert.ok(observatory, 'spawn village keeps an observatory');
  assert.equal(getEmbeddedInteriorLightSpecs(observatory).length, 1);

  const lighthouse = { ...makeFacade({ variant: 'lighthouse', type: 'tower', height: 12 }), gtaInterior: null };
  const towerSpecs = getEmbeddedInteriorLightSpecs(lighthouse);
  assert.equal(towerSpecs.length, 2);
  assert.ok(towerSpecs[0].position[1] < towerSpecs[1].position[1], 'shaft lights ascend');
  assert.ok(towerSpecs[1].position[1] <= lighthouse.height, 'top light stays inside the tower');

  // GTA rooms and ordinary facades never declare embedded lights: their
  // lighting stays with the door-transition point lights.
  const gta = settlement.buildings.find((b) => b.gtaInterior);
  assert.ok(gta);
  assert.deepEqual(getEmbeddedInteriorLightSpecs(gta), []);
  assert.deepEqual(getEmbeddedInteriorLightSpecs(makeFacade()), []);
  assert.ok(EMBEDDED_INTERIOR_LIGHT_RADIUS >= 16 && EMBEDDED_INTERIOR_LIGHT_RADIUS <= 40);
});

test('spawn buildings get separate interiors with independent dimensions', () => {
  const buildings = createSpawnVerticalSlice('SEA-2026').settlement.buildings;
  assert.equal(buildings.length, 49, 'roster is unchanged by interior separation');
  let gtaCount = 0;
  const gtaAnchors = [];
  for (const building of buildings) {
    const eligible = building.type !== 'courtyard'
      && building.variant !== 'lighthouse'
      && building.variant !== 'observatory';
    if (!eligible) {
      assert.equal(building.gtaInterior, undefined, `${building.id} keeps its walk-in specialty interior`);
      continue;
    }
    gtaCount += 1;
    const pseudo = building.gtaInterior;
    assert.ok(pseudo, `${building.id} needs a separate interior`);
    gtaAnchors.push(`${pseudo.position.x}|${pseudo.position.y}|${pseudo.position.z}`);
    assert.ok(pseudo.position.y <= -80, `${building.id} interior anchors below the settlement`);
    assert.ok(Number.isFinite(pseudo.position.x) && Number.isFinite(pseudo.position.z));
    assert.equal(pseudo.rotation, building.rotation);
    assert.equal(pseudo.gtaInterior, null);
  }
  assert.ok(gtaCount >= 30, `expected most ordinary buildings to be GTA interiors, got ${gtaCount}`);
  const anchors = new Set(gtaAnchors);
  assert.equal(anchors.size, gtaAnchors.length, 'every separate room needs its own anchor');
  const villa = buildings.find((building) => building.gtaInterior && building.variant === 'villa');
  assert.ok(villa.gtaInterior.width > villa.width, 'a small villa facade hides a larger room');
});

test('facade door stays shut while trigger zones and arrivals do not loop', () => {
  const building = makeFacade();
  const pseudo = building.gtaInterior;
  const facadeDoor = getDoorSpec(building);
  const doorPoint = localToWorld(building, facadeDoor.x, facadeDoor.z);
  assert.equal(
    isBuildingBlocked(building, doorPoint.x, doorPoint.z, building.position.y + 1.65),
    true,
    'the dressed facade panel is solid',
  );
  const frontPoint = localToWorld(building, facadeDoor.x, facadeDoor.z + 0.6);
  assert.equal(isAtBuildingDoor(building, frontPoint.x, frontPoint.z, false), true);

  const entry = getGtaTransition(building, false);
  assert.equal(isBuildingBlocked(building, entry.x, entry.z, entry.y), false, 'entry arrival is walkable');
  assert.equal(
    isAtBuildingDoor(pseudo, entry.x, entry.z, true),
    false,
    'entry arrival must sit outside the exit trigger zone',
  );
  const pseudoDoor = getDoorSpec(pseudo);
  const exitTriggerPoint = localToWorld(pseudo, pseudoDoor.x, pseudoDoor.z - 0.5);
  assert.equal(isAtBuildingDoor(pseudo, exitTriggerPoint.x, exitTriggerPoint.z, true), true);

  const exit = getGtaTransition(building, true);
  assert.equal(
    isAtBuildingDoor(building, exit.x, exit.z, false),
    false,
    'exit arrival must sit outside the entry trigger zone',
  );
  const exitPoint = localToWorld(building, exit.x, exit.z);
  assert.equal(
    isBuildingBlocked(building, exitPoint.x, exitPoint.z, building.position.y + 1.65),
    false,
    'exit arrival stands clear of the facade',
  );
  assert.equal(getGtaTransition({ ...building, gtaInterior: null }, false), null);
});

test('separate room has its own floor and a walkable route from its door', () => {
  const building = makeFacade();
  const pseudo = building.gtaInterior;
  assert.equal(getBuildingFloor(building, building.position.x, building.position.z), null,
    'facade footprint has no interior floor');
  const centre = localToWorld(pseudo, 0, 0);
  assert.ok(getBuildingFloor(pseudo, centre.x, centre.z) !== null);
  const door = getDoorSpec(pseudo);
  for (let z = door.z - 0.2; z >= -0.4; z -= 0.15) {
    const point = localToWorld(pseudo, door.x, z);
    assert.equal(
      isBuildingBlocked(pseudo, point.x, point.z, pseudo.position.y + 1.65),
      false,
      `pseudo entrance route blocked at z=${z.toFixed(2)}`,
    );
  }
});

test('PlayerController enters, walks, and restores a GTA interior', () => {
  const previousWindow = globalThis.window;
  const previousInput = globalThis.HTMLInputElement;
  globalThis.window = { addEventListener() {} };
  globalThis.HTMLInputElement = class {};
  try {
    const building = makeFacade();
    const pseudo = building.gtaInterior;
    const camera = new THREE.PerspectiveCamera();
    const dom = { addEventListener() {}, setPointerCapture() {} };
    const player = new PlayerController(camera, dom, 'SEA-2026');
    const collision = (x, z, y) => isBuildingBlocked(building, x, z, y);
    player.setWorldCollision(collision);

    const facadeDoor = getDoorSpec(building);
    const start = localToWorld(building, facadeDoor.x, facadeDoor.z + 0.7);
    player.position.set(start.x, building.position.y + 1.65, start.z);
    player.yaw = building.rotation;

    const entry = getGtaTransition(building, false);
    player.enterInterior({
      position: { x: entry.x, y: entry.y, z: entry.z },
      yaw: entry.yaw,
      pitch: -0.08,
      buildingId: building.id,
      bounds: getGtaInteriorBounds(pseudo),
      collision,
    });
    assert.equal(player.interiorMode, true);
    assert.equal(player.layer, 'interior');
    assert.ok(Math.abs(player.position.y - entry.y) < 0.01);

    player.keys.add('KeyW');
    player.update(0.08);
    player.keys.clear();
    assert.equal(
      isBuildingBlocked(building, player.position.x, player.position.z, player.position.y),
      false,
      'player ends the step inside the separate room, unblocked',
    );
    assert.ok(player.position.y < -70, 'player is down at the interior anchor, not the facade');

    const snapshot = player.getSnapshot();
    assert.equal(snapshot.interiorMode, true);
    assert.equal(snapshot.interiorBuildingId, building.id);
    const restored = new PlayerController(new THREE.PerspectiveCamera(), dom, 'SEA-2026');
    restored.restoreSnapshot(snapshot, {
      interiorBounds: getGtaInteriorBounds(pseudo),
      interiorCollision: collision,
    });
    assert.equal(restored.interiorMode, true);
    assert.ok(restored.position.distanceTo(player.position) < 0.01);

    restored.exitInterior();
    assert.equal(restored.interiorMode, false);
    assert.ok(restored.position.y > -10, 'exit returns the player to facade height');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousInput === undefined) delete globalThis.HTMLInputElement;
    else globalThis.HTMLInputElement = previousInput;
  }
});

test('two-story GTA rooms: tall facades get an upper floor with a real stair', () => {
  const tall = makeFacade({ id: 'gta-test-tall', height: 6.4, floors: 2 });
  const short = makeFacade({ id: 'gta-test-short', height: 3.2, floors: 1 });
  assignGtaInteriors([tall, short], { x: 0, y: 0, z: 0 });
  const tallRoom = tall.gtaInterior;
  const shortRoom = short.gtaInterior;
  assert.equal(tallRoom.floors, 2);
  assert.ok(tallRoom.height > 5, 'two-story room shell is taller than one story');
  assert.equal(shortRoom.floors, 1);
  assert.equal(shortRoom.height, 3.2, 'single-story facade keeps the classic room');

  const stair = getInteriorStairSpec(tallRoom);
  assert.ok(stair, 'stair spec exists for the two-story room');
  assert.equal(getInteriorStairSpec(shortRoom), null, 'no stair in a single-story room');
  assert.ok(stair.slabEdgeZ > -stair.floorD / 2 + 2.2, 'upper slab leaves a usable back room');
  assert.ok(stair.zBottom - stair.run < stair.slabEdgeZ, 'flight reaches the slab edge');

  // Floor sampler: ground hall, flight slope, upper slab, and the room
  // under the slab seen from ground level.
  const groundEye = INTERIOR_FLOOR_HEIGHT + 1.4;
  const upperEye = INTERIOR_UPPER_FLOOR_Y + 1.4;
  assert.equal(getInteriorFloorSurfaceAt(tallRoom, { x: 0, z: stair.zBottom - 0.5 }, groundEye), INTERIOR_FLOOR_HEIGHT);
  const midZ = stair.zBottom - stair.run / 2;
  const midSurface = getInteriorFloorSurfaceAt(tallRoom, { x: stair.centerX, z: midZ }, INTERIOR_FLOOR_HEIGHT + 1.27 + 1.4);
  assert.ok(midSurface > INTERIOR_FLOOR_HEIGHT + 1.0 && midSurface < INTERIOR_UPPER_FLOOR_Y - 0.3,
    `mid-flight surface follows the slope (got ${midSurface})`);
  assert.equal(getInteriorFloorSurfaceAt(tallRoom, { x: 0, z: stair.slabEdgeZ - 1.5 }, upperEye), INTERIOR_UPPER_FLOOR_Y);
  assert.equal(getInteriorFloorSurfaceAt(tallRoom, { x: 0, z: stair.slabEdgeZ - 1.5 }, groundEye), INTERIOR_FLOOR_HEIGHT,
    'standing on the ground floor under the slab must not snap upstairs');

  // Bounds carry the sampler so the player controller can climb.
  const bounds = getGtaInteriorBounds(tallRoom);
  assert.equal(typeof bounds.floorAt, 'function');
  const groundLocal = { x: 0, z: stair.zBottom - 0.5 };
  const groundWorld = localToWorld(tallRoom, groundLocal.x, groundLocal.z);
  const groundEyeY = bounds.floorAt(groundWorld.x, groundWorld.z, tallRoom.position.y + groundEye);
  assert.ok(Math.abs(groundEyeY - (tallRoom.position.y + groundEye)) < 0.01);

  // Upper-floor furniture is registered on the slab, not the ground.
  const specs = getFurnitureSpecs(tallRoom);
  assert.ok(specs.some((spec) => (spec.baseY ?? 0) > 1), 'upper floor carries furniture');
});

test('embedded walk-in buildings gain reachable upper floors', () => {
  const groundEye = INTERIOR_FLOOR_HEIGHT + 1.4;

  // Lighthouse: spiral flight to the keeper's deck under the lantern.
  const lighthouse = {
    id: 'lh-test', type: 'tower', variant: 'lighthouse', gtaInterior: null,
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 5, depth: 5, height: 10.2, roofHeight: 0.5, roofStyle: 'cone', floors: 3,
  };
  const lhSpec = getLighthouseStairSpec(lighthouse);
  assert.ok(lhSpec, 'lighthouse spiral spec exists');
  assert.equal(getLighthouseStairSpec({ ...lighthouse, height: 3.2 }), null, 'short lighthouse has no spiral');
  assert.equal(getBuildingFloor(lighthouse, 0, 0, groundEye), INTERIOR_FLOOR_HEIGHT);
  assert.equal(getBuildingFloor(lighthouse, 0, 0, lhSpec.deckY + 1.4), lhSpec.deckY, 'deck from deck height');
  const halfTurnR = lhSpec.innerR - 0.7;
  const halfTurnSurface = lhSpec.groundY + (lhSpec.stepsPerTurn / 2) * lhSpec.riser;
  const halfTurnFloor = getBuildingFloor(lighthouse, 0, halfTurnR, halfTurnSurface + 1.4);
  assert.ok(Math.abs(halfTurnFloor - halfTurnSurface) < 0.03, `mid-flight tread follows the slope (${halfTurnFloor} vs ${halfTurnSurface})`);
  assert.equal(getBuildingFloor(lighthouse, 0, halfTurnR, groundEye), INTERIOR_FLOOR_HEIGHT,
    'same XZ at ground level stays on the ground floor');
  // Continuous climb: following the slope never jumps or drops.
  let eyeY = groundEye;
  let previous = INTERIOR_FLOOR_HEIGHT;
  for (let a = lhSpec.startAngle; a < lhSpec.startAngle + Math.PI * 4; a += 0.15) {
    const x = Math.sin(a) * halfTurnR;
    const z = Math.cos(a) * halfTurnR;
    const surface = getBuildingFloor(lighthouse, x, z, eyeY);
    assert.ok(surface !== null && surface >= previous - 0.001, `climb continuity at angle ${a}`);
    previous = surface;
    eyeY = surface + 1.4;
  }
  assert.ok(previous > lhSpec.deckY - 3.2, 'climb gains real height');

  // Observatory: raised rear deck with a short flight.
  const observatory = {
    id: 'obs-test', type: 'dome', variant: 'observatory',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 7, depth: 7, height: 3.2, roofHeight: 0.5, roofStyle: 'dome', floors: 1,
  };
  const obsSpec = getObservatoryDeckSpec(observatory);
  assert.ok(obsSpec, 'observatory deck spec exists');
  assert.equal(getBuildingFloor(observatory, 0, obsSpec.chordZ - 0.5, obsSpec.deckY + 1.4), obsSpec.deckY);
  assert.equal(getBuildingFloor(observatory, 0, obsSpec.chordZ - 0.5, groundEye), INTERIOR_FLOOR_HEIGHT,
    'under the deck stays on the ground floor');
  const obsMid = getBuildingFloor(observatory, 0.55, obsSpec.chordZ + 0.9, 0.825 + 1.4);
  assert.ok(Math.abs(obsMid - 0.825) < 0.03, `observatory flight slope (${obsMid})`);

  // Courtyard: rear gallery over the court, flight inside its strip.
  const courtyard = {
    id: 'court-test', type: 'courtyard', variant: 'villa',
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    width: 6.4, depth: 5.6, height: 6.4, roofHeight: 0.7, roofStyle: 'flat', floors: 2,
  };
  const galSpec = getCourtyardGallerySpec(courtyard);
  assert.ok(galSpec, 'courtyard gallery spec exists');
  const galX = galSpec.ow / 2 - 0.6;
  assert.equal(getBuildingFloor(courtyard, galX, galSpec.stripCenterZ, galSpec.galleryY + 1.4), galSpec.galleryY);
  assert.equal(
    getBuildingFloor(courtyard, galX, galSpec.stripCenterZ),
    getBuildingFloor(courtyard, galX, galSpec.stripCenterZ, groundEye),
    'legacy sampler (no eye height) is unchanged',
  );
  const midX = (galSpec.stairMinX + galSpec.stairMaxX) / 2;
  const midZ = galSpec.stairFrontZ - galSpec.run / 2;
  const midSurface = galSpec.groundY + (galSpec.galleryY - galSpec.groundY) / 2;
  const galMid = getBuildingFloor(courtyard, midX, midZ, midSurface + 1.4);
  assert.ok(Math.abs(galMid - midSurface) < 0.03, `gallery flight slope (${galMid} vs ${midSurface})`);
});

test('GTA room size and entry axis derive from the facade footprint', () => {
  const small = makeFacade({ id: 'align-small', width: 4, depth: 3.6, doorOffset: 0.6, rotation: 0 });
  const large = makeFacade({ id: 'align-large', width: 8, depth: 7, doorOffset: 0.6, rotation: 0 });
  assignGtaInteriors([small, large], { x: 0, y: 0, z: 0 });
  assert.ok(
    small.gtaInterior.width < large.gtaInterior.width * 0.78,
    `room width scales with facade (${small.gtaInterior.width.toFixed(1)} vs ${large.gtaInterior.width.toFixed(1)})`,
  );
  assert.ok(small.gtaInterior.width > small.width, 'room still exceeds its cottage facade (GTA generosity)');
  // The facade door offset transfers proportionally, so the entry axis is
  // continuous between street and room; getDoorSpec then resolves it.
  for (const facade of [small, large]) {
    assert.ok(facade.gtaInterior.doorOffset > facade.doorOffset, 'door offset grows with the room');
    assert.ok(facade.gtaInterior.doorOffset < facade.doorOffset * 3, 'door offset stays proportional');
    const spec = getDoorSpec(facade.gtaInterior);
    assert.ok(Math.abs(spec.x - facade.gtaInterior.doorOffset) < 0.01, 'resolved door matches transferred offset');
  }
});

test('GTA interior levels match facade floors (3–4 story towers)', () => {
  const three = makeFacade({ id: 'levels-3', variant: 'tower', width: 4.5, depth: 4.8, floors: 3, height: 9.6 });
  const four = makeFacade({ id: 'levels-4', variant: 'house', width: 7, depth: 6.5, floors: 4, height: 12.8 });
  const two = makeFacade({ id: 'levels-2', width: 5, depth: 4.2, floors: 2, height: 6.4 });
  const one = makeFacade({ id: 'levels-1', variant: 'house', width: 5, depth: 4.2, floors: 1, height: 3.2 });
  assignGtaInteriors([three, four, two, one], { x: 0, y: 0, z: 0 });
  const t3 = three.gtaInterior;
  assert.equal(t3.floors, 3, 'three-story facade keeps three interior levels');
  assert.equal(getInteriorStairSpec(t3).flights.length, 2, 'two continuous flights');
  const levels3 = new Set(getFurnitureSpecs(t3).map((s) => Math.round((s.baseY ?? 0) * 100) / 100));
  assert.ok(levels3.has(0) && levels3.size >= 3, `furniture spans 3 levels (${[...levels3].join(', ')})`);
  const f4 = four.gtaInterior;
  assert.equal(f4.floors, 4, 'four-story facade keeps four interior levels');
  assert.equal(getInteriorStairSpec(f4).flights.length, 3, 'three continuous flights');
  const levels4 = new Set(getFurnitureSpecs(f4).map((s) => Math.round((s.baseY ?? 0) * 100) / 100));
  assert.ok(levels4.size >= 4, `furniture spans 4 levels (${[...levels4].join(', ')})`);
  // Legacy heights are preserved exactly.
  assert.equal(two.gtaInterior.floors, 2);
  assert.equal(two.gtaInterior.height, 6.0, 'two-story rooms keep their 6.0 m height');
  assert.equal(one.gtaInterior.floors, 1);
  assert.equal(getInteriorStairSpec(one.gtaInterior), null, 'single-story rooms have no stair');
  // Floor-surface continuity: second flight slope + top slab resolve.
  const spec3 = getInteriorStairSpec(t3);
  const eye = INTERIOR_FLOOR_HEIGHT + 1.7;
  const flight2 = spec3.flights[1];
  const onFlight2 = getInteriorFloorSurfaceAt(
    t3, { x: spec3.centerX, z: flight2.zBottom - flight2.run / 2 }, flight2.baseY + 1.27 + 1.7,
  );
  assert.ok(Math.abs(onFlight2 - (flight2.baseY + 1.27)) < 0.05, `flight 2 mid-tread height (${onFlight2})`);
  const onTopSlab = getInteriorFloorSurfaceAt(
    t3, { x: 0, z: spec3.slabEdges[spec3.slabEdges.length - 1] - 1.0 }, spec3.upperYs[spec3.upperYs.length - 1] + 1.7,
  );
  assert.ok(Math.abs(onTopSlab - spec3.upperYs[spec3.upperYs.length - 1]) < 0.05, `top slab surface (${onTopSlab})`);
  void eye;
});

test('shallow tall facades cap interior levels to what the stair fits', () => {
  const shallow = makeFacade({ id: 'levels-shallow', variant: 'house', width: 3.4, depth: 3.4, floors: 4, height: 12.8 });
  assignGtaInteriors([shallow], { x: 0, y: 0, z: 0 });
  const p = shallow.gtaInterior;
  assert.ok(p.floors <= 3, `levels capped by depth (got ${p.floors})`);
  const spec = getInteriorStairSpec(p);
  if (spec) {
    assert.ok(spec.flights[spec.flights.length - 1].slabEdgeZ > -p.depth / 2 + 2.2 - 0.01,
      'top slab keeps a usable back room');
  }
});

test('GTA pseudo rooms get an enterable bay; facades and pseudo rooms get no service door', () => {
  const facade = makeFacade({
    id: 'gta-bay', variant: 'house', width: 5.5, depth: 4.6, floors: 2, height: 6.4, doorOffset: 0.6,
    massing: { kind: 'bay-front', side: -1, extension: 0.95 },
  });
  assignGtaInteriors([facade], { x: 0, y: 0, z: 0 });
  assert.equal(getBaySpec(facade), null, 'facade keeps the solid street bay');
  const pseudo = facade.gtaInterior;
  const bay = getBaySpec(pseudo);
  assert.ok(bay, 'pseudo room gets the enterable bay alcove');
  const eye = pseudo.position.y + INTERIOR_FLOOR_HEIGHT + 1.4;
  const stand = localToWorld(pseudo, bay.cx, bay.inner.minZ + 0.3);
  assert.equal(isBuildingBlocked(pseudo, stand.x, stand.z, eye), false, 'pseudo bay standing room open');
  assert.equal(getServiceDoorSpec(pseudo), null, 'pseudo rooms get no service door');
  assert.equal(getServiceDoorSpec(facade), null, 'facades get no service door');
  // The facade keeps a SOLID street bay: its volume carries a solid
  // collision rect so the GLB bay cannot be walked through.
  const bayRect = getCollisionRects(facade).find((r) => r.kind === 'bay');
  assert.ok(bayRect, 'facade solid street bay carries a collision rect');
  const bayWorld = localToWorld(facade, bayRect.x, bayRect.z);
  assert.equal(isBuildingBlocked(facade, bayWorld.x, bayWorld.z, facade.position.y + 1.4), true,
    'street bay volume is solid');
});

test('GTA pseudo penthouse is climbed from the top floor; facade stays solid', () => {
  const facade = makeFacade({
    id: 'gta-penthouse', variant: 'villa', width: 6.5, depth: 5.5, floors: 2, height: 6.4, doorOffset: 0.5,
    massing: { kind: 'penthouse', side: 1 },
  });
  assignGtaInteriors([facade], { x: 0, y: 0, z: 0 });
  assert.equal(getPenthouseSpec(facade), null, 'facade keeps the solid roof penthouse');
  const pseudo = facade.gtaInterior;
  const spec = getPenthouseSpec(pseudo);
  assert.ok(spec, 'pseudo penthouse spec exists');
  const stripCx = (spec.stripMinX + spec.stripMaxX) / 2;
  const surfaceAt = (x, z, eye) => getInteriorFloorSurfaceAt(pseudo, { x, z }, eye);
  let surf = surfaceAt(stripCx, spec.zBottom + 0.45, spec.lowerY + 1.4);
  assert.ok(Math.abs(surf - spec.lowerY) < 0.05, 'flight foot stands on the top slab');
  let z = spec.zBottom + 0.45;
  while (z > spec.zTop - 0.05) {
    z -= 0.22;
    surf = surfaceAt(stripCx, z, surf + 1.4);
    const point = localToWorld(pseudo, stripCx, z);
    assert.equal(
      isBuildingBlocked(pseudo, point.x, point.z, pseudo.position.y + surf + 1.4), false,
      `pseudo flight open at z=${z.toFixed(2)}`,
    );
  }
  assert.ok(Math.abs(surf - spec.floorY) < 0.05, 'climb arrives at the penthouse floor');
  const furn = getFurnitureSpecs(pseudo).filter((s) => Math.abs((s.baseY ?? 0) - spec.floorY) < 0.1);
  assert.ok(furn.some((s) => s.kind === 'bed'), 'penthouse bed furnished at roof level');
  // The facade keeps a SOLID roof penthouse volume with collision.
  const pentRect = getCollisionRects(facade).find((r) => r.kind === 'penthouse');
  assert.ok(pentRect, 'facade solid roof penthouse carries a collision rect');
  const pentWorld = localToWorld(facade, pentRect.x, pentRect.z);
  assert.equal(
    isBuildingBlocked(facade, pentWorld.x, pentWorld.z, facade.position.y + pentRect.minY + 0.9), true,
    'facade penthouse volume is solid at roof level',
  );
});
