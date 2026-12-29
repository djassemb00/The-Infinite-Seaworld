import { hash32, seededRandom } from './random.js';
import { createOrganicSettlementLayout } from './settlement-layout.js';
import { civilizationAt, civilizationCapitals } from './civilizations.js';

export const BLUEPRINT_VERSION = 1;

/**
 * A generator-neutral settlement contract. Real MFCG/ProbableTrain exports can
 * be normalized into this shape later; the fallback is deterministic and
 * keeps the vertical slice playable without a network service.
 */
export function createSettlementBlueprint(
  worldSeed,
  id,
  center = { x: 0, z: 0 },
  style = 'medieval',
  layoutSeedStyle = style,
  layoutOptions = {},
) {
  // layoutSeedStyle lets a visual restyle retain an existing deterministic
  // plan without changing the world seed or blueprint version.
  const seed = hash32(worldSeed, 'settlement-v1', id, layoutSeedStyle);
  const random = seededRandom(seed);
  const layout = createOrganicSettlementLayout(worldSeed, id, center, style, random, layoutOptions);

  return {
    version: BLUEPRINT_VERSION,
    id,
    seed,
    style,
    center: { x: center.x, z: center.z },
    buildings: layout.buildings,
    roads: layout.roads,
    plazas: layout.plazas,
    plaza: layout.plaza,
  };
}

function overlapsRoom(candidate, rooms) {
  return rooms.some((room) => !(
    candidate.x + candidate.w + 1 <= room.x
    || room.x + room.w + 1 <= candidate.x
    || candidate.z + candidate.h + 1 <= room.z
    || room.z + room.h + 1 <= candidate.z
  ));
}

/**
 * Generates a connected grid dungeon. Every new room is joined to the previous
 * one with an L-shaped corridor, which makes connectivity testable.
 */
export function createDungeonBlueprint(worldSeed, id = 'spawn-dungeon', size = 9) {
  const seed = hash32(worldSeed, 'dungeon-v1', id, size);
  const random = seededRandom(seed);
  const cells = Array.from({ length: size }, () => Array(size).fill(0));
  const rooms = [];
  const doors = [];
  const spawnPoints = [];
  const lootPoints = [];

  const carve = (x, z) => {
    if (x >= 0 && z >= 0 && x < size && z < size) cells[z][x] = 1;
  };
  const connect = (a, b) => {
    let x = a.x;
    let z = a.z;
    const targetX = b.x + Math.floor(b.w / 2);
    const targetZ = b.z + Math.floor(b.h / 2);
    while (x !== targetX) {
      carve(x, z);
      x += Math.sign(targetX - x);
    }
    while (z !== targetZ) {
      carve(x, z);
      z += Math.sign(targetZ - z);
    }
    carve(targetX, targetZ);
  };

  for (let attempt = 0; attempt < 160 && rooms.length < 8; attempt += 1) {
    const room = {
      id: `room-${rooms.length + 1}`,
      x: 1 + Math.floor(random() * (size - 4)),
      z: 1 + Math.floor(random() * (size - 4)),
      w: 1 + Math.floor(random() * 3),
      h: 1 + Math.floor(random() * 3),
      type: rooms.length === 0 ? 'entrance' : rooms.length === 7 ? 'treasure' : 'chamber',
    };
    if (overlapsRoom(room, rooms)) continue;

    for (let z = room.z; z < room.z + room.h; z += 1) {
      for (let x = room.x; x < room.x + room.w; x += 1) carve(x, z);
    }
    if (rooms.length > 0) connect(rooms[rooms.length - 1], room);
    rooms.push(room);

    const center = { x: room.x + Math.floor(room.w / 2), z: room.z + Math.floor(room.h / 2) };
    if (room.type === 'entrance') doors.push({ ...center, direction: 'south' });
    if (room.type === 'treasure') lootPoints.push(center);
    if (random() > 0.45) spawnPoints.push(center);
  }

  if (rooms.length === 0) {
    const room = { id: 'room-1', x: 3, z: 3, w: 3, h: 3, type: 'entrance' };
    for (let z = 3; z < 6; z += 1) for (let x = 3; x < 6; x += 1) carve(x, z);
    rooms.push(room);
    doors.push({ x: 4, z: 3, direction: 'south' });
  }

  const finalRoom = rooms[rooms.length - 1];
  const stairs = { x: finalRoom.x + Math.floor(finalRoom.w / 2), z: finalRoom.z + Math.floor(finalRoom.h / 2) };
  return {
    version: BLUEPRINT_VERSION,
    id,
    seed,
    size,
    cells,
    rooms,
    doors,
    stairs,
    spawnPoints,
    lootPoints,
    notes: rooms.map((room) => ({ roomId: room.id, text: `غرفة ${room.type}` })),
  };
}

/**
 * Build a settlement on a catalog land island. Catalog height queries describe
 * the flat walkable top of that island, so no settlement vertex is sampled from
 * the unrelated seabed beneath it.
 */
export function createIslandSettlementBlueprint(worldSeed, settlement, catalog) {
  if (!settlement?.islandId || !catalog?.get || !catalog?.heightAt) {
    throw new TypeError('createIslandSettlementBlueprint needs a settlement and IslandCatalog');
  }
  const island = catalog.get(settlement.islandId);
  if (!island || island.kind !== 'land') throw new Error(`Unknown land island: ${settlement.islandId}`);
  catalog.resolve(island);
  const center = { x: island.x, z: island.z };
  const planScale = Math.min(5, Math.max(0.3, island.radius / 55));
  const detailScale = Math.min(1, Math.max(0.35, island.radius / 35));
  const random = seededRandom(hash32(worldSeed, 'island-settlement-layout-v1', settlement.id));
  const layout = createOrganicSettlementLayout(
    worldSeed,
    settlement.id,
    center,
    'island',
    random,
    {
      targetBuildings: settlement.buildingCount,
      planScale,
      buildingScale: detailScale,
      roadScale: detailScale,
      plazaScale: detailScale,
      islandRadius: island.radius,
      heightSampler: (x, z) => catalog.heightAt(x, z),
      settlementType: settlement.settlementType,
      settlementTier: settlement.tier || undefined,
      civilization: settlement.civilization || null,
    },
  );
  return {
    version: BLUEPRINT_VERSION,
    id: settlement.id,
    islandId: island.id,
    seed: settlement.seed,
    style: 'island',
    settlementType: settlement.settlementType,
    category: island.category,
    capacity: settlement.capacity,
    civilization: settlement.civilization || null,
    radius: island.radius,
    topY: island.topY,
    center,
    buildings: layout.buildings,
    roads: layout.roads,
    plazas: layout.plazas,
    plaza: layout.plaza,
  };
}

export function createSpawnVerticalSlice(worldSeed) {
  // The spawn village belongs to whichever civilization holds the
  // origin territory. Its approved plan is preserved brick-for-brick
  // (no tower/floor bias); it wears that civilization's roofs,
  // palette and ornaments.
  const spawnCivilization = civilizationAt(0, 0, civilizationCapitals(worldSeed));
  const settlement = createSettlementBlueprint(
    worldSeed,
    'spawn-village',
    { x: 0, z: 0 },
    'island',
    'medieval',
    // The curated roster is an explicit target now: the fitted rows
    // stop where the deeper frontages conflict, and the layout fill
    // pass guarantees the count without shrinking the yards.
    { civilization: spawnCivilization, preserveStructure: true, targetBuildings: 49 },
  );
  const dungeon = createDungeonBlueprint(worldSeed, 'spawn-dungeon');
  return { version: BLUEPRINT_VERSION, settlement, dungeon };
}
