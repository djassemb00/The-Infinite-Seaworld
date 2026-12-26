import * as THREE from 'three';
import { hashUnit } from './random.js';
import { clampToWorld } from './terrain.js';
import {
  IslandCatalog,
  TOTAL_FLYING_ISLANDS,
  TOTAL_ISLANDS,
} from './IslandCatalog.js';

export const SKY_ISLAND_COUNT = TOTAL_FLYING_ISLANDS;
export const ISLAND_COUNT = TOTAL_ISLANDS;
export const DEFAULT_ISLAND_RENDER_RADIUS = 8_000;

const ROCK_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x5c6470, roughness: 1, flatShading: true });
const GRASS_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x6b9b68, roughness: 0.95, flatShading: true });
const TRUNK_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x654b36, roughness: 1 });
const LEAF_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x397c69, roughness: 1, flatShading: true });
const WATERFALL_MATERIAL = new THREE.MeshBasicMaterial({
  color: 0x8de5ee,
  transparent: true,
  opacity: 0.65,
  side: THREE.DoubleSide,
});

function addTree(group, x, z, scale = 1) {
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35 * scale, 0.5 * scale, 4 * scale, 6), TRUNK_MATERIAL);
  trunk.position.set(x, 2 * scale, z);
  group.add(trunk);

  const leaves = new THREE.Mesh(new THREE.ConeGeometry(2.1 * scale, 5 * scale, 7), LEAF_MATERIAL);
  leaves.position.set(x, 6.5 * scale, z);
  group.add(leaves);
}

function islandGeometrySegments(radius) {
  return Math.max(7, Math.min(18, Math.round(7 + Math.log10(radius + 1) * 3)));
}

/** Create one island group. Geometries belong to the group and are released on unload. */
export function createIslandMesh(descriptor) {
  const {
    id,
    seed,
    radius: requestedRadius,
    area: requestedArea,
    category = 'small',
    kind = 'flying',
    x = 0,
    y = 0,
    z = 0,
    baseY = y,
    topY = y,
  } = descriptor;
  const radius = Number.isFinite(requestedRadius) && requestedRadius > 0 ? requestedRadius : 18;
  const area = Number.isFinite(requestedArea) ? requestedArea : Math.PI * radius * radius;
  const group = new THREE.Group();
  const segments = islandGeometrySegments(radius);
  const topThickness = THREE.MathUtils.clamp(radius * 0.12, 1.5, 6);
  const naturalHeight = radius * 1.25;
  const height = kind === 'land'
    ? Math.max(naturalHeight, topY - baseY + topThickness)
    : naturalHeight;

  const rock = new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), ROCK_MATERIAL);
  rock.rotation.x = Math.PI;
  rock.position.y = -height / 2 - topThickness;
  group.add(rock);

  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 0.88, topThickness, segments),
    GRASS_MATERIAL,
  );
  top.position.y = -topThickness / 2;
  group.add(top);

  const treeCount = category === 'giant' ? 5 : category === 'large' ? 3 : category === 'medium' ? 2 : 1;
  const treeScale = THREE.MathUtils.clamp(radius / 24, 0.65, 2.4);
  for (let index = 0; index < treeCount; index += 1) {
    const angle = hashUnit(seed, 'tree-angle', index) * Math.PI * 2;
    const distance = radius * (0.18 + hashUnit(seed, 'tree-distance', index) * 0.32);
    addTree(
      group,
      Math.cos(angle) * distance,
      Math.sin(angle) * distance,
      treeScale * (0.72 + hashUnit(seed, 'tree-scale', index) * 0.35),
    );
  }

  if (kind === 'flying') {
    const waterfall = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(2.2, radius * 0.12), height * 0.8),
      WATERFALL_MATERIAL,
    );
    waterfall.position.set(radius * 0.72, -height * 0.35, 0);
    waterfall.rotation.y = Math.PI / 2;
    group.add(waterfall);
  }

  group.userData = {
    id,
    islandId: id,
    seed,
    rare: kind === 'flying',
    kind,
    category,
    area,
    radius,
    discovered: false,
    baseY: kind === 'flying' ? y : topY,
    phase: hashUnit(seed, 'phase') * Math.PI * 2,
  };
  group.name = id;
  group.position.set(x, y, z);
  return group;
}

/** Backwards-compatible flying-island mesh factory. */
export function createFlyingIsland(seed, { radius = 18, id = 'rare-flying-island', baseY = 0 } = {}) {
  return createIslandMesh({
    id,
    seed,
    radius,
    area: Math.PI * radius * radius,
    category: radius < 56.42 ? 'small' : radius < 178.41 ? 'medium' : radius < 564.19 ? 'large' : 'giant',
    kind: 'flying',
    x: 0,
    y: baseY,
    z: 0,
    baseY,
    topY: baseY,
  });
}

export function disposeIslandMesh(group) {
  group.traverse((object) => {
    if (object.isMesh) object.geometry?.dispose();
  });
  group.removeFromParent();
}

function layoutFromDescriptor(descriptor) {
  return {
    id: descriptor.id,
    seed: descriptor.seed,
    radius: descriptor.radius,
    area: descriptor.area,
    category: descriptor.category,
    kind: descriptor.kind,
    position: { x: descriptor.x, y: descriptor.y, z: descriptor.z },
  };
}

/** Return the complete deterministic flying roster, not just loaded meshes. */
export function createSkyIslandLayout(worldSeed) {
  const catalog = new IslandCatalog(worldSeed, { includeLand: false, includeFlying: true });
  const layout = catalog.flyingDescriptors.map(layoutFromDescriptor);
  catalog.dispose();
  return layout;
}

function normalizeRenderRadius(radius) {
  return Number.isFinite(radius) ? Math.max(100, Math.min(20_000, radius)) : DEFAULT_ISLAND_RENDER_RADIUS;
}

/**
 * Streams all fixed island descriptors around the player. `items` contains only
 * loaded meshes; the catalog remains the authoritative, complete roster.
 */
export class SkyIslandField {
  constructor(scene, worldSeed, {
    catalog = null,
    renderRadius = DEFAULT_ISLAND_RENDER_RADIUS,
    includeLand = true,
    includeFlying = true,
    position = { x: 0, y: 18, z: 60 },
  } = {}) {
    this.scene = scene;
    this.worldSeed = String(worldSeed ?? 'SEA-2026');
    this.catalog = catalog ?? new IslandCatalog(this.worldSeed, { includeLand, includeFlying });
    this.ownsCatalog = catalog === null;
    this.renderRadius = normalizeRenderRadius(renderRadius);
    this.group = new THREE.Group();
    this.group.name = 'fixed-islands';
    this.scene.add(this.group);
    this.items = new Map();
    this.discoveredIds = new Set();
    this.lastPosition = null;
    this.disposed = false;
    if (position) this.update(0, position, { instant: true });
  }

  get totalCount() {
    return this.catalog.size;
  }

  get landCount() {
    return this.catalog.landCount;
  }

  get flyingCount() {
    return this.catalog.flyingCount;
  }

  get loadedCount() {
    return this.items.size;
  }

  get discoveredCount() {
    return this.discoveredIds.size;
  }

  get stats() {
    return {
      total: this.totalCount,
      land: this.landCount,
      flying: this.flyingCount,
      loaded: this.loadedCount,
      discovered: this.discoveredCount,
    };
  }

  setRenderRadius(radius) {
    this.renderRadius = normalizeRenderRadius(radius);
    if (this.lastPosition) this.update(0, this.lastPosition, { instant: true });
  }

  _loadDescriptor(descriptor) {
    if (this.disposed || this.items.has(descriptor.id)) return this.items.get(descriptor.id) ?? null;
    this.catalog.resolve(descriptor);
    const island = createIslandMesh(descriptor);
    island.userData.discovered = this.discoveredIds.has(descriptor.id);
    this.group.add(island);
    this.items.set(descriptor.id, island);
    return island;
  }

  _unloadDescriptor(id) {
    const island = this.items.get(id);
    if (!island) return;
    disposeIslandMesh(island);
    this.items.delete(id);
  }

  update(time = 0, position = null, { instant = false } = {}) {
    if (this.disposed) return;
    // Also accept update(position) for small standalone consumers.
    if (time && typeof time === 'object' && position === null) {
      position = time;
      time = 0;
    }
    if (position) {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
      this.lastPosition = clampToWorld(position.x, position.z);
    } else if (this.lastPosition) {
      position = this.lastPosition;
    } else {
      position = { x: 0, y: 18, z: 60 };
      this.lastPosition = { x: 0, z: 60 };
    }

    const desired = this.catalog.nearby(position, this.renderRadius)
      .map((descriptor) => ({
        descriptor,
        distance: (descriptor.x - position.x) ** 2 + (descriptor.z - position.z) ** 2,
      }))
      .sort((a, b) => a.distance - b.distance || a.descriptor.id.localeCompare(b.descriptor.id));
    const desiredIds = new Set(desired.map((entry) => entry.descriptor.id));

    for (const id of [...this.items.keys()]) {
      if (!desiredIds.has(id)) this._unloadDescriptor(id);
    }

    const budget = instant ? desired.length : 2;
    let loaded = 0;
    for (const entry of desired) {
      if (loaded >= budget) break;
      if (this.items.has(entry.descriptor.id)) continue;
      this._loadDescriptor(entry.descriptor);
      loaded += 1;
    }

    const safeTime = Number.isFinite(time) ? time : 0;
    for (const island of this.items.values()) {
      if (island.userData.kind !== 'flying') continue;
      island.position.y = island.userData.baseY
        + Math.sin(safeTime * 0.55 + island.userData.phase) * 1.4;
    }
  }

  heightAt(x, z) {
    return this.catalog.heightAt(x, z);
  }

  nearestDistance(position) {
    let nearest = Infinity;
    for (const descriptor of this.catalog.flyingDescriptors) {
      const distance = Math.hypot(
        descriptor.x - position.x,
        descriptor.y - position.y,
        descriptor.z - position.z,
      );
      nearest = Math.min(nearest, distance);
    }
    return nearest;
  }

  discoverNearest(position, radius = 85) {
    if (this.disposed || !Number.isFinite(position?.x) || !Number.isFinite(position?.y) || !Number.isFinite(position?.z)) return null;
    let nearest = null;
    let nearestDistance = Number.isFinite(radius) ? Math.max(0, radius) : 85;
    for (const descriptor of this.catalog.flyingDescriptors) {
      const distance = Math.hypot(
        descriptor.x - position.x,
        descriptor.y - position.y,
        descriptor.z - position.z,
      );
      if (distance <= nearestDistance) {
        nearest = descriptor;
        nearestDistance = distance;
      }
    }
    if (!nearest) return null;
    const island = this._loadDescriptor(nearest);
    this.discoveredIds.add(nearest.id);
    if (island) island.userData.discovered = true;
    return island;
  }

  getDiscoveredIds() {
    return this.catalog.flyingDescriptors
      .filter((descriptor) => this.discoveredIds.has(descriptor.id))
      .map((descriptor) => descriptor.id);
  }

  setDiscoveredIds(ids) {
    const requested = new Set(Array.isArray(ids) ? ids : []);
    this.discoveredIds = new Set(
      this.catalog.flyingDescriptors
        .filter((descriptor) => requested.has(descriptor.id))
        .map((descriptor) => descriptor.id),
    );
    for (const [id, island] of this.items) {
      island.userData.discovered = this.discoveredIds.has(id);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.items.keys()]) this._unloadDescriptor(id);
    this.items.clear();
    this.discoveredIds.clear();
    this.scene.remove(this.group);
    this.lastPosition = null;
    if (this.ownsCatalog) this.catalog.dispose();
  }
}

// A descriptive alias for consumers that manage both land and flying islands.
export { SkyIslandField as IslandField };
