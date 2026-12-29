import * as THREE from 'three';
import { fbm2D, valueNoise2D, noiseSeed, smoothstepRange } from './noise.js';
import { hash32 } from './random.js';
import { createTerrainTextures, disposeTextureSet } from './textures.js';

export const CHUNK_SIZE = 128;
export const CHUNK_SEGMENTS = 48;
// World-space UVs keep the detail texture continuous across chunk boundaries.
const TERRAIN_TEXTURE_WORLD_SIZE = 8;
export const WATER_LEVEL = 0;
export const MAX_DEPTH_METERS = 100_000;
export const MAX_ELEVATION_METERS = 200_000;
export const MIN_TERRAIN_HEIGHT = -MAX_DEPTH_METERS;
export const MAX_TERRAIN_HEIGHT = MAX_ELEVATION_METERS;

// The playable world is a finite square centred on the spawn. Its area is ten
// times the reference Earth surface area; streaming still loads only nearby
// chunks, so this large logical area does not require allocating the whole map.
export const EARTH_SURFACE_AREA_KM2 = 510_072_000;
export const WORLD_AREA_SCALE = 10;
export const WORLD_AREA_KM2 = EARTH_SURFACE_AREA_KM2 * WORLD_AREA_SCALE;
export const WORLD_AREA_M2 = WORLD_AREA_KM2 * 1_000_000;
export const WORLD_SIDE_METERS = Math.sqrt(WORLD_AREA_M2);
export const WORLD_BOUNDS = Object.freeze({
  minX: -WORLD_SIDE_METERS / 2,
  maxX: WORLD_SIDE_METERS / 2,
  minZ: -WORLD_SIDE_METERS / 2,
  maxZ: WORLD_SIDE_METERS / 2,
});
export const WORLD_LAYERS = Object.freeze({
  UNDERWATER: 'underwater',
  SURFACE: 'surface',
  SKY: 'sky',
});

export function chunkKey(chunkX, chunkZ) {
  return `${chunkX},${chunkZ}`;
}

export function worldToChunk(position) {
  return {
    x: Math.floor(position.x / CHUNK_SIZE),
    z: Math.floor(position.z / CHUNK_SIZE),
  };
}

export function isInsideWorld(x, z, margin = 0) {
  const inset = Number.isFinite(margin) ? Math.max(0, margin) : 0;
  return Number.isFinite(x) && Number.isFinite(z)
    && x >= WORLD_BOUNDS.minX + inset && x <= WORLD_BOUNDS.maxX - inset
    && z >= WORLD_BOUNDS.minZ + inset && z <= WORLD_BOUNDS.maxZ - inset;
}

export function clampToWorld(x, z) {
  const finiteX = Number.isFinite(x) ? x : 0;
  const finiteZ = Number.isFinite(z) ? z : 0;
  return {
    x: Math.min(WORLD_BOUNDS.maxX, Math.max(WORLD_BOUNDS.minX, finiteX)),
    z: Math.min(WORLD_BOUNDS.maxZ, Math.max(WORLD_BOUNDS.minZ, finiteZ)),
  };
}

export function chunkIntersectsWorld(chunkX, chunkZ) {
  const minX = chunkX * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE;
  const minZ = chunkZ * CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE;
  return maxX >= WORLD_BOUNDS.minX && minX <= WORLD_BOUNDS.maxX
    && maxZ >= WORLD_BOUNDS.minZ && minZ <= WORLD_BOUNDS.maxZ;
}

export function getChunkSeed(worldSeed, chunkX, chunkZ, layer = WORLD_LAYERS.SURFACE) {
  return hash32(worldSeed, 'chunk-v1', chunkX, chunkZ, layer);
}

// The original noise field supplies the authored spawn island and the ordinary
// habitable band. Vertical expansion is deliberately continuous: there are no
// hard raw-height clamps and therefore no flat shelves at either world limit.
const RAW_NOISE_FLOOR = -29;
const RAW_DEEP_OCEAN = -17;
const RAW_MOUNTAIN_BASE = 15;
// These are reference points for the soft vertical mapping, not clamps. Beyond
// them the rational continuation approaches the limits asymptotically.
const RAW_DEEP_REFERENCE = -32;
const RAW_PEAK_REFERENCE = 29;
const VERTICAL_SOFTENING = 0.97;
// Keep the derivative finite at the reference points while avoiding a steep
// transition through the middle of the extreme-height bands.
const VERTICAL_CURVE = 0.55;

// Extreme relief uses a signed, broad field centred on sea level. The finer
// octaves are intentionally weak: they add readable variation without turning
// small raw-height changes into kilometre-high cliffs.
const BROAD_NOISE_SCALE = 7000;
const BROAD_HEIGHT_AMPLITUDE = 45;
const BROAD_OCTAVE_WEIGHTS = Object.freeze([0.7, 0.2, 0.1]);
const BROAD_DETAIL_SCALE = 240;
const BROAD_RIDGE_SCALE = 528;
const BROAD_DETAIL_AMPLITUDE = 14;
const BROAD_RIDGE_AMPLITUDE = 8.4;
const BROAD_DETAIL_INNER = 10;
const BROAD_DETAIL_OUTER = 15;
const SPAWN_RAW_INNER_RADIUS = 500;
const SPAWN_RAW_OUTER_RADIUS = 2000;
const SPAWN_VERTICAL_INNER_RADIUS = 2000;
const SPAWN_VERTICAL_OUTER_RADIUS = 20000;
const extremeFeaturesCache = new Map();

/**
 * A C1-continuous, monotone fraction for the deep and high bands. The first
 * segment has zero slope at the habitable-band boundary and a gentle slope at
 * the reference point. The second segment approaches one without clamping, so
 * extreme terrain keeps changing instead of becoming a plateau at -100 km or
 * +200 km.
 */
function softVerticalFraction(value) {
  const t = Math.max(0, value);
  if (t <= 1) {
    const squared = t * t;
    return VERTICAL_SOFTENING * squared
      / (VERTICAL_CURVE + (1 - VERTICAL_CURVE) * squared);
  }
  const continuationSlope = 2 * VERTICAL_SOFTENING * VERTICAL_CURVE
    / (1 - VERTICAL_SOFTENING);
  return 1 - (1 - VERTICAL_SOFTENING)
    / (1 + continuationSlope * (t - 1));
}

/** Expand only the deep and high bands, leaving the ordinary band untouched. */
export function mapHeightToWorld(baseHeight) {
  if (!Number.isFinite(baseHeight)) return MIN_TERRAIN_HEIGHT;
  if (baseHeight < RAW_DEEP_OCEAN) {
    const t = (RAW_DEEP_OCEAN - baseHeight) / (RAW_DEEP_OCEAN - RAW_DEEP_REFERENCE);
    const depth = MAX_DEPTH_METERS - Math.abs(RAW_DEEP_OCEAN);
    return RAW_DEEP_OCEAN - depth * softVerticalFraction(t);
  }
  if (baseHeight > RAW_MOUNTAIN_BASE) {
    const t = (baseHeight - RAW_MOUNTAIN_BASE) / (RAW_PEAK_REFERENCE - RAW_MOUNTAIN_BASE);
    return RAW_MOUNTAIN_BASE
      + (MAX_ELEVATION_METERS - RAW_MOUNTAIN_BASE) * softVerticalFraction(t);
  }
  return baseHeight;
}

/**
 * Height is sampled in world space, never chunk-local space. Adjacent chunks
 * therefore agree on their shared vertices and the ocean remains continuous.
 */
export function sampleRawHeight(worldX, worldZ, worldSeed) {
  const seed = noiseSeed(worldSeed);
  const continental = fbm2D(worldX / 620, worldZ / 620, seed, 4);
  const islandMask = smoothstepRange(0.49, 0.68, continental);
  const detail = fbm2D(worldX / 82, worldZ / 82, seed + 771, 3);
  const ridge = fbm2D(worldX / 185, worldZ / 185, seed + 1919, 2);

  // A small authored spawn island makes the first playable frame immediately
  // understandable; the surrounding terrain remains procedural inside the finite world bounds.
  const spawnDistance = Math.hypot(worldX, worldZ);
  const spawnIsland = Math.max(0, 1 - spawnDistance / 225);
  const spawnLift = spawnIsland * spawnIsland * (3 - 2 * spawnIsland) * 42 * (1 - islandMask);

  const baseHeight =
    -29 +
    islandMask * 55 +
    (detail - 0.5) * 13 * islandMask +
    (ridge - 0.5) * 8 * islandMask +
    spawnLift;
  const deepDetail = ((detail - 0.5) * 8 + (ridge - 0.5) * 5)
    * (1 - smoothstepRange(RAW_NOISE_FLOOR, RAW_DEEP_OCEAN, baseHeight));

  return baseHeight + deepDetail;
}

/** Broad, deterministic relief used outside the authored spawn neighbourhood. */
function sampleBroadRawHeight(worldX, worldZ, worldSeed) {
  const seed = noiseSeed(worldSeed);
  let field = 0;
  for (let octave = 0; octave < BROAD_OCTAVE_WEIGHTS.length; octave += 1) {
    const frequency = Math.pow(2.03, octave);
    const scale = BROAD_NOISE_SCALE / frequency;
    field += valueNoise2D(
      worldX / scale,
      worldZ / scale,
      seed + octave * 1013,
    ) * BROAD_OCTAVE_WEIGHTS[octave];
  }

  // Unlike the authored island field, this field is signed around sea level.
  // That gives land, ocean, peaks, and abysses a continuous transition instead
  // of stretching one non-normalised continental mask into two flat extremes.
  const base = (field * 2 - 1) * BROAD_HEIGHT_AMPLITUDE;
  const detail = fbm2D(
    worldX / BROAD_DETAIL_SCALE,
    worldZ / BROAD_DETAIL_SCALE,
    seed + 771,
    3,
  );
  const ridge = fbm2D(
    worldX / BROAD_RIDGE_SCALE,
    worldZ / BROAD_RIDGE_SCALE,
    seed + 1919,
    2,
  );
  // Lowlands need their own readable relief. Fade this detail out before the
  // vertical expansion starts so it cannot become a cliff at either limit.
  const ordinaryMask = 1 - smoothstepRange(
    BROAD_DETAIL_INNER,
    BROAD_DETAIL_OUTER,
    Math.abs(base),
  );
  return base + (
    (detail - 0.5) * BROAD_DETAIL_AMPLITUDE
    + (ridge - 0.5) * BROAD_RIDGE_AMPLITUDE
  ) * ordinaryMask;
}

/**
 * A deterministic, winding trench field. The noise valley is warped instead of
 * using straight lines, so the seabed reads as a natural canyon system rather
 * than a repeated grid. It is only applied below sea level and outside the
 * authored spawn neighbourhood.
 */
export function sampleTrenchMask(worldX, worldZ, worldSeed) {
  const seed = noiseSeed(worldSeed);
  const warp = valueNoise2D(worldX / 3900, worldZ / 3900, seed + 6101) - 0.5;
  const ridge = valueNoise2D(
    (worldX + warp * 1300) / 1700,
    (worldZ - warp * 900) / 1700,
    seed + 6203,
  );
  const region = valueNoise2D(worldX / 5200, worldZ / 5200, seed + 6301);
  const line = 1 - smoothstepRange(0.012, 0.055, Math.abs(ridge - 0.5));
  return line * smoothstepRange(0.36, 0.64, region);
}

/**
 * Add underwater canyon relief without changing the land or the spawn island.
 * The relief is deliberately modest near the coast and expands with the same
 * vertical mapping used by the rest of the world.
 */
export function sampleUnderwaterRelief(
  worldX,
  worldZ,
  worldSeed,
  rawHeight,
  verticalWeight = 0,
) {
  if (!Number.isFinite(rawHeight) || rawHeight >= -3) return 0;
  const distance = Math.hypot(worldX, worldZ);
  const seaMask = smoothstepRange(3, 12, -rawHeight);
  const spawnMask = smoothstepRange(180, 620, distance);
  if (seaMask <= 0 || spawnMask <= 0) return 0;

  const trench = sampleTrenchMask(worldX, worldZ, worldSeed);
  const detail = valueNoise2D(worldX / 105, worldZ / 105, noiseSeed(worldSeed) + 6407) - 0.5;
  const canyonDepth = 65 + verticalWeight * 25;
  const rockyDetail = detail * (5 + verticalWeight * 5);
  return seaMask * spawnMask * (rockyDetail - trench * canyonDepth);
}

/**
 * Sample the ordinary island near the origin and broad relief elsewhere. The
 * two transitions have separate, non-overlapping ranges: raw terrain is blended
 * first, then underwater canyons and vertical expansion are introduced
 * gradually. This preserves the spawn and avoids vertical cliffs at its edge.
 */
export function sampleHeight(worldX, worldZ, worldSeed) {
  const distance = Math.hypot(worldX, worldZ);
  let rawHeight;
  if (distance <= SPAWN_RAW_INNER_RADIUS) {
    rawHeight = sampleRawHeight(worldX, worldZ, worldSeed);
  } else if (distance < SPAWN_RAW_OUTER_RADIUS) {
    const ordinaryWeight = 1 - smoothstepRange(
      SPAWN_RAW_INNER_RADIUS,
      SPAWN_RAW_OUTER_RADIUS,
      distance,
    );
    rawHeight = THREE.MathUtils.lerp(
      sampleBroadRawHeight(worldX, worldZ, worldSeed),
      sampleRawHeight(worldX, worldZ, worldSeed),
      ordinaryWeight,
    );
  } else {
    rawHeight = sampleBroadRawHeight(worldX, worldZ, worldSeed);
  }

  const verticalWeight = smoothstepRange(
    SPAWN_VERTICAL_INNER_RADIUS,
    SPAWN_VERTICAL_OUTER_RADIUS,
    distance,
  );
  rawHeight += sampleUnderwaterRelief(
    worldX,
    worldZ,
    worldSeed,
    rawHeight,
    verticalWeight,
  );
  if (verticalWeight <= 0) return rawHeight;
  return THREE.MathUtils.lerp(rawHeight, mapHeightToWorld(rawHeight), verticalWeight);
}

/** A separate visual biome label for the underwater environment layer. */
export function underwaterBiomeFor(height, slope = 0, moisture = 0.5, trench = 0) {
  if (height >= WATER_LEVEL) return null;
  const depth = -height;
  if (depth < 4) return 'sandy';
  if (trench > 0.2 && depth > 12) return 'trench';
  if (depth < 20) {
    if (slope > 0.32) return 'rocky';
    return moisture > 0.5 ? 'kelp' : 'reef';
  }
  if (depth < 80) return slope > 0.24 ? 'rocky' : 'deep';
  return 'abyss';
}

/**
 * Return deterministic coarse extrema for diagnostics and gameplay tests.
 * This is intentionally not used by sampleHeight, so layout generation cannot
 * recurse or make terrain depend on a previously selected landmark.
 */
export function getExtremeFeatures(worldSeed) {
  const key = String(worldSeed);
  if (extremeFeaturesCache.has(key)) return extremeFeaturesCache.get(key);
  let abyss = null;
  let peak = null;
  for (let x = -30000; x <= 30000; x += 1000) {
    for (let z = -30000; z <= 30000; z += 1000) {
      const height = sampleHeight(x, z, key);
      if (!abyss || height < abyss.height) abyss = { x, z, height };
      if (!peak || height > peak.height) peak = { x, z, height };
    }
  }
  const features = [
    { kind: 'abyss', ...abyss, radius: 5000 },
    { kind: 'peak', ...peak, radius: 5000 },
  ];
  extremeFeaturesCache.set(key, features);
  return features;
}

function moistureAt(worldX, worldZ, worldSeed) {
  return fbm2D(worldX / 240, worldZ / 240, noiseSeed(worldSeed) + 4201, 2);
}

function biomeFor(height, moisture) {
  if (height < -17) return 'abyss';
  if (height < WATER_LEVEL) return 'ocean';
  if (height < 2.2) return 'shore';
  if (height >= 15) return 'mountain';
  if (moisture > 0.62) return 'forest';
  if (moisture < 0.35) return 'dryland';
  return 'grassland';
}

/**
 * Terrain sampling for gameplay and tools. Slope is a world-space gradient;
 * biome and moisture remain deterministic across chunk boundaries.
 */
export function sampleTerrain(worldX, worldZ, worldSeed, epsilon = 2) {
  const step = Number.isFinite(epsilon) && epsilon > 0 ? epsilon : 2;
  const height = sampleHeight(worldX, worldZ, worldSeed);
  const gradientX = (
    sampleHeight(worldX + step, worldZ, worldSeed)
    - sampleHeight(worldX - step, worldZ, worldSeed)
  ) / (2 * step);
  const gradientZ = (
    sampleHeight(worldX, worldZ + step, worldSeed)
    - sampleHeight(worldX, worldZ - step, worldSeed)
  ) / (2 * step);
  const moisture = moistureAt(worldX, worldZ, worldSeed);
  const slope = Math.max(Math.abs(gradientX), Math.abs(gradientZ));
  const normalLength = Math.hypot(gradientX, 1, gradientZ);
  const depth = Math.max(0, WATER_LEVEL - height);
  const trench = height < -3 ? sampleTrenchMask(worldX, worldZ, worldSeed) : 0;
  return {
    height,
    slope,
    gradient: { x: gradientX, z: gradientZ },
    normal: {
      x: -gradientX / normalLength,
      y: 1 / normalLength,
      z: -gradientZ / normalLength,
    },
    moisture,
    biome: biomeFor(height, moisture),
    underwaterBiome: underwaterBiomeFor(height, slope, moisture, trench),
    depth,
    isUnderwater: height < WATER_LEVEL,
    isLand: height >= WATER_LEVEL,
    isCoast: height >= WATER_LEVEL && height < 2.2,
  };
}

const TERRAIN_PALETTE = {
  abyss: new THREE.Color().setHSL(0.58, 0.55, 0.10),
  oceanDeep: new THREE.Color().setHSL(0.56, 0.55, 0.16),
  oceanShallow: new THREE.Color().setHSL(0.50, 0.45, 0.34),
  reef: new THREE.Color().setHSL(0.47, 0.52, 0.29),
  kelp: new THREE.Color().setHSL(0.36, 0.46, 0.20),
  underwaterRock: new THREE.Color().setHSL(0.56, 0.24, 0.20),
  deep: new THREE.Color().setHSL(0.58, 0.52, 0.12),
  sand: new THREE.Color().setHSL(0.12, 0.48, 0.62),
  wetSand: new THREE.Color().setHSL(0.10, 0.45, 0.32),
  grass: new THREE.Color().setHSL(0.27, 0.43, 0.34),
  forest: new THREE.Color().setHSL(0.30, 0.45, 0.25),
  dryland: new THREE.Color().setHSL(0.12, 0.45, 0.48),
  rock: new THREE.Color().setHSL(0.09, 0.16, 0.34),
  snow: new THREE.Color().setHSL(0.58, 0.12, 0.88),
};

function applyCurvatureShade(target, curvature) {
  const shade = 1 - THREE.MathUtils.clamp(curvature * 0.5, -0.22, 0.22);
  target.multiplyScalar(shade);
  target.r = THREE.MathUtils.clamp(target.r, 0, 1);
  target.g = THREE.MathUtils.clamp(target.g, 0, 1);
  target.b = THREE.MathUtils.clamp(target.b, 0, 1);
  return target;
}

function colorForHeight(height, target = new THREE.Color(), moisture = 0.5, slope = 0, curvature = 0) {
  if (height < WATER_LEVEL) {
    const depth = Math.max(0, WATER_LEVEL - height);
    const underwaterBiome = underwaterBiomeFor(height, slope, moisture);
    if (underwaterBiome === 'sandy') {
      // Keep the shallow sand visible through the transparent water, including
      // the damp contact band developed for the shoreline.
      target.copy(TERRAIN_PALETTE.oceanShallow).lerp(
        TERRAIN_PALETTE.oceanDeep,
        smoothstepRange(0, 18, depth),
      );
      const sandyBottom = 1 - smoothstepRange(0, 4, depth);
      target.lerp(TERRAIN_PALETTE.sand, sandyBottom * 0.62);
      target.lerp(TERRAIN_PALETTE.wetSand, sandyBottom * 0.18);
      return applyCurvatureShade(target, curvature);
    }

    // Each underwater biome has its own palette. Slope exposes rock instead of
    // painting every steep seabed with the same blue gradient.
    target.copy(TERRAIN_PALETTE.oceanShallow);
    if (underwaterBiome === 'reef') target.lerp(TERRAIN_PALETTE.reef, 0.72);
    else if (underwaterBiome === 'kelp') target.lerp(TERRAIN_PALETTE.kelp, 0.68);
    else if (underwaterBiome === 'rocky') target.lerp(TERRAIN_PALETTE.underwaterRock, 0.78);
    else if (underwaterBiome === 'deep') target.lerp(TERRAIN_PALETTE.deep, 0.82);
    else target.lerp(TERRAIN_PALETTE.abyss, 0.88);
    const rockAmount = smoothstepRange(0.18, 0.68, slope) * 0.62;
    target.lerp(TERRAIN_PALETTE.underwaterRock, rockAmount);
    return applyCurvatureShade(target, curvature);
  }

  // Moisture blends are continuous instead of hard biome bands.
  target.copy(TERRAIN_PALETTE.dryland).lerp(
    TERRAIN_PALETTE.grass,
    smoothstepRange(0.25, 0.48, moisture),
  );
  target.lerp(TERRAIN_PALETTE.forest, smoothstepRange(0.55, 0.75, moisture));

  // Sand fades into the land instead of ending at a hard coastline.
  target.lerp(TERRAIN_PALETTE.sand, 1 - smoothstepRange(0.2, 2.2, height));
  // A darker, damp band makes the water and beach meet as a surface, not a
  // hard polygon edge. Slope suppresses it on exposed rocky coastlines.
  const wetSand = (1 - smoothstepRange(0, 2, height))
    * (1 - smoothstepRange(0.35, 0.85, slope));
  target.lerp(TERRAIN_PALETTE.wetSand, wetSand * 0.72);

  const rockAmount = Math.max(
    smoothstepRange(0.25, 0.65, slope),
    smoothstepRange(15, 32, height) * 0.75,
  );
  target.lerp(TERRAIN_PALETTE.rock, rockAmount);
  const snowAmount = smoothstepRange(20, 32, height)
    * (1 - smoothstepRange(0.7, 1.1, slope) * 0.35);
  target.lerp(TERRAIN_PALETTE.snow, snowAmount);
  return applyCurvatureShade(target, curvature);
}

/**
 * How sandy the ground is at a world point (0..1), mirroring the colour
 * weights in colorForHeight: the dry sand band above the waterline and
 * the damp wet-sand band count most, steep rock counts least, and the
 * shallow seabed keeps a partial sand share. Drives the sand
 * simulation (wind drift + footstep puffs) in sand.js.
 */
export function sampleSandAmount(x, z, worldSeed) {
  const height = sampleHeight(x, z, worldSeed);
  if (!Number.isFinite(height)) return 0;
  const step = 0.75;
  const dzdx = sampleHeight(x + step, z, worldSeed) - sampleHeight(x - step, z, worldSeed);
  const dzdz = sampleHeight(x, z + step, worldSeed) - sampleHeight(x, z - step, worldSeed);
  const slope = Math.hypot(dzdx, dzdz) / (2 * step);
  if (height < WATER_LEVEL) {
    const depth = Math.max(0, WATER_LEVEL - height);
    return (1 - smoothstepRange(0, 4, depth)) * 0.8 * (1 - smoothstepRange(0.3, 0.8, slope));
  }
  const drySand = (1 - smoothstepRange(0.2, 2.2, height))
    * (1 - smoothstepRange(0.25, 0.65, slope));
  const wetSand = (1 - smoothstepRange(0, 2, height))
    * (1 - smoothstepRange(0.35, 0.85, slope));
  return THREE.MathUtils.clamp(Math.max(drySand, wetSand), 0, 1);
}

// Shared clock for the animated shoreline ripple in the terrain shader;
// one object referenced by every chunk material so they stay in sync.
const sandTimeUniform = { value: 0 };

export function updateSandTime(time) {
  sandTimeUniform.value = Number.isFinite(time) ? time : 0;
}

// Shared cloud-shadow state (sky simulation): the tileable cloud
// density map, its wind-advection offset in UV units, and how dark
// the shadows burn (driven by cover × daylight from main).
export const cloudShadowUniforms = {
  uCloudMap: { value: null },
  uCloudOffset: { value: new THREE.Vector2() },
  uCloudDarken: { value: 0 },
};

export function setCloudShadowTexture(tex) {
  cloudShadowUniforms.uCloudMap.value = tex ?? null;
}

export function updateCloudShadow(offsetX, offsetZ, darken) {
  cloudShadowUniforms.uCloudOffset.value.set(
    Number.isFinite(offsetX) ? offsetX : 0,
    Number.isFinite(offsetZ) ? offsetZ : 0,
  );
  cloudShadowUniforms.uCloudDarken.value = THREE.MathUtils.clamp(
    Number.isFinite(darken) ? darken : 0, 0, 0.75);
}

// Shared seasonal snow state: coverage amount (0..1) and the snow
// line altitude; the shader lays snow above the line on flat ground.
export const snowUniforms = {
  uSnowAmount: { value: 0 },
  uSnowLine: { value: 3000 },
};

export function updateSnow(amount, lineY) {
  snowUniforms.uSnowAmount.value = THREE.MathUtils.clamp(
    Number.isFinite(amount) ? amount : 0, 0, 1);
  snowUniforms.uSnowLine.value = THREE.MathUtils.clamp(
    Number.isFinite(lineY) ? lineY : 3000, -100, 3500);
}

export function createTerrainMaterial(terrainTextures, highQuality) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: terrainTextures.map,
    bumpMap: highQuality ? terrainTextures.bumpMap : null,
    bumpScale: highQuality ? 0.32 : 0,
    roughness: 0.92,
    metalness: 0,
    flatShading: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSurfaceMap = { value: terrainTextures.surfaceMap ?? terrainTextures.map };
    shader.uniforms.uSurfaceBumpMap = { value: terrainTextures.surfaceBumpMap ?? terrainTextures.bumpMap };
    shader.uniforms.uSandTime = sandTimeUniform;
    shader.uniforms.uCloudMap = cloudShadowUniforms.uCloudMap;
    shader.uniforms.uCloudOffset = cloudShadowUniforms.uCloudOffset;
    shader.uniforms.uCloudDarken = cloudShadowUniforms.uCloudDarken;
    shader.uniforms.uSnowAmount = snowUniforms.uSnowAmount;
    shader.uniforms.uSnowLine = snowUniforms.uSnowLine;
    shader.vertexShader = `
      attribute vec2 surfaceWeights;
      varying vec2 vSurfaceWeights;
      varying vec3 vSandWorldPos;
      varying vec3 vTerrainNormal;
      ${shader.vertexShader}
    `;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\n  vTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);',
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vSurfaceWeights = surfaceWeights;\n  vSandWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = `
      uniform sampler2D uSurfaceMap;
      uniform float uSandTime;
      uniform sampler2D uCloudMap;
      uniform vec2 uCloudOffset;
      uniform float uCloudDarken;
      uniform float uSnowAmount;
      uniform float uSnowLine;
      varying vec2 vSurfaceWeights;
      varying vec3 vSandWorldPos;
      varying vec3 vTerrainNormal;
      ${shader.fragmentShader}
    `;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      // Cloud shadows: drift the shared density field with the wind
      // and dim the ground where the cloud deck overhead is thick.
      diffuseColor.rgb *= 1.0 - uCloudDarken * texture2D(uCloudMap, vSandWorldPos.xz * 0.00032 + uCloudOffset).r;
      // Seasonal snow: blankets flat ground above the snow line,
      // with the cloud field breaking the edge into drifts.
      float snowNoise = texture2D(uCloudMap, vSandWorldPos.xz * 0.0016 + uCloudOffset * 2.0).r;
      float snowMask = uSnowAmount
        * smoothstep(uSnowLine - 70.0, uSnowLine + 70.0, vSandWorldPos.y + (snowNoise - 0.5) * 180.0)
        * smoothstep(0.42, 0.72, vTerrainNormal.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.93, 0.98), clamp(snowMask, 0.0, 1.0));`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec3 baseDetail = texture2D(map, vMapUv).rgb;
        vec3 surfaceDetail = texture2D(uSurfaceMap, vMapUv).rgb;
        float sandWeight = clamp(vSurfaceWeights.x, 0.0, 1.0);
        float grassWeight = clamp(vSurfaceWeights.y, 0.0, 1.0);
        float biomeWeight = min(1.0, sandWeight + grassWeight);
        float weightSum = max(0.0001, sandWeight + grassWeight);
        float grassMix = grassWeight / weightSum;
        vec3 surfaceColor = mix(vec3(surfaceDetail.r), vec3(surfaceDetail.g), grassMix);
        diffuseColor.rgb *= mix(baseDetail, surfaceColor, biomeWeight);
      #endif
      // Animated shoreline: soft laps of water darken the wet-sand band
      // in travelling pulses as the sea breathes up the beach.
      {
        float sandSw = clamp(vSurfaceWeights.x, 0.0, 1.0);
        float shoreBand = sandSw
          * (1.0 - smoothstep(0.35, 1.8, vSandWorldPos.y))
          * smoothstep(-1.3, 0.1, vSandWorldPos.y);
        if (shoreBand > 0.001) {
          float lapPhase = vSandWorldPos.y * 3.4 - uSandTime * 2.1
            + sin(vSandWorldPos.x * 0.31 + vSandWorldPos.z * 0.23 + uSandTime * 0.35) * 1.6;
          float lap = smoothstep(0.55, 1.0, sin(lapPhase) * 0.5 + 0.5);
          float lap2 = smoothstep(0.7, 1.0, sin(lapPhase * 0.37 + 1.7) * 0.5 + 0.5);
          diffuseColor.rgb *= 1.0 - shoreBand * (lap * 0.15 + lap2 * 0.09);
        }
      }`,
    );
    // Sample the base and packed height fields once, then differentiate the
    // resulting height in screen space. Three's stock bump chunk would sample
    // the same maps three times for the centre and both derivatives.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <bumpmap_pars_fragment>',
      `#ifdef USE_BUMPMAP
        uniform sampler2D bumpMap;
        uniform sampler2D uSurfaceBumpMap;
        uniform float bumpScale;
        float terrainBumpHeight(vec2 uv) {
          float baseHeight = texture2D(bumpMap, uv).x;
          vec3 surfaceHeight = texture2D(uSurfaceBumpMap, uv).rgb;
          float sandWeight = clamp(vSurfaceWeights.x, 0.0, 1.0);
          float grassWeight = clamp(vSurfaceWeights.y, 0.0, 1.0);
          float biomeWeight = min(1.0, sandWeight + grassWeight);
          float weightSum = max(0.0001, sandWeight + grassWeight);
          float grassMix = grassWeight / weightSum;
          float surface = mix(surfaceHeight.r, surfaceHeight.g, grassMix);
          return mix(baseHeight, surface, biomeWeight);
        }
        vec2 dHdxy_fwd() {
          float height = bumpScale * terrainBumpHeight(vBumpMapUv);
          return vec2(dFdx(height), dFdy(height));
        }
        vec3 perturbNormalArb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
          vec3 vSigmaX = normalize(dFdx(surf_pos.xyz));
          vec3 vSigmaY = normalize(dFdy(surf_pos.xyz));
          vec3 vN = surf_norm;
          vec3 R1 = cross(vSigmaY, vN);
          vec3 R2 = cross(vN, vSigmaX);
          float fDet = dot(vSigmaX, R1) * faceDirection;
          vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
          return normalize(abs(fDet) * surf_norm - vGrad);
        }
      #endif`,
    );
  };
  material.customProgramCacheKey = () => 'terrain-surface-detail-v3';
  return material;
}

export function createTerrainChunk(
  chunkX,
  chunkZ,
  worldSeed,
  segments = CHUNK_SEGMENTS,
  textures = null,
  providedMaterial = null,
) {
  if (!Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Terrain chunk segments must be a positive integer');
  }
  const ownsTextures = textures === null;
  const terrainTextures = textures ?? createTerrainTextures();
  const geometry = new THREE.BufferGeometry();
  const row = segments + 1;
  const positions = new Float32Array(row * row * 3);
  const colors = new Float32Array(row * row * 3);
  const surfaceWeights = new Float32Array(row * row * 2);
  const uvs = new Float32Array(row * row * 2);
  const heights = new Float64Array(row * row);
  const moistures = new Float32Array(row * row);
  const indices = [];
  const color = new THREE.Color();
  const half = CHUNK_SIZE / 2;
  const centerX = (chunkX + 0.5) * CHUNK_SIZE;
  const centerZ = (chunkZ + 0.5) * CHUNK_SIZE;
  const gridStep = CHUNK_SIZE / segments;
  const worldXAt = (xIndex) => chunkX * CHUNK_SIZE + (xIndex / segments) * CHUNK_SIZE;
  const worldZAt = (zIndex) => chunkZ * CHUNK_SIZE + (zIndex / segments) * CHUNK_SIZE;

  // Sample once per vertex. Canonical world-grid coordinates make shared edges
  // identical even when chunk centers are negative or fractional.
  for (let zIndex = 0; zIndex < row; zIndex += 1) {
    for (let xIndex = 0; xIndex < row; xIndex += 1) {
      const index = zIndex * row + xIndex;
      const worldX = worldXAt(xIndex);
      const worldZ = worldZAt(zIndex);
      const height = sampleHeight(worldX, worldZ, worldSeed);
      positions[index * 3] = worldX - centerX;
      positions[index * 3 + 1] = height;
      positions[index * 3 + 2] = worldZ - centerZ;
      uvs[index * 2] = worldX / TERRAIN_TEXTURE_WORLD_SIZE;
      uvs[index * 2 + 1] = worldZ / TERRAIN_TEXTURE_WORLD_SIZE;
      heights[index] = height;
      moistures[index] = moistureAt(worldX, worldZ, worldSeed);
    }
  }

  // Central differences use already sampled neighbours in the interior. Only
  // boundary vertices need samples from the adjacent chunk, keeping this cheap.
  const colorSeed = noiseSeed(worldSeed) + 9001;
  for (let zIndex = 0; zIndex < row; zIndex += 1) {
    for (let xIndex = 0; xIndex < row; xIndex += 1) {
      const index = zIndex * row + xIndex;
      const worldX = worldXAt(xIndex);
      const worldZ = worldZAt(zIndex);
      const leftHeight = xIndex > 0
        ? heights[index - 1]
        : sampleHeight(worldX - gridStep, worldZ, worldSeed);
      const rightHeight = xIndex < segments
        ? heights[index + 1]
        : sampleHeight(worldX + gridStep, worldZ, worldSeed);
      const backHeight = zIndex > 0
        ? heights[index - row]
        : sampleHeight(worldX, worldZ - gridStep, worldSeed);
      const forwardHeight = zIndex < segments
        ? heights[index + row]
        : sampleHeight(worldX, worldZ + gridStep, worldSeed);
      const slope = Math.max(
        Math.abs((rightHeight - leftHeight) / (2 * gridStep)),
        Math.abs((forwardHeight - backHeight) / (2 * gridStep)),
      );
      const curvature = (
        leftHeight + rightHeight + backHeight + forwardHeight - 4 * heights[index]
      ) / (gridStep * gridStep);
      const variation = fbm2D(worldX / 28, worldZ / 28, colorSeed, 3);
      const colorMoisture = THREE.MathUtils.clamp(moistures[index] + (variation - 0.5) * 0.24, 0, 1);
      colorForHeight(heights[index], color, colorMoisture, slope, curvature);
      const height = heights[index];
      const sandWeight = height < WATER_LEVEL
        ? 1 - smoothstepRange(0, 4, -height)
        : 1 - smoothstepRange(0.2, 2.2, height);
      const grassWeight = height >= WATER_LEVEL
        ? smoothstepRange(0.25, 0.55, colorMoisture)
          * (1 - smoothstepRange(15, 32, height))
          * (1 - sandWeight)
          * (1 - smoothstepRange(0.55, 0.9, slope))
        : 0;
      surfaceWeights[index * 2] = sandWeight;
      surfaceWeights[index * 2 + 1] = grassWeight;
      const shade = 0.72 + variation * 0.56;
      const warm = (variation - 0.5) * 0.12;
      color.r = Math.min(1, color.r * shade * (1 + warm));
      color.g = Math.min(1, color.g * shade);
      color.b = Math.min(1, color.b * shade * (1 - warm));
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }
  }

  for (let zIndex = 0; zIndex < segments; zIndex += 1) {
    for (let xIndex = 0; xIndex < segments; xIndex += 1) {
      const a = zIndex * row + xIndex;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Counter-clockwise when viewed from above (+Y).
      indices.push(a, c, b, b, c, d);
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('surfaceWeights', new THREE.BufferAttribute(surfaceWeights, 2));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const ownsMaterial = providedMaterial === null;
  const material = providedMaterial ?? createTerrainMaterial(terrainTextures, segments >= CHUNK_SEGMENTS);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(centerX, 0, centerZ);
  mesh.name = `terrain:${chunkKey(chunkX, chunkZ)}`;
  mesh.receiveShadow = true;
  mesh.userData = {
    chunkX,
    chunkZ,
    worldSeed,
    half,
    segments,
    gridStep,
    textureSet: terrainTextures,
    ownsTextures,
    ownsMaterial,
  };
  return mesh;
}

export function disposeTerrainChunk(mesh) {
  mesh.geometry?.dispose();
  if (mesh.userData?.ownsMaterial !== false) {
    if (Array.isArray(mesh.material)) mesh.material.forEach((material) => material.dispose());
    else mesh.material?.dispose();
  }
  if (mesh.userData?.ownsTextures) disposeTextureSet(mesh.userData.textureSet);
  if (mesh.userData) {
    mesh.userData.ownsTextures = false;
    mesh.userData.textureSet = null;
  }
}
