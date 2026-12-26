import test from 'node:test';
import assert from 'node:assert/strict';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import {
  WorldMap,
  clampMapView,
  fitMapScale,
  formatMapCoordinate,
  mapToWorld,
  worldToMap,
} from '../src/world/WorldMap.js';
import { WORLD_BOUNDS } from '../src/world/terrain.js';

class FakeContext {
  constructor() {
    this.calls = [];
  }

  record(name, args) { this.calls.push({ name, args }); }
  setTransform(...args) { this.record('setTransform', args); }
  clearRect(...args) { this.record('clearRect', args); }
  fillRect(...args) { this.record('fillRect', args); }
  strokeRect(...args) { this.record('strokeRect', args); }
  beginPath(...args) { this.record('beginPath', args); }
  moveTo(...args) { this.record('moveTo', args); }
  lineTo(...args) { this.record('lineTo', args); }
  closePath(...args) { this.record('closePath', args); }
  fill(...args) { this.record('fill', args); }
  stroke(...args) { this.record('stroke', args); }
  fillText(...args) { this.record('fillText', args); }
  strokeText(...args) { this.record('strokeText', args); }
  arc(...args) { this.record('arc', args); }
  save(...args) { this.record('save', args); }
  restore(...args) { this.record('restore', args); }
  translate(...args) { this.record('translate', args); }
  drawImage(...args) { this.record('drawImage', args); }
  createLinearGradient() { return { addColorStop() {} }; }
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
  putImageData(...args) { this.record('putImageData', args); }
}

class FakeCanvas {
  constructor(rect = { left: 0, top: 0, width: 800, height: 600 }, ownerDocument = null) {
    this.rect = rect;
    this.ownerDocument = ownerDocument;
    this.context = new FakeContext();
    this.listeners = new Map();
    this.width = 0;
    this.height = 0;
    this.clientWidth = rect.width;
    this.clientHeight = rect.height;
  }

  getContext(type) { return type === '2d' ? this.context : null; }
  getBoundingClientRect() { return this.rect; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== listener));
  }
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  releasePointerCapture() {}
}

function makeCanvas() {
  const documentRef = { createElement: () => new FakeCanvas() };
  return new FakeCanvas(undefined, documentRef);
}

function descriptor(index, kind = 'land', category = 'small') {
  return {
    id: `${kind}-${category}-${index}`,
    kind,
    category,
    x: (index % 100) * 1000 - 50000,
    z: Math.floor(index / 100) * 1000 - 50000,
    radius: category === 'giant' ? 1000 : 40,
  };
}

test('map coordinates round-trip and views stay finite at world edges', () => {
  const view = { centerX: 1200, centerZ: -3400, scale: 0.025 };
  const point = worldToMap(1200, -3400, view, 800, 600);
  assert.deepEqual(point, { x: 400, y: 300 });
  const world = mapToWorld(point.x, point.y, view, 800, 600);
  assert.ok(Math.abs(world.x - 1200) < 1e-9);
  assert.ok(Math.abs(world.y + 3400) < 1e-9);

  const fit = fitMapScale(800, 600, 28);
  assert.ok(fit > 0);
  const clamped = clampMapView({ centerX: Infinity, centerZ: NaN, scale: fit }, 800, 600);
  assert.ok(Number.isFinite(clamped.centerX));
  assert.ok(Number.isFinite(clamped.centerZ));
  assert.equal(clamped.scale, fit);
  assert.ok(clamped.centerX >= WORLD_BOUNDS.minX);
  assert.ok(clamped.centerX <= WORLD_BOUNDS.maxX);
  assert.equal(formatMapCoordinate(12500, 20000), '13 km');
  assert.equal(formatMapCoordinate(125, 50), '125 m');
});

test('catalog rectangle queries use the fixed descriptors in both directions', () => {
  const catalog = new IslandCatalog('map-query-test', { includeLand: false });
  try {
    const island = catalog.flyingDescriptors[0];
    const rect = {
      minX: island.x - 1,
      maxX: island.x + 1,
      minZ: island.z - 1,
      maxZ: island.z + 1,
    };
    assert.ok(catalog.inRect(rect).some((item) => item.id === island.id));
    assert.ok(catalog.inRect({ ...rect, minX: rect.maxX, maxX: rect.minX }).some((item) => item.id === island.id));
    assert.equal(catalog.inRect({
      minX: WORLD_BOUNDS.minX,
      maxX: WORLD_BOUNDS.maxX,
      minZ: WORLD_BOUNDS.minZ,
      maxZ: WORLD_BOUNDS.maxZ,
    }).length, 2000);
    assert.deepEqual(catalog.inRect({ minX: 1e12, maxX: 1e12 + 1, minZ: 1e12, maxZ: 1e12 + 1 }), []);
    assert.deepEqual(catalog.inRect({ minX: NaN, maxX: 1, minZ: 0, maxZ: 1 }), []);
  } finally {
    catalog.dispose();
  }
});

test('canvas map opens, draws, zooms, pans, and disposes without meshes', () => {
  const canvas = makeCanvas();
  const islands = Array.from({ length: 10001 }, (_, index) => descriptor(index));
  islands.push(descriptor(6001, 'flying', 'giant'));
  const catalog = {
    inRect(rect) {
      return islands.filter((item) => item.x >= rect.minX && item.x <= rect.maxX && item.z >= rect.minZ && item.z <= rect.maxZ);
    },
  };
  const map = new WorldMap(canvas, catalog);
  try {
    map.open({ x: 0, y: 18, z: 0 });
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.isOpen, true);
    assert.equal(map.visibleIslandCount, islands.length);
    assert.equal(map.showingAllIslands, false, 'overview hides small/medium land markers');
    assert.equal(map.overviewCategory, 'giant');
    assert.ok(canvas.context.calls.some((call) => call.name === 'drawImage'));
    const scale = map.view.scale;
    map.zoom(2);
    assert.ok(map.view.scale > scale);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.overviewCategory, 'large');
    map.zoom(8);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.showingAllIslands, true, 'zoom restores every island marker');
    const center = { ...map.view };
    map.pan(20, 10);
    assert.notDeepEqual({ centerX: map.view.centerX, centerZ: map.view.centerZ }, { centerX: center.centerX, centerZ: center.centerZ });
    map.showWorld();
    assert.equal(map.overview, true);
    map.close();
    assert.equal(map.isOpen, false);
  } finally {
    map.dispose();
  }
  assert.equal(map.catalog, null);
  assert.equal(canvas.listeners.get('wheel').length, 0);
});

test('world map caches its generated terrain raster for an unchanged view', () => {
  const canvas = makeCanvas();
  const catalog = { worldSeed: 'canvas-terrain-test', inRect: () => [] };
  const map = new WorldMap(canvas, catalog, {
    terrainResolution: 8,
    terrainSampler: (x, z) => Math.sin(x) + Math.cos(z),
  });
  try {
    map.open({ x: 0, y: 18, z: 0 });
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.terrainReady, true);
    assert.equal(map.terrainCanvas.width, 8);
    assert.equal(map.stats.terrainReady, true);
    const draws = map.terrainContext.calls.filter((call) => call.name === 'putImageData').length;
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.terrainContext.calls.filter((call) => call.name === 'putImageData').length, draws);
  } finally {
    map.dispose();
  }
});

test('world map toggles a cached globe and preserves flat mode', () => {
  const canvas = makeCanvas();
  const catalog = { worldSeed: 'globe-test', landCount: 0, flyingCount: 0, inRect: () => [] };
  const map = new WorldMap(canvas, catalog, {
    terrainResolution: 8,
    globeTerrainResolution: 8,
    globeScreenResolution: 192,
  });
  try {
    map.open({ x: 0, y: 18, z: 0 });
    map.setGlobeMode(true);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.globeMode, true);
    assert.equal(map.stats.terrainReady, true);
    assert.equal(map.globeRenderer.totalIslandCount, 0);
    const imageKey = map.globeRenderer.imageKey;
    const baseKey = map.globeRenderer.baseKey;
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.globeRenderer.imageKey, imageKey);
    assert.equal(map.globeRenderer.baseKey, baseKey);

    map.pan(20, 10);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.notEqual(map.globeRenderer.imageKey, imageKey);
    map.zoom(2);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.globeDetail, 'all');
    assert.equal(map.showingAllIslands, true);

    map.setGlobeMode(false);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.globeMode, false);
  } finally {
    map.dispose();
  }
});

test('local map zoom regenerates terrain and draws the visible rectangle', () => {
  const canvas = makeCanvas();
  let samples = 0;
  const catalog = { worldSeed: 'local-terrain-test', inRect: () => [] };
  const map = new WorldMap(canvas, catalog, {
    terrainResolution: 8,
    localTerrainResolution: 16,
    terrainSampler: (x, z) => {
      samples += 1;
      return Math.sin(x / 1000) + Math.cos(z / 1000);
    },
  });
  try {
    map.open({ x: 0, y: 18, z: 0 });
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.terrainCanvas.width, 8);
    assert.equal(samples, 0, 'whole-world view uses the continental visual field');

    map.centerOnPlayer({ x: 0, z: 0 });
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(map.terrainCanvas.width, 16);
    assert.ok(samples > 0, 'local view samples the real terrain height function');
    const localSamples = samples;
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.equal(samples, localSamples, 'unchanged local view keeps the cache');

    const rect = map.visibleWorldRect();
    const northwest = worldToMap(rect.minX, rect.minZ, map.view, map.width, map.height);
    const southeast = worldToMap(rect.maxX, rect.maxZ, map.view, map.width, map.height);
    const terrainDraw = map.baseContext.calls.filter((call) => (
      call.name === 'drawImage' && call.args[0] === map.terrainCanvas
    )).at(-1);
    assert.ok(terrainDraw);
    const actual = terrainDraw.args.slice(1);
    const expected = [
      northwest.x,
      northwest.y,
      southeast.x - northwest.x,
      southeast.y - northwest.y,
    ];
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-8));

    map.zoom(1.2);
    map.update({ x: 0, y: 18, z: 0 }, { discoveredIds: new Set() });
    assert.ok(samples > localSamples, 'zoom invalidates and regenerates the raster');
  } finally {
    map.dispose();
  }
});

test('map displays inhabited village and city markers without changing the catalog', () => {
  const canvas = makeCanvas();
  const islands = [descriptor(1), descriptor(2, 'flying', 'giant')];
  const catalog = {
    landCount: 1,
    flyingCount: 1,
    inRect(rect) {
      return islands.filter((item) => item.x >= rect.minX && item.x <= rect.maxX && item.z >= rect.minZ && item.z <= rect.maxZ);
    },
  };
  const inhabited = [
    { ...descriptor(3), x: -30_000_000, z: -30_000_000, settlementType: 'village', capacity: 4 },
    { ...descriptor(4, 'land', 'large'), x: 30_000_000, z: 30_000_000, settlementType: 'city', capacity: 400 },
  ];
  const registry = {
    size: inhabited.length,
    descriptors: inhabited,
    inRect(rect) {
      return inhabited.filter((item) => item.x >= rect.minX && item.x <= rect.maxX && item.z >= rect.minZ && item.z <= rect.maxZ);
    },
  };
  const map = new WorldMap(canvas, catalog, { terrainEnabled: false, inhabitedRegistry: registry });
  try {
    map.open({ x: 0, y: 18, z: 0 });
    map.update({ x: 0, y: 18, z: 0 });
    assert.equal(map.visibleIslandCount, islands.length);
    assert.equal(map.visibleInhabitedCount, inhabited.length);
    assert.equal(map.renderedInhabitedCount, inhabited.length);
    assert.equal(map.stats.totalInhabited, inhabited.length);
    assert.ok(canvas.context.calls.some((call) => call.name === 'arc'));
    assert.equal(islands.length, 2, 'display markers must not mutate the island roster');
  } finally {
    map.dispose();
  }
  assert.equal(map.inhabitedRegistry, null);
});
