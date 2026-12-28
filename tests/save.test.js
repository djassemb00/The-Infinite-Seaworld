import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAVE_SCHEMA,
  SAVE_VERSION,
  SAVE_KEY,
  LEGACY_SAVE_KEY,
  SaveStore,
  createSaveDocument,
  parseSaveDocument,
} from '../src/world/SaveGame.js';

const overworldPlayer = {
  position: { x: 12, y: 18, z: 180 },
  yaw: 0.4,
  pitch: -0.2,
  dungeonMode: false,
  worldReturn: null,
};

function makeDocument(player = overworldPlayer) {
  return createSaveDocument({
    worldSeed: 'SEA-2026',
    player,
    discoveredSkyIslands: ['rare-flying-island-1', 'rare-flying-island-1'],
    savedAt: '2026-12-18T12:00:00.000Z',
  });
}

test('save documents round-trip without Three.js objects', () => {
  const document = makeDocument();
  assert.equal(document.schema, SAVE_SCHEMA);
  assert.equal(document.version, SAVE_VERSION);
  assert.equal(document.world.generatorVersion, 1);
  assert.deepEqual(document.discoveredSkyIslands, ['rare-flying-island-1']);
  assert.deepEqual(parseSaveDocument(JSON.stringify(document)), document);
  assert.equal(Object.getPrototypeOf(document.player.position), Object.prototype);
});

test('save validation rejects malformed state and unsupported versions', () => {
  const document = makeDocument();
  assert.throws(() => parseSaveDocument('{not json'), /Invalid save JSON/);
  assert.throws(() => parseSaveDocument(JSON.stringify({ ...document, version: 99 })), /version/);
  const wrongGenerator = JSON.parse(JSON.stringify(document));
  wrongGenerator.world.generatorVersion = 99;
  assert.throws(() => parseSaveDocument(JSON.stringify(wrongGenerator)), /generator version/);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026',
    player: { ...overworldPlayer, position: { x: NaN, y: 2, z: 3 } },
  }), /finite number/);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026',
    player: { ...overworldPlayer, dungeonMode: true, worldReturn: null },
  }), /world return/);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    dungeon: { collectedLoot: [''] },
  }), /collectedLoot/);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    dungeon: [],
  }), /dungeon must be an object/);
});

test('SaveStore saves, loads, and clears versioned local state', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const store = new SaveStore(storage);
  assert.equal(store.load(), null);
  const document = makeDocument();
  store.save(document);
  assert.deepEqual(store.load(), document);
  store.clear();
  assert.equal(store.load(), null);
});

test('dungeon snapshots retain the return position', () => {
  const dungeonPlayer = {
    position: { x: 10, y: 1.6, z: 10 },
    yaw: 0,
    pitch: -0.08,
    dungeonMode: true,
    worldReturn: {
      position: { x: 4, y: 8, z: 20 },
      yaw: 1.2,
      pitch: -0.3,
    },
  };
  const document = makeDocument(dungeonPlayer);
  const restored = parseSaveDocument(JSON.stringify(document)).player;
  assert.equal(restored.dungeonMode, true);
  assert.deepEqual(restored.worldReturn.position, dungeonPlayer.worldReturn.position);
});

test('dungeon loot IDs round-trip and legacy saves migrate to the current version', () => {
  const document = createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    dungeon: { collectedLoot: ['loot-1', 'loot-1'] },
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.deepEqual(document.dungeon, { collectedLoot: ['loot-1'] });
  assert.deepEqual(parseSaveDocument(JSON.stringify(document)), document);

  const legacy = { ...document, version: 1 };
  delete legacy.dungeon;
  const values = new Map([[LEGACY_SAVE_KEY, JSON.stringify(legacy)]]);
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const store = new SaveStore(storage);
  const migrated = store.load();
  assert.equal(migrated.version, SAVE_VERSION);
  assert.deepEqual(migrated.dungeon, { collectedLoot: [] });
  store.save({ ...migrated, dungeon: { collectedLoot: ['loot-1'] } });
  assert.ok(values.has(SAVE_KEY));
  store.clear();
  assert.equal(values.size, 0);
});

test('save documents round-trip lamp switch states and reject malformed ones', () => {
  const lamps = {
    'village-building-1#lamp0': false,
    'village-building-2#lamp1': true,
  };
  const document = createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    lamps,
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.deepEqual(document.lamps, lamps);
  assert.deepEqual(parseSaveDocument(JSON.stringify(document)), document);
  // Older saves without lamps normalize to an empty map.
  const legacy = JSON.parse(JSON.stringify(document));
  delete legacy.lamps;
  assert.deepEqual(parseSaveDocument(JSON.stringify(legacy)).lamps, {});
  const bad = JSON.parse(JSON.stringify(document));
  bad.lamps = { 'village-building-1#lamp0': 'off' };
  assert.throws(() => parseSaveDocument(JSON.stringify(bad)), /booleans/);
});

test('save documents round-trip furniture state and reject malformed pieces', () => {
  const furniture = {
    inventory: { chair: 2, sofa: 1 },
    coins: 120,
    lootCounter: 7,
    placed: {
      'village-building-1': [{ kind: 'armchair', x: 1.25, z: -2.5, rot: 2, baseY: 0 }],
      'village-building-19': [{ kind: 'rug', x: 0, z: 0.5, rot: 0, baseY: 0 }],
    },
  };
  const document = createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    furniture,
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.deepEqual(document.furniture, furniture);
  assert.deepEqual(parseSaveDocument(JSON.stringify(document)), document);

  // Older saves without furniture normalize to the empty state.
  const legacy = JSON.parse(JSON.stringify(document));
  delete legacy.furniture;
  assert.deepEqual(parseSaveDocument(JSON.stringify(legacy)).furniture,
    { inventory: {}, coins: 0, lootCounter: 0, placed: {} });

  const mutations = [
    (doc) => { doc.furniture.inventory = { throne: 1 }; },
    (doc) => { doc.furniture.inventory = { chair: -1 }; },
    (doc) => { doc.furniture.coins = 1.5; },
    (doc) => { doc.furniture.placed['village-building-1'][0].kind = 'throne'; },
    (doc) => { doc.furniture.placed['village-building-1'][0].rot = 4; },
    (doc) => { doc.furniture.placed['village-building-1'][0].x = 'east'; },
  ];
  for (const mutate of mutations) {
    const bad = JSON.parse(JSON.stringify(document));
    mutate(bad);
    assert.throws(() => parseSaveDocument(JSON.stringify(bad)), /Invalid save/);
  }
});

test('save documents carry the day phase and tolerate its absence', () => {
  const withPhase = createSaveDocument({
    worldSeed: 'SEA-2026',
    player: overworldPlayer,
    dayPhase: 0.75,
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.equal(withPhase.dayPhase, 0.75);
  assert.deepEqual(parseSaveDocument(JSON.stringify(withPhase)), withPhase);

  // Wrapped into [0, 1) and optional for older saves.
  const wrapped = createSaveDocument({
    worldSeed: 'SEA-2026', player: overworldPlayer, dayPhase: 1.3,
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.ok(Math.abs(wrapped.dayPhase - 0.3) < 1e-9);
  const legacy = JSON.parse(JSON.stringify(withPhase));
  delete legacy.dayPhase;
  assert.equal(parseSaveDocument(JSON.stringify(legacy)).dayPhase, null);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026', player: overworldPlayer, dayPhase: 'night',
  }), /dayPhase/);
});

test('save stores absolute day count for moon-phase continuity', () => {
  const withTotal = createSaveDocument({
    worldSeed: 'SEA-2026', player: overworldPlayer, dayPhase: 0.25, dayTotal: 41.25,
    savedAt: '2026-12-18T12:00:00.000Z',
  });
  assert.equal(withTotal.dayTotal, 41.25);
  assert.deepEqual(parseSaveDocument(JSON.stringify(withTotal)), withTotal);
  const legacy = JSON.parse(JSON.stringify(withTotal));
  delete legacy.dayTotal;
  assert.equal(parseSaveDocument(JSON.stringify(legacy)).dayTotal, null, 'older saves load with null dayTotal');
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026', player: overworldPlayer, dayTotal: -1,
  }), /dayTotal/);
  assert.throws(() => createSaveDocument({
    worldSeed: 'SEA-2026', player: overworldPlayer, dayTotal: 'many',
  }), /dayTotal/);
});
