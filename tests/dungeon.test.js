import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DungeonField } from '../src/world/DungeonField.js';
import { PlayerController } from '../src/world/PlayerController.js';

function makeEnemyBlueprint(cells = [
  [1, 1, 1],
  [1, 1, 1],
  [1, 1, 1],
], spawn = { x: 1, z: 1 }) {
  return {
    id: 'enemy-test-dungeon',
    size: cells.length,
    cells,
    rooms: [{ id: 'room-1', x: 0, z: 0, w: 1, h: 1, type: 'entrance' }],
    doors: [],
    stairs: { x: 2, z: 2 },
    spawnPoints: [spawn],
    lootPoints: [{ x: 2, z: 2 }],
  };
}

test('dungeon interior exposes a spawn and bounds and toggles visibility', () => {
  const scene = new THREE.Scene();
  const field = new DungeonField(scene, 'SEA-2026');
  assert.equal(field.group.visible, false);
  assert.ok(field.blueprint.rooms.length > 0);
  const spawn = field.getSpawn();
  assert.equal(spawn.y, 1.6);
  const bounds = field.getBounds();
  assert.ok(spawn.x >= bounds.minX && spawn.x <= bounds.maxX);
  assert.ok(spawn.z >= bounds.minZ && spawn.z <= bounds.maxZ);
  field.setVisible(true);
  assert.equal(field.group.visible, true);
  field.dispose();
  assert.equal(field.group.parent, null);
});

test('player dungeon mode preserves and restores the world position', (context) => {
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

  const camera = new THREE.PerspectiveCamera();
  const domElement = { addEventListener() {}, setPointerCapture() {} };
  const player = new PlayerController(camera, domElement, 'SEA-2026');
  const original = player.position.clone();
  player.enterDungeon(new THREE.Vector3(10, 1.6, 10), {
    minX: 0, maxX: 30, minZ: 0, maxZ: 30, floorY: 0,
  });
  assert.equal(player.dungeonMode, true);
  assert.equal(player.layer, 'dungeon');
  player.update(0.016);
  assert.equal(player.position.y, 1.6);
  const snapshot = player.getSnapshot();
  player.exitDungeon();
  assert.equal(player.dungeonMode, false);
  assert.deepEqual(player.position.toArray(), original.toArray());
  player.restoreSnapshot(snapshot, {
    dungeonBounds: { minX: 0, maxX: 30, minZ: 0, maxZ: 30, floorY: 0 },
    collision: () => true,
  });
  assert.equal(player.dungeonMode, true);
  player.exitDungeon();
  assert.deepEqual(player.position.toArray(), original.toArray());
});

test('dungeon collision blocks movement into a non-floor cell', (context) => {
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

  const scene = new THREE.Scene();
  const field = new DungeonField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  const { cells, size } = field.blueprint;
  const isFloor = (x, z) => x >= 0 && z >= 0 && x < size && z < size && cells[z][x] === 1;
  let edge = null;
  for (let z = 0; z < size && !edge; z += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      if (isFloor(x, z) && !isFloor(x + 1, z)) {
        edge = { x, z };
        break;
      }
    }
  }
  assert.ok(edge, 'the test dungeon should have a wall edge');
  assert.equal(field.isWalkable((edge.x + 0.5) * field.cellSize, (edge.z + 0.5) * field.cellSize), true);
  assert.equal(field.isWalkable((edge.x + 1.5) * field.cellSize, (edge.z + 0.5) * field.cellSize), false);

  const player = new PlayerController(
    new THREE.PerspectiveCamera(),
    { addEventListener() {}, setPointerCapture() {} },
    'SEA-2026',
  );
  player.enterDungeon(
    field.getSpawn(),
    field.getBounds(),
    (x, z) => field.isWalkable(x, z),
  );
  player.position.set((edge.x + 0.5) * field.cellSize, 1.6, (edge.z + 0.5) * field.cellSize);
  const before = player.position.clone();
  player.yaw = 0;
  player.keys.add('KeyD');
  player.update(0.5);
  assert.equal(player.position.x, before.x, 'the player must not cross the wall');
  assert.equal(player.position.z, before.z);
});

test('dungeon enemies patrol deterministically and chase a nearby player', (context) => {
  const first = new DungeonField(new THREE.Scene(), 'enemy-test', makeEnemyBlueprint());
  const second = new DungeonField(new THREE.Scene(), 'enemy-test', makeEnemyBlueprint());
  context.after(() => {
    first.dispose();
    second.dispose();
  });
  assert.equal(first.enemies.length, 1);
  const initial = first.enemies[0].mesh.position.clone();
  const farPlayer = { x: 100, z: 100 };
  first.updateEnemies(0.1, farPlayer);
  second.updateEnemies(0.1, farPlayer);
  assert.equal(first.enemies[0].state, 'patrol');
  assert.notDeepEqual(first.enemies[0].mesh.position.toArray(), initial.toArray());
  assert.deepEqual(first.getEnemyStates(), second.getEnemyStates());
  assert.equal(first.isWalkable(first.enemies[0].mesh.position.x, first.enemies[0].mesh.position.z), true);

  const enemy = first.enemies[0];
  const beforeChase = enemy.mesh.position.clone();
  first.updateEnemies(0.1, { x: beforeChase.x + 2, z: beforeChase.z });
  assert.equal(enemy.state, 'chase');
  assert.ok(enemy.mesh.position.x > beforeChase.x);
  assert.ok(Math.abs(enemy.mesh.position.z - beforeChase.z) < 1e-9);
});

test('dungeon enemies cannot cross into a non-floor cell while chasing', (context) => {
  const field = new DungeonField(new THREE.Scene(), 'enemy-wall-test', makeEnemyBlueprint([
    [1, 0, 1],
    [1, 1, 1],
    [1, 1, 1],
  ], { x: 0, z: 0 }));
  context.after(() => field.dispose());
  assert.equal(field.enemies.length, 1);
  const enemy = field.enemies[0];
  for (let step = 0; step < 40; step += 1) {
    field.updateEnemies(0.1, { x: 6, z: 2 });
  }
  assert.equal(enemy.state, 'chase');
  assert.ok(enemy.mesh.position.x < 4, 'the enemy must stop before the wall at x=4');
  assert.equal(field.isWalkable(enemy.mesh.position.x, enemy.mesh.position.z), true);
});

test('dungeon loot can be collected, restored, and validated', (context) => {
  const scene = new THREE.Scene();
  const field = new DungeonField(scene, 'SEA-2026');
  context.after(() => field.dispose());
  assert.ok(field.lootItems.length > 0, 'the prototype should always provide a reward');
  const item = field.lootItems[0];
  assert.deepEqual(field.collectLoot(item.mesh.position), [item.id]);
  assert.equal(item.collected, true);
  assert.equal(item.mesh.visible, false);
  assert.deepEqual(field.collectLoot(item.mesh.position), []);
  assert.deepEqual(field.getLootSnapshot(), [item.id]);

  assert.deepEqual(field.restoreLoot([]), []);
  assert.equal(item.mesh.visible, true);
  assert.deepEqual(field.restoreLoot([item.id]), [item.id]);
  assert.equal(item.mesh.visible, false);
  assert.throws(() => field.restoreLoot(['unknown-loot']), /unknown ID/);
  assert.throws(() => field.restoreLoot(item.id), /must be an array/);
});
