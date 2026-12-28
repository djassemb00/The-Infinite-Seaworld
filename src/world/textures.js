import * as THREE from 'three';
import { hash32 } from './random.js';

export const DETAIL_ASSET_URLS = Object.freeze({
  terrain: '/textures/terrain-detail.png',
  terrainBump: '/textures/terrain-bump.png',
  surface: '/textures/surface-detail.png',
  surfaceBump: '/textures/surface-bump.png',
  vegetation: '/textures/vegetation-detail.png',
  vegetationBump: '/textures/vegetation-bump.png',
  rock: '/textures/rock-detail.png',
  reef: '/textures/reef-detail.png',
  buildingPlasterColor: '/textures/buildings/plaster_color.jpg',
  buildingPlasterNormal: '/textures/buildings/plaster_normal.jpg',
  buildingPlasterRough: '/textures/buildings/plaster_rough.jpg',
  buildingMasonryColor: '/textures/buildings/masonry_color.jpg',
  buildingMasonryNormal: '/textures/buildings/masonry_normal.jpg',
  buildingMasonryRough: '/textures/buildings/masonry_rough.jpg',
  buildingStoneColor: '/textures/buildings/stone_color.jpg',
  buildingStoneNormal: '/textures/buildings/stone_normal.jpg',
  buildingStoneRough: '/textures/buildings/stone_rough.jpg',
  buildingRoofTileColor: '/textures/buildings/roof_color.jpg',
  buildingRoofTileNormal: '/textures/buildings/roof_normal.jpg',
  buildingRoofTileRough: '/textures/buildings/roof_rough.jpg',
  buildingWoodColor: '/textures/buildings/wood_color.jpg',
  buildingWoodNormal: '/textures/buildings/wood_normal.jpg',
  buildingWoodRough: '/textures/buildings/wood_rough.jpg',
});

// These are neutral detail maps, not biome color maps. The terrain and asset
// vertex colors supply the palette; these textures add close-range grain,
// cracks, and small-scale relief without changing the world height function.
function smooth(value) {
  return value * value * (3 - 2 * value);
}

function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function hash2(x, y, seed) {
  let value = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

function wrap(value, period) {
  return ((value % period) + period) % period;
}

// Periodic value noise keeps the texture seamless when RepeatWrapping is used.
function periodicNoise(x, y, period, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const left = wrap(x0, period);
  const right = wrap(x0 + 1, period);
  const back = wrap(y0, period);
  const front = wrap(y0 + 1, period);
  const a = hash2(left, back, seed);
  const b = hash2(right, back, seed);
  const c = hash2(left, front, seed);
  const d = hash2(right, front, seed);
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

function fbm(u, v, period, seed, octaves) {
  let sum = 0;
  let amplitude = 0.5;
  let normalization = 0;
  let currentPeriod = period;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += periodicNoise(u * currentPeriod, v * currentPeriod, currentPeriod, seed + octave * 1013) * amplitude;
    normalization += amplitude;
    amplitude *= 0.5;
    currentPeriod *= 2;
  }
  return sum / normalization;
}

function sampleDetail(u, v, x, y, seed, kind) {
  const broad = fbm(u, v, 4, seed, 4);
  const middle = fbm(u, v, 16, seed + 7919, 3);
  const fine = fbm(u, v, 64, seed + 15413, 2);
  const grain = hash2(x, y, seed + 23117);
  let height = broad * 0.34 + middle * 0.26 + fine * 0.22 + grain * 0.18;
  height = clamp((height - 0.5) * 1.65 + 0.5);

  if (kind === 'rock') {
    // A few dark fissures make stone read as stone rather than flat polygons.
    const fissure = Math.abs(fbm(u, v, 8, seed + 31337, 3) - 0.5);
    height = clamp(height - Math.max(0, 0.12 - fissure) * 3.0);
  }
  return { height, broad, middle, fine, grain };
}

/** Soft radial falloff texture for glow sprites (lamp halos, sun glow). */
export function createRadialGlowTexture(size = 128) {
  const data = new Uint8Array(size * size * 4);
  const centre = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - centre, y - centre) / (size / 2);
      const t = Math.max(0, Math.min(1, 1 - d));
      const alpha = t * t * (3 - 2 * t);
      const index = (y * size + x) * 4;
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.name = 'radial-glow';
  texture.needsUpdate = true;
  return texture;
}

function makeTexture(data, size, name, { color = false } = {}) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = name;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  // Colour images are display-referred sRGB. Normal, roughness, and bump
  // images are data textures and must stay linear (NoColorSpace).
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function configureDetailTexture(texture, name) {
  texture.name = name;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function replaceMap(set, map, key = 'map', { color = false, clone = false } = {}) {
  const current = set[key];
  if (!map || map === current) return;
  const name = map.name || 'detail-image';
  // Most callers retain the original override object for backwards
  // compatibility. The game passes clone=true when two fields share loaded
  // images, so each field can dispose its own GPU texture safely.
  const replacement = clone ? map.clone() : map;
  current?.dispose();
  set[key] = configureDetailTexture(replacement, name);
  if (color) set[key].colorSpace = THREE.SRGBColorSpace;
  set[key].needsUpdate = true;
}

const TERRAIN_DETAIL_SEED = 0x51a7c3d9;

/**
 * Terrain needs a different balance from the generic asset maps: broad cloudy
 * noise is kept weak, while fine grains and a few wrapped pebbles carry the
 * close-up detail. The same bytes are used for the PNG assets and the fallback.
 */
export function createTerrainDetailData(size) {
  const count = size * size;
  const shade = new Float32Array(count);
  const bump = new Float32Array(count);
  const warm = new Float32Array(count);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const index = y * size + x;
      const broad = fbm(u, v, 4, TERRAIN_DETAIL_SEED, 4);
      const middle = fbm(u, v, 16, TERRAIN_DETAIL_SEED + 7919, 3);
      const fine = fbm(u, v, 96, TERRAIN_DETAIL_SEED + 15413, 3);
      const grain = hash2(x, y, TERRAIN_DETAIL_SEED + 23117);
      shade[index] = clamp(
        0.82
        + (broad - 0.5) * 0.06
        + (middle - 0.5) * 0.28
        + (fine - 0.5) * 0.22
        + (grain - 0.5) * 0.16,
      );
      // Keep the height field deliberately quiet; the color map carries most
      // of the visible detail and the bump only adds a gentle tactile relief.
      bump[index] = clamp(
        0.50
        + (broad - 0.5) * 0.06
        + (middle - 0.5) * 0.10
        + (fine - 0.5) * 0.06
        + (grain - 0.5) * 0.02,
      );
      warm[index] = (broad - 0.5) * 0.025 + (middle - 0.5) * 0.012;
    }
  }

  function drawPebble(cx, cy, radius, indexSeed, large) {
    const rotation = hash2(indexSeed, 17, TERRAIN_DETAIL_SEED + 41) * Math.PI * 2;
    const phase = hash2(indexSeed, 29, TERRAIN_DETAIL_SEED + 42) * Math.PI * 2;
    const tone = hash2(indexSeed, 43, TERRAIN_DETAIL_SEED + 43);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const reach = Math.ceil(radius * 1.35);
    for (let oy = -reach; oy <= reach; oy += 1) {
      for (let ox = -reach; ox <= reach; ox += 1) {
        // Wrapping both the pixel and its local offset makes pebbles crossing a
        // tile edge continue on the opposite edge without a visible seam.
        const x = ((Math.round(cx) + ox) % size + size) % size;
        const y = ((Math.round(cy) + oy) % size + size) % size;
        const rx = ox * cos - oy * sin;
        const ry = ox * sin + oy * cos;
        const angle = Math.atan2(ry, rx);
        const boundary = 1
          + 0.12 * Math.sin(angle * 3 + phase)
          + 0.06 * Math.sin(angle * 5 - phase);
        const q = Math.hypot(rx, ry) / (radius * boundary);
        if (q >= 1) continue;
        const alpha = clamp((1 - q) * 4);
        const dome = Math.sqrt(Math.max(0, 1 - q * q));
        const light = clamp(0.5 + (-ox - oy) / (radius * 2.5) + dome * 0.32);
        const pebbleShade = clamp(0.48 + tone * 0.20 + light * 0.20 - q * 0.05);
        const index = y * size + x;
        shade[index] = lerp(shade[index], pebbleShade, alpha * (large ? 0.85 : 0.70));
        bump[index] = clamp(bump[index] + dome * alpha * (large ? 0.10 : 0.06));
        warm[index] += (tone - 0.5) * 0.025 * alpha;
      }
    }
  }

  function scatter(cells, probability, minRadius, maxRadius, salt) {
    for (let gy = 0; gy < cells; gy += 1) {
      for (let gx = 0; gx < cells; gx += 1) {
        const id = gy * cells + gx;
        if (hash2(gx, gy, TERRAIN_DETAIL_SEED + salt) > probability) continue;
        const cx = (gx + 0.15 + hash2(gx, gy, TERRAIN_DETAIL_SEED + salt + 1) * 0.70) / cells * size;
        const cy = (gy + 0.15 + hash2(gx, gy, TERRAIN_DETAIL_SEED + salt + 2) * 0.70) / cells * size;
        const radius = size * lerp(
          minRadius,
          maxRadius,
          hash2(gx, gy, TERRAIN_DETAIL_SEED + salt + 3),
        );
        drawPebble(cx, cy, radius, id + salt * 100000, maxRadius > 0.006);
      }
    }
  }

  scatter(20, 0.35, 0.0018, 0.0045, 101);
  scatter(8, 0.30, 0.006, 0.012, 202);

  const colorData = new Uint8Array(count * 4);
  const bumpData = new Uint8Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    const offset = index * 4;
    const value = clamp(shade[index]);
    const warmth = warm[index];
    colorData[offset] = Math.round(clamp(value + warmth) * 255);
    colorData[offset + 1] = Math.round(clamp(value) * 255);
    colorData[offset + 2] = Math.round(clamp(value - warmth * 0.7) * 255);
    colorData[offset + 3] = 255;
    const height = Math.round(clamp(bump[index]) * 255);
    bumpData[offset] = height;
    bumpData[offset + 1] = height;
    bumpData[offset + 2] = height;
    bumpData[offset + 3] = 255;
  }
  return { colorData, bumpData };
}

/**
 * High-frequency surface detail for the two most visible ground biomes.
 * These are neutral maps: terrain vertex colors still provide sand/grass color.
 * The same generator is used for the browser fallback and the local PNG assets.
 */
export function createSurfaceDetailData(kind, size) {
  if (!['sand', 'grass'].includes(kind)) throw new RangeError(`Unknown surface texture: ${kind}`);
  if (!Number.isInteger(size) || size < 16) throw new RangeError('Texture size must be at least 16');
  const count = size * size;
  const shade = new Float32Array(count);
  const bump = new Float32Array(count);
  const warm = new Float32Array(count);
  const seed = kind === 'sand' ? 0x73a11c09 : 0x39b77d21;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const index = y * size + x;
      const broad = fbm(u, v, 4, seed, 3);
      const middle = fbm(u, v, 16, seed + 7919, 2);
      const fine = fbm(u, v, 96, seed + 15413, 2);
      const grain = hash2(x, y, seed + 23117);
      if (kind === 'sand') {
        // Integer frequencies keep the ripples seamless at the tile boundary.
        const ripple = Math.sin((v * 24 + (broad - 0.5) * 2.2) * Math.PI * 2);
        const fineRipple = Math.sin((v * 48 + (middle - 0.5) * 1.4) * Math.PI * 2);
        shade[index] = clamp(
          0.88 + (broad - 0.5) * 0.05 + (middle - 0.5) * 0.10
          + (fine - 0.5) * 0.12 + (grain - 0.5) * 0.18
          + ripple * 0.11 + fineRipple * 0.05,
        );
        bump[index] = clamp(
          0.48 + (broad - 0.5) * 0.04 + (middle - 0.5) * 0.08
          + (fine - 0.5) * 0.08 + (grain - 0.5) * 0.05
          + ripple * 0.20 + fineRipple * 0.08,
        );
        warm[index] = (broad - 0.5) * 0.025 + (middle - 0.5) * 0.012;
      } else {
        shade[index] = clamp(
          0.86 + (broad - 0.5) * 0.03 + (middle - 0.5) * 0.05
          + (fine - 0.5) * 0.08 + (grain - 0.5) * 0.10,
        );
        bump[index] = clamp(
          0.48 + (broad - 0.5) * 0.03 + (middle - 0.5) * 0.05
          + (fine - 0.5) * 0.05 + (grain - 0.5) * 0.04,
        );
        warm[index] = (middle - 0.5) * 0.018;
      }
    }
  }

  const plot = (x, y, shadeValue, bumpValue, alpha, warmth = 0) => {
    const wrappedX = ((Math.round(x) % size) + size) % size;
    const wrappedY = ((Math.round(y) % size) + size) % size;
    const index = wrappedY * size + wrappedX;
    shade[index] = lerp(shade[index], clamp(shadeValue), alpha);
    bump[index] = clamp(bump[index] + bumpValue * alpha);
    warm[index] += warmth * alpha;
  };

  if (kind === 'sand') {
    // Small wrapped pebbles add a readable scale cue without looking like dots
    // repeated on a regular grid.
    const pebbles = Math.floor(size * size / 5000);
    for (let index = 0; index < pebbles; index += 1) {
      const cx = hash2(index, 11, seed + 41) * size;
      const cy = hash2(index, 29, seed + 42) * size;
      const radius = size * (0.0015 + hash2(index, 43, seed + 43) * 0.0035);
      const tone = hash2(index, 59, seed + 44);
      const reach = Math.ceil(radius * 1.4);
      for (let oy = -reach; oy <= reach; oy += 1) {
        for (let ox = -reach; ox <= reach; ox += 1) {
          const q = Math.hypot(ox, oy) / radius;
          if (q >= 1) continue;
          const alpha = clamp((1 - q) * 3.5) * 0.88;
          const dome = Math.sqrt(Math.max(0, 1 - q * q));
          plot(cx + ox, cy + oy, 0.34 + tone * 0.25 + dome * 0.16, dome * 0.18, alpha, (tone - 0.5) * 0.025);
        }
      }
    }
  } else {
    // Curved, tapered blades replace the old triangular noise pattern. A dark
    // edge and lighter centre give each blade a readable highlight at close
    // range while the terrain vertex colour still supplies the green palette.
    const blades = Math.floor(size * 2.4);
    for (let index = 0; index < blades; index += 1) {
      const cx = hash2(index, 71, seed + 51) * size;
      const cy = hash2(index, 73, seed + 52) * size;
      const length = size * (0.012 + hash2(index, 79, seed + 53) * 0.026);
      const angle = (hash2(index, 83, seed + 54) - 0.5) * 1.0;
      const phase = hash2(index, 89, seed + 55) * Math.PI * 2;
      const tone = hash2(index, 97, seed + 56);
      const width = 1 + Math.floor(hash2(index, 101, seed + 57) * 2);
      for (let step = 0; step < length; step += 1) {
        const t = step / length;
        const x = cx + Math.sin(angle) * step
          + Math.sin(t * Math.PI * 1.5 + phase) * size * 0.002;
        const y = cy - Math.cos(angle) * step;
        const localWidth = Math.max(0, Math.round(width * (1 - t * 0.78)));
        for (let offset = -localWidth; offset <= localWidth; offset += 1) {
          const edge = localWidth === 0 ? 0 : Math.abs(offset) / (localWidth + 1);
          const alpha = (0.52 + (1 - t) * 0.38) * (1 - edge * 0.42);
          const bladeShade = 0.24 + tone * 0.28 + (1 - edge) * 0.22 + (1 - t) * 0.10;
          const bladeBump = 0.20 + (1 - edge) * 0.16 + tone * 0.08;
          plot(x + offset, y, bladeShade, bladeBump, alpha, (tone - 0.5) * 0.012);
        }
      }
    }
  }

  const colorData = new Uint8Array(count * 4);
  const bumpData = new Uint8Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    const offset = index * 4;
    const value = clamp(shade[index]);
    const warmth = warm[index];
    colorData[offset] = Math.round(clamp(value + warmth) * 255);
    colorData[offset + 1] = Math.round(clamp(value) * 255);
    colorData[offset + 2] = Math.round(clamp(value - warmth * 0.7) * 255);
    colorData[offset + 3] = 255;
    const height = Math.round(clamp(bump[index]) * 255);
    bumpData[offset] = height;
    bumpData[offset + 1] = height;
    bumpData[offset + 2] = height;
    bumpData[offset + 3] = 255;
  }
  return { colorData, bumpData };
}

const BUILDING_TEXTURE_KINDS = new Set([
  'plaster', 'masonry', 'stone', 'roof', 'roofTile', 'dome', 'wood', 'glass',
]);

/**
 * Neutral, seamless surface maps for the settlement. The material color still
 * supplies each building's palette; these maps add masonry joints, plaster
 * cracks, roof wear, wood grain, and glass streaks without external assets.
 */
function createBuildingSurfaceData(kind, size) {
  const count = size * size;
  const colorData = new Uint8Array(count * 4);
  const bumpData = new Uint8Array(count * 4);
  const seed = hash32('seaworld-building-v1', kind) || 1;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const index = y * size + x;
      const broad = fbm(u, v, 4, seed, 3);
      const middle = fbm(u, v, 16, seed + 7919, 2);
      const fine = fbm(u, v, 64, seed + 15413, 2);
      const grain = hash2(x, y, seed + 23117);
      let shade = 0.90
        + (broad - 0.5) * 0.10
        + (middle - 0.5) * 0.08
        + (fine - 0.5) * 0.05
        + (grain - 0.5) * 0.04;
      let height = 0.50
        + (broad - 0.5) * 0.12
        + (middle - 0.5) * 0.10
        + (fine - 0.5) * 0.08
        + (grain - 0.5) * 0.04;
      let warm = (broad - 0.5) * 0.025;

      if (kind === 'roof' || kind === 'roofTile' || kind === 'dome') {
        // Rounded, staggered tile courses read as clay on island roofs and
        // ceramic on domes. Integer frequencies keep the repeat seamless.
        const rows = kind === 'roof' || kind === 'roofTile' ? 8 : 6;
        const columns = kind === 'roof' || kind === 'roofTile' ? 6 : 8;
        const row = Math.floor(v * rows);
        const tileX = u * columns + (row % 2) * 0.5;
        const tileY = v * rows;
        const fx = ((tileX % 1) + 1) % 1;
        const fy = ((tileY % 1) + 1) % 1;
        const seam = fx < 0.055 || fx > 0.945 || fy < 0.07 || fy > 0.93;
        const curve = Math.sin(fx * Math.PI);
        const tileTone = hash2(Math.floor(tileX), row, seed + 31337);
        shade += (curve - 0.5) * 0.13 + (tileTone - 0.5) * 0.10;
        height += curve * 0.16 + (tileTone - 0.5) * 0.05;
        if (seam) {
          shade -= 0.18;
          height -= 0.20;
        }
      } else if (kind === 'masonry') {
        // Integer rows/columns and alternating offsets keep the tile seamless.
        const rows = 6;
        const columns = 4;
        const row = Math.floor(v * rows);
        const blockX = u * columns + (row % 2) * 0.5;
        const blockY = v * rows;
        const fx = ((blockX % 1) + 1) % 1;
        const fy = ((blockY % 1) + 1) % 1;
        const mortar = fx < 0.065 || fx > 0.935 || fy < 0.09 || fy > 0.91;
        const blockTone = hash2(Math.floor(blockX), row, seed + 31337);
        if (mortar) {
          shade -= 0.20;
          height -= 0.22;
        } else {
          shade += (blockTone - 0.5) * 0.16;
          height += (blockTone - 0.5) * 0.08;
        }
      } else if (kind === 'wood') {
        const plankPosition = u * 6;
        const fx = ((plankPosition % 1) + 1) % 1;
        const plank = Math.floor(plankPosition);
        const seam = fx < 0.035 || fx > 0.965;
        const grainWave = Math.sin((u * 18 + broad * 2 + plank * 0.37) * Math.PI * 2);
        shade += grainWave * 0.07 + (hash2(plank, 17, seed) - 0.5) * 0.08;
        height += grainWave * 0.05;
        if (seam) {
          shade -= 0.22;
          height -= 0.25;
        }
        warm += 0.025;
      } else if (kind === 'glass') {
        const streak = Math.sin((u * 3 + v * 7 + broad * 2) * Math.PI * 2);
        shade += streak * 0.055;
        height += streak * 0.015;
        warm -= 0.025;
      } else {
        const fissure = Math.abs(fbm(u, v, 8, seed + 31337, 3) - 0.5);
        const crackWidth = kind === 'stone' ? 0.055 : 0.025;
        const crack = Math.max(0, crackWidth - fissure);
        shade -= crack * (kind === 'stone' ? 3 : 1.5);
        height -= crack * (kind === 'stone' ? 4 : 2);
      }

      const offset = index * 4;
      colorData[offset] = Math.round(clamp(shade + warm) * 255);
      colorData[offset + 1] = Math.round(clamp(shade) * 255);
      colorData[offset + 2] = Math.round(clamp(shade - warm) * 255);
      colorData[offset + 3] = 255;
      const bump = Math.round(clamp(height) * 255);
      bumpData[offset] = bump;
      bumpData[offset + 1] = bump;
      bumpData[offset + 2] = bump;
      bumpData[offset + 3] = 255;
    }
  }
  return { colorData, bumpData };
}

export function createTextureSet(kind, size = 256) {
  if (!Number.isInteger(size) || size < 16) {
    throw new RangeError('Texture size must be an integer of at least 16');
  }
  if (kind === 'vegetation') {
    const data = createSurfaceDetailData('grass', size);
    return {
      map: makeTexture(data.colorData, size, 'vegetation-detail-color', { color: true }),
      bumpMap: makeTexture(data.bumpData, size, 'vegetation-detail-bump'),
    };
  }
  if (BUILDING_TEXTURE_KINDS.has(kind)) {
    const data = createBuildingSurfaceData(kind, size);
    return {
      map: makeTexture(data.colorData, size, `${kind}-detail-color`, { color: true }),
      bumpMap: makeTexture(data.bumpData, size, `${kind}-detail-bump`),
    };
  }
  const seed = hash32('seaworld-detail-v1', kind) || 1;
  const colorData = new Uint8Array(size * size * 4);
  const bumpData = new Uint8Array(size * size * 4);
  const contrast = kind === 'rock' ? 0.62 : kind === 'terrain' ? 0.52 : 0.5;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const sample = sampleDetail(x / size, y / size, x, y, seed, kind);
      const speckle = sample.grain > 0.965 ? -0.22 : sample.grain < 0.025 ? 0.16 : 0;
      const shade = clamp(1 - contrast + sample.height * contrast + (sample.grain - 0.5) * 0.22 + speckle);
      const warm = (sample.broad - 0.5) * (kind === 'reef' ? 0.16 : kind === 'vegetation' ? 0.1 : 0.07);
      const offset = index * 4;
      colorData[offset] = Math.round(clamp(shade + warm) * 255);
      colorData[offset + 1] = Math.round(clamp(shade) * 255);
      colorData[offset + 2] = Math.round(clamp(shade - warm) * 255);
      colorData[offset + 3] = 255;
      const bump = Math.round(sample.height * 255);
      bumpData[offset] = bump;
      bumpData[offset + 1] = bump;
      bumpData[offset + 2] = bump;
      bumpData[offset + 3] = 255;
    }
  }

  return {
    map: makeTexture(colorData, size, `${kind}-detail-color`, { color: true }),
    bumpMap: makeTexture(bumpData, size, `${kind}-detail-bump`),
  };
}

/** Shared, lightweight texture sets used by every building surface. */
export function createBuildingTextureLibrary(
  size = 128,
  overrides = {},
  { cloneOverrides = false } = {},
) {
  overrides ??= {};
  const kinds = ['plaster', 'masonry', 'stone', 'roof', 'dome', 'wood', 'glass'];
  // Keep the original seven-key library unless a roof-tile image was actually
  // supplied. Other colour maps replace only their corresponding procedural
  // surface, so a missing image never removes the fallback API.
  if (overrides.buildingRoofTileColor || overrides.buildingRoofTileNormal || overrides.buildingRoofTileRough) {
    kinds.push('roofTile');
  }
  const library = {};
  for (const kind of kinds) {
    const set = createTextureSet(kind, size);
    // Ceramic domes and the generic flat roof keep their procedural palette.
    // roofTile is opt-in so a missing photograph never removes the clay fallback.
    const prefix = kind === 'roof' || kind === 'dome'
      ? null
      : `building${kind[0].toUpperCase()}${kind.slice(1)}`;
    if (prefix) {
      // Colour, normal and roughness images are independent overrides. This
      // lets a partial or failed image load retain the other PBR channels.
      replaceMap(set, overrides[`${prefix}Color`], 'map', { color: true, clone: cloneOverrides });
      replaceMap(set, overrides[`${prefix}Normal`], 'normalMap', { clone: cloneOverrides });
      replaceMap(set, overrides[`${prefix}Rough`], 'roughnessMap', { clone: cloneOverrides });
    }
    library[kind] = set;
  }
  return library;
}

export function disposeBuildingTextureLibrary(library) {
  if (!library) return;
  // Roof and stone can share loaded textures; dispose each GPU texture once.
  const textures = new Set(Object.values(library).flatMap((set) => Object.values(set)));
  for (const texture of textures) texture?.dispose?.();
}

/** Pack sand, grass, and generic detail into R, G, and B channels. */
export function packSurfaceDetailData(generic, sand, grass, genericSize, surfaceSize) {
  const count = surfaceSize * surfaceSize;
  const colorData = new Uint8Array(count * 4);
  const bumpData = new Uint8Array(count * 4);
  for (let y = 0; y < surfaceSize; y += 1) {
    for (let x = 0; x < surfaceSize; x += 1) {
      const index = y * surfaceSize + x;
      const offset = index * 4;
      const surfaceIndex = offset;
      const genericX = Math.min(genericSize - 1, Math.floor(x * genericSize / surfaceSize));
      const genericY = Math.min(genericSize - 1, Math.floor(y * genericSize / surfaceSize));
      const genericOffset = (genericY * genericSize + genericX) * 4;
      colorData[offset] = sand.colorData[surfaceIndex];
      colorData[offset + 1] = grass.colorData[surfaceIndex + 1];
      colorData[offset + 2] = generic.colorData[genericOffset + 2];
      colorData[offset + 3] = 255;
      bumpData[offset] = sand.bumpData[surfaceIndex];
      bumpData[offset + 1] = grass.bumpData[surfaceIndex];
      bumpData[offset + 2] = generic.bumpData[genericOffset + 2];
      bumpData[offset + 3] = 255;
    }
  }
  return { colorData, bumpData };
}

export function createTerrainTextures(overrides = {}) {
  overrides ??= {};
  const data = createTerrainDetailData(1024);
  const surfaceSize = 512;
  const sand = createSurfaceDetailData('sand', surfaceSize);
  const grass = createSurfaceDetailData('grass', surfaceSize);
  const surface = packSurfaceDetailData(data, sand, grass, 1024, surfaceSize);
  const textures = {
    map: makeTexture(data.colorData, 1024, 'terrain-detail-color', { color: true }),
    bumpMap: makeTexture(data.bumpData, 1024, 'terrain-detail-bump'),
    // R/G/B contain sand, grass, and generic detail respectively. Sampling
    // one texture is much cheaper than blending three full-color maps.
    surfaceMap: makeTexture(surface.colorData, surfaceSize, 'terrain-surface-detail', { color: true }),
    surfaceBumpMap: makeTexture(surface.bumpData, surfaceSize, 'terrain-surface-bump'),
  };
  replaceMap(textures, overrides.map, 'map', { color: true });
  replaceMap(textures, overrides.bumpMap, 'bumpMap');
  replaceMap(textures, overrides.surfaceMap ?? overrides.surface, 'surfaceMap', { color: true });
  replaceMap(textures, overrides.surfaceBumpMap ?? overrides.surfaceBump, 'surfaceBumpMap');
  return textures;
}

export function createEnvironmentTextures(overrides = {}) {
  overrides ??= {};
  const textures = {
    vegetation: createTextureSet('vegetation', 512),
    rock: createTextureSet('rock', 512),
    reef: createTextureSet('reef', 512),
  };
  // Primitive asset UVs are local to each part; repeat them for close-up detail.
  for (const [kind, set] of Object.entries(textures)) {
    replaceMap(set, overrides[kind], 'map', { color: true });
    replaceMap(set, overrides[`${kind}Bump`], 'bumpMap');
    for (const texture of Object.values(set)) texture.repeat.set(2, 2);
  }
  return textures;
}

/** Load local detail images in the browser; Node and failed loads use procedural maps. */
export async function loadDetailTextures() {
  if (typeof document === 'undefined') return {};
  const loader = new THREE.TextureLoader();
  const entries = await Promise.all(Object.entries(DETAIL_ASSET_URLS).map(([kind, url]) => (
    new Promise((resolve) => {
      try {
        loader.load(
          url,
          (texture) => {
            const configured = configureDetailTexture(texture, `${kind}-detail-image`);
            const isColour = kind.endsWith('Color')
              || ['terrain', 'surface', 'vegetation', 'rock', 'reef'].includes(kind);
            if (isColour) configured.colorSpace = THREE.SRGBColorSpace;
            resolve([kind, configured]);
          },
          undefined,
          () => resolve([kind, null]),
        );
      } catch {
        resolve([kind, null]);
      }
    })
  )));
  return Object.fromEntries(entries.filter(([, texture]) => texture));
}

export function disposeTextureSet(set) {
  if (!set) return;
  for (const texture of new Set(Object.values(set))) texture?.dispose?.();
}

export function disposeEnvironmentTextures(textures) {
  if (!textures) return;
  for (const set of Object.values(textures)) disposeTextureSet(set);
}
