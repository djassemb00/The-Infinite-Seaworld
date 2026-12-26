import { WORLD_BOUNDS, WORLD_SIDE_METERS, clampToWorld } from './terrain.js';
import { generateTerrainRaster } from './MapTerrain.js';
import {
  WorldGlobe,
  globeDisplayRadius,
  normalizeGlobeRotation,
  rotationToCenter,
  worldToGlobeVector,
} from './WorldGlobe.js';

const TWO_PI = Math.PI * 2;
const CATEGORY_RANK = Object.freeze({ small: 0, medium: 1, large: 2, giant: 3 });
const MAP_STYLES = Object.freeze({
  'land:small': { color: '#b5f2b4', minSize: 2.0 },
  'land:medium': { color: '#7fe0a8', minSize: 2.5 },
  'land:large': { color: '#ffd166', minSize: 4.0 },
  'land:giant': { color: '#ff8c69', minSize: 6.0 },
  'flying:small': { color: '#b9d7ff', minSize: 2.5 },
  'flying:medium': { color: '#d0c2ff', minSize: 3.0 },
  'flying:large': { color: '#f0c2ff', minSize: 4.0 },
  'flying:giant': { color: '#ffd1f2', minSize: 6.0 },
});

export function fitMapScale(width, height, padding = 28) {
  const usableWidth = Math.max(1, width - padding * 2);
  const usableHeight = Math.max(1, height - padding * 2);
  return Math.max(1e-12, Math.min(usableWidth / WORLD_SIDE_METERS, usableHeight / WORLD_SIDE_METERS));
}

export function worldToMap(x, z, view, width, height) {
  return {
    x: width / 2 + (x - view.centerX) * view.scale,
    y: height / 2 + (z - view.centerZ) * view.scale,
  };
}

export function mapToWorld(x, y, view, width, height) {
  return {
    x: view.centerX + (x - width / 2) / view.scale,
    y: view.centerZ + (y - height / 2) / view.scale,
  };
}

export function clampMapView(view, width, height) {
  const scale = Number.isFinite(view?.scale) && view.scale > 0
    ? view.scale
    : fitMapScale(width, height);
  const halfX = width / (2 * scale);
  const halfZ = height / (2 * scale);
  const center = (value, min, max, half) => {
    const fallback = (min + max) / 2;
    const finite = Number.isFinite(value) ? value : fallback;
    if (half * 2 >= max - min) return fallback;
    return Math.min(max - half, Math.max(min + half, finite));
  };
  return {
    centerX: center(view?.centerX, WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX, halfX),
    centerZ: center(view?.centerZ, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ, halfZ),
    scale,
  };
}

export function formatMapScale(scale) {
  if (!Number.isFinite(scale) || scale <= 0) return '—';
  const metersPerPixel = 1 / scale;
  if (metersPerPixel >= 1000) {
    const kilometers = metersPerPixel / 1000;
    return `${kilometers.toFixed(kilometers >= 10 ? 0 : 1)} km/px`;
  }
  return `${metersPerPixel >= 10 ? Math.round(metersPerPixel) : metersPerPixel.toFixed(1)} m/px`;
}

export function formatMapCoordinate(value, step = 1000) {
  if (!Number.isFinite(value)) return '—';
  const useKilometers = Math.abs(step) >= 1000;
  const rounded = useKilometers ? Math.round(value / 1000) : Math.round(value);
  return `${rounded.toLocaleString('en-US')} ${useKilometers ? 'km' : 'm'}`;
}

function niceStep(range) {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / power;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * power;
}

/**
 * Canvas renderer for the finite world. It reads IslandCatalog descriptors and
 * samples a map-only terrain raster; opening the map never creates island meshes
 * or streams terrain chunks.
 */
export class WorldMap {
  constructor(canvas, catalog, {
    padding = 28,
    maxScale = 2,
    terrainResolution = 128,
    localTerrainResolution = 256,
    globeTerrainResolution = 256,
    globeScreenResolution = 384,
    terrainEnabled = true,
    terrainSampler = null,
    inhabitedRegistry = null,
  } = {}) {
    if (!canvas?.getContext) throw new TypeError('WorldMap needs a canvas element');
    if (!catalog?.inRect) throw new TypeError('WorldMap needs an IslandCatalog');
    const context = canvas.getContext('2d');
    const documentRef = canvas.ownerDocument ?? globalThis.document;
    if (!context || !documentRef?.createElement) throw new Error('WorldMap needs a 2D canvas');

    this.canvas = canvas;
    this.catalog = catalog;
    this.inhabitedRegistry = inhabitedRegistry;
    this.context = context;
    this.documentRef = documentRef;
    this.baseCanvas = documentRef.createElement('canvas');
    this.baseContext = this.baseCanvas.getContext('2d');
    this.terrainEnabled = Boolean(terrainEnabled && this.catalog.worldSeed != null);
    this.terrainResolution = terrainResolution;
    this.localTerrainResolution = localTerrainResolution;
    this.globeTerrainResolution = globeTerrainResolution;
    this.globeScreenResolution = globeScreenResolution;
    this.terrainSampler = terrainSampler;
    this.terrainCanvas = this.terrainEnabled ? documentRef.createElement('canvas') : null;
    this.terrainContext = this.terrainCanvas?.getContext('2d') ?? null;
    this.terrainRectKey = null;
    this.terrainReady = false;
    this.terrainFailed = false;
    this.globeMode = false;
    this.globeRenderer = null;
    this.globeRotation = { yaw: 0, pitch: 0 };
    this.globeZoom = 1;
    this.globeDetail = 'giant';
    this.globeTerrainReady = false;
    this.totalIslandCount = (catalog.landCount || 0) + (catalog.flyingCount || 0);
    this.padding = padding;
    this.maxScale = Number.isFinite(maxScale) && maxScale > 0 ? maxScale : 2;
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.view = { centerX: 0, centerZ: 0, scale: 1 };
    this.isOpen = false;
    this.baseDirty = true;
    this.overview = true;
    this.showingAllIslands = false;
    this.overviewCategory = 'giant';
    this.visibleIslandCount = 0;
    this.visibleInhabitedCount = 0;
    this.renderedInhabitedCount = 0;
    this.lastPlayerPosition = null;
    this.pointer = null;
    this.lastDiscoveredIds = null;
    this.lastDiscoveredCount = -1;
    this.handlers = {};
    this.bindEvents();
    this.resize();
  }

  get stats() {
    return {
      open: this.isOpen,
      visibleIslands: this.visibleIslandCount,
      visibleInhabited: this.visibleInhabitedCount,
      renderedInhabited: this.renderedInhabitedCount,
      totalInhabited: this.inhabitedRegistry?.size ?? 0,
      totalIslands: this.totalIslandCount,
      showingAllIslands: this.showingAllIslands,
      overviewCategory: this.overviewCategory,
      terrainReady: this.globeMode ? this.globeTerrainReady : this.terrainReady,
      globeMode: this.globeMode,
      globeReady: this.globeTerrainReady,
      globeRotation: { ...this.globeRotation },
      globeZoom: this.globeZoom,
      globeDetail: this.globeDetail,
      centerX: this.view.centerX,
      centerZ: this.view.centerZ,
      scale: this.view.scale,
    };
  }

  ensureGlobeRenderer() {
    if (!this.globeRenderer) {
      this.globeRenderer = new WorldGlobe(this.documentRef, this.catalog, {
        terrainResolution: this.globeTerrainResolution,
        screenResolution: this.globeScreenResolution,
        terrainSampler: this.terrainSampler,
        inhabitedRegistry: this.inhabitedRegistry,
      });
    }
    return this.globeRenderer;
  }

  setGlobeMode(enabled) {
    const next = Boolean(enabled);
    if (next === this.globeMode) return this.globeMode;
    this.globeMode = next;
    this.pointer = null;
    if (next) this.ensureGlobeRenderer();
    this.canvas.classList?.toggle('globe-mode', next);
    this.canvas.setAttribute?.(
      'aria-label',
      next
        ? 'كرة العالم التفاعلية والجزر وموقع اللاعب'
        : 'خريطة تفاعلية للعالم والجزر وموقع اللاعب',
    );
    this.invalidate();
    return this.globeMode;
  }

  toggleGlobe() {
    return this.setGlobeMode(!this.globeMode);
  }

  bindEvents() {
    this.handlers.wheel = (event) => {
      if (!this.isOpen) return;
      event.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      this.zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    this.handlers.pointerdown = (event) => {
      if (!this.isOpen || event.button !== 0) return;
      event.preventDefault();
      this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      this.canvas.setPointerCapture?.(event.pointerId);
    };
    this.handlers.pointermove = (event) => {
      if (!this.pointer || this.pointer.id !== event.pointerId) return;
      const dx = event.clientX - this.pointer.x;
      const dy = event.clientY - this.pointer.y;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
      this.pan(dx, dy);
    };
    this.handlers.pointerup = (event) => {
      if (this.pointer?.id !== event.pointerId) return;
      this.pointer = null;
      if (this.canvas.hasPointerCapture?.(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    };
    this.canvas.addEventListener('wheel', this.handlers.wheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.handlers.pointerdown);
    this.canvas.addEventListener('pointermove', this.handlers.pointermove);
    this.canvas.addEventListener('pointerup', this.handlers.pointerup);
    this.canvas.addEventListener('pointercancel', this.handlers.pointerup);
    this.canvas.addEventListener('lostpointercapture', this.handlers.pointerup);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || 800));
    const height = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || 600));
    const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.baseCanvas.width = this.canvas.width;
    this.baseCanvas.height = this.canvas.height;
    const fit = fitMapScale(width, height, this.padding);
    const minScale = fit * 0.75;
    if (this.overview) this.view.scale = fit;
    else this.view.scale = Math.min(this.maxScale, Math.max(minScale, this.view.scale));
    this.view = clampMapView(this.view, width, height);
    this.invalidate();
  }

  open(position = null) {
    this.isOpen = true;
    if (position) this.lastPlayerPosition = { ...position };
    this.resize();
    this.invalidate();
  }

  close() {
    this.isOpen = false;
    this.pointer = null;
  }

  showWorld() {
    this.overview = true;
    this.view = {
      centerX: 0,
      centerZ: 0,
      scale: fitMapScale(this.width, this.height, this.padding),
    };
    this.view = clampMapView(this.view, this.width, this.height);
    if (this.globeMode) {
      this.globeRotation = { yaw: 0, pitch: 0 };
      this.globeZoom = 1;
      this.globeDetail = 'giant';
    }
    this.invalidate();
  }

  centerOnPlayer(position) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    const bounded = clampToWorld(position.x, position.z);
    const fit = fitMapScale(this.width, this.height, this.padding);
    const localScale = Math.min(this.maxScale, Math.max(fit * 2000, 0.005));
    this.overview = false;
    this.view = clampMapView({
      centerX: bounded.x,
      centerZ: bounded.z,
      scale: Math.max(this.view.scale, localScale),
    }, this.width, this.height);
    if (this.globeMode) {
      this.globeRotation = normalizeGlobeRotation(
        rotationToCenter(worldToGlobeVector(bounded.x, bounded.z)),
      );
      this.globeZoom = 1;
      this.globeDetail = 'large';
    }
    this.invalidate();
  }

  zoom(factor, anchor = { x: this.width / 2, y: this.height / 2 }) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    if (this.globeMode) {
      this.globeZoom = Math.min(3, Math.max(0.75, this.globeZoom * factor));
      this.globeDetail = this.globeZoom >= 2 ? 'all' : this.globeZoom >= 1.25 ? 'large' : 'giant';
      this.invalidate();
      return;
    }
    const fit = fitMapScale(this.width, this.height, this.padding);
    const scale = Math.min(this.maxScale, Math.max(fit * 0.75, this.view.scale * factor));
    const world = mapToWorld(anchor.x, anchor.y, this.view, this.width, this.height);
    this.overview = false;
    this.view = clampMapView({
      centerX: world.x - (anchor.x - this.width / 2) / scale,
      centerZ: world.y - (anchor.y - this.height / 2) / scale,
      scale,
    }, this.width, this.height);
    this.invalidate();
  }

  pan(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (this.globeMode) {
      const radius = globeDisplayRadius(this.width, this.height, this.globeZoom);
      this.globeRotation = normalizeGlobeRotation({
        yaw: this.globeRotation.yaw + dx / Math.max(1, radius),
        pitch: this.globeRotation.pitch + dy / Math.max(1, radius),
      });
      this.invalidate();
      return;
    }
    this.overview = false;
    this.view.centerX -= dx / this.view.scale;
    this.view.centerZ -= dy / this.view.scale;
    this.view = clampMapView(this.view, this.width, this.height);
    this.invalidate();
  }

  invalidate() {
    this.baseDirty = true;
  }

  update(position, { yaw = 0, discoveredIds = null } = {}) {
    if (!this.isOpen) return;
    if (Number.isFinite(position?.x) && Number.isFinite(position?.y) && Number.isFinite(position?.z)) {
      this.lastPlayerPosition = { x: position.x, y: position.y, z: position.z };
    }
    const discoveryChanged = discoveredIds !== this.lastDiscoveredIds
      || (discoveredIds?.size ?? 0) !== this.lastDiscoveredCount;
    if (discoveryChanged) {
      this.lastDiscoveredIds = discoveredIds;
      this.lastDiscoveredCount = discoveredIds?.size ?? 0;
      this.invalidate();
    }
    this.render(yaw, discoveredIds);
  }

  render(yaw = 0, discoveredIds = null) {
    const context = this.context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.globeMode) {
      this.drawGlobe(yaw, discoveredIds);
      this.baseDirty = false;
      return;
    }
    if (this.baseDirty) {
      this.drawBase(discoveredIds);
      this.baseDirty = false;
    }
    context.drawImage(this.baseCanvas, 0, 0);
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.lastPlayerPosition) this.drawPlayer(yaw);
  }

  drawGlobe(yaw, discoveredIds) {
    const renderer = this.ensureGlobeRenderer();
    const result = renderer.render(this.context, {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      rotation: this.globeRotation,
      zoom: this.globeZoom,
      discoveredIds,
      playerPosition: this.lastPlayerPosition,
      playerYaw: yaw,
      detail: this.globeDetail,
    });
    this.visibleIslandCount = result.visibleIslandCount;
    this.totalIslandCount = result.totalIslandCount;
    this.showingAllIslands = result.showingAllIslands;
    this.overviewCategory = result.overviewCategory;
    this.globeTerrainReady = result.terrainReady;
    this.visibleInhabitedCount = result.visibleInhabitedCount ?? 0;
    this.renderedInhabitedCount = result.renderedInhabitedCount ?? 0;
  }

  visibleWorldRect() {
    const halfX = this.width / (2 * this.view.scale);
    const halfZ = this.height / (2 * this.view.scale);
    return {
      minX: Math.max(WORLD_BOUNDS.minX, this.view.centerX - halfX),
      maxX: Math.min(WORLD_BOUNDS.maxX, this.view.centerX + halfX),
      minZ: Math.max(WORLD_BOUNDS.minZ, this.view.centerZ - halfZ),
      maxZ: Math.min(WORLD_BOUNDS.maxZ, this.view.centerZ + halfZ),
    };
  }

  ensureTerrain(rect) {
    if (!this.terrainEnabled || !this.terrainContext || this.terrainFailed) return false;
    const visibleSpan = Math.max(rect.maxX - rect.minX, rect.maxZ - rect.minZ);
    const resolution = visibleSpan < WORLD_SIDE_METERS * 0.002
      ? this.localTerrainResolution
      : this.terrainResolution;
    const key = [this.catalog.worldSeed, rect.minX, rect.maxX, rect.minZ, rect.maxZ, resolution].join(':');
    if (this.terrainReady && this.terrainRectKey === key) return true;
    this.terrainReady = false;
    try {
      const options = { resolution };
      if (this.terrainSampler) options.sampler = this.terrainSampler;
      const raster = generateTerrainRaster(rect, this.catalog.worldSeed, options);
      if (!raster.width || !raster.height) return false;
      if (this.terrainCanvas.width !== raster.width || this.terrainCanvas.height !== raster.height) {
        this.terrainCanvas.width = raster.width;
        this.terrainCanvas.height = raster.height;
      }
      const image = this.terrainContext.createImageData(raster.width, raster.height);
      image.data.set(raster.data);
      this.terrainContext.putImageData(image, 0, 0);
      this.terrainRectKey = key;
      this.terrainReady = true;
    } catch {
      // A map-only texture must never prevent the game or island markers from
      // opening. The flat-ocean fallback remains available.
      this.terrainFailed = true;
    }
    return this.terrainReady;
  }

  drawBase(discoveredIds) {
    const context = this.baseContext;
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    const background = context.createLinearGradient(0, 0, 0, this.height);
    background.addColorStop(0, '#061b2c');
    background.addColorStop(1, '#082b3c');
    context.fillStyle = background;
    context.fillRect(0, 0, this.width, this.height);

    const rect = this.visibleWorldRect();
    if (rect.minX > rect.maxX || rect.minZ > rect.maxZ) return;
    const northwest = worldToMap(WORLD_BOUNDS.minX, WORLD_BOUNDS.minZ, this.view, this.width, this.height);
    const southeast = worldToMap(WORLD_BOUNDS.maxX, WORLD_BOUNDS.maxZ, this.view, this.width, this.height);
    if (this.ensureTerrain(rect)) {
      const terrainNorthwest = worldToMap(rect.minX, rect.minZ, this.view, this.width, this.height);
      const terrainSoutheast = worldToMap(rect.maxX, rect.maxZ, this.view, this.width, this.height);
      context.save();
      context.imageSmoothingEnabled = true;
      context.drawImage(
        this.terrainCanvas,
        terrainNorthwest.x,
        terrainNorthwest.y,
        terrainSoutheast.x - terrainNorthwest.x,
        terrainSoutheast.y - terrainNorthwest.y,
      );
      context.restore();
    } else {
      context.fillStyle = '#0b4960';
      context.fillRect(northwest.x, northwest.y, southeast.x - northwest.x, southeast.y - northwest.y);
    }
    this.drawGrid(context, rect);

    const islands = this.catalog.inRect(rect);
    this.visibleIslandCount = islands.length;
    if (!this.totalIslandCount) this.totalIslandCount = islands.length;
    this.drawIslands(context, islands, discoveredIds);
    const inhabited = this.inhabitedRegistry?.inRect(rect) ?? [];
    this.visibleInhabitedCount = inhabited.length;
    const fit = fitMapScale(this.width, this.height, this.padding);
    const showVillages = this.showingAllIslands || this.view.scale / fit >= 2;
    this.drawInhabitedIslands(context, inhabited, showVillages);

    context.strokeStyle = '#77e1dc';
    context.lineWidth = 1.5;
    context.strokeRect(northwest.x, northwest.y, southeast.x - northwest.x, southeast.y - northwest.y);
  }

  drawGrid(context, rect) {
    const stepX = niceStep(rect.maxX - rect.minX);
    const stepZ = niceStep(rect.maxZ - rect.minZ);
    context.font = '11px Tahoma, Arial, sans-serif';
    context.direction = 'ltr';
    const gridColor = 'rgba(184, 224, 230, 0.18)';
    const drawLabel = (text, x, y) => {
      context.strokeStyle = 'rgba(2, 18, 30, 0.92)';
      context.lineWidth = 3;
      context.strokeText(text, x, y);
      context.fillStyle = 'rgba(235, 250, 252, 0.96)';
      context.fillText(text, x, y);
      context.strokeStyle = gridColor;
      context.lineWidth = 1;
    };

    for (let x = Math.ceil(rect.minX / stepX) * stepX; x <= rect.maxX; x += stepX) {
      const point = worldToMap(x, rect.minZ, this.view, this.width, this.height);
      context.strokeStyle = gridColor;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(point.x, 0);
      context.lineTo(point.x, this.height);
      context.stroke();
      drawLabel(formatMapCoordinate(x, stepX), point.x + 5, 16);
    }
    for (let z = Math.ceil(rect.minZ / stepZ) * stepZ; z <= rect.maxZ; z += stepZ) {
      const point = worldToMap(rect.minX, z, this.view, this.width, this.height);
      context.strokeStyle = gridColor;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(0, point.y);
      context.lineTo(this.width, point.y);
      context.stroke();
      drawLabel(formatMapCoordinate(z, stepZ), 6, point.y - 5);
    }
  }

  drawIslands(context, islands, discoveredIds) {
    // Use a cartographic LOD instead of drawing a dense field at world scale:
    // giant islands first, then large/giant islands, then every descriptor.
    const fit = fitMapScale(this.width, this.height, this.padding);
    const zoomRatio = this.view.scale / fit;
    const showAll = islands.length <= 10000 || zoomRatio >= 8;
    this.showingAllIslands = showAll;
    if (showAll) {
      this.overviewCategory = null;
      this.drawDetailedIslands(context, islands);
    } else {
      this.overviewCategory = zoomRatio >= 2 ? 'large' : 'giant';
      const minimumRank = CATEGORY_RANK[this.overviewCategory];
      const overviewIslands = islands.filter((descriptor) => (
        CATEGORY_RANK[descriptor.category] >= minimumRank
      ));
      this.drawDetailedIslands(context, overviewIslands);
    }
    this.drawDiscoveredIslands(context, islands, discoveredIds);
  }

  drawDetailedIslands(context, islands) {
    context.save();
    context.strokeStyle = 'rgba(2, 18, 30, 0.9)';
    context.lineWidth = 1;
    const groups = new Map();
    for (const descriptor of islands) {
      const key = `${descriptor.kind}:${descriptor.category}`;
      if (!groups.has(key)) groups.set(key, { style: MAP_STYLES[key], items: [] });
      groups.get(key).items.push(descriptor);
    }

    for (const { style, items } of groups.values()) {
      if (!style) continue;
      context.fillStyle = style.color;
      for (const descriptor of items) {
        const point = worldToMap(descriptor.x, descriptor.z, this.view, this.width, this.height);
        if (point.x < -20 || point.x > this.width + 20 || point.y < -20 || point.y > this.height + 20) continue;
        const size = Math.max(style.minSize, Math.min(16, descriptor.radius * this.view.scale * 2));
        this.drawMarker(context, descriptor.kind, point.x, point.y, size);
      }
    }
    context.restore();
  }

  drawMarker(context, kind, x, y, size) {
    if (kind !== 'flying') {
      context.fillRect(x - size / 2, y - size / 2, size, size);
      context.strokeRect(x - size / 2, y - size / 2, size, size);
      return;
    }
    context.beginPath();
    context.moveTo(x, y - size);
    context.lineTo(x + size, y);
    context.lineTo(x, y + size);
    context.lineTo(x - size, y);
    context.closePath();
    context.fill();
    context.stroke();
  }

  drawInhabitedIslands(context, islands, showVillages) {
    if (!islands.length) {
      this.renderedInhabitedCount = 0;
      return;
    }
    // Cities stay visible at the overview; villages appear as the map becomes
    // legible. A screen-cell grid prevents the 10% roster from becoming noise.
    const grid = new Map();
    for (const descriptor of islands) {
      if (descriptor.settlementType !== 'city' && !showVillages) continue;
      const point = worldToMap(descriptor.x, descriptor.z, this.view, this.width, this.height);
      if (point.x < -12 || point.x > this.width + 12 || point.y < -12 || point.y > this.height + 12) continue;
      const key = `${Math.floor(point.x / 13)},${Math.floor(point.y / 13)}`;
      const priority = (descriptor.settlementType === 'city' ? 2 : 1) * 1000000 + descriptor.capacity;
      const previous = grid.get(key);
      if (!previous || priority > previous.priority) grid.set(key, { descriptor, point, priority });
    }
    const items = [...grid.values()];
    context.save();
    context.lineWidth = 1.2;
    for (const { descriptor, point } of items) {
      const city = descriptor.settlementType === 'city';
      const size = city ? 9 : 6;
      context.fillStyle = city ? '#ff7b9c' : '#ffe08a';
      context.strokeStyle = city ? '#fff4f7' : '#273b3c';
      if (city) {
        context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
        context.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
      } else {
        context.beginPath();
        context.arc(point.x, point.y, size / 2, 0, TWO_PI);
        context.fill();
        context.stroke();
      }
    }
    context.restore();
    this.renderedInhabitedCount = items.length;
  }

  drawDiscoveredIslands(context, islands, discoveredIds) {
    if (!discoveredIds?.size) return;
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.globalAlpha = 1;
    for (const descriptor of islands) {
      if (descriptor.kind !== 'flying' || !discoveredIds.has(descriptor.id)) continue;
      const point = worldToMap(descriptor.x, descriptor.z, this.view, this.width, this.height);
      if (point.x < -12 || point.x > this.width + 12 || point.y < -12 || point.y > this.height + 12) continue;
      const radius = Math.max(6, Math.min(12, descriptor.radius * this.view.scale * 2 + 4));
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, TWO_PI);
      context.stroke();
    }
  }

  drawPlayer(yaw) {
    const position = this.lastPlayerPosition;
    const point = worldToMap(position.x, position.z, this.view, this.width, this.height);
    if (point.x < 0 || point.x > this.width || point.y < 0 || point.y > this.height) return;
    const context = this.context;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    context.save();
    context.translate(point.x, point.y);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(forwardX * 20, forwardZ * 20);
    context.stroke();
    context.beginPath();
    context.arc(0, 0, 8, 0, TWO_PI);
    context.fillStyle = '#77e1dc';
    context.fill();
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.stroke();
    context.restore();
  }

  dispose() {
    this.close();
    this.canvas.removeEventListener('wheel', this.handlers.wheel);
    this.canvas.removeEventListener('pointerdown', this.handlers.pointerdown);
    this.canvas.removeEventListener('pointermove', this.handlers.pointermove);
    this.canvas.removeEventListener('pointerup', this.handlers.pointerup);
    this.canvas.removeEventListener('pointercancel', this.handlers.pointerup);
    this.canvas.removeEventListener('lostpointercapture', this.handlers.pointerup);
    this.baseCanvas.width = 0;
    this.baseCanvas.height = 0;
    if (this.terrainCanvas) {
      this.terrainCanvas.width = 0;
      this.terrainCanvas.height = 0;
    }
    this.globeRenderer?.dispose();
    this.globeRenderer = null;
    this.catalog = null;
    this.inhabitedRegistry = null;
  }
}
