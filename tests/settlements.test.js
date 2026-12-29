import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SettlementField,
  buildingContains,
  sampleRoad,
} from '../src/world/Settlements.js';
import { PLAYER_MOVE_SPEEDS, PlayerController } from '../src/world/PlayerController.js';
import { sampleHeight } from '../src/world/terrain.js';
import { getDoorSpec } from '../src/world/building-interior.js';
import { localToWorld } from '../src/world/building-geometry.js';

test('settlement visuals include foundations and terrain-following road meshes', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const buildings = field.blueprint.settlement.buildings;
  const roads = field.blueprint.settlement.roads;
  assert.ok(buildings.length > 0);
  assert.ok(roads.length > 0);

  let foundations = 0;
  field.group.traverse((object) => {
    if (object.name.endsWith('-foundation')) foundations += 1;
  });
  assert.equal(foundations, buildings.length);

  const roadMeshes = field.group.children.filter((object) => object.userData.road);
  assert.equal(roadMeshes.length, roads.length);
  for (const roadMesh of roadMeshes) {
    assert.equal(roadMesh.isMesh, true);
    assert.ok(roadMesh.geometry.getAttribute('position').count >= 34);
    assert.ok(roadMesh.geometry.getAttribute('normal'));
    assert.ok(roadMesh.userData.roadId);
  }
  const road = sampleRoad(roads[0], 'SEA-2026', 4);
  assert.equal(road.length, 5);
  assert.equal(road[0].y, sampleHeight(roads[0].from.x, roads[0].from.z, 'SEA-2026') + 0.18);
  assert.equal(road.at(-1).y, sampleHeight(roads[0].to.x, roads[0].to.z, 'SEA-2026') + 0.18);
  assert.equal(field.stats.foundations, buildings.length);
  assert.equal(field.stats.roads, roads.length);
});

test('building collision respects rotation and roof height', () => {
  const building = {
    position: { x: 10, y: 4, z: 20 },
    width: 4,
    depth: 2,
    height: 6,
    roofHeight: 2,
    rotation: Math.PI / 2,
  };
  assert.equal(buildingContains(building, 10, 20), true);
  assert.equal(buildingContains(building, 11.5, 20), false);
  assert.equal(buildingContains(building, 10, 21.5), true);

  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  try {
    const actual = field.blueprint.settlement.buildings[0];
    const door = getDoorSpec(actual);
    const wall = localToWorld(actual, actual.width / 2 - 0.09, 0);
    const inside = localToWorld(actual, door.x, door.z - 0.4);
    assert.equal(field.isBlocked(wall.x, wall.z, actual.position.y + 1.65), true);
    assert.equal(field.isBlocked(inside.x, inside.z, actual.position.y + 1.65), false, 'the doorway leads into a hollow room');
    assert.equal(field.isBlocked(actual.position.x, actual.position.z, actual.position.y + actual.height + actual.roofHeight + 2), false);
    assert.equal(field.isBlocked(actual.position.x + 1000, actual.position.z + 1000), false);
  } finally {
    field.dispose();
  }
});

test('environment avoids curved roads and plazas without blocking player movement', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const road = field.blueprint.settlement.roads.find((candidate) => candidate.kind === 'main');
  const points = sampleRoad(road, 'SEA-2026', 8);
  const point = points[4];
  assert.equal(field.isRoad(point.x, point.z), true);
  assert.equal(field.isBlocked(point.x, point.z, point.y), false);
  assert.equal(field.isEnvironmentBlocked(point.x, point.z, point.y), true);

  const plaza = field.blueprint.settlement.plazas[0];
  assert.equal(field.isRoad(plaza.x, plaza.z), true);
  assert.equal(field.isEnvironmentBlocked(plaza.x, plaza.z, 0), true);
});

test('building surfaces use textured materials with world-scale UVs', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const surfaces = new Set();
  let texturedMeshes = 0;
  field.group.traverse((object) => {
    if (!object.isMesh) return;
    const material = object.material;
    const surface = material?.userData?.buildingSurface;
    if (!surface) return;
    surfaces.add(surface);
    texturedMeshes += 1;
    assert.ok(material.map, `${surface} needs a color map`);
    assert.ok(material.bumpMap || material.normalMap, `${surface} needs surface relief`);
    assert.ok(object.geometry.getAttribute('uv'), `${surface} needs UVs`);
  });
  assert.ok(texturedMeshes > 0);
  for (const surface of ['wall', 'roof', 'foundation', 'door', 'window', 'dome']) {
    assert.ok(surfaces.has(surface), `missing textured ${surface}`);
  }

  const tower = field.blueprint.settlement.buildings.find((building) => building.type === 'tower');
  assert.ok(tower);
  assert.equal(tower.style, 'island');
  // The spawn village wears the civilization that holds its territory:
  // palettes mirror each building's (possibly signature) roof style.
  assert.ok(field.blueprint.settlement.buildings.every((b) => b.civilization), 'spawn village belongs to a civilization');
  assert.equal(field.getBuildingMaterials(tower).roofStyle, tower.roofStyle);
  assert.ok(field.getBuildingMaterials(tower).wall.map.name.startsWith('plaster'));
  let hipRoofs = 0;
  field.group.traverse((object) => {
    if (object.name.endsWith('-hip-roof')) {
      hipRoofs += 1;
      assert.ok(object.geometry.getAttribute('normal'));
      assert.ok(object.geometry.getAttribute('uv'));
    }
  });
  assert.ok(hipRoofs > 0, 'island towers need hipped roofs');
  assert.ok(
    field.blueprint.settlement.buildings.some((building) => building.roofStyle === 'gable'),
    'island houses need varied gable roofs',
  );
});

test('dungeon entrance is a frameless animated wormhole beyond the settlement', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const entrance = field.dungeonEntrance;
  const settlement = field.blueprint.settlement;
  const center = settlement.center;
  const distanceFromCenter = (point) => Math.hypot(point.x - center.x, point.z - center.z);
  const settlementExtent = Math.max(
    ...settlement.buildings.map((building) => (
      distanceFromCenter(building.position) + Math.hypot(building.width, building.depth) / 2
    )),
    ...settlement.roads.flatMap((road) => road.points.map(distanceFromCenter)),
    ...settlement.plazas.map((plaza) => distanceFromCenter(plaza) + plaza.radius),
  );

  assert.ok(entrance, 'the dungeon must retain its interaction anchor');
  assert.equal(entrance.visible, true);
  assert.equal(entrance.children.length, 1, 'only the wormhole surface should be rendered');
  const wormhole = entrance.getObjectByName('dungeon-wormhole');
  assert.ok(wormhole?.isMesh);
  assert.equal(wormhole.geometry.type, 'CircleGeometry');
  assert.equal(wormhole.material.isShaderMaterial, true);
  assert.equal(wormhole.material.transparent, true);
  assert.equal(wormhole.material.depthWrite, false);
  assert.ok(distanceFromCenter(entrance.position) > settlementExtent + 12);
  assert.equal(field.nearestDungeonDistance(entrance.position), 0);
  assert.equal(
    field.isEnvironmentBlocked(entrance.position.x, entrance.position.z, entrance.position.y),
    true,
    'vegetation and rocks must leave the wormhole visible',
  );

  field.update(12.5);
  assert.equal(field.wormholeMaterial.uniforms.uTime.value, 12.5);
  field.update(Number.NaN);
  assert.equal(field.wormholeMaterial.uniforms.uTime.value, 0);
});

test('player world collision blocks only positions reported as blocked', (context) => {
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

  const player = new PlayerController(
    new THREE.PerspectiveCamera(),
    { addEventListener() {}, setPointerCapture() {} },
    'SEA-2026',
  );
  player.position.set(0, 100, 0);
  player.yaw = 0;
  player.setWorldCollision(() => true);
  player.keys.add('KeyD');
  player.update(0.2);
  assert.equal(player.position.x, 0);
  assert.equal(player.position.z, 0);

  player.position.set(0, 100, 0);
  player.setWorldCollision(() => false);
  player.update(0.2);
  assert.ok(player.position.x > 0, 'open positions must remain movable');
});

test('a nearby villager greets the player and waves', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  assert.ok(field.walkers.length > 0, 'spawn village has walkers');
  assert.ok(Array.isArray(field.greetingQueue));

  // Stand on top of the first walker with its greeting ready.
  const walker = field.walkers[0];
  walker.greetCooldown = 0;
  walker.greetTimer = 0;
  field.update(0, { x: walker.x, z: walker.z });
  assert.equal(field.greetingQueue.length, 1, 'greeting queued on approach');
  assert.equal(typeof field.greetingQueue[0].text, 'string');
  assert.ok(field.greetingQueue[0].text.length > 0);
  assert.ok(walker.greetTimer > 0, 'greeting pose is active');
  assert.ok(walker.greetCooldown > 10, 'greeting goes on cooldown');

  const figure = field.villagerFigures[0];
  assert.ok(Math.abs(figure.arms[1].rotation.z) > 1, 'wave arm is raised');
  assert.ok(Number.isFinite(figure.group.rotation.y));

  // No repeat greetings while on cooldown, even standing still.
  field.update(0.016, { x: walker.x, z: walker.z });
  assert.equal(field.greetingQueue.length, 1, 'cooldown prevents greeting spam');
});

test('detail visibility cache: interiors toggle with distance, repeat calls stable', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const building = field.blueprint.settlement.buildings.find((candidate) => candidate.position);
  assert.ok(building);
  let interiorMesh = null;
  field.group.traverse((object) => {
    if (!interiorMesh && object.isMesh && object.userData.interior
      && (object.userData.buildingIds || []).includes(building.id)) {
      interiorMesh = object;
    }
  });
  assert.ok(interiorMesh, 'building owns an interior batch');

  field.update(0, { x: building.position.x + 600, z: building.position.z + 600 });
  assert.equal(interiorMesh.visible, false, 'interior hidden far away');
  // Same position again: cache hit must not flip visibility.
  field.update(0.016, { x: building.position.x + 600, z: building.position.z + 600 });
  assert.equal(interiorMesh.visible, false, 'cached call keeps far visibility');
  field.update(0.032, { x: building.position.x, z: building.position.z });
  assert.equal(interiorMesh.visible, true, 'interior restored near the building');
  field.update(0.048, { x: building.position.x, z: building.position.z });
  assert.equal(interiorMesh.visible, true, 'cached near call keeps interior visible');
});

test('player speeds are context-aware: rooms slow, flight fast', (context) => {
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
  const makePlayer = () => {
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      { addEventListener() {}, setPointerCapture() {} },
      'SEA-2026',
    );
    player.yaw = 0;
    player.keys.add('KeyD');
    return player;
  };
  const travel = (player, seconds = 1) => {
    const startX = player.position.x;
    player.update(seconds);
    return Math.abs(player.position.x - startX);
  };

  // Ground walk/sprint on the surface layer.
  const walker = makePlayer();
  walker.position.set(0, 20, 0);
  assert.ok(Math.abs(travel(walker) - PLAYER_MOVE_SPEEDS.groundWalk) < 0.6, 'ground walk speed');
  walker.keys.add('ShiftLeft');
  walker.position.set(0, 20, 0);
  assert.ok(Math.abs(travel(walker) - PLAYER_MOVE_SPEEDS.groundSprint) < 0.6, 'ground sprint speed');

  // Interiors and dungeons use the gentle room speeds.
  const indoors = makePlayer();
  indoors.interiorMode = true;
  indoors.position.set(0, 20, 0);
  assert.ok(Math.abs(travel(indoors) - PLAYER_MOVE_SPEEDS.interiorWalk) < 0.6, 'interior walk speed');
  indoors.keys.add('ShiftLeft');
  indoors.position.set(0, 20, 0);
  assert.ok(Math.abs(travel(indoors) - PLAYER_MOVE_SPEEDS.interiorSprint) < 0.6, 'interior sprint speed');

  // High above the terrain the fly speeds keep island hops feasible.
  const flyer = makePlayer();
  flyer.position.set(0, 100, 0);
  assert.ok(Math.abs(travel(flyer) - PLAYER_MOVE_SPEEDS.flyWalk) < 0.6, 'fly speed at altitude');
  flyer.keys.add('ShiftLeft');
  flyer.position.set(0, 100, 0);
  assert.ok(Math.abs(travel(flyer) - PLAYER_MOVE_SPEEDS.flySprint) < 0.6, 'fly sprint speed');

  // The old flat speeds are gone for good.
  assert.ok(PLAYER_MOVE_SPEEDS.groundWalk < 22, 'ground walk slower than the old flat 22 m/s');
  assert.ok(PLAYER_MOVE_SPEEDS.interiorWalk < PLAYER_MOVE_SPEEDS.groundWalk, 'rooms slower than outdoors');
});

test('wind carries the flying player but not the grounded or indoor player', (context) => {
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
  const makePlayer = () => {
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      { addEventListener() {}, setPointerCapture() {} },
      'SEA-2026',
    );
    player.yaw = 0;
    player.setWindSampler(() => ({ x: 10, z: 0, speed: 10 }));
    return player;
  };

  // Airborne high above the terrain: wind drift applies at 70%.
  const flyer = makePlayer();
  flyer.position.set(0, 100, 0);
  flyer.update(1);
  assert.ok(Math.abs(flyer.position.x) > 5, `flyer drifts leeward (dx=${flyer.position.x.toFixed(2)})`);

  // Grounded on the surface layer: footing anchors the player.
  const grounded = makePlayer();
  grounded.position.set(0, 20, 0);
  grounded.update(1);
  assert.ok(Math.abs(grounded.position.x) < 0.1, 'grounded player is not pushed');

  // Indoors the wind is shut out entirely.
  const indoors = makePlayer();
  indoors.interiorMode = true;
  indoors.position.set(0, 100, 0);
  indoors.update(1);
  assert.ok(Math.abs(indoors.position.x) < 0.1, 'indoor player is sheltered');
});

test('lamp glows are built, driven by night glow, and lamps flicker', (context) => {
  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  assert.ok(field._glowMaterial, 'glow material registered');
  const spriteCount = field.embeddedLights.reduce((n, e) => n + (e.sprites?.length || 0), 0);
  assert.ok(spriteCount > 0, `glow sprites built (${spriteCount})`);
  assert.ok(field.embeddedLights.some((e) => e.sprites?.every((s) => !s.visible)), 'sprites start hidden in daylight gating');

  // Stand next to a building so its lamps switch on, then sample flicker.
  const entry = field.embeddedLights[0];
  assert.ok(entry, 'embedded lamp entry exists');
  field.update(1, { x: entry.x, z: entry.z });
  const lit = entry.lights.map((light, i) => ({ light, sprite: entry.sprites?.[i] }))
    .filter(({ light }) => light.visible);
  assert.ok(lit.length > 0, 'lamps near the player are lit');
  for (const { light, sprite } of lit) {
    assert.ok(sprite?.visible, 'glow sprite follows lamp visibility');
    assert.ok(light.userData.baseIntensity > 0, 'base intensity captured');
  }
  const samples = [1, 1.13, 1.71, 2.9].map((t) => {
    field.update(t, { x: entry.x, z: entry.z });
    return lit[0].light.intensity;
  });
  const base = lit[0].light.userData.baseIntensity;
  assert.ok(Math.max(...samples) - Math.min(...samples) > base * 0.01, 'flame flicker varies intensity');
  assert.ok(samples.every((v) => v >= base * 0.6 && v <= base * 1.15), 'flicker stays in a believable band');
});
