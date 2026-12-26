import { WORLD_BOUNDS, WORLD_SIDE_METERS } from './terrain.js';
import { generateTerrainRaster } from './MapTerrain.js';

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
const LIGHT = Object.freeze({ x: -0.42, y: 0.55, z: 0.72 });
const LIGHT_LENGTH = Math.hypot(LIGHT.x, LIGHT.y, LIGHT.z);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(value) {
  if (!Number.isFinite(value)) return 0;
  return ((value + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
}

/** Convert the finite game world to an orthographic globe coordinate system. */
export function worldToGlobeVector(x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, y: 0, z: 1 };
  const longitude = (x / WORLD_SIDE_METERS) * TWO_PI;
  const latitude = -(z / WORLD_SIDE_METERS) * Math.PI;
  const cosLatitude = Math.cos(latitude);
  return {
    x: cosLatitude * Math.sin(longitude),
    y: Math.sin(latitude),
    z: cosLatitude * Math.cos(longitude),
  };
}

/** Rotate a globe vector around Y (yaw), then X (pitch). */
export function rotateGlobeVector(vector, { yaw = 0, pitch = 0 } = {}) {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const x = cosYaw * vector.x + sinYaw * vector.z;
  const z = -sinYaw * vector.x + cosYaw * vector.z;
  return {
    x,
    y: cosPitch * vector.y - sinPitch * z,
    z: sinPitch * vector.y + cosPitch * z,
  };
}

/** Inverse of rotateGlobeVector, used for inverse orthographic texture mapping. */
export function unrotateGlobeVector(vector, { yaw = 0, pitch = 0 } = {}) {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const y = cosPitch * vector.y + sinPitch * vector.z;
  const z = -sinPitch * vector.y + cosPitch * vector.z;
  return {
    x: cosYaw * vector.x - sinYaw * z,
    y,
    z: sinYaw * vector.x + cosYaw * z,
  };
}

/** Find the rotation that brings a world point to the center of the globe. */
export function rotationToCenter(vector) {
  return {
    yaw: Math.atan2(-vector.x, vector.z),
    pitch: Math.atan2(vector.y, Math.hypot(vector.x, vector.z)),
  };
}

export function normalizeGlobeRotation(rotation = {}) {
  return {
    yaw: normalizeAngle(rotation?.yaw),
    pitch: clamp(
      Number.isFinite(rotation?.pitch) ? rotation.pitch : 0,
      -Math.PI / 2,
      Math.PI / 2,
    ),
  };
}

export function globeDisplayRadius(width, height, zoom = 1) {
  const base = Math.max(40, Math.min(width, height) * 0.42);
  const maximum = Math.max(1, Math.min(width, height) * 0.48);
  return Math.min(maximum, base * clamp(Number.isFinite(zoom) ? zoom : 1, 0.75, 1.25));
}

export function projectGlobeVector(vector, rotation, radius, centerX, centerY) {
  const rotated = rotateGlobeVector(vector, rotation);
  return {
    x: centerX + rotated.x * radius,
    y: centerY - rotated.y * radius,
    z: rotated.z,
    visible: rotated.z > 0,
  };
}

/** Sample an equirectangular raster with wrapping longitude and clamped poles. */
function sampleRaster(raster, u, v, target) {
  const size = raster.width;
  const wrappedU = ((u % 1) + 1) % 1;
  const clampedV = clamp(v, 0, 1);
  const x = wrappedU * size - 0.5;
  const y = clamp(clampedV * size - 0.5, 0, size - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const wrapX = (value) => ((value % size) + size) % size;
  const x1 = wrapX(x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const left = wrapX(x0);
  const i00 = (y0 * size + left) * 4;
  const i10 = (y0 * size + x1) * 4;
  const i01 = (y1 * size + left) * 4;
  const i11 = (y1 * size + x1) * 4;
  const data = raster.data;
  for (let channel = 0; channel < 3; channel += 1) {
    const top = data[i00 + channel] + (data[i10 + channel] - data[i00 + channel]) * tx;
    const bottom = data[i01 + channel] + (data[i11 + channel] - data[i01 + channel]) * tx;
    target[channel] = top + (bottom - top) * ty;
  }
}

// The source world is a finite square, so its left and right edges are not
// naturally periodic. Blend only the globe texture's seam band; gameplay and
// the flat map keep their original deterministic terrain samples.
function makeGlobeRasterSeamless(raster) {
  const size = raster.width;
  const data = raster.data;
  const band = Math.max(2, Math.min(Math.floor(size / 4), Math.round(size * 0.08)));
  for (let y = 0; y < size; y += 1) {
    const left = (y * size) * 4;
    const right = (y * size + size - 1) * 4;
    const average = [0, 1, 2].map((channel) => (data[left + channel] + data[right + channel]) / 2);
    for (let offset = 0; offset < band; offset += 1) {
      const t = band === 1 ? 1 : offset / (band - 1);
      const weight = t * t * (3 - 2 * t);
      for (const index of [(y * size + offset) * 4, (y * size + size - 1 - offset) * 4]) {
        for (let channel = 0; channel < 3; channel += 1) {
          data[index + channel] = data[index + channel] * weight + average[channel] * (1 - weight);
        }
      }
    }
  }
  return raster;
}

function drawMarker(context, kind, x, y, size) {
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

function drawSettlementMarker(context, type, x, y, size) {
  const city = type === 'city';
  context.fillStyle = city ? '#ff7b9c' : '#ffe08a';
  context.strokeStyle = city ? '#fff4f7' : '#273b3c';
  context.lineWidth = 1.2;
  if (city) {
    context.fillRect(x - size / 2, y - size / 2, size, size);
    context.strokeRect(x - size / 2, y - size / 2, size, size);
  } else {
    context.beginPath();
    context.arc(x, y, size / 2, 0, TWO_PI);
    context.fill();
    context.stroke();
  }
}

/**
 * Display-only orthographic globe. It reuses IslandCatalog descriptors and the
 * generated MapTerrain raster; it never creates island meshes or streams them.
 * The static globe is cached, while the player marker is drawn every frame.
 */
export class WorldGlobe {
  constructor(documentRef, catalog, {
    terrainResolution = 256,
    screenResolution = 384,
    terrainSampler = null,
    inhabitedRegistry = null,
  } = {}) {
    if (!documentRef?.createElement) throw new TypeError('WorldGlobe needs a document');
    if (!catalog?.inRect) throw new TypeError('WorldGlobe needs an IslandCatalog');
    this.documentRef = documentRef;
    this.catalog = catalog;
    this.inhabitedRegistry = inhabitedRegistry;
    this.terrainResolution = terrainResolution;
    this.screenResolution = clamp(Math.round(screenResolution) || 384, 192, 512);
    this.terrainSampler = terrainSampler;
    this.canvas = documentRef.createElement('canvas');
    this.context = this.canvas.getContext('2d');
    this.baseCanvas = documentRef.createElement('canvas');
    this.baseContext = this.baseCanvas.getContext('2d');
    if (!this.context || !this.baseContext) throw new Error('WorldGlobe needs 2D canvases');
    this.raster = null;
    this.terrainReady = false;
    this.terrainFailed = false;
    this.imageKey = null;
    this.baseKey = null;
    this.baseDiscoveredIds = null;
    this.baseDiscoveredCount = -1;
    this.descriptors = null;
    this.baseX = null;
    this.baseY = null;
    this.baseZ = null;
    this.visibleIslandCount = 0;
    this.renderedIslandCount = 0;
    this.visibleInhabitedCount = 0;
    this.renderedInhabitedCount = 0;
    this.totalIslandCount = 0;
    this.showingAllIslands = false;
    this.overviewCategory = 'giant';
  }

  ensureTerrain() {
    if (this.terrainReady) return true;
    if (this.terrainFailed || this.catalog?.worldSeed == null) return false;
    try {
      const options = { resolution: this.terrainResolution };
      if (this.terrainSampler) options.sampler = this.terrainSampler;
      const raster = generateTerrainRaster({ ...WORLD_BOUNDS }, this.catalog.worldSeed, options);
      if (!raster.width || !raster.height) {
        this.terrainFailed = true;
        return false;
      }
      this.raster = makeGlobeRasterSeamless(raster);
      this.terrainReady = true;
      return true;
    } catch {
      this.terrainFailed = true;
      return false;
    }
  }

  ensurePoints() {
    if (this.descriptors) return;
    const descriptors = this.catalog.inRect(WORLD_BOUNDS) || [];
    const count = descriptors.length;
    this.baseX = new Float64Array(count);
    this.baseY = new Float64Array(count);
    this.baseZ = new Float64Array(count);
    for (let index = 0; index < count; index += 1) {
      const descriptor = descriptors[index];
      const longitude = (descriptor.x / WORLD_SIDE_METERS) * TWO_PI;
      const latitude = -(descriptor.z / WORLD_SIDE_METERS) * Math.PI;
      const cosLatitude = Math.cos(latitude);
      this.baseX[index] = cosLatitude * Math.sin(longitude);
      this.baseY[index] = Math.sin(latitude);
      this.baseZ[index] = cosLatitude * Math.cos(longitude);
    }
    this.descriptors = descriptors;
    this.totalIslandCount = count;
  }

  resolutionFor(width, height, dpr) {
    const desired = Math.round(Math.min(width, height) * dpr);
    return clamp(Math.max(192, Math.min(this.screenResolution, desired)), 192, this.screenResolution);
  }

  renderImage(rotation, resolution) {
    const terrainReady = this.ensureTerrain();
    if (this.canvas.width !== resolution || this.canvas.height !== resolution) {
      this.canvas.width = resolution;
      this.canvas.height = resolution;
    }
    const image = this.context.createImageData(resolution, resolution);
    const data = image.data;
    const raster = terrainReady ? this.raster : null;
    const color = [0, 0, 0];
    const cosYaw = Math.cos(rotation.yaw);
    const sinYaw = Math.sin(rotation.yaw);
    const cosPitch = Math.cos(rotation.pitch);
    const sinPitch = Math.sin(rotation.pitch);
    const lightX = LIGHT.x / LIGHT_LENGTH;
    const lightY = LIGHT.y / LIGHT_LENGTH;
    const lightZ = LIGHT.z / LIGHT_LENGTH;

    for (let py = 0; py < resolution; py += 1) {
      const ny = 1 - ((py + 0.5) / resolution) * 2;
      for (let px = 0; px < resolution; px += 1) {
        const nx = ((px + 0.5) / resolution) * 2 - 1;
        const distanceSquared = nx * nx + ny * ny;
        const offset = (py * resolution + px) * 4;
        if (distanceSquared > 1) continue;
        const nz = Math.sqrt(Math.max(0, 1 - distanceSquared));
        let red = 12;
        let green = 70;
        let blue = 92;
        if (raster) {
          // Inverse rotate the visible sphere normal before sampling the map.
          const y1 = cosPitch * ny + sinPitch * nz;
          const z1 = -sinPitch * ny + cosPitch * nz;
          const baseX = cosYaw * nx - sinYaw * z1;
          const baseY = y1;
          const baseZ = sinYaw * nx + cosYaw * z1;
          const latitude = Math.asin(clamp(baseY, -1, 1));
          const longitude = Math.atan2(baseX, baseZ);
          sampleRaster(
            raster,
            (longitude + Math.PI) / TWO_PI,
            0.5 - latitude / Math.PI,
            color,
          );
          red = color[0];
          green = color[1];
          blue = color[2];
        }
        const diffuse = Math.max(0, nx * lightX + ny * lightY + nz * lightZ);
        const light = 0.54 + diffuse * 0.46;
        const rim = Math.pow(1 - nz, 2) * 0.22;
        const edge = clamp((1 - Math.sqrt(distanceSquared)) * resolution * 0.8, 0, 1);
        data[offset] = clamp(red * light * (1 - rim) + 65 * rim, 0, 255);
        data[offset + 1] = clamp(green * light * (1 - rim) + 145 * rim, 0, 255);
        data[offset + 2] = clamp(blue * light * (1 - rim) + 170 * rim, 0, 255);
        data[offset + 3] = Math.round(edge * 255);
      }
    }
    this.context.putImageData(image, 0, 0);
  }

  drawAtmosphere(context, centerX, centerY, radius) {
    context.save();
    context.strokeStyle = 'rgba(80, 180, 205, 0.12)';
    context.lineWidth = 12;
    context.beginPath();
    context.arc(centerX, centerY, radius + 5, 0, TWO_PI);
    context.stroke();
    context.restore();
  }

  drawGraticule(context, rotation, centerX, centerY, radius) {
    context.save();
    context.strokeStyle = 'rgba(196, 232, 235, 0.14)';
    context.lineWidth = 0.7;
    const drawLine = (points) => {
      context.beginPath();
      let drawing = false;
      for (const point of points) {
        const rotated = rotateGlobeVector(point, rotation);
        if (rotated.z <= 0) {
          drawing = false;
          continue;
        }
        const x = centerX + rotated.x * radius;
        const y = centerY - rotated.y * radius;
        if (drawing) context.lineTo(x, y);
        else {
          context.moveTo(x, y);
          drawing = true;
        }
      }
      context.stroke();
    };
    for (const latitude of [-60, -30, 0, 30, 60]) {
      const lat = latitude * Math.PI / 180;
      const points = [];
      for (let step = 0; step <= 96; step += 1) {
        const lon = -Math.PI + (step / 96) * TWO_PI;
        points.push({
          x: Math.cos(lat) * Math.sin(lon),
          y: Math.sin(lat),
          z: Math.cos(lat) * Math.cos(lon),
        });
      }
      drawLine(points);
    }
    for (const longitude of [-120, -60, 0, 60, 120]) {
      const lon = longitude * Math.PI / 180;
      const points = [];
      for (let step = 0; step <= 64; step += 1) {
        const lat = -Math.PI / 2 + (step / 64) * Math.PI;
        points.push({
          x: Math.cos(lat) * Math.sin(lon),
          y: Math.sin(lat),
          z: Math.cos(lat) * Math.cos(lon),
        });
      }
      drawLine(points);
    }
    context.restore();
  }

  drawMarkers(context, rotation, centerX, centerY, radius, discoveredIds, detail) {
    this.ensurePoints();
    const minimumRank = detail === 'giant' ? 3 : detail === 'large' ? 2 : 0;
    const useDensityGrid = detail === 'all';
    const grid = useDensityGrid ? new Map() : null;
    const candidates = [];
    const cosYaw = Math.cos(rotation.yaw);
    const sinYaw = Math.sin(rotation.yaw);
    const cosPitch = Math.cos(rotation.pitch);
    const sinPitch = Math.sin(rotation.pitch);
    let visible = 0;

    for (let index = 0; index < this.descriptors.length; index += 1) {
      const descriptor = this.descriptors[index];
      const baseX = this.baseX[index];
      const baseY = this.baseY[index];
      const baseZ = this.baseZ[index];
      const x = cosYaw * baseX + sinYaw * baseZ;
      const z1 = -sinYaw * baseX + cosYaw * baseZ;
      const y = cosPitch * baseY - sinPitch * z1;
      const z = sinPitch * baseY + cosPitch * z1;
      if (z <= 0) continue;
      visible += 1;
      const rank = CATEGORY_RANK[descriptor.category] ?? 0;
      if (rank < minimumRank) continue;
      const screenX = centerX + x * radius;
      const screenY = centerY - y * radius;
      const discovered = Boolean(discoveredIds?.has(descriptor.id));
      const candidate = { descriptor, x: screenX, y: screenY, z, rank, discovered };
      if (!grid) {
        candidates.push(candidate);
        continue;
      }
      // At the all-category setting, retain one readable marker per screen
      // cell instead of painting tens of thousands of overlapping squares.
      const key = `${Math.floor(screenX / 14)},${Math.floor(screenY / 14)}`;
      const previous = grid.get(key);
      const priority = rank * 1000000 + (discovered ? 1000 : 0) + z;
      if (!previous || priority > previous.priority) grid.set(key, { ...candidate, priority });
    }

    const items = grid ? [...grid.values()] : candidates;
    context.save();
    context.lineWidth = 1;
    for (const item of items) {
      const style = MAP_STYLES[`${item.descriptor.kind}:${item.descriptor.category}`];
      if (!style) continue;
      const size = Math.max(style.minSize, Math.min(14, item.descriptor.radius / WORLD_SIDE_METERS * radius * 8));
      context.fillStyle = style.color;
      context.strokeStyle = 'rgba(2, 18, 30, 0.9)';
      drawMarker(context, item.descriptor.kind, item.x, item.y, size);
      if (item.discovered) {
        context.strokeStyle = '#ffffff';
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(item.x, item.y, Math.max(6, size + 3), 0, TWO_PI);
        context.stroke();
        context.lineWidth = 1;
      }
    }
    context.restore();
    this.visibleIslandCount = visible;
    this.renderedIslandCount = items.length;
    this.showingAllIslands = detail === 'all';
    this.overviewCategory = detail === 'giant' ? 'giant' : detail === 'large' ? 'large' : null;
  }

  drawInhabitedMarkers(context, rotation, centerX, centerY, radius, detail) {
    if (!this.inhabitedRegistry?.descriptors?.length) {
      this.visibleInhabitedCount = 0;
      this.renderedInhabitedCount = 0;
      return;
    }
    const showVillages = detail === 'all';
    const grid = new Map();
    let visible = 0;
    for (const descriptor of this.inhabitedRegistry.descriptors) {
      const point = projectGlobeVector(
        worldToGlobeVector(descriptor.x, descriptor.z),
        rotation,
        radius,
        centerX,
        centerY,
      );
      if (!point.visible) continue;
      visible += 1;
      if (descriptor.settlementType !== 'city' && !showVillages) continue;
      const key = `${Math.floor(point.x / 13)},${Math.floor(point.y / 13)}`;
      const priority = (descriptor.settlementType === 'city' ? 2 : 1) * 1000000 + descriptor.capacity + point.z;
      const previous = grid.get(key);
      if (!previous || priority > previous.priority) grid.set(key, { descriptor, point, priority });
    }
    const items = [...grid.values()]
      .sort((first, second) => second.priority - first.priority)
      .slice(0, 2500);
    context.save();
    for (const { descriptor, point } of items) {
      drawSettlementMarker(context, descriptor.settlementType, point.x, point.y, descriptor.settlementType === 'city' ? 9 : 6);
    }
    context.restore();
    this.visibleInhabitedCount = visible;
    this.renderedInhabitedCount = items.length;
  }

  drawPlayer(context, rotation, centerX, centerY, radius, position, playerYaw) {
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return;
    const vector = worldToGlobeVector(position.x, position.z);
    const point = projectGlobeVector(vector, rotation, radius, centerX, centerY);
    if (!point.visible) return;
    const distance = WORLD_SIDE_METERS * 0.008;
    const ahead = worldToGlobeVector(
      position.x - Math.sin(playerYaw) * distance,
      position.z - Math.cos(playerYaw) * distance,
    );
    const aheadPoint = projectGlobeVector(ahead, rotation, radius, centerX, centerY);
    context.save();
    if (aheadPoint.visible) {
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(point.x, point.y);
      context.lineTo(aheadPoint.x, aheadPoint.y);
      context.stroke();
    }
    context.beginPath();
    context.arc(point.x, point.y, 8, 0, TWO_PI);
    context.fillStyle = '#77e1dc';
    context.fill();
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.stroke();
    context.restore();
  }

  drawStatic(context, {
    width, height, dpr, rotation, zoom, discoveredIds, detail,
  }) {
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (this.baseCanvas.width !== pixelWidth || this.baseCanvas.height !== pixelHeight) {
      this.baseCanvas.width = pixelWidth;
      this.baseCanvas.height = pixelHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#061b2c';
    context.fillRect(0, 0, width, height);
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = globeDisplayRadius(width, height, zoom);
    this.drawAtmosphere(context, centerX, centerY, radius);
    const resolution = this.resolutionFor(width, height, dpr);
    this.ensureTerrain();
    const imageKey = [
      this.catalog.worldSeed,
      rotation.yaw,
      rotation.pitch,
      resolution,
      this.terrainReady,
    ].join('|');
    if (imageKey !== this.imageKey) {
      this.renderImage(rotation, resolution);
      this.imageKey = imageKey;
    }
    context.save();
    context.imageSmoothingEnabled = true;
    context.drawImage(
      this.canvas,
      centerX - radius,
      centerY - radius,
      radius * 2,
      radius * 2,
    );
    context.restore();
    this.drawGraticule(context, rotation, centerX, centerY, radius);
    this.drawMarkers(context, rotation, centerX, centerY, radius, discoveredIds, detail);
    this.drawInhabitedMarkers(context, rotation, centerX, centerY, radius, detail);
    context.save();
    context.strokeStyle = 'rgba(119, 225, 220, 0.72)';
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(centerX, centerY, radius, 0, TWO_PI);
    context.stroke();
    context.restore();
  }

  render(context, {
    width = 800,
    height = 600,
    dpr = 1,
    rotation: requestedRotation = { yaw: 0, pitch: 0 },
    zoom = 1,
    discoveredIds = null,
    playerPosition = null,
    playerYaw = 0,
    detail = 'giant',
  } = {}) {
    const rotation = normalizeGlobeRotation(requestedRotation);
    const safeZoom = clamp(Number.isFinite(zoom) ? zoom : 1, 0.75, 3);
    const safeDetail = ['giant', 'large', 'all'].includes(detail) ? detail : 'giant';
    const baseKey = [
      this.catalog.worldSeed,
      width,
      height,
      dpr,
      rotation.yaw,
      rotation.pitch,
      safeZoom,
      safeDetail,
    ].join('|');
    const discoveryChanged = discoveredIds !== this.baseDiscoveredIds
      || (discoveredIds?.size ?? 0) !== this.baseDiscoveredCount;
    if (baseKey !== this.baseKey || discoveryChanged) {
      this.drawStatic(this.baseContext, {
        width,
        height,
        dpr,
        rotation,
        zoom: safeZoom,
        discoveredIds,
        detail: safeDetail,
      });
      this.baseKey = baseKey;
      this.baseDiscoveredIds = discoveredIds;
      this.baseDiscoveredCount = discoveredIds?.size ?? 0;
    }

    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.baseCanvas, 0, 0);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawPlayer(
      context,
      rotation,
      width / 2,
      height / 2,
      globeDisplayRadius(width, height, safeZoom),
      playerPosition,
      playerYaw,
    );
    return {
      visibleIslandCount: this.visibleIslandCount,
      renderedIslandCount: this.renderedIslandCount,
      visibleInhabitedCount: this.visibleInhabitedCount,
      renderedInhabitedCount: this.renderedInhabitedCount,
      totalIslandCount: this.totalIslandCount,
      showingAllIslands: this.showingAllIslands,
      overviewCategory: this.overviewCategory,
      terrainReady: this.terrainReady,
    };
  }

  dispose() {
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.baseCanvas.width = 0;
    this.baseCanvas.height = 0;
    this.raster = null;
    this.descriptors = null;
    this.baseX = null;
    this.baseY = null;
    this.baseZ = null;
    this.catalog = null;
    this.inhabitedRegistry = null;
  }
}
