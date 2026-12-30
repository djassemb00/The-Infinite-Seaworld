import {
  buildingCorners,
  buildingFootprintsOverlap,
  distanceToBuilding,
  localToWorld,
  pathLength,
  pointAtDistance,
  roadPath,
} from './building-geometry.js';
import { sampleHeight } from './terrain.js';
import { assignBuildingVariants } from './building-variants.js';
import { civilizationProfile, pickCivilizationRoof } from './civilizations.js';
import { hashUnit } from './random.js';
import { applyBuildingSize, sizeClassFor } from './building-sizes.js';
import { settlementTierFor, TIER_TYPE_CYCLES } from './settlement-tiers.js';
import { shellPartFor } from './building-models.js';

const BUILDING_GAP = 0.05;
/**
 * Minimum distance from a facade to the edge of the road/plaza it
 * fronts (before the small organic jitter above it). The lot in
 * front of a door must hold the entrance steps (up to ~1.9m of
 * treads for a 1.2m drop), the door path apron, and a breath of
 * front yard; the old 0.18-0.4m planting left facades sitting on
 * the asphalt with nowhere for a doorstep to stand. Scaled by
 * buildingScale at use, so tiny-island houses keep tiny yards.
 */
export const MIN_FRONTAGE_SETBACK = 1.8;
const PLAN_SCALE = 1.45;
const TARGET_BUILDINGS = 54;
const MAX_PER_SIDE = 20;
const TYPE_CYCLE = Object.freeze([
  'flat', 'courtyard', 'flat', 'dome', 'courtyard', 'flat', 'tower', 'courtyard', 'flat', 'dome',
]);

// Local control points describe lanes, never building plots. Shared points
// make junctions exact. Short, gentle curves leave room for continuous rows
// of small houses and narrow residential cul-de-sacs.
const ROAD_TEMPLATES = Object.freeze([
  {
    id: 'main-south', kind: 'main', width: 2,
    points: [{ x: 4, z: 30 }, { x: 2, z: 23 }, { x: 4, z: 16 }, { x: 1, z: 9 }, { x: 1.2, z: 4 }],
  },
  {
    id: 'main-north', kind: 'main', width: 2,
    points: [{ x: -1.2, z: -4 }, { x: -2, z: -10 }, { x: -1, z: -16 }, { x: 2, z: -23 }, { x: -1, z: -30 }],
  },
  {
    id: 'west-lane', kind: 'lane', width: 1.2,
    points: [{ x: -4, z: 1.2 }, { x: -10, z: -3 }, { x: -16, z: 2 }, { x: -22, z: 0 }, { x: -27, z: 3 }],
  },
  {
    id: 'east-lane', kind: 'lane', width: 1.2,
    points: [{ x: 4, z: -1.2 }, { x: 10, z: 3 }, { x: 16, z: -2 }, { x: 22, z: 1 }, { x: 27, z: -2 }],
  },
  {
    id: 'northwest-alley', kind: 'alley', width: 0.85,
    points: [{ x: -1, z: -16 }, { x: -8, z: -21 }, { x: -15, z: -17 }, { x: -21, z: -22 }],
  },
  {
    id: 'northeast-alley', kind: 'alley', width: 0.85,
    points: [{ x: 16, z: -2 }, { x: 19, z: -10 }, { x: 25, z: -14 }, { x: 29, z: -12 }],
  },
  {
    id: 'southwest-alley', kind: 'alley', width: 0.85,
    points: [{ x: 4, z: 16 }, { x: -3, z: 20 }, { x: -10, z: 17 }, { x: -17, z: 22 }, { x: -22, z: 20 }],
  },
  {
    id: 'southeast-alley', kind: 'alley', width: 0.85,
    points: [{ x: 2, z: 23 }, { x: 9, z: 26 }, { x: 15, z: 21 }, { x: 21, z: 25 }],
  },
  {
    id: 'west-loop', kind: 'alley', width: 0.75,
    points: [{ x: -16, z: 2 }, { x: -18, z: 10 }, { x: -10, z: 17 }],
  },
  {
    id: 'east-loop', kind: 'alley', width: 0.75,
    points: [{ x: 10, z: 3 }, { x: 13, z: 10 }, { x: 15, z: 21 }],
  },
]);

const PLAZA_TEMPLATES = Object.freeze([
  { id: 'central-rahba', x: 0, z: 0, radius: 4.2, kind: 'plaza' },
  { id: 'pocket-square', x: -10, z: 17, radius: 2.2, kind: 'pocket-square' },
]);

function makeWarp(center, phase, planScale = PLAN_SCALE) {
  return (point) => {
    // Keep the plaza and its entrances fixed while allowing outer lanes to
    // bend. The same warp is used by every road, preserving their junctions.
    const influence = Math.max(0, Math.min(1, (Math.hypot(point.x, point.z) - 7) / 12));
    const x = point.x + Math.sin(point.z * 0.13 + phase) * 0.65 * influence;
    const z = point.z + Math.cos(point.x * 0.12 - phase) * 0.55 * influence;
    return { x: center.x + x * planScale, z: center.z + z * planScale };
  };
}

function makeRoad(template, warp, index, widthScale = 1) {
  const points = template.points.map(warp);
  return {
    id: `${template.id}-${index}`,
    kind: template.kind,
    width: template.width * widthScale,
    points,
    from: { ...points[0] },
    to: { ...points.at(-1) },
  };
}

function baseDimensionsForType(type, random, style) {
  if (type === 'tower') {
    return {
      width: 3.4 + random() * 1.0,
      depth: 3.6 + random() * 1.2,
      floors: 2,
      roofHeight: 0.45,
    };
  }
  if (type === 'courtyard') {
    return {
      width: 4.6 + random() * 1.4,
      depth: 4.0 + random() * 1.2,
      floors: style === 'island'
        ? 1 + (random() > 0.82 ? 1 : 0)
        : 1 + Math.floor(random() * 2),
      roofHeight: 0.45,
    };
  }
  if (type === 'dome') {
    const width = 4.2 + random() * 1.2;
    const depth = 3.8 + random() * 1.2;
    const domeRadius = Math.min(width, depth) * (0.29 + random() * 0.04);
    return { width, depth, floors: 1, roofHeight: domeRadius + 0.35, domeRadius };
  }
  if (type === 'hall') {
    // Long civic volume: market/guild hall under a steep gable.
    return {
      width: 5.8 + random() * 2.2,
      depth: 4.2 + random() * 1.4,
      floors: style === 'island'
        ? 1 + (random() > 0.7 ? 1 : 0)
        : 1 + Math.floor(random() * 2),
      roofHeight: 1.05 + random() * 0.3,
    };
  }
  if (type === 'terrace') {
    // Urban row block: wide slab, several storeys, flat urban roof.
    return {
      width: 5.4 + random() * 1.8,
      depth: 3.6 + random() * 1.2,
      floors: 3 + Math.floor(random() * 2),
      roofHeight: 0.45,
    };
  }
  if (type === 'spire') {
    // Slender tall silhouette: small footprint, many storeys,
    // steep pyramid cap.
    return {
      width: 2.6 + random() * 0.8,
      depth: 2.8 + random() * 0.9,
      floors: 4 + Math.floor(random() * 3),
      roofHeight: 1.4 + random() * 0.5,
    };
  }
  if (type === 'manor') {
    // Grand courtyard house: the courtyard plan at manor scale.
    return {
      width: 6.4 + random() * 1.8,
      depth: 5.4 + random() * 1.4,
      floors: style === 'island'
        ? 1 + (random() > 0.6 ? 1 : 0)
        : 2,
      roofHeight: 0.5,
    };
  }
  return {
    width: 4.0 + random() * 1.6,
    depth: 3.6 + random() * 1.4,
    floors: style === 'island'
      ? 1 + (random() > 0.82 ? 1 : 0)
      : 1 + Math.floor(random() * 2),
    roofHeight: 0.45,
  };
}

function dimensionsForType(type, random, style, scale = 1, city = false, civProfile = null) {
  const dimensions = baseDimensionsForType(type, random, style);
  if (city && (type === 'tower' || type === 'spire')) dimensions.floors += 2;
  else if (city && (type === 'courtyard' || type === 'manor' || type === 'hall' || type === 'terrace')) dimensions.floors += 1;
  // Civilization massing: monarch towers grow taller, tech blocks gain
  // a storey — deterministic bonuses, never an RNG draw.
  if (civProfile) dimensions.floors += civProfile.floorsBonus?.[type] ?? 0;
  return {
    ...dimensions,
    width: dimensions.width * scale,
    depth: dimensions.depth * scale,
    roofHeight: dimensions.roofHeight * scale,
    domeRadius: (dimensions.domeRadius || 0) * scale,
  };
}

function finalizeBuildingRoof(building, style, civProfile = null) {
  if (civProfile && building.type !== 'courtyard' && building.type !== 'manor') {
    // Signature silhouettes per civilization, rolled from the building
    // id hash so placement RNG and the approved plan never change.
    if (building.type === 'dome') {
      building.roofStyle = civProfile.roofs.onion && hashUnit(building.id, 'civ-dome-v1') < 0.6
        ? 'onion' : 'dome';
    } else {
      building.roofStyle = pickCivilizationRoof(building.civilization, building.id) || 'flat';
    }
    const scale = civProfile.roofHeightScale?.[building.roofStyle];
    if (scale) building.roofHeight = Math.max(0.3, building.roofHeight * scale);
    return building;
  }
  if (building.type === 'dome') building.roofStyle = 'dome';
  else if (building.type === 'hall') building.roofStyle = 'gable';
  else if (building.type === 'spire') building.roofStyle = 'hip';
  else if (building.type === 'terrace') building.roofStyle = 'flat';
  else if (style === 'island' && building.type !== 'courtyard' && building.type !== 'manor') {
    // Keep some flat roofs and courtyards, while giving the island houses
    // varied low-pitched clay roofs instead of a uniform stone-block skyline.
    building.roofStyle = building.type === 'tower'
      ? 'hip'
      : building.wallTone === 0 ? 'flat' : building.wallTone === 1 ? 'gable' : 'hip';
  } else building.roofStyle = 'flat';
  if (building.roofStyle === 'hip' || building.roofStyle === 'gable') {
    // Low, varied pitches are closer to weathered island roofs than the
    // repeated tall pyramids. This is visual only; placement RNG is untouched.
    building.roofHeight = building.roofStyle === 'hip'
      ? Math.max(0.68, building.roofHeight * 0.82)
      : Math.max(0.78, building.roofHeight);
  }
  return building;
}

function toBuildingLocal(building, x, z) {
  const dx = x - building.position.x;
  const dz = z - building.position.z;
  const cosine = Math.cos(building.rotation || 0);
  const sine = Math.sin(building.rotation || 0);
  return { x: dx * cosine - dz * sine, z: dx * sine + dz * cosine };
}

function pointToLocalRectDistance(lx, lz, hw, hd) {
  return Math.hypot(Math.max(0, Math.abs(lx) - hw), Math.max(0, Math.abs(lz) - hd));
}

function segmentCrossesLocalRect(ax, az, bx, bz, hw, hd) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) < 1e-12) {
    if (ax < -hw || ax > hw) return false;
  } else {
    let ta = (-hw - ax) / dx;
    let tb = (hw - ax) / dx;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  if (Math.abs(dz) < 1e-12) {
    if (az < -hd || az > hd) return false;
  } else {
    let ta = (-hd - az) / dz;
    let tb = (hd - az) / dz;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

function pointSegmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  let t = ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1e-9);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Exact segment-to-footprint distance (0 when the lane clips the house). */
function segmentBuildingDistance(building, a, b) {
  const la = toBuildingLocal(building, a.x, a.z);
  const lb = toBuildingLocal(building, b.x, b.z);
  const hw = building.width / 2;
  const hd = building.depth / 2;
  if (segmentCrossesLocalRect(la.x, la.z, lb.x, lb.z, hw, hd)) return 0;
  let d = Math.min(
    pointToLocalRectDistance(la.x, la.z, hw, hd),
    pointToLocalRectDistance(lb.x, lb.z, hw, hd),
  );
  for (const [cx, cz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) {
    d = Math.min(d, pointSegmentDistance(cx, cz, la.x, la.z, lb.x, lb.z));
  }
  return d;
}

// Segment-exact lane clearance: the old point-sampled test let
// corners slip between path points on bends and graze the roadway.
function intersectsRoad(building, roads, paths) {
  const guard = Math.hypot(building.width, building.depth) / 2;
  return roads.some((road, index) => {
    const clearance = road.width / 2 + 0.18;
    const path = paths[index];
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const midX = (a.x + b.x) / 2 - building.position.x;
      const midZ = (a.z + b.z) / 2 - building.position.z;
      const halfSeg = Math.hypot(b.x - a.x, b.z - a.z) / 2;
      if (Math.hypot(midX, midZ) > clearance + guard + halfSeg) continue;
      if (segmentBuildingDistance(building, a, b) < clearance) return true;
    }
    return false;
  });
}

// Rect-to-circle plaza clearance: a footprint corner must never dip
// into the square, whichever plaza it was fitted to.
function intersectsPlaza(building, plazas) {
  return plazas.some((plaza) => distanceToBuilding(building, plaza.x, plaza.z) < plaza.radius + 0.12);
}

function validLand(
  building,
  worldSeed,
  heightSampler = (x, z) => sampleHeight(x, z, worldSeed),
  island = null,
) {
  const withinIsland = (point) => !island || Math.hypot(
    point.x - island.x,
    point.z - island.z,
  ) <= Math.max(0.1, island.radius - 0.15);
  if (!withinIsland(building.position)) return false;
  if (heightSampler(building.position.x, building.position.z) < 1.4) return false;
  const corners = buildingCorners(building, 0.15);
  if (!corners.every(withinIsland)) return false;
  const heights = corners.map((point) => heightSampler(point.x, point.z));
  return heights.every((height) => Number.isFinite(height) && height >= 1.4)
    && Math.max(...heights) - Math.min(...heights) < 8;
}

function fitNetworkToIsland(roads, plazas, center, radius) {
  if (!Number.isFinite(radius) || radius <= 0) return;
  let extent = 0;
  for (const road of roads) {
    for (const point of road.points) extent = Math.max(extent, Math.hypot(point.x - center.x, point.z - center.z));
  }
  for (const plaza of plazas) {
    extent = Math.max(extent, Math.hypot(plaza.x - center.x, plaza.z - center.z) + plaza.radius);
  }
  const limit = Math.max(1, radius * 0.82);
  if (extent <= limit) return;
  const scale = limit / extent;
  const fitPoint = (point) => ({
    x: center.x + (point.x - center.x) * scale,
    z: center.z + (point.z - center.z) * scale,
  });
  for (const road of roads) {
    road.points = road.points.map(fitPoint);
    road.from = { ...road.points[0] };
    road.to = { ...road.points.at(-1) };
  }
  for (const plaza of plazas) {
    Object.assign(plaza, fitPoint(plaza));
    plaza.radius *= scale;
  }
}

/**
 * Build a compact, incremental village plan with optional island styling. Roads
 * are authored as a connected lane hierarchy; houses are fitted to their frontage
 * with deterministic variation. No rectangular plot grid is used.
 */
/**
 * Giant capital landmarks, one per civilization.
 * Canonical GLB sizes (shell-<civ>-capital-landmark); the layout
 * derives building dimensions by the kit shell footprint scale (1.14)
 * so the monument lands at canonical size.
 */
const CAPITAL_LANDMARK_SPECS = Object.freeze({
  sacred: Object.freeze({ width: 32.7, depth: 32.7, height: 64 }),
  demon: Object.freeze({ width: 32.7, depth: 32.7, height: 60 }),
  magic: Object.freeze({ width: 32.7, depth: 32.7, height: 68 }),
  xianxia: Object.freeze({ width: 32.7, depth: 32.7, height: 58 }),
  tech: Object.freeze({ width: 32.7, depth: 32.75, height: 66 }),
});

export function createOrganicSettlementLayout(worldSeed, id, center, style, random, options = {}) {
  const targetBuildings = Math.max(1, Math.floor(options.targetBuildings ?? TARGET_BUILDINGS));
  const planScale = Number.isFinite(options.planScale) ? Math.max(0.1, options.planScale) : PLAN_SCALE;
  const buildingScale = Number.isFinite(options.buildingScale) ? Math.max(0.2, options.buildingScale) : 1.16;
  const roadScale = Number.isFinite(options.roadScale) ? Math.max(0.2, options.roadScale) : 1;
  const plazaScale = Number.isFinite(options.plazaScale) ? Math.max(0.2, options.plazaScale) : planScale;
  const islandRadius = Number.isFinite(options.islandRadius) ? Math.max(1, options.islandRadius) : null;
  const minFrontage = MIN_FRONTAGE_SETBACK * buildingScale;
  const city = options.settlementType === 'city';
  // Civilizations shape structure (tower bias, floors) and skin (roofs,
  // palette, ornaments). preserveStructure keeps brick-for-brick plans
  // (the spawn village) while still wearing its civilization's roofs.
  const civId = options.civilization || null;
  const tier = options.settlementTier || settlementTierFor({
    settlementType: options.settlementType,
    buildingCount: targetBuildings,
  });
  // Structure-preserved plans (the spawn village) keep the legacy
  // cycle brick-for-brick; streamed plans draw types by tier.
  const typeCycle = options.preserveStructure ? TYPE_CYCLE : (TIER_TYPE_CYCLES[tier] || TYPE_CYCLE);
  const towerAllowed = typeCycle.includes('tower');
  // GLB shell civilizations (church/tech assemblies) have their
  // doorway at the model's front-center pivot; center the generated
  // door to meet it. The RNG roll is always consumed so placement
  // streams stay identical for every other plan.
  const doorOffsetFor = (type, roll) => (shellPartFor({ civilization: civId, type }) ? 0 : roll);
  const civProfile = options.preserveStructure ? null : civilizationProfile(civId);
  const civRoofProfile = civilizationProfile(civId);
  const heightSampler = options.heightSampler ?? ((x, z) => sampleHeight(x, z, worldSeed));
  const phase = random() * Math.PI * 2;
  const warp = makeWarp(center, phase, planScale);
  const roads = ROAD_TEMPLATES.map((template, index) => makeRoad(template, warp, index, roadScale));
  const plazas = PLAZA_TEMPLATES.map((plaza) => ({
    ...plaza,
    ...warp({ x: plaza.x, z: plaza.z }),
    radius: plaza.radius * plazaScale,
  }));
  if (islandRadius) fitNetworkToIsland(roads, plazas, center, islandRadius);
  const paths = roads.map(roadPath);
  const island = islandRadius ? { x: center.x, z: center.z, radius: islandRadius } : null;
  const buildings = [];

  // Capital landmark: the civilization's one giant monument is
  // reserved on the central plaza's sightline before any house is
  // fitted, so plaza/road/building validation below clears it
  // automatically. It counts toward the target, faces the plaza, and
  // wears its per-civilization GLB via variant-first shell
  // resolution; the interior is a GTA pseudo room like every facade.
  // The spoke roads usually block the plaza ring itself for a
  // footprint this size, so placement scans angles x ring radii x
  // footprint scales for the first fully-valid slot (preferring the
  // canonical size closest to the plaza).
  if (tier === 'capital' && !options.preserveStructure && CAPITAL_LANDMARK_SPECS[civId]) {
    const spec = CAPITAL_LANDMARK_SPECS[civId];
    const lmRoof = spec.height * 0.18;
    const lmHeight = spec.height - lmRoof;
    const baseAngle = hashUnit(id, 'capital-landmark-angle-v1') * Math.PI * 2;
    const plaza = plazas[0];
    let placed = false;
    for (const scale of [1, 0.85, 0.72]) {
      if (placed) break;
      const lmWidth = (spec.width / 1.14) * scale;
      const lmDepth = (spec.depth / 1.14) * scale;
      const baseRadial = plaza.radius + minFrontage * 0.7 + lmDepth / 2;
      for (const radialFactor of [1, 1.45, 1.95, 2.5]) {
        if (placed) break;
        const radial = baseRadial * radialFactor;
        for (let attempt = 0; attempt < 24 && !placed; attempt += 1) {
          const angle = baseAngle + attempt * (Math.PI / 8);
          const x = plaza.x + Math.cos(angle) * radial;
          const z = plaza.z + Math.sin(angle) * radial;
          const building = {
            id: `${id}-building-${buildings.length + 1}`,
            position: { x, y: heightSampler(x, z), z },
            width: lmWidth,
            depth: lmDepth,
            height: lmHeight,
            roofHeight: lmRoof,
            domeRadius: 0,
            rotation: Math.atan2(plaza.x - x, plaza.z - z),
            style,
            civilization: civId,
            floors: Math.round(lmHeight / 3.4),
            sizeClass: 'landmark',
            type: 'tower',
            variant: 'capital-landmark',
            capitalLandmark: true,
            massing: null,
            massingKind: null,
            wallTone: 0,
            doorOffset: 0,
            roofAccess: false,
            frontageRoadId: null,
            frontagePlazaId: plaza.id,
          };
          finalizeBuildingRoof(building, style, civRoofProfile);
          // finalizeBuildingRoof pitches roofs by type; the monument's
          // own silhouette is in its GLB, so restore the canonical split.
          building.height = lmHeight;
          building.roofHeight = lmRoof;
          const cornerHeights = buildingCorners(building).map((corner) => heightSampler(corner.x, corner.z));
          building.position.y = Math.max(heightSampler(x, z), ...cornerHeights);
          const valid = validLand(building, worldSeed, heightSampler, island)
            && !intersectsPlaza(building, plazas)
            && !intersectsRoad(building, roads, paths);
          if (valid) {
            buildings.push(building);
            placed = true;
          }
        }
      }
    }
  }

  const addPlazaHouses = (plaza, targetCount) => {
    let placed = 0;
    // Streamed islands scatter plaza candidates at the golden angle so
    // the ring fills around road entries instead of starving on the
    // fixed angular scan; the curated spawn plan keeps its scan.
    const streamedPlaza = Boolean(islandRadius);
    const attempts = targetCount * (streamedPlaza ? 10 : 8);
    for (let attempt = 0; attempt < attempts && placed < targetCount && buildings.length < targetBuildings; attempt += 1) {
      let type = typeCycle[(attempt + plazas.indexOf(plaza) * 4) % typeCycle.length];
      const candidateKey = `${id}-plaza-${plazas.indexOf(plaza)}-attempt-${attempt}`;
      if (civProfile && towerAllowed && type === 'flat' && hashUnit(candidateKey, 'civ-tower-v1') < civProfile.towerBias) type = 'tower';
      const sizeClass = sizeClassFor(candidateKey, type);
      const dimensions = applyBuildingSize(
        dimensionsForType(type, random, style, buildingScale, city, civProfile),
        sizeClass,
        type,
      );
      const angle = streamedPlaza
        ? (attempt * 2.399963 + random() * 0.35) % (Math.PI * 2)
        : (attempt / attempts) * Math.PI * 2 + random() * 0.1;
      const radialJitter = streamedPlaza ? (random() - 0.5) * 1.2 : 0;
      const plazaGap = Math.max(
        minFrontage * 0.6,
        minFrontage + random() * 0.25 * buildingScale + radialJitter,
      );
      const radial = plaza.radius + plazaGap + dimensions.depth / 2;
      const x = plaza.x + Math.cos(angle) * radial;
      const z = plaza.z + Math.sin(angle) * radial;
      const directionX = -Math.cos(angle);
      const directionZ = -Math.sin(angle);
      const building = {
        id: `${id}-building-${buildings.length + 1}`,
        position: { x, y: heightSampler(x, z), z },
        width: dimensions.width,
        depth: dimensions.depth,
        height: dimensions.floors * (type === 'tower' || type === 'spire' ? 3.4 : 3.2),
        roofHeight: dimensions.roofHeight,
        domeRadius: dimensions.domeRadius || 0,
        rotation: Math.atan2(directionX, directionZ),
        style,
        civilization: civId,
        floors: dimensions.floors,
        sizeClass,
        type,
        wallTone: Math.floor(random() * 3),
        doorOffset: doorOffsetFor(type, (random() - 0.5) * dimensions.width * 0.25),
        roofAccess: type !== 'dome' && random() > 0.78,
        frontageRoadId: null,
        frontagePlazaId: plaza.id,
      };
      finalizeBuildingRoof(building, style, civRoofProfile);
      const cornerHeights = buildingCorners(building).map((corner) => heightSampler(corner.x, corner.z));
      building.position.y = Math.max(heightSampler(x, z), ...cornerHeights);
      const valid = validLand(building, worldSeed, heightSampler, island)
        && !intersectsPlaza(building, plazas)
        && !intersectsRoad(building, roads, paths)
        && !buildings.some((existing) => buildingFootprintsOverlap(existing, building, BUILDING_GAP / 2));
      if (valid) {
        buildings.push(building);
        placed += 1;
      }
    }
  };

  // Houses around a rahba make an enclosed public room rather than an empty
  // roundabout. Road entrances remain clear because every candidate is tested
  // against the complete lane network.
  addPlazaHouses(plazas[0], 8);
  if (plazas[1]) addPlazaHouses(plazas[1], 4);

  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    const road = roads[roadIndex];
    const path = paths[roadIndex];
    const length = pathLength(path);
    const sideOrder = roadIndex % 2 === 0 ? [-1, 1] : [1, -1];

    // Each side has its own cursor. A house advances it by its actual width,
    // so rows become continuous frontages instead of widely spaced islands.
    for (const side of sideOrder) {
      let sidePlaced = 0;
      let cursor = (2.5 + random() * 1) * buildingScale;
      let attempts = 0;

      while (sidePlaced < MAX_PER_SIDE && cursor < length - 1.5 * buildingScale && attempts < 90 && buildings.length < targetBuildings) {
        let type = typeCycle[(buildings.length + roadIndex * 3 + sidePlaced) % typeCycle.length];
        const candidateKey = `${id}-road-${roadIndex}-side-${side}-attempt-${attempts}`;
        if (civProfile && towerAllowed && type === 'flat' && hashUnit(candidateKey, 'civ-tower-v1') < civProfile.towerBias) type = 'tower';
        const sizeClass = sizeClassFor(candidateKey, type);
        const dimensions = applyBuildingSize(
          dimensionsForType(type, random, style, buildingScale, city, civProfile),
          sizeClass,
          type,
        );
        const centerDistance = cursor + dimensions.width / 2;
        if (centerDistance + dimensions.width / 2 > length - 1.5 * buildingScale) break;
        const point = pointAtDistance(path, centerDistance);
        const normalX = -point.dz;
        const normalZ = point.dx;
        const baseSetback = road.width / 2 + minFrontage + random() * 0.45;
        const wallTone = Math.floor(random() * 3);
        const doorOffset = doorOffsetFor(type, (random() - 0.5) * dimensions.width * 0.32);
        const roofAccess = type !== 'dome' && random() > 0.72;
        let accepted = null;

        // On a bend, a facade can meet a later part of the same lane. Try a
        // small additional setback instead of rejecting the whole row;
        // the last retry relaxes toward the minimum frontage (still
        // over a metre of yard) when the deep offsets land in the
        // next row's back garden.
        for (let retry = 0; retry < 8 && !accepted; retry += 1) {
          const offset = (retry === 7
            ? road.width / 2 + minFrontage * 0.55
            : baseSetback + retry * 0.4 * buildingScale) + dimensions.depth / 2;
          const x = point.x + normalX * side * offset;
          const z = point.z + normalZ * side * offset;
          const directionX = -normalX * side;
          const directionZ = -normalZ * side;
          const building = {
            id: `${id}-building-${buildings.length + 1}`,
            position: { x, y: heightSampler(x, z), z },
            width: dimensions.width,
            depth: dimensions.depth,
            height: dimensions.floors * (type === 'tower' || type === 'spire' ? 3.4 : 3.2),
            roofHeight: dimensions.roofHeight,
            domeRadius: dimensions.domeRadius || 0,
            rotation: Math.atan2(directionX, directionZ),
            style,
            civilization: civId,
            floors: dimensions.floors,
            sizeClass,
            type,
            wallTone,
            doorOffset,
            roofAccess,
            frontageRoadId: road.id,
          };
          finalizeBuildingRoof(building, style, civRoofProfile);
          const cornerHeights = buildingCorners(building).map((corner) => heightSampler(corner.x, corner.z));
          building.position.y = Math.max(heightSampler(x, z), ...cornerHeights);
          const doorWorld = localToWorld(building, doorOffset, dimensions.depth / 2);
          let nearestDist = Infinity;
          let nearestPoint = path[0];
          for (let i = 0; i < path.length - 1; i++) {
            const a = path[i];
            const b = path[i + 1];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            let t = ((doorWorld.x - a.x) * dx + (doorWorld.z - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
            t = Math.max(0, Math.min(1, t));
            const px = a.x + dx * t;
            const pz = a.z + dz * t;
            const dist = Math.hypot(doorWorld.x - px, doorWorld.z - pz);
            if (dist < nearestDist) {
              nearestDist = dist;
              nearestPoint = { x: px, z: pz };
            }
          }
          const toRoadLen = Math.hypot(nearestPoint.x - doorWorld.x, nearestPoint.z - doorWorld.z) || 1;
          const facingDot = ((nearestPoint.x - doorWorld.x) * directionX
            + (nearestPoint.z - doorWorld.z) * directionZ) / toRoadLen;
          const valid = validLand(building, worldSeed, heightSampler, island)
            && facingDot >= 0.75
            && !intersectsPlaza(building, plazas)
            && !intersectsRoad(building, roads, paths)
            && !buildings.some((existing) => buildingFootprintsOverlap(existing, building, BUILDING_GAP / 2));
          if (valid) accepted = building;
        }

        if (accepted) {
          cursor += accepted.width + BUILDING_GAP + random() * 0.05;
          buildings.push(accepted);
          sidePlaced += 1;
        } else {
          // A rejected candidate often leaves a small gap at a bend. Try the
          // next frontage partway through it instead of skipping the whole width.
          cursor += dimensions.width * 0.45;
        }
        attempts += 1;
      }
    }
  }

  // Fill pass: the fitted rows above stop at bend conflicts, attempt
  // caps, and the deeper setbacks, which can leave a plan short of
  // its target (the curated spawn roster, a streamed settlement's
  // descriptor count). Scatter infill candidates along the lanes
  // under exactly the same validation until the target is met or
  // the attempt budget runs out. Deterministic: runs only when the
  // main fitting underfilled, drawing from the same stream.
  {
    let fillAttempts = 0;
    const maxFillAttempts = Math.max(160, (targetBuildings - buildings.length) * 14);
    while (buildings.length < targetBuildings && fillAttempts < maxFillAttempts) {
      fillAttempts += 1;
      const roadIndex = Math.min(roads.length - 1, Math.floor(random() * roads.length));
      const road = roads[roadIndex];
      const path = paths[roadIndex];
      const length = pathLength(path);
      if (length < 6 * buildingScale) continue;
      const side = random() < 0.5 ? -1 : 1;
      const along = 2 * buildingScale + random() * Math.max(0.5, length - 4 * buildingScale);
      let type = typeCycle[Math.floor(random() * typeCycle.length)];
      const candidateKey = `${id}-fill-${fillAttempts}`;
      if (civProfile && towerAllowed && type === 'flat' && hashUnit(candidateKey, 'civ-tower-v1') < civProfile.towerBias) type = 'tower';
      const sizeClass = sizeClassFor(candidateKey, type);
      const dimensions = applyBuildingSize(
        dimensionsForType(type, random, style, buildingScale, city, civProfile),
        sizeClass,
        type,
      );
      const point = pointAtDistance(path, along);
      const normalX = -point.dz;
      const normalZ = point.dx;
      const directionX = -normalX * side;
      const directionZ = -normalZ * side;
      const baseSetback = road.width / 2 + minFrontage + random() * 0.45;
      const wallTone = Math.floor(random() * 3);
      const doorOffset = doorOffsetFor(type, (random() - 0.5) * dimensions.width * 0.32);
      const roofAccess = type !== 'dome' && random() > 0.72;
      let accepted = null;
      for (let retry = 0; retry < 8 && !accepted; retry += 1) {
        const offset = (retry === 7
          ? road.width / 2 + minFrontage * 0.55
          : baseSetback + retry * 0.4 * buildingScale) + dimensions.depth / 2;
        const x = point.x + normalX * side * offset;
        const z = point.z + normalZ * side * offset;
        const building = {
          id: `${id}-building-${buildings.length + 1}`,
          position: { x, y: heightSampler(x, z), z },
          width: dimensions.width,
          depth: dimensions.depth,
          height: dimensions.floors * (type === 'tower' || type === 'spire' ? 3.4 : 3.2),
          roofHeight: dimensions.roofHeight,
          domeRadius: dimensions.domeRadius || 0,
          rotation: Math.atan2(directionX, directionZ),
          style,
          civilization: civId,
          floors: dimensions.floors,
          sizeClass,
          type,
          wallTone,
          doorOffset,
          roofAccess,
          frontageRoadId: road.id,
        };
        finalizeBuildingRoof(building, style, civRoofProfile);
        const cornerHeights = buildingCorners(building).map((corner) => heightSampler(corner.x, corner.z));
        building.position.y = Math.max(heightSampler(x, z), ...cornerHeights);
        const doorWorld = localToWorld(building, doorOffset, dimensions.depth / 2);
        let nearestDist = Infinity;
        let nearestPoint = path[0];
        for (let i = 0; i < path.length - 1; i++) {
          const a = path[i];
          const b = path[i + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          let t = ((doorWorld.x - a.x) * dx + (doorWorld.z - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
          t = Math.max(0, Math.min(1, t));
          const px = a.x + dx * t;
          const pz = a.z + dz * t;
          const dist = Math.hypot(doorWorld.x - px, doorWorld.z - pz);
          if (dist < nearestDist) {
            nearestDist = dist;
            nearestPoint = { x: px, z: pz };
          }
        }
        const toRoadLen = Math.hypot(nearestPoint.x - doorWorld.x, nearestPoint.z - doorWorld.z) || 1;
        const facingDot = ((nearestPoint.x - doorWorld.x) * directionX
          + (nearestPoint.z - doorWorld.z) * directionZ) / toRoadLen;
        const valid = validLand(building, worldSeed, heightSampler, island)
          && facingDot >= 0.75
          && !intersectsPlaza(building, plazas)
          && !intersectsRoad(building, roads, paths)
          && !buildings.some((existing) => buildingFootprintsOverlap(existing, building, BUILDING_GAP / 2));
        if (valid) accepted = building;
      }
      if (accepted) buildings.push(accepted);
    }
  }

  // Door-path reach: distance from each door to the edge of the
  // frontage it serves (its road's edge or its plaza's rim), so the
  // lot path ends exactly at the street instead of stubbing short
  // on the grass or stabbing across the road.
  for (const building of buildings) {
    const doorWorld = localToWorld(
      building,
      building.type === 'courtyard' ? 0 : (building.doorOffset || 0),
      building.depth / 2,
    );
    let gap = null;
    if (building.frontageRoadId) {
      const roadIndex = roads.findIndex((road) => road.id === building.frontageRoadId);
      if (roadIndex >= 0) {
        let best = Infinity;
        const path = paths[roadIndex];
        for (let i = 0; i < path.length - 1; i += 1) {
          const a = path[i];
          const c = path[i + 1];
          const dx = c.x - a.x;
          const dz = c.z - a.z;
          let t = ((doorWorld.x - a.x) * dx + (doorWorld.z - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
          t = Math.max(0, Math.min(1, t));
          best = Math.min(best, Math.hypot(doorWorld.x - (a.x + dx * t), doorWorld.z - (a.z + dz * t)));
        }
        gap = best - roads[roadIndex].width / 2;
      }
    } else if (building.frontagePlazaId) {
      const plaza = plazas.find((candidate) => candidate.id === building.frontagePlazaId);
      if (plaza) gap = Math.hypot(doorWorld.x - plaza.x, doorWorld.z - plaza.z) - plaza.radius;
    }
    building.frontageGap = gap == null ? null : Math.max(0, gap);
  }

  assignBuildingVariants(buildings, {
    style,
    settlementType: options.settlementType ?? 'village',
    civilization: civId,
    preserveStructure: options.preserveStructure || false,
    roads,
    plazas,
    origin: center,
  });

  return { buildings, roads, plazas, plaza: plazas[0] };
}
