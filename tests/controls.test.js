import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerController } from '../src/world/PlayerController.js';
import { SettlementField } from '../src/world/Settlements.js';
import { MAX_DEPTH_METERS, MAX_ELEVATION_METERS, WORLD_BOUNDS, getExtremeFeatures } from '../src/world/terrain.js';
import { bindTouchControls } from '../src/touch.js';

class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  dispatch(type, event = {}) {
    const payload = {
      target: this,
      preventDefault() { this.defaultPrevented = true; },
      ...event,
    };
    for (const listener of this.listeners.get(type) || []) listener(payload);
    return payload;
  }
}

class FakeElement extends FakeEventTarget {
  constructor(rect = { left: 0, top: 0, width: 100, height: 100 }) {
    super();
    this.style = {};
    this.rect = rect;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  setPointerCapture(pointerId) {
    this.capturedPointer = pointerId;
  }
}

function restoreGlobal(name, value) {
  if (value === undefined) delete globalThis[name];
  else globalThis[name] = value;
}

function installGlobals(context) {
  const names = ['window', 'document', 'HTMLInputElement', 'HTMLTextAreaElement'];
  const previous = Object.fromEntries(names.map((name) => [name, globalThis[name]]));
  const windowTarget = new FakeEventTarget();
  globalThis.window = windowTarget;
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  context.after(() => {
    for (const name of names) restoreGlobal(name, previous[name]);
  });
  return { windowTarget };
}

function makePlayer(context) {
  const globals = installGlobals(context);
  const domElement = new FakeElement();
  const player = new PlayerController(
    new THREE.PerspectiveCamera(),
    domElement,
    'SEA-2026',
  );
  return { player, domElement, ...globals };
}

test('touch movement is finite and radially clamped', (context) => {
  const { player } = makePlayer(context);
  player.setTouchMovement(2, 2);
  assert.ok(Math.hypot(player.touchMovement.x, player.touchMovement.y) <= 1 + 1e-9);
  assert.ok(Math.abs(player.touchMovement.x - Math.SQRT1_2) < 1e-9);
  assert.ok(Math.abs(player.touchMovement.y - Math.SQRT1_2) < 1e-9);

  player.setTouchMovement(NaN, Infinity);
  assert.deepEqual(player.touchMovement, { x: 0, y: 0 });
  player.setTouchMovement(-4, 0);
  assert.deepEqual(player.touchMovement, { x: -1, y: 0 });
});

test('window blur clears keyboard, virtual, touch, and camera inputs', (context) => {
  const { player, windowTarget } = makePlayer(context);
  player.keys.add('KeyW');
  player.setVirtualKey('Space', true);
  player.setTouchMovement(1, 1);
  player.dragging = true;
  player.activePointer = 7;

  windowTarget.dispatch('blur');
  assert.equal(player.keys.size, 0);
  assert.equal(player.virtualKeys.size, 0);
  assert.deepEqual(player.touchMovement, { x: 0, y: 0 });
  assert.equal(player.dragging, false);
  assert.equal(player.activePointer, null);
});

test('camera drag follows one pointer and ignores secondary pointers', (context) => {
  const { player, domElement } = makePlayer(context);
  const initialYaw = player.yaw;
  domElement.dispatch('pointerdown', { button: 0, pointerId: 11, clientX: 10, clientY: 10 });
  domElement.dispatch('pointerdown', { button: 0, pointerId: 12, clientX: 100, clientY: 100 });
  domElement.dispatch('pointermove', { pointerId: 12, clientX: 200, clientY: 200 });
  assert.equal(player.yaw, initialYaw);
  assert.equal(player.activePointer, 11);

  domElement.dispatch('pointermove', { pointerId: 11, clientX: 20, clientY: 15 });
  assert.notEqual(player.yaw, initialYaw);
  domElement.dispatch('pointerup', { pointerId: 12 });
  assert.equal(player.dragging, true);
  domElement.dispatch('pointerup', { pointerId: 11 });
  assert.equal(player.dragging, false);
  assert.equal(player.activePointer, null);
});

test('invalid frame deltas do not move the player and virtual sprint works', (context) => {
  const { player } = makePlayer(context);
  player.position.set(0, 18, 180);
  player.keys.add('KeyD');
  player.update(-1);
  player.update(NaN);
  assert.equal(player.position.x, 0);
  assert.equal(player.position.z, 180);

  player.update(0.1);
  const normalX = player.position.x;
  player.position.set(0, 18, 180);
  player.setVirtualKey('ShiftLeft', true);
  player.update(0.1);
  assert.ok(player.position.x > normalX);
});

test('player movement respects the expanded depth and elevation bounds', (context) => {
  const { player } = makePlayer(context);

  const [abyss, peak] = getExtremeFeatures('SEA-2026');
  player.position.set(peak.x, MAX_ELEVATION_METERS + 5000, peak.z);
  player.update(0);
  assert.equal(player.position.y, MAX_ELEVATION_METERS + 1.4);

  player.position.set(abyss.x, abyss.height - 5000, abyss.z);
  player.update(0);
  assert.ok(player.position.y >= -MAX_DEPTH_METERS);
  assert.ok(Math.abs(player.position.y - (abyss.height + 1.4)) < 1e-6);
});

test('open-world player cannot leave the finite world bounds', (context) => {
  const { player } = makePlayer(context);
  player.position.set(WORLD_BOUNDS.maxX + 1000, 18, WORLD_BOUNDS.minZ - 1000);
  player.update(0);
  assert.equal(player.position.x, WORLD_BOUNDS.maxX);
  assert.equal(player.position.z, WORLD_BOUNDS.minZ);
  assert.ok(Number.isFinite(player.position.y));
});

test('fixed island floors participate in player collision', (context) => {
  const { player } = makePlayer(context);
  player.position.set(0, 18, 60);
  player.setWorldHeightSampler(() => 42);
  player.update(0);
  assert.ok(player.position.y >= 43.4);
  player.setWorldHeightSampler(null);
  player.position.set(0, 18, 60);
  player.update(0);
  assert.ok(player.position.y < 43.4);
});

test('open-world movement works from keyboard events with the real settlement callback', (context) => {
  const { player, windowTarget } = makePlayer(context);
  const settlements = new SettlementField(new THREE.Scene(), 'SEA-2026');
  context.after(() => settlements.dispose());
  player.position.set(0, 18, 180);
  player.setWorldCollision((x, z, y) => settlements.isBlocked(x, z, y));
  windowTarget.dispatch('keydown', { code: 'KeyW' });
  assert.equal(player.keys.has('KeyW'), true);
  player.update(0.1);
  assert.ok(player.position.z < 180, 'W must move forward when the destination is open');
  windowTarget.dispatch('keyup', { code: 'KeyW' });
  assert.equal(player.keys.has('KeyW'), false);
});

test('touch controls release the correct pointer and support sprint', (context) => {
  installGlobals(context);
  const previousDocument = globalThis.document;
  const elements = {
    '#joystick': new FakeElement(),
    '#joystick-knob': new FakeElement(),
    '#ascend-button': new FakeElement(),
    '#descend-button': new FakeElement(),
    '#sprint-button': new FakeElement(),
    '#dungeon-button': new FakeElement(),
  };
  globalThis.document = { querySelector: (selector) => elements[selector] || null };
  context.after(() => restoreGlobal('document', previousDocument));

  const movement = [];
  const virtual = [];
  let dungeonCalls = 0;
  const player = {
    setTouchMovement: (x, y) => movement.push([x, y]),
    setVirtualKey: (code, pressed) => virtual.push([code, pressed]),
  };
  bindTouchControls(player, () => { dungeonCalls += 1; });

  const joystick = elements['#joystick'];
  joystick.dispatch('pointerdown', { pointerId: 1, clientX: 82, clientY: 50 });
  assert.deepEqual(movement.at(-1), [1, -0]);
  joystick.dispatch('pointermove', { pointerId: 1, clientX: 50, clientY: 18 });
  assert.deepEqual(movement.at(-1), [0, 1]);
  joystick.dispatch('pointerup', { pointerId: 1 });
  assert.deepEqual(movement.at(-1), [0, 0]);

  const ascend = elements['#ascend-button'];
  ascend.dispatch('pointerdown', { pointerId: 2 });
  ascend.dispatch('pointerup', { pointerId: 99 });
  assert.deepEqual(virtual.at(-1), ['Space', true]);
  ascend.dispatch('pointerup', { pointerId: 2 });
  assert.deepEqual(virtual.at(-1), ['Space', false]);

  const sprint = elements['#sprint-button'];
  sprint.dispatch('pointerdown', { pointerId: 3 });
  assert.deepEqual(virtual.at(-1), ['ShiftLeft', true]);
  globalThis.window.dispatch('blur');
  assert.deepEqual(virtual.at(-1), ['ShiftLeft', false]);

  elements['#dungeon-button'].dispatch('click');
  assert.equal(dungeonCalls, 1);
});

test('disabled player input clears movement and ignores keyboard while a map is open', (context) => {
  const { player, windowTarget } = makePlayer(context);
  player.keys.add('KeyW');
  player.setVirtualKey('Space', true);
  player.setTouchMovement(1, 0);
  player.setInputEnabled(false);
  assert.equal(player.inputEnabled, false);
  assert.equal(player.keys.size, 0);
  assert.equal(player.virtualKeys.size, 0);
  assert.deepEqual(player.touchMovement, { x: 0, y: 0 });

  windowTarget.dispatch('keydown', { code: 'KeyW' });
  assert.equal(player.keys.has('KeyW'), false);
  player.setVirtualKey('Space', true);
  player.setTouchMovement(1, 0);
  assert.equal(player.virtualKeys.size, 0);
  assert.deepEqual(player.touchMovement, { x: 0, y: 0 });
  const before = player.position.clone();
  player.update(1);
  assert.deepEqual(player.position.toArray(), before.toArray());

  player.setInputEnabled(true);
  windowTarget.dispatch('keydown', { code: 'KeyW' });
  assert.equal(player.keys.has('KeyW'), true);
});

test('sitting holds position until a fresh movement key stands the player up', (context) => {
  const { player, windowTarget } = makePlayer(context);
  player.sitAt({ x: 3, y: 8, z: 4 }, 0.7);
  assert.equal(player.isSitting, true);
  player.update(0.05);
  assert.deepEqual(player.position.toArray(), [3, 8, 4]);
  // Held-key auto-repeat must not stand the player back up.
  windowTarget.dispatch('keydown', { code: 'KeyW', repeat: true });
  player.update(0.05);
  assert.equal(player.isSitting, true);
  assert.deepEqual(player.position.toArray(), [3, 8, 4]);
  // A fresh keydown stands up and movement resumes in the same frame.
  windowTarget.dispatch('keydown', { code: 'KeyW' });
  player.update(0.05);
  assert.equal(player.isSitting, false);
  player.sitAt({ x: 5, y: 8, z: 6 }, 0);
  assert.equal(player.isSitting, true);
  player.standUp();
  assert.equal(player.isSitting, false);
});
