import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import {
  ISLAND_AREA_BANDS,
  FLYING_ISLAND_COUNTS,
  IslandCatalog,
  LAND_ISLAND_COUNTS,
  TOTAL_ISLANDS,
} from '../src/world/IslandCatalog.js';
import {
  ISLAND_COUNT,
  SKY_ISLAND_COUNT,
  SkyIslandField,
  createSkyIslandLayout,
} from '../src/world/SkyIslands.js';
import { WORLD_BOUNDS } from '../src/world/terrain.js';

function assertAreaInBand(island) {
  const band = ISLAND_AREA_BANDS[island.category];
  assert.ok(Number.isFinite(island.area));
  if (island.category === 'giant') assert.ok(island.area > band.min);
  else assert.ok(island.area >= band.min && island.area < band.max);
  assert.ok(Math.abs(island.radius * island.radius * Math.PI - island.area) < 1e-6);
}

function registryFingerprint(catalog) {
  const hash = createHash('sha256');
  for (const island of catalog.descriptors) {
    hash.update(`${island.id}:${island.cellIndex}:${island.x}:${island.y}:${island.z}:${island.area}:${island.seed};`);
  }
  return hash.digest('hex');
}

test('fixed registry contains every requested land and flying island', () => {
  const catalog = new IslandCatalog('SEA-2026');
  try {
    assert.equal(SKY_ISLAND_COUNT, 2000);
    assert.equal(ISLAND_COUNT, 113100);
    assert.equal(TOTAL_ISLANDS, 113100);
    assert.equal(catalog.size, 113100);
    assert.equal(catalog.landCount, 111100);
    assert.equal(catalog.flyingCount, 2000);
    assert.deepEqual(catalog.counts.land, LAND_ISLAND_COUNTS);
    assert.deepEqual(catalog.counts.flying, FLYING_ISLAND_COUNTS);
    assert.deepEqual(FLYING_ISLAND_COUNTS, { small: 1800, medium: 180, large: 18, giant: 2 });
    assert.equal(catalog.byId.size, 113100);
    for (const island of catalog.descriptors) {
      assertAreaInBand(island);
      assert.ok(island.x >= WORLD_BOUNDS.minX && island.x <= WORLD_BOUNDS.maxX);
      assert.ok(island.z >= WORLD_BOUNDS.minZ && island.z <= WORLD_BOUNDS.maxZ);
      assert.ok(Number.isFinite(island.y));
    }
  } finally {
    catalog.dispose();
  }
});

test('the complete land registry is deterministic for every descriptor', () => {
  const first = new IslandCatalog('deterministic-registry', { includeFlying: false });
  const second = new IslandCatalog('deterministic-registry', { includeFlying: false });
  try {
    assert.equal(first.landCount, 111100);
    assert.equal(registryFingerprint(first), registryFingerprint(second));
  } finally {
    first.dispose();
    second.dispose();
  }
});

test('flying layout is deterministic and uses the same area bands', () => {
  const first = createSkyIslandLayout('SEA-2026');
  const second = createSkyIslandLayout('SEA-2026');
  assert.equal(first.length, 2000);
  assert.deepEqual(first, second);
  assert.equal(new Set(first.map((island) => island.id)).size, 2000);
  const counts = { small: 0, medium: 0, large: 0, giant: 0 };
  for (const island of first) {
    counts[island.category] += 1;
    assertAreaInBand(island);
    assert.ok(island.position.y > 35);
  }
  assert.deepEqual(counts, FLYING_ISLAND_COUNTS);
});

test('streaming loads nearby meshes and unloads distant ones without changing the registry', () => {
  const scene = new THREE.Scene();
  const catalog = new IslandCatalog('stream-test');
  const firstDescriptor = catalog.flyingDescriptors[0];
  const lastDescriptor = catalog.flyingDescriptors.at(-1);
  assert.ok(Math.hypot(firstDescriptor.x - lastDescriptor.x, firstDescriptor.z - lastDescriptor.z) > 2000);
  const field = new SkyIslandField(scene, 'stream-test', {
    catalog,
    renderRadius: 500,
    position: firstDescriptor,
  });
  try {
    assert.equal(field.totalCount, 113100);
    assert.equal(field.loadedCount, field.group.children.length);
    assert.ok(field.items.has(firstDescriptor.id));
    const firstMesh = field.items.get(firstDescriptor.id);
    let disposedGeometries = 0;
    firstMesh.traverse((object) => {
      if (object.isMesh) object.geometry.addEventListener('dispose', () => { disposedGeometries += 1; });
    });

    field.update(1.25, lastDescriptor, { instant: true });
    assert.equal(field.totalCount, 113100);
    assert.equal(field.items.has(firstDescriptor.id), false);
    assert.equal(field.items.has(lastDescriptor.id), true);
    assert.ok(disposedGeometries > 0, 'unloaded island geometries must be disposed');
    assert.equal(field.loadedCount, field.group.children.length);
    assert.ok(field.loadedCount < field.totalCount, 'streaming must not instantiate the whole roster');
  } finally {
    field.dispose();
    catalog.dispose();
  }
  assert.equal(field.items.size, 0);
  assert.equal(field.group.parent, null);
});

test('discoveries survive streaming and unknown saved IDs are ignored', () => {
  const scene = new THREE.Scene();
  const catalog = new IslandCatalog('discovery-test', { includeLand: false });
  const descriptor = catalog.flyingDescriptors[0];
  const field = new SkyIslandField(scene, 'discovery-test', { catalog, position: null });
  try {
    const island = field.discoverNearest({ x: descriptor.x, y: descriptor.y, z: descriptor.z });
    assert.equal(island.userData.id, descriptor.id);
    assert.equal(field.discoveredCount, 1);
    assert.deepEqual(field.getDiscoveredIds(), [descriptor.id]);

    field.update(0, catalog.flyingDescriptors.at(-1), { instant: true });
    assert.equal(field.discoveredCount, 1, 'discovery is registry state, not mesh state');
    assert.deepEqual(field.getDiscoveredIds(), [descriptor.id]);

    field.setDiscoveredIds([descriptor.id, 'unknown-island']);
    assert.deepEqual(field.getDiscoveredIds(), [descriptor.id]);
    field.setDiscoveredIds([]);
    assert.equal(field.discoveredCount, 0);
  } finally {
    field.dispose();
    catalog.dispose();
  }
});

test('land island height queries use the fixed descriptor rather than a mesh', () => {
  const catalog = new IslandCatalog('height-test');
  try {
    const descriptor = catalog.landDescriptors[0];
    assert.equal(catalog.heightAt(descriptor.x, descriptor.z), descriptor.topY);
    assert.equal(catalog.heightAt(descriptor.x + descriptor.radius * 2, descriptor.z), -Infinity);
  } finally {
    catalog.dispose();
  }
});
