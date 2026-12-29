import { hashUnit } from './random.js';
import { WORLD_BOUNDS } from './terrain.js';

/**
 * The five civilizations of the Infinite Seaworld.
 *
 * Every inhabited settlement belongs to exactly one civilization,
 * decided by territory: five seeded capitals sit far apart on a ring
 * around the world and each settlement takes the civilization of its
 * nearest capital (a Voronoi partition), so the civilizations form
 * five separated heartlands with borders between them.
 *
 * A civilization is a pure style profile consumed by the layout
 * generator (roof weights, tower bias, floor bonuses), the variant
 * roll (role biases) and the material palette (colours/glass). The
 * profile never touches placement RNG: every roll is a hash of the
 * building id, so settlement plans stay identical with or without it.
 */

export const CIVILIZATION_IDS = Object.freeze(['magic', 'xianxia', 'tech', 'demon', 'sacred']);

export const CIVILIZATION_NAMES = Object.freeze({
  magic: 'حضارة السحر',
  xianxia: 'حضارة الشيانشيا',
  tech: 'حضارة التكنولوجيا',
  demon: 'حضارة الشياطين',
  sacred: 'حضارة المقدسة',
});

const TAU = Math.PI * 2;

export const CIVILIZATION_PROFILES = Object.freeze({
  magic: {
    towerBias: 0.30,
    floorsBonus: { tower: 1, spire: 1 },
    roofs: { spire: 0.45, hip: 0.18, dome: 0.14, gable: 0.12, jagged: 0.11 },
    roofHeightScale: { spire: 1.9, jagged: 1.3, pagoda: 1.5 },
    palette: {
      plaster: 0x6a5aa8, plasterAlt: 0x4a7d8a,
      masonry: 0x55467f, masonryAlt: 0x3f5f75,
      roof: 0x453a75, roofAlt: 0x5a4a8a, flat: 0x3a3f63,
      dome: 0x7a5fb0, trim: 0xcabffb,
      glassColor: 0x5a4a8a, glassEmissive: 0x9a6bff,
    },
  },
  xianxia: {
    towerBias: 0.08,
    floorsBonus: {},
    roofs: { sweep: 0.42, pagoda: 0.30, hip: 0.18, gable: 0.10 },
    roofHeightScale: { pagoda: 1.45, sweep: 1.15 },
    palette: {
      plaster: 0xe8dcc4, plasterAlt: 0xdcc9a8,
      masonry: 0x8a6a4a, masonryAlt: 0x75563c,
      roof: 0x3f6b4a, roofAlt: 0x8a4a34, flat: 0x6b5a48,
      dome: 0x4a7d5a, trim: 0xa03a2c,
      glassColor: 0x8a6f52, glassEmissive: 0xffc46b,
    },
  },
  tech: {
    towerBias: 0.18,
    floorsBonus: { tower: 1, spire: 1, flat: 1, terrace: 1, hall: 1 },
    roofs: { slab: 0.50, flat: 0.28, gable: 0.12, hip: 0.10 },
    roofHeightScale: { slab: 0.35 },
    palette: {
      plaster: 0xdfe6ea, plasterAlt: 0xc9d4da,
      masonry: 0x9aa4ac, masonryAlt: 0x828e98,
      roof: 0x3a4148, roofAlt: 0x4a525c, flat: 0x565e66,
      dome: 0x7f8b94, trim: 0x7fb8c9,
      glassColor: 0x3a6a7a, glassEmissive: 0x6bd8ff,
    },
  },
  demon: {
    towerBias: 0.34,
    floorsBonus: { tower: 1, spire: 1 },
    roofs: { jagged: 0.46, spire: 0.20, hip: 0.14, gable: 0.12, flat: 0.08 },
    roofHeightScale: { jagged: 1.35, spire: 1.7 },
    palette: {
      plaster: 0x4a3a3e, plasterAlt: 0x3d3238,
      masonry: 0x3a3236, masonryAlt: 0x2e282c,
      roof: 0x2a2026, roofAlt: 0x3a2a30, flat: 0x33282e,
      dome: 0x1f1a20, trim: 0xd8cbb2,
      glassColor: 0x5a2e24, glassEmissive: 0xff5a3c,
    },
  },
  sacred: {
    towerBias: 0.12,
    floorsBonus: { dome: 1, tower: 0, spire: 0 },
    roofs: { onion: 0.42, dome: 0.28, spire: 0.16, hip: 0.14 },
    roofHeightScale: { onion: 1.35, spire: 1.6 },
    palette: {
      plaster: 0xf5efe2, plasterAlt: 0xefe4cc,
      masonry: 0xe6dcc4, masonryAlt: 0xdccdb2,
      roof: 0xc9a45c, roofAlt: 0xb8943f, flat: 0xe2d5ae,
      dome: 0x3f6fae, trim: 0xc9a45c,
      glassColor: 0x9a7a52, glassEmissive: 0xffcf7a,
    },
  },
});

export function civilizationProfile(id) {
  return CIVILIZATION_PROFILES[id] || null;
}

export function isCivilizationId(id) {
  return Object.prototype.hasOwnProperty.call(CIVILIZATION_PROFILES, id);
}

/**
 * The five territorial capitals for a world seed: spread evenly
 * around a ring at 52–72% of the world radius, each with a seeded
 * jitter. Deterministic per seed; capitals sit tens of kilometres
 * apart so the heartlands never touch near their cores.
 */
export function civilizationCapitals(worldSeed = 'SEA-2026') {
  const seed = String(worldSeed ?? 'SEA-2026');
  const halfX = (WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX) / 2;
  const halfZ = (WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ) / 2;
  const ring = Math.min(halfX, halfZ);
  return CIVILIZATION_IDS.map((id, index) => {
    const angle = (index / CIVILIZATION_IDS.length) * TAU
      + (hashUnit(seed, 'civ-capital-angle-v1', id) - 0.5) * 0.6;
    const radius = ring * (0.52 + hashUnit(seed, 'civ-capital-radius-v1', id) * 0.20);
    return { id, x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, radius };
  });
}

/** Civilization owning a world point: the nearest capital (Voronoi). */
export function civilizationAt(x, z, capitals) {
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : 0;
  let best = null;
  let bestDistance = Infinity;
  for (const capital of capitals || []) {
    const dx = px - capital.x;
    const dz = pz - capital.z;
    const distance = dx * dx + dz * dz;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = capital;
    }
  }
  return best?.id || 'magic';
}

/** Weighted roof-style pick for one building (hash roll, no RNG draw). */
export function pickCivilizationRoof(civilizationId, buildingId) {
  const profile = civilizationProfile(civilizationId);
  if (!profile) return null;
  const weights = Object.entries(profile.roofs);
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  if (!(total > 0)) return null;
  let roll = hashUnit(buildingId || 'building', 'civ-roof-v1', civilizationId) * total;
  for (const [style, weight] of weights) {
    roll -= weight;
    if (roll <= 0) return style;
  }
  return weights[weights.length - 1][0];
}
