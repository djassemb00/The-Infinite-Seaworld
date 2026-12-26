import {
  MAX_ELEVATION_METERS,
  MIN_TERRAIN_HEIGHT,
  WORLD_BOUNDS,
  WORLD_SIDE_METERS,
  isInsideWorld,
  sampleHeight,
} from './terrain.js';
import { hash32, seededRandom } from './random.js';

// Lower bounds are inclusive and upper bounds are exclusive. Giant islands
// have no upper class boundary; the generation span merely keeps their meshes
// manageable and lets them fit inside one deterministic placement cell.
export const ISLAND_AREA_BANDS = Object.freeze({
  small: Object.freeze({ min: 1_000, max: 10_000 }),
  medium: Object.freeze({ min: 10_000, max: 100_000 }),
  large: Object.freeze({ min: 100_000, max: 1_000_000 }),
  giant: Object.freeze({ min: 1_000_000, max: Infinity }),
});
export const ISLAND_CATEGORY_ORDER = Object.freeze(['small', 'medium', 'large', 'giant']);
export const LAND_ISLAND_COUNTS = Object.freeze({
  small: 100_000,
  medium: 10_000,
  large: 1_000,
  giant: 100,
});
// The user-selected proportional distribution of the 2,000 flying islands.
export const FLYING_ISLAND_COUNTS = Object.freeze({
  small: 1_800,
  medium: 180,
  large: 18,
  giant: 2,
});
export const TOTAL_LAND_ISLANDS = ISLAND_CATEGORY_ORDER.reduce(
  (total, category) => total + LAND_ISLAND_COUNTS[category], 0,
);
export const TOTAL_FLYING_ISLANDS = ISLAND_CATEGORY_ORDER.reduce(
  (total, category) => total + FLYING_ISLAND_COUNTS[category], 0,
);
export const TOTAL_ISLANDS = TOTAL_LAND_ISLANDS + TOTAL_FLYING_ISLANDS;

export const ISLAND_GRID_CELL_METERS = 4096;
export const ISLAND_SPAWN_EXCLUSION_METERS = 350;
export const MAX_GENERATED_ISLAND_AREA_M2 = 4_000_000;
export const ISLAND_GRID = Object.freeze({
  cellSize: ISLAND_GRID_CELL_METERS,
  width: Math.floor(WORLD_SIDE_METERS / ISLAND_GRID_CELL_METERS),
  height: Math.floor(WORLD_SIDE_METERS / ISLAND_GRID_CELL_METERS),
  totalCells: Math.floor(WORLD_SIDE_METERS / ISLAND_GRID_CELL_METERS)
    * Math.floor(WORLD_SIDE_METERS / ISLAND_GRID_CELL_METERS),
});

const GRID_WIDTH = ISLAND_GRID.width;
const GRID_HEIGHT = ISLAND_GRID.height;
const TOTAL_CELLS = ISLAND_GRID.totalCells;
const MAX_ISLAND_RADIUS = Math.sqrt(MAX_GENERATED_ISLAND_AREA_M2 / Math.PI);

function greatestCommonDivisor(first, second) {
  let a = Math.abs(first);
  let b = Math.abs(second);
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

// A coprime affine permutation gives every descriptor a unique cell without
// storing a huge permutation array or clustering the first islands together.
const PERMUTATION_INCREMENT = 12_345;
const PERMUTATION_MULTIPLIER = (() => {
  let candidate = 1_103_515_245;
  while (greatestCommonDivisor(candidate, TOTAL_CELLS) !== 1) candidate += 2;
  return candidate;
})();

function permutedCell(index) {
  return (index * PERMUTATION_MULTIPLIER + PERMUTATION_INCREMENT) % TOTAL_CELLS;
}

function cellRect(cellIndex) {
  const cellX = cellIndex % GRID_WIDTH;
  const cellZ = Math.floor(cellIndex / GRID_WIDTH);
  const minX = WORLD_BOUNDS.minX + cellX * ISLAND_GRID_CELL_METERS;
  const minZ = WORLD_BOUNDS.minZ + cellZ * ISLAND_GRID_CELL_METERS;
  return {
    cellX,
    cellZ,
    minX,
    maxX: minX + ISLAND_GRID_CELL_METERS,
    minZ,
    maxZ: minZ + ISLAND_GRID_CELL_METERS,
    centerX: minX + ISLAND_GRID_CELL_METERS / 2,
    centerZ: minZ + ISLAND_GRID_CELL_METERS / 2,
  };
}

function cellIndexAt(x, z) {
  if (!isInsideWorld(x, z)) return -1;
  const cellX = Math.min(GRID_WIDTH - 1, Math.floor((x - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS));
  const cellZ = Math.min(GRID_HEIGHT - 1, Math.floor((z - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS));
  return cellZ * GRID_WIDTH + cellX;
}

function nearbyCellIndices() {
  const centerX = Math.floor((0 - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS);
  const centerZ = Math.floor((0 - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS);
  const result = [];
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const x = centerX + dx;
      const z = centerZ + dz;
      if (x >= 0 && x < GRID_WIDTH && z >= 0 && z < GRID_HEIGHT) {
        result.push({
          index: z * GRID_WIDTH + x,
          distance: (x - centerX) ** 2 + (z - centerZ) ** 2,
        });
      }
    }
  }
  result.sort((a, b) => a.distance - b.distance || a.index - b.index);
  return result.map((entry) => entry.index);
}

function areaForBand(category, random) {
  const band = ISLAND_AREA_BANDS[category];
  if (category === 'giant') {
    // Keep the giant class strictly greater than one million square metres.
    return band.min + 1 + random() * (MAX_GENERATED_ISLAND_AREA_M2 - band.min - 1);
  }
  return band.min + random() * (band.max - band.min);
}

/**
 * Deterministic island manifest and spatial index. Only descriptors are stored
 * here; meshes are created and disposed by SkyIslandField near the player.
 */
export class IslandCatalog {
  constructor(worldSeed, { includeLand = true, includeFlying = true } = {}) {
    this.worldSeed = String(worldSeed ?? 'SEA-2026');
    this.includeLand = Boolean(includeLand);
    this.includeFlying = Boolean(includeFlying);
    this.landDescriptors = [];
    this.flyingDescriptors = [];
    this.byCell = { land: new Map(), flying: new Map() };
    this.byId = new Map();
    this.counts = {
      land: Object.fromEntries(ISLAND_CATEGORY_ORDER.map((category) => [category, 0])),
      flying: Object.fromEntries(ISLAND_CATEGORY_ORDER.map((category) => [category, 0])),
    };
    this.disposed = false;
    this._usedCells = { land: new Set(), flying: new Set() };
    this._preferredCells = nearbyCellIndices();
    this._generate();
    // Attempted cells are only needed during construction; accepted descriptors
    // remain indexed by byCell for streaming and height queries.
    this._usedCells.land.clear();
    this._usedCells.flying.clear();
  }

  get size() {
    return this.landDescriptors.length + this.flyingDescriptors.length;
  }

  get landCount() {
    return this.landDescriptors.length;
  }

  get flyingCount() {
    return this.flyingDescriptors.length;
  }

  get descriptors() {
    return [...this.landDescriptors, ...this.flyingDescriptors];
  }

  get(id) {
    return this.byId.get(id) ?? null;
  }

  _generate() {
    let landIndex = 0;
    if (this.includeLand) {
      for (const category of ISLAND_CATEGORY_ORDER) {
        const random = seededRandom(hash32(this.worldSeed, 'island-placement-v6', 'land', category));
        for (let index = 0; index < LAND_ISLAND_COUNTS[category]; index += 1) {
          const preferred = landIndex < 16
            ? this._preferredCells[landIndex % this._preferredCells.length]
            : null;
          this._add('land', category, index, landIndex, random, preferred);
          landIndex += 1;
        }
      }
    }

    let flyingIndex = 0;
    if (this.includeFlying) {
      for (const category of ISLAND_CATEGORY_ORDER) {
        const random = seededRandom(hash32(this.worldSeed, 'island-placement-v6', 'flying', category));
        for (let index = 0; index < FLYING_ISLAND_COUNTS[category]; index += 1) {
          const preferred = flyingIndex < 16
            ? this._preferredCells[flyingIndex % this._preferredCells.length]
            : null;
          this._add('flying', category, index, flyingIndex, random, preferred);
          flyingIndex += 1;
        }
      }
      // Flying altitude is part of the public layout, so resolve only these
      // 2,000 descriptors eagerly. Land terrain is resolved lazily nearby.
      for (const descriptor of this.flyingDescriptors) this.resolve(descriptor);
    }
  }

  _add(kind, category, index, globalIndex, random, preferredCell = null) {
    let cellIndex = preferredCell ?? permutedCell(globalIndex);
    for (let attempt = 0; attempt < 256; attempt += 1) {
      if (this._usedCells[kind].has(cellIndex)) {
        cellIndex = (cellIndex + 1) % TOTAL_CELLS;
        continue;
      }
      this._usedCells[kind].add(cellIndex);
      const descriptor = this._makeDescriptor(kind, category, index, globalIndex, cellIndex, random);
      if (descriptor) {
        this.byCell[kind].set(cellIndex, descriptor);
        this.byId.set(descriptor.id, descriptor);
        this.counts[kind][category] += 1;
        if (kind === 'land') this.landDescriptors.push(descriptor);
        else this.flyingDescriptors.push(descriptor);
        return descriptor;
      }
      cellIndex = (cellIndex + 1) % TOTAL_CELLS;
    }
    throw new Error(`Could not place ${kind} island ${category}/${index}`);
  }

  _makeDescriptor(kind, category, index, globalIndex, cellIndex, random) {
    const area = areaForBand(category, random);
    const radius = Math.sqrt(area / Math.PI);
    const rect = cellRect(cellIndex);
    const jitter = Math.max(0, ISLAND_GRID_CELL_METERS / 2 - radius - 16);
    const x = rect.centerX + (random() * 2 - 1) * jitter;
    const z = rect.centerZ + (random() * 2 - 1) * jitter;
    if (!isInsideWorld(x, z, radius + 1)) return null;
    if (kind === 'land' && Math.hypot(x, z) < ISLAND_SPAWN_EXCLUSION_METERS) return null;

    let baseY;
    let topY;
    let y;
    let altitude = null;
    if (kind === 'land') {
      // Do not sample terrain for the entire 111,100-item manifest. The fixed
      // top is resolved against the actual seabed only when this island is used.
      topY = 3 + radius * 0.12;
      y = topY;
      baseY = -20;
    } else {
      altitude = 50 + random() * 120 + radius * 0.2;
      y = altitude;
      baseY = 0;
      topY = y;
    }

    const id = kind === 'flying'
      ? `rare-flying-island-${globalIndex + 1}`
      : `land-${category}-${String(index + 1).padStart(6, '0')}`;
    return {
      id,
      kind,
      category,
      index,
      globalIndex,
      cellIndex,
      x,
      y,
      z,
      area,
      radius,
      altitude,
      terrainHeight: null,
      baseY,
      topY,
      seed: hash32(this.worldSeed, 'island-mesh-v6', kind, category, index),
    };
  }

  /** Resolve terrain-dependent geometry only for an island that is used. */
  resolve(descriptor) {
    if (this.disposed || !descriptor || descriptor.terrainHeight !== null) return descriptor;
    const sampled = sampleHeight(descriptor.x, descriptor.z, this.worldSeed);
    const terrainHeight = Number.isFinite(sampled) ? sampled : 0;
    descriptor.terrainHeight = terrainHeight;
    if (descriptor.kind === 'land') {
      descriptor.topY = Math.min(
        MAX_ELEVATION_METERS,
        Math.max(3 + descriptor.radius * 0.12, terrainHeight + 2),
      );
      // Cap the rock's vertical extent in abysses instead of allocating a
      // kilometre-scale cone merely to reach the deepest seabed.
      descriptor.baseY = Math.max(
        MIN_TERRAIN_HEIGHT,
        terrainHeight - 4,
        descriptor.topY - Math.max(250, descriptor.radius * 1.25),
      );
      descriptor.y = descriptor.topY;
    } else {
      descriptor.baseY = terrainHeight;
      descriptor.y = Math.min(
        MAX_ELEVATION_METERS,
        Math.max(descriptor.altitude, terrainHeight + descriptor.radius + 30),
      );
      descriptor.topY = descriptor.y;
    }
    return descriptor;
  }

  /** Return the walkable top of a land island at a world position. */
  heightAt(x, z) {
    if (this.disposed) return -Infinity;
    const cellIndex = cellIndexAt(x, z);
    if (cellIndex < 0) return -Infinity;
    const descriptor = this.byCell.land.get(cellIndex);
    if (!descriptor || Math.hypot(x - descriptor.x, z - descriptor.z) > descriptor.radius) return -Infinity;
    return this.resolve(descriptor).topY;
  }

  /**
   * Return descriptors whose centers lie inside a world-space rectangle.
   * Small rectangles use the spatial index; large ones scan the compact manifest
   * instead of iterating millions of mostly empty grid cells.
   */
  inRect(rect) {
    if (this.disposed || !rect) return [];
    const rawMinX = Math.min(rect.minX, rect.maxX);
    const rawMaxX = Math.max(rect.minX, rect.maxX);
    const rawMinZ = Math.min(rect.minZ, rect.maxZ);
    const rawMaxZ = Math.max(rect.minZ, rect.maxZ);
    if (![rawMinX, rawMaxX, rawMinZ, rawMaxZ].every(Number.isFinite)) return [];
    const minX = Math.max(WORLD_BOUNDS.minX, rawMinX);
    const maxX = Math.min(WORLD_BOUNDS.maxX, rawMaxX);
    const minZ = Math.max(WORLD_BOUNDS.minZ, rawMinZ);
    const maxZ = Math.min(WORLD_BOUNDS.maxZ, rawMaxZ);
    if (minX > maxX || minZ > maxZ) return [];

    const accepts = (descriptor) => (
      descriptor.x >= minX && descriptor.x <= maxX
      && descriptor.z >= minZ && descriptor.z <= maxZ
    );
    const firstCellX = Math.max(0, Math.floor((minX - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS));
    const lastCellX = Math.min(GRID_WIDTH - 1, Math.floor((maxX - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS));
    const firstCellZ = Math.max(0, Math.floor((minZ - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS));
    const lastCellZ = Math.min(GRID_HEIGHT - 1, Math.floor((maxZ - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS));
    const cellCount = (lastCellX - firstCellX + 1) * (lastCellZ - firstCellZ + 1);
    const result = [];

    if (cellCount > 4096) {
      for (const descriptor of this.landDescriptors) if (accepts(descriptor)) result.push(descriptor);
      for (const descriptor of this.flyingDescriptors) if (accepts(descriptor)) result.push(descriptor);
      return result;
    }

    for (let cellZ = firstCellZ; cellZ <= lastCellZ; cellZ += 1) {
      for (let cellX = firstCellX; cellX <= lastCellX; cellX += 1) {
        const cellIndex = cellZ * GRID_WIDTH + cellX;
        for (const kind of ['land', 'flying']) {
          const descriptor = this.byCell[kind].get(cellIndex);
          if (descriptor && accepts(descriptor)) result.push(descriptor);
        }
      }
    }
    return result;
  }

  /** Return descriptors whose circles intersect a horizontal streaming radius. */
  nearby(position, radius) {
    if (this.disposed || !Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return [];
    if (!isInsideWorld(position.x, position.z)) return [];
    const queryRadius = Math.min(
      WORLD_SIDE_METERS,
      Math.max(0, Number.isFinite(radius) ? radius : 0),
    );
    const searchRadius = queryRadius + MAX_ISLAND_RADIUS;
    const minCellX = Math.floor((position.x - searchRadius - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS);
    const maxCellX = Math.floor((position.x + searchRadius - WORLD_BOUNDS.minX) / ISLAND_GRID_CELL_METERS);
    const minCellZ = Math.floor((position.z - searchRadius - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS);
    const maxCellZ = Math.floor((position.z + searchRadius - WORLD_BOUNDS.minZ) / ISLAND_GRID_CELL_METERS);
    const result = [];
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
      if (cellZ < 0 || cellZ >= GRID_HEIGHT) continue;
      for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
        if (cellX < 0 || cellX >= GRID_WIDTH) continue;
        const cellIndex = cellZ * GRID_WIDTH + cellX;
        for (const kind of ['land', 'flying']) {
          const descriptor = this.byCell[kind].get(cellIndex);
          if (!descriptor) continue;
          const dx = descriptor.x - position.x;
          const dz = descriptor.z - position.z;
          const reach = queryRadius + descriptor.radius;
          if (dx * dx + dz * dz <= reach * reach) result.push(descriptor);
        }
      }
    }
    return result;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.landDescriptors.length = 0;
    this.flyingDescriptors.length = 0;
    this.byCell.land.clear();
    this.byCell.flying.clear();
    this.byId.clear();
    this._usedCells.land.clear();
    this._usedCells.flying.clear();
  }
}
