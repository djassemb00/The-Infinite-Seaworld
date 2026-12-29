import { IslandCatalog } from './IslandCatalog.js';
import { hash32 } from './random.js';
import { civilizationAt, civilizationCapitals } from './civilizations.js';
import { settlementTierFor } from './settlement-tiers.js';

/** The selected scope is land islands with at least one resident of capacity. */
export const INHABITED_RATIO = 0.10;
export const AREA_PER_RESIDENT_M2 = 250;
export const MIN_HABITABLE_CAPACITY = 1;
export const MAX_VISUAL_BUILDINGS = 80;

/**
 * Population capacity is deliberately separate from the visual mesh budget.
 * One resident is allowed for every 250 m² of usable island area; fractional
 * residents are rounded down and empty islands have no capacity.
 */
export function carryingCapacity(island) {
  const area = Number.isFinite(island?.area) ? island.area : 0;
  if (area <= 0) return 0;
  return Math.max(0, Math.floor(area / AREA_PER_RESIDENT_M2));
}

export function isHabitat(island) {
  return island?.kind === 'land' && carryingCapacity(island) >= MIN_HABITABLE_CAPACITY;
}

export function settlementTypeFor(island) {
  if (!isHabitat(island)) return null;
  return island.category === 'large' || island.category === 'giant' ? 'city' : 'village';
}

/**
 * Keep detailed meshes bounded even when a giant island has a large population.
 * The minimum is a visual target, not a claim that a tiny island can contain
 * that many people; the layout also checks the actual island footprint.
 */
export function visualBuildingCount(capacity, settlementType = 'village') {
  const safeCapacity = Number.isFinite(capacity) ? Math.max(0, capacity) : 0;
  if (safeCapacity <= 0) return 0;
  const minimum = settlementType === 'city' ? 12 : 1;
  return Math.min(MAX_VISUAL_BUILDINGS, Math.max(minimum, Math.round(Math.sqrt(safeCapacity) * 2)));
}

/**
 * A separate deterministic registry of inhabited land islands. It never adds
 * descriptors to IslandCatalog and never changes the 113,100-island roster.
 * The caller may share its catalog with SkyIslandField to avoid a second manifest.
 */
export class InhabitedIslandRegistry {
  constructor(worldSeed, catalog = null) {
    this.worldSeed = String(worldSeed ?? 'SEA-2026');
    this.catalog = catalog ?? new IslandCatalog(this.worldSeed, { includeLand: true, includeFlying: false });
    this.ownsCatalog = catalog === null;
    const habitable = this.catalog.landDescriptors.filter(isHabitat);
    this.habitableCount = habitable.length;
    const ranked = habitable.map((island) => ({
      island,
      rank: hash32(this.worldSeed, 'inhabited-selection-v1', island.id),
    }));
    ranked.sort((first, second) => first.rank - second.rank
      || first.island.id.localeCompare(second.island.id));
    const target = Math.round(this.habitableCount * INHABITED_RATIO);
    // Territorial assignment: each settlement takes the civilization
    // of its nearest seeded capital, forming five separated heartlands.
    this.civilizationCapitals = civilizationCapitals(this.worldSeed);
    this.descriptors = ranked.slice(0, target).map(({ island }) => {
      const capacity = carryingCapacity(island);
      const settlementType = settlementTypeFor(island);
      const buildingCount = visualBuildingCount(capacity, settlementType);
      return {
        id: `settlement-${island.id}`,
        islandId: island.id,
        kind: 'land',
        settlementType,
        category: island.category,
        civilization: civilizationAt(island.x, island.z, this.civilizationCapitals),
        x: island.x,
        z: island.z,
        area: island.area,
        radius: island.radius,
        capacity,
        buildingCount,
        tier: settlementTierFor({ settlementType, buildingCount }),
        seed: hash32(this.worldSeed, 'settlement-stream-v1', island.id),
      };
    });
    // Capital tier: the largest city of each civilization (by visual
    // building count, then carrying capacity, then id) wears the
    // monumental palette. Counts saturate at the mesh cap, so the
    // capacity tiebreak picks the genuinely grandest island.
    const capitalByCivilization = new Map();
    for (const descriptor of this.descriptors) {
      if (descriptor.settlementType !== 'city') continue;
      const current = capitalByCivilization.get(descriptor.civilization);
      const wins = !current
        || descriptor.buildingCount > current.buildingCount
        || (descriptor.buildingCount === current.buildingCount
          && (descriptor.capacity > current.capacity
            || (descriptor.capacity === current.capacity && descriptor.id < current.id)));
      if (wins) capitalByCivilization.set(descriptor.civilization, descriptor);
    }
    this.capitalIds = new Set();
    for (const descriptor of capitalByCivilization.values()) {
      descriptor.tier = 'capital';
      this.capitalIds.add(descriptor.id);
    }
    this.tierCounts = {};
    for (const descriptor of this.descriptors) {
      this.tierCounts[descriptor.tier] = (this.tierCounts[descriptor.tier] || 0) + 1;
    }
    this.byId = new Map(this.descriptors.map((descriptor) => [descriptor.id, descriptor]));
    this.byIslandId = new Map(this.descriptors.map((descriptor) => [descriptor.islandId, descriptor]));
    this.villageCount = this.descriptors.filter((descriptor) => descriptor.settlementType === 'village').length;
    this.cityCount = this.descriptors.length - this.villageCount;
    this.populationCapacity = this.descriptors.reduce((total, descriptor) => total + descriptor.capacity, 0);
    this.civilizationCounts = {};
    for (const descriptor of this.descriptors) {
      this.civilizationCounts[descriptor.civilization] = (this.civilizationCounts[descriptor.civilization] || 0) + 1;
    }
    this.disposed = false;
  }

  get size() {
    return this.descriptors.length;
  }

  get(id) {
    return this.byId.get(id) ?? null;
  }

  getByIslandId(islandId) {
    return this.byIslandId.get(islandId) ?? null;
  }

  /** Return selected settlements whose island circles intersect the query. */
  nearby(position, radius = 0) {
    if (this.disposed || !Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return [];
    const reach = Number.isFinite(radius) ? Math.max(0, radius) : 0;
    const result = [];
    for (const descriptor of this.descriptors) {
      const dx = descriptor.x - position.x;
      const dz = descriptor.z - position.z;
      const distanceSquared = dx * dx + dz * dz;
      const reachWithIsland = reach + descriptor.radius;
      if (distanceSquared <= reachWithIsland * reachWithIsland) {
        result.push({ descriptor, distanceSquared });
      }
    }
    result.sort((first, second) => first.distanceSquared - second.distanceSquared
      || first.descriptor.id.localeCompare(second.descriptor.id));
    return result.map(({ descriptor }) => descriptor);
  }

  inRect(rect) {
    if (this.disposed || !rect) return [];
    const minX = Math.min(rect.minX, rect.maxX);
    const maxX = Math.max(rect.minX, rect.maxX);
    const minZ = Math.min(rect.minZ, rect.maxZ);
    const maxZ = Math.max(rect.minZ, rect.maxZ);
    if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return [];
    return this.descriptors.filter((descriptor) => (
      descriptor.x >= minX && descriptor.x <= maxX
      && descriptor.z >= minZ && descriptor.z <= maxZ
    ));
  }

  get stats() {
    return {
      habitable: this.habitableCount,
      inhabited: this.descriptors.length,
      uninhabitedHabitable: Math.max(0, this.habitableCount - this.descriptors.length),
      villages: this.villageCount,
      cities: this.cityCount,
      populationCapacity: this.populationCapacity,
      ratio: this.habitableCount ? this.descriptors.length / this.habitableCount : 0,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.descriptors.length = 0;
    this.byId.clear();
    this.byIslandId.clear();
    if (this.ownsCatalog) this.catalog.dispose();
    this.catalog = null;
  }
}
