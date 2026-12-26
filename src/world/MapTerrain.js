import { WORLD_SIDE_METERS, sampleHeight } from './terrain.js';
import { fbm2D, noiseSeed, smoothstepRange } from './noise.js';
import { hashUnit } from './random.js';

const DEFAULT_RESOLUTION = 128;
const MAX_RESOLUTION = 256;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function mix(first, second, amount) {
  const t = clamp(amount, 0, 1);
  return [
    first[0] + (second[0] - first[0]) * t,
    first[1] + (second[1] - first[1]) * t,
    first[2] + (second[2] - first[2]) * t,
  ];
}

function colorForHeight(height, coast) {
  let color;
  if (height < 0) {
    // Logarithmic depth keeps both shallow shelves and abyssal trenches visible.
    const depth = clamp(Math.log10(1 - height) / 5, 0, 1);
    color = mix([24, 112, 132], [4, 48, 72], Math.pow(depth, 0.72));
  } else if (height < 2.2) {
    color = [190, 177, 125];
  } else {
    const elevation = clamp(Math.log10(1 + height) / 5.3, 0, 1);
    if (elevation < 0.45) {
      color = mix([83, 123, 67], [43, 91, 54], elevation / 0.45);
    } else if (elevation < 0.88) {
      color = mix([43, 91, 54], [116, 112, 99], (elevation - 0.45) / 0.43);
    } else {
      color = mix([116, 112, 99], [229, 235, 222], (elevation - 0.88) / 0.12);
    }
  }
  if (coast) color = mix(color, [180, 174, 130], 0.28);
  return color;
}

function stylizedHeight(worldX, worldZ, seed) {
  const noise = noiseSeed(seed);
  const continentalScale = WORLD_SIDE_METERS / 4.5;
  const detailScale = WORLD_SIDE_METERS / 32;
  const ridgeScale = WORLD_SIDE_METERS / 14;
  const continental = fbm2D(worldX / continentalScale, worldZ / continentalScale, noise + 8101, 4);
  const detail = fbm2D(worldX / detailScale, worldZ / detailScale, noise + 8203, 3);
  const ridge = fbm2D(worldX / ridgeScale, worldZ / ridgeScale, noise + 8309, 2);
  return (continental - 0.52) * 2400
    + (detail - 0.5) * 350
    + Math.max(0, ridge - 0.55) * 1800;
}

/**
 * Generate a deterministic, map-only terrain raster. The sampler is the same
 * world-space height function used by the game; no island descriptors or meshes
 * are created here. At whole-world scales a seeded continental field prevents
 * high-frequency terrain aliasing; local views cross-fade to the real sampler.
 * This is a visual simulation, not satellite imagery or a gameplay terrain change.
 * The returned pixels are DOM-independent for Node tests and browser canvases.
 */
export function generateTerrainRaster(rect, worldSeed, {
  resolution = DEFAULT_RESOLUTION,
  sampler = sampleHeight,
} = {}) {
  if (!rect || ![rect.minX, rect.maxX, rect.minZ, rect.maxZ].every(Number.isFinite)) {
    return { width: 0, height: 0, data: new Uint8ClampedArray(0) };
  }
  const minX = Math.min(rect.minX, rect.maxX);
  const maxX = Math.max(rect.minX, rect.maxX);
  const minZ = Math.min(rect.minZ, rect.maxZ);
  const maxZ = Math.max(rect.minZ, rect.maxZ);
  if (minX === maxX || minZ === maxZ) {
    return { width: 0, height: 0, data: new Uint8ClampedArray(0) };
  }
  const size = clamp(Math.round(Number.isFinite(resolution) ? resolution : DEFAULT_RESOLUTION), 8, MAX_RESOLUTION);
  const stride = size + 1;
  const heights = new Float64Array(stride * stride);
  const seed = String(worldSeed ?? 'SEA-2026');
  const visibleSpan = Math.max(maxX - minX, maxZ - minZ);
  // The game's terrain has metre-scale detail. At whole-world scale that detail
  // aliases into noise, so use a clearly labelled visual continental field and
  // cross-fade to the real height sampler as the viewport becomes local.
  const detailWeight = 1 - smoothstepRange(
    WORLD_SIDE_METERS * 0.002,
    WORLD_SIDE_METERS * 0.02,
    visibleSpan,
  );

  for (let y = 0; y <= size; y += 1) {
    const z = minZ + (y / size) * (maxZ - minZ);
    for (let x = 0; x <= size; x += 1) {
      const wx = minX + (x / size) * (maxX - minX);
      const sampled = detailWeight > 0 ? sampler(wx, z, seed) : 0;
      const finiteSample = Number.isFinite(sampled) ? sampled : 0;
      const visualHeight = detailWeight < 1 ? stylizedHeight(wx, z, seed) : 0;
      heights[y * stride + x] = detailWeight === 1
        ? finiteSample
        : visualHeight * (1 - detailWeight) + finiteSample * detailWeight;
    }
  }

  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * stride + x;
      const height = heights[index];
      const left = heights[y * stride + Math.max(0, x - 1)];
      const right = heights[y * stride + Math.min(size, x + 1)];
      const up = heights[Math.max(0, y - 1) * stride + x];
      const down = heights[Math.min(size, y + 1) * stride + x];
      const coast = (height >= 0 && (left < 0 || right < 0 || up < 0 || down < 0))
        || (height < 0 && (left >= 0 || right >= 0 || up >= 0 || down >= 0));
      const dx = (right - left) / 2;
      const dz = (down - up) / 2;
      const gradient = Math.hypot(dx, dz);
      const directionalLight = gradient > 0 ? (dx - dz) / gradient : 0;
      const shade = height >= 0
        ? clamp(0.92 + directionalLight * 0.16, 0.72, 1.12)
        : 1;
      const grain = hashUnit(seed, 'map-terrain-grain', x, y) - 0.5;
      const grainStrength = detailWeight > 0.5 ? 0.035 : 0.06;
      const color = colorForHeight(height, coast);
      const light = height >= 0
        ? shade * (0.985 + grain * grainStrength)
        : 0.99 + grain * 0.025;
      const offset = (y * size + x) * 4;
      data[offset] = clamp(color[0] * light, 0, 255);
      data[offset + 1] = clamp(color[1] * light, 0, 255);
      data[offset + 2] = clamp(color[2] * light, 0, 255);
      data[offset + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}
