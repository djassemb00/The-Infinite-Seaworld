import { BLUEPRINT_VERSION } from './blueprints.js';
import { PLAYER_FURNITURE_CATALOG } from './building-interior.js';

export const SAVE_SCHEMA = 'sea-world-save';
export const SAVE_VERSION = 2;
export const SAVE_KEY = 'sea-world-save-v2';
export const LEGACY_SAVE_KEY = 'sea-world-save-v1';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid save: ${label} must be a finite number`);
  }
  return value;
}

function normalizeSeed(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 48) {
    throw new Error('Invalid save: world seed must be a non-empty string of at most 48 characters');
  }
  return value;
}

function normalizePosition(value, label = 'position') {
  if (!isRecord(value)) throw new Error(`Invalid save: ${label} must be an object`);
  return {
    x: finiteNumber(value.x, `${label}.x`),
    y: finiteNumber(value.y, `${label}.y`),
    z: finiteNumber(value.z, `${label}.z`),
  };
}

function normalizeView(value, label = 'view') {
  if (!isRecord(value)) throw new Error(`Invalid save: ${label} must be an object`);
  return {
    yaw: finiteNumber(value.yaw, `${label}.yaw`),
    pitch: finiteNumber(value.pitch, `${label}.pitch`),
  };
}

function normalizePlayer(value) {
  if (!isRecord(value)) throw new Error('Invalid save: player must be an object');
  const dungeonMode = value.dungeonMode;
  if (typeof dungeonMode !== 'boolean') throw new Error('Invalid save: player.dungeonMode must be boolean');
  const worldReturn = value.worldReturn === null || value.worldReturn === undefined
    ? null
    : {
      position: normalizePosition(value.worldReturn.position, 'worldReturn.position'),
      ...normalizeView(value.worldReturn, 'worldReturn'),
    };
  if (dungeonMode && !worldReturn) throw new Error('Invalid save: dungeon player needs a world return position');
  if (!dungeonMode && worldReturn) throw new Error('Invalid save: overworld player cannot have a dungeon return');
  const interiorMode = value.interiorMode === undefined ? false : value.interiorMode;
  if (typeof interiorMode !== 'boolean') throw new Error('Invalid save: player.interiorMode must be boolean');
  if (interiorMode && dungeonMode) throw new Error('Invalid save: player cannot be in a dungeon and a building interior at once');
  const interiorReturn = value.interiorReturn === null || value.interiorReturn === undefined
    ? null
    : {
      position: normalizePosition(value.interiorReturn.position, 'interiorReturn.position'),
      ...normalizeView(value.interiorReturn, 'interiorReturn'),
    };
  if (interiorMode && !interiorReturn) throw new Error('Invalid save: interior player needs an interior return position');
  if (!interiorMode && interiorReturn) throw new Error('Invalid save: overworld player cannot have an interior return');
  const interiorBuildingId = value.interiorBuildingId === undefined ? null : value.interiorBuildingId;
  if (interiorBuildingId !== null && (typeof interiorBuildingId !== 'string' || interiorBuildingId.length === 0)) {
    throw new Error('Invalid save: player.interiorBuildingId must be a non-empty string or null');
  }
  if (interiorMode && !interiorBuildingId) throw new Error('Invalid save: interior player needs an interior building id');
  return {
    position: normalizePosition(value.position, 'player.position'),
    ...normalizeView(value, 'player'),
    dungeonMode,
    worldReturn,
    interiorMode,
    interiorReturn,
    interiorBuildingId,
  };
}

function normalizeDiscovered(value) {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new Error('Invalid save: discoveredSkyIslands must be an array of IDs');
  }
  return [...new Set(value)];
}

function normalizeDungeon(value) {
  if (value === undefined) return { collectedLoot: [] };
  if (!isRecord(value)) throw new Error('Invalid save: dungeon must be an object');
  const collectedLoot = value.collectedLoot === undefined ? [] : value.collectedLoot;
  if (!Array.isArray(collectedLoot) || collectedLoot.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new Error('Invalid save: dungeon.collectedLoot must be an array of IDs');
  }
  return { collectedLoot: [...new Set(collectedLoot)] };
}

function normalizeDocument(value) {
  if (!isRecord(value) || value.schema !== SAVE_SCHEMA) {
    throw new Error(`Invalid save: expected schema ${SAVE_SCHEMA}`);
  }
  if (value.version !== 1 && value.version !== SAVE_VERSION) {
    throw new Error(`Invalid save: unsupported version ${value.version}`);
  }
  if (typeof value.savedAt !== 'string' || value.savedAt.length === 0) {
    throw new Error('Invalid save: savedAt must be a non-empty string');
  }
  if (!isRecord(value.world)) throw new Error('Invalid save: world must be an object');
  if (value.world.generatorVersion !== BLUEPRINT_VERSION) {
    throw new Error(`Invalid save: unsupported generator version ${value.world.generatorVersion}`);
  }
  return {
    schema: SAVE_SCHEMA,
    version: SAVE_VERSION,
    savedAt: value.savedAt,
    world: {
      seed: normalizeSeed(value.world.seed),
      generatorVersion: BLUEPRINT_VERSION,
    },
    player: normalizePlayer(value.player),
    discoveredSkyIslands: normalizeDiscovered(value.discoveredSkyIslands),
    dungeon: normalizeDungeon(value.dungeon),
    doors: normalizeDoors(value.doors),
    lamps: normalizeDoors(value.lamps),
    furniture: normalizeFurniture(value.furniture),
    dayPhase: normalizeDayPhase(value.dayPhase),
    dayTotal: normalizeDayTotal(value.dayTotal),
  };
}

/** Time-of-day phase in [0, 1); older saves without it load as null. */
function normalizeDayPhase(value) {
  if (value === undefined || value === null) return null;
  const phase = finiteNumber(value, 'dayPhase');
  return ((phase % 1) + 1) % 1;
}

/**
 * Absolute elapsed days (keeps the moon phase continuous across
 * sessions); older saves without it load as null.
 */
function normalizeDayTotal(value) {
  if (value === undefined || value === null) return null;
  const days = finiteNumber(value, 'dayTotal');
  if (days < 0) throw new Error('Invalid save: dayTotal must be >= 0');
  return days;
}

function normalizeDoors(value) {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new Error('Invalid save: doors must be an object');
  const doors = {};
  for (const [key, open] of Object.entries(value)) {
    if (typeof key !== 'string' || key.length === 0 || key.length > 80 || typeof open !== 'boolean') {
      throw new Error('Invalid save: doors entries must map building ids to booleans');
    }
    doors[key] = open;
  }
  if (Object.keys(doors).length > 4096) throw new Error('Invalid save: too many door states');
  return doors;
}

const FURNITURE_KINDS = new Set(Object.keys(PLAYER_FURNITURE_CATALOG));

function normalizeFurnitureCount(value, label) {
  finiteNumber(value, label);
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000_000) {
    throw new Error(`Invalid save: ${label} must be a non-negative integer`);
  }
  return value;
}

function normalizeFurniture(value) {
  const empty = { inventory: {}, coins: 0, lootCounter: 0, placed: {} };
  if (value === undefined || value === null) return empty;
  if (!isRecord(value)) throw new Error('Invalid save: furniture must be an object');

  const inventory = {};
  if (value.inventory !== undefined) {
    if (!isRecord(value.inventory)) throw new Error('Invalid save: furniture.inventory must be an object');
    for (const [kind, count] of Object.entries(value.inventory)) {
      if (!FURNITURE_KINDS.has(kind)) throw new Error('Invalid save: unknown furniture kind in inventory');
      const n = normalizeFurnitureCount(count, `furniture.inventory.${kind}`);
      if (n > 999) throw new Error('Invalid save: furniture inventory count too large');
      if (n > 0) inventory[kind] = n;
    }
  }

  const coins = value.coins === undefined ? 0 : normalizeFurnitureCount(value.coins, 'furniture.coins');
  const lootCounter = value.lootCounter === undefined
    ? 0 : normalizeFurnitureCount(value.lootCounter, 'furniture.lootCounter');

  const placed = {};
  if (value.placed !== undefined) {
    if (!isRecord(value.placed)) throw new Error('Invalid save: furniture.placed must be an object');
    let total = 0;
    for (const [key, items] of Object.entries(value.placed)) {
      if (typeof key !== 'string' || key.length === 0 || key.length > 80) {
        throw new Error('Invalid save: furniture.placed keys must be building ids');
      }
      if (!Array.isArray(items) || items.length > 128) {
        throw new Error('Invalid save: furniture.placed entries must be arrays of at most 128 pieces');
      }
      const normalized = items.map((item) => {
        if (!isRecord(item) || !FURNITURE_KINDS.has(item.kind)) {
          throw new Error('Invalid save: placed furniture pieces must use catalog kinds');
        }
        const x = finiteNumber(item.x, 'placed furniture x');
        const z = finiteNumber(item.z, 'placed furniture z');
        if (Math.abs(x) > 1000 || Math.abs(z) > 1000) throw new Error('Invalid save: placed furniture out of range');
        const rot = item.rot === undefined ? 0 : item.rot;
        if (!Number.isInteger(rot) || rot < 0 || rot > 3) throw new Error('Invalid save: placed furniture rot must be 0..3');
        const baseY = item.baseY === undefined ? 0 : finiteNumber(item.baseY, 'placed furniture baseY');
        if (baseY < 0 || baseY > 50) throw new Error('Invalid save: placed furniture baseY out of range');
        return { kind: item.kind, x, z, rot, baseY };
      });
      total += normalized.length;
      if (total > 8192) throw new Error('Invalid save: too many placed furniture pieces');
      if (normalized.length) placed[key] = normalized;
    }
  }
  return { inventory, coins, lootCounter, placed };
}

export function createSaveDocument({
  worldSeed,
  player,
  discoveredSkyIslands = [],
  dungeon = { collectedLoot: [] },
  doors = {},
  lamps = {},
  furniture = { inventory: {}, coins: 0, lootCounter: 0, placed: {} },
  dayPhase = null,
  dayTotal = null,
  savedAt = new Date().toISOString(),
}) {
  return normalizeDocument({
    schema: SAVE_SCHEMA,
    version: SAVE_VERSION,
    savedAt,
    world: { seed: worldSeed, generatorVersion: BLUEPRINT_VERSION },
    player,
    discoveredSkyIslands,
    dungeon,
    doors,
    lamps,
    furniture,
    dayPhase,
    dayTotal,
  });
}

export function parseSaveDocument(text) {
  if (typeof text !== 'string') throw new TypeError('Save input must be JSON text');
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid save JSON: ${error.message}`);
  }
  return normalizeDocument(value);
}

/** Small localStorage adapter; callers can supply any Storage-compatible object. */
export class SaveStore {
  constructor(storage, key = SAVE_KEY) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      throw new Error('Local storage is unavailable');
    }
    this.storage = storage;
    this.key = key;
  }

  save(document) {
    const normalized = normalizeDocument(document);
    this.storage.setItem(this.key, JSON.stringify(normalized));
    return normalized;
  }

  load() {
    let text = this.storage.getItem(this.key);
    if (text === null && this.key === SAVE_KEY) text = this.storage.getItem(LEGACY_SAVE_KEY);
    return text === null ? null : parseSaveDocument(text);
  }

  clear() {
    if (typeof this.storage.removeItem !== 'function') return;
    this.storage.removeItem(this.key);
    if (this.key === SAVE_KEY) this.storage.removeItem(LEGACY_SAVE_KEY);
  }
}
