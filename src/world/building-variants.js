import * as THREE from 'three';
import { hash32, hashUnit } from './random.js';
import { addBuildingInterior, getAnnexSpec, getBalconySpec, getDoorSpec, getLotSpec, INTERIOR_FLOOR_HEIGHT, maxStairFloorsForDepth } from './building-interior.js';
import { isLargeBuilding, normalizeSizeClass } from './building-sizes.js';
import { buildingContains, buildingFootprintsOverlap, localToWorld, roadPath } from './building-geometry.js';

/**
 * Visual roles share the existing oriented building footprint. They intentionally
 * do not change collision, road clearance, or the deterministic island roster.
 */
export const BUILDING_VARIANTS = Object.freeze({
  house: Object.freeze({ label: 'بيت سكني', role: 'residential' }),
  shop: Object.freeze({ label: 'دكان سوق', role: 'commercial' }),
  workshop: Object.freeze({ label: 'ورشة حرفية', role: 'craft' }),
  villa: Object.freeze({ label: 'فيلا بشرفة', role: 'residential' }),
  bathhouse: Object.freeze({ label: 'حمام عام', role: 'public' }),
  watchtower: Object.freeze({ label: 'برج مراقبة', role: 'landmark' }),
  boathouse: Object.freeze({ label: 'بيت قوارب', role: 'maritime' }),
  lighthouse: Object.freeze({ label: 'منارة ساحلية', role: 'landmark' }),
  tavern: Object.freeze({ label: 'حانة المستوطنة', role: 'hospitality' }),
  granary: Object.freeze({ label: 'مخزن حبوب', role: 'logistics' }),
  inn: Object.freeze({ label: 'نزل للمسافرين', role: 'hospitality' }),
  factory: Object.freeze({ label: 'مصنع حرفي', role: 'industry' }),
  observatory: Object.freeze({ label: 'مرصد فلكي', role: 'landmark' }),
  castle: Object.freeze({ label: 'حصن المستوطنة', role: 'fortification' }),
  'capital-landmark': Object.freeze({ label: 'معلم العاصمة', role: 'landmark' }),
});

const VARIANT_IDS = new Set(Object.keys(BUILDING_VARIANTS));
const UINT32_RANGE = 4294967296;

function variantRoll(building, style, settlementType) {
  return (hash32(building?.id || 'building', 'building-variant-v1', style, settlementType) >>> 0) / UINT32_RANGE;
}

/**
 * Choose a role without consuming the layout RNG. The base `type` remains the
 * structural type used by older blueprints and collision code.
 */
export function buildingVariantFor(building, { style = 'island', settlementType = 'village', civilization = null, preserveStructure = false } = {}) {
  if (VARIANT_IDS.has(building?.variant)) return building.variant;
  const roll = variantRoll(building, style, settlementType);
  const type = building?.type;
  const city = settlementType === 'city';
  const large = isLargeBuilding(building);
  const landmark = building?.sizeClass === 'landmark';
  // Civilization role biases (skipped for structure-preserved plans):
  // demons raise fortresses, mages raise observatories, technocrats
  // raise factories, the sacred raise temple baths, xianxia inns.
  const civ = preserveStructure ? null : (civilization || building?.civilization || null);

  // Landmark plots get a distinct silhouette instead of merely being scaled
  // houses. The structural type still controls walls, roofs and collision.
  if (landmark) {
    if (civ === 'demon') return 'castle';
    if (type === 'tower') {
      if (roll < (civ === 'magic' ? 0.85 : 0.58)) return 'observatory';
      if (roll < 0.84) return 'castle';
      return 'watchtower';
    }
    if (type === 'dome' && roll < 0.42) return 'observatory';
    if (roll < 0.72) return 'castle';
    if (roll < 0.86) return 'inn';
    return 'tavern';
  }

  // Large plots are deliberate civic/industrial showcases. These rules only
  // apply after the landmark branch, so ordinary village towers keep their
  // established watchtower and workshop distribution.
  if (large && type === 'tower' && (!city || roll >= 0.10) && roll < 0.60) return 'observatory';
  if (large && type !== 'tower' && roll > 0.90) return 'granary';

  if (type === 'tower') {
    // Keep the original village watchtower/workshop frequencies, then use the
    // upper roll range for larger city landmarks.
    if (city && roll < 0.10) return 'lighthouse';
    if (roll < 0.38) return 'watchtower';
    if (roll < 0.58) return 'workshop';
    if ((city || large) && roll < 0.67) return 'observatory';
    if ((city || large) && roll < 0.74) return 'castle';
    return 'house';
  }

  if (type === 'spire') {
    // Monumental shaft: the tower role family without the lighthouse.
    if (roll < 0.38) return 'watchtower';
    if (roll < 0.58) return 'workshop';
    if ((city || large) && roll < 0.67) return 'observatory';
    if ((city || large) && roll < 0.74) return 'castle';
    return 'house';
  }

  if (type === 'hall') {
    // Long civic volume: market and guild roles under the steep gable.
    if (roll < 0.34) return 'shop';
    if (roll < 0.58) return 'inn';
    if (roll < 0.74) return 'workshop';
    if (roll < 0.86) return 'tavern';
    if (roll < 0.93) return 'granary';
    return 'house';
  }

  if (type === 'terrace') {
    // Urban row block: dense street-level commerce and dwellings.
    if (roll < 0.28) return 'shop';
    if (roll < 0.48) return 'workshop';
    if (roll < 0.60) return 'tavern';
    if (roll < 0.70) return 'inn';
    if (roll < 0.78) return 'villa';
    return 'house';
  }

  if (civ === 'tech' && type !== 'tower' && roll < 0.30) return 'factory';
  if (type === 'dome' || type === 'courtyard' || type === 'manor') {
    if (roll < (civ === 'sacred' ? 0.34 : 0.16)) return 'bathhouse';
    if (roll < 0.42) return 'villa';
    if (roll < 0.58) return 'shop';
    if (roll < 0.66) return 'tavern';
    if (roll < 0.72) return 'granary';
    if (roll < 0.78) return 'inn';
    if (large && roll >= 0.80 && roll < 0.90) return 'observatory';
    if ((city || large) && roll < 0.85) return 'factory';
    return 'house';
  }

  if (roll < 0.16) return 'shop';
  if (roll < 0.32) return 'workshop';
  if (roll < 0.46) return 'boathouse';
  if (roll < 0.56) return 'villa';
  if (roll < 0.64) return 'tavern';
  if (roll < 0.70) return 'granary';
  if (roll < 0.76) return 'inn';
  if (civ === 'xianxia' && roll < 0.84) return 'inn';
  if ((city || large) && roll < 0.84) return 'factory';
  return 'house';
}

/**
 * The authored village is a showcase: its signature roles must exist
 * by design, not by hash luck over placement-order ids (a plan
 * change reshuffles ids and the observatory/factory rolls vanish).
 * preserveStructure plans (the spawn village) convert the largest
 * plain houses into any missing showcase role, respecting the same
 * type/size eligibility the rolls use, before clearances, massing,
 * and interiors are derived from the final variants.
 */
const SHOWCASE_ROLES = Object.freeze([
  'shop', 'workshop', 'villa', 'bathhouse', 'boathouse', 'watchtower',
  'tavern', 'granary', 'inn', 'factory', 'observatory', 'castle',
]);

function showcaseEligible(building, role) {
  const large = isLargeBuilding(building);
  switch (role) {
    case 'observatory':
      return building.type === 'dome' || (large && building.type === 'tower');
    case 'factory':
      return large && building.type !== 'tower';
    case 'watchtower':
      return building.type === 'tower';
    case 'bathhouse':
      return building.type === 'dome' || building.type === 'courtyard' || building.type === 'manor';
    case 'castle':
      return large && building.type === 'tower';
    default:
      return true;
  }
}

function ensureShowcaseRoles(buildings) {
  const counts = new Map();
  for (const building of buildings) {
    counts.set(building.variant, (counts.get(building.variant) || 0) + 1);
  }
  const byFootprint = (a, b) => (b.width * b.depth) - (a.width * a.depth)
    || String(a.id).localeCompare(String(b.id));
  for (const role of SHOWCASE_ROLES) {
    if (counts.get(role)) continue;
    const donors = buildings.filter((building) => building.variant === 'house').sort(byFootprint);
    const pick = donors.find((building) => showcaseEligible(building, role)) || donors[0];
    if (!pick) continue;
    pick.variant = role;
    counts.set('house', (counts.get('house') || 0) - 1);
    counts.set(role, 1);
  }
}

/** Add deterministic visual roles after placement, so frontage RNG is unchanged. */
export function assignBuildingVariants(buildings, options = {}) {
  for (const building of buildings) {
    // Capital landmarks are authored by the layout (fixed giant dims
    // and variant); clearances, the massing skip and GTA derivation
    // below still apply to them.
    if (building.capitalLandmark) continue;
    building.variant = buildingVariantFor(building, options);
  }
  if (options.preserveStructure) ensureShowcaseRoles(buildings);
  assignLotClearances(buildings);
  assignBuildingMassing(buildings, options);
  assignGtaInteriors(buildings, options.origin);
  return buildings;
}

/**
 * GTA-style separate interiors: every ordinary rectangular building gets a
 * pseudo-building describing a real room built far below its facade (same
 * xz and rotation, 80 m down, safely under the terrain). Interior
 * width/depth derive from the facade footprint times a per-role factor with
 * generous minimums (a shop hall still feels larger than its storefront,
 * but a cottage no longer hides a mansion), and fractional window bands
 * then roughly line up between facade and room. Massing annexes become an
 * extra room inside the interior rather than a room sized by the wing.
 * The kit dresses the facade doorway with a shut panel and the movement
 * layer fades/teleports between the two doors. Special interiors that are
 * the architecture itself (courtyard court, lighthouse drum, observatory
 * dome with its telescope) stay walk-in.
 */
// Interior size is derived from the facade footprint (proportional, with a
// per-role minimum) instead of one fixed hall per role: a small facade no
// longer hides a mansion, window bands (generated as fractions of width)
// line up between street and room, and even landmark castles stay inside
// the 26 m anchor grid below (clamps 19 x 16 m plus annex extents).
const GTA_INTERIOR_FACTORS = {
  house: [2.05, 1.95], shop: [2.15, 2.0], tavern: [2.1, 2.0], inn: [2.3, 2.1],
  workshop: [2.15, 2.0], factory: [2.4, 2.15], granary: [2.1, 2.0], bathhouse: [2.3, 2.1],
  villa: [2.3, 2.1], castle: [2.5, 2.2], boathouse: [2.0, 1.95],
};
const GTA_INTERIOR_MIN_SIZES = {
  house: [8.5, 7], shop: [10.5, 8.5], tavern: [10.5, 8.5], inn: [13, 10],
  workshop: [10.5, 8.5], factory: [14, 11], granary: [10, 8.5], bathhouse: [12.5, 10],
  villa: [12.5, 10], castle: [14.5, 11], boathouse: [9, 8],
};

export function assignGtaInteriors(buildings, origin) {
  const anchorOrigin = origin || buildings[0]?.position || { x: 0, y: 0, z: 0 };
  let anchorIndex = 0;
  for (const building of buildings) {
    if (building.type === 'courtyard' || building.type === 'manor' || building.variant === 'lighthouse' || building.variant === 'observatory') {
      continue;
    }
    const factors = GTA_INTERIOR_FACTORS[building.variant] || GTA_INTERIOR_FACTORS.house;
    const mins = GTA_INTERIOR_MIN_SIZES[building.variant] || GTA_INTERIOR_MIN_SIZES.house;
    const clampSize = (value, min, max) => Math.max(min, Math.min(max, value));
    // Rooms scale with the facade they hide behind (bounded so the largest
    // castle still fits its anchor cell), keeping a believable 2x-ish
    // GTA relationship instead of an unrelated fixed hall.
    const roomWidth = clampSize((building.width || mins[0] / factors[0]) * factors[0], mins[0], 19);
    const roomDepth = clampSize((building.depth || mins[1] / factors[1]) * factors[1], mins[1], 16);
    const variation = 0.92 + hashUnit(building.id, 'gta-interior-size') * 0.18;
    const cell = anchorIndex;
    anchorIndex += 1;
    const gridX = (cell % 12) * 26 - 143;
    const gridZ = (Math.floor(cell / 12) % 12) * 26 - 143;
    const layer = Math.floor(cell / 144);
    const pseudoMassing = building.massing ? { ...building.massing } : undefined;
    if (pseudoMassing
      && (pseudoMassing.kind === 'side-annex' || pseudoMassing.kind === 'rear-annex')
      && typeof pseudoMassing.extension === 'number') {
      // The separate room is far larger than its facade, so its annex wing
      // gets the same breathing room instead of a facade-scale nook. The
      // 1.3x scale is bounded by the facade gates (side <= 2.3 m, rear
      // <= 2.1 m), keeping facing rooms inside the 26 m anchor grid.
      pseudoMassing.extension = Number((pseudoMassing.extension * 1.3).toFixed(2));
    }
    const facadeFloors = Math.max(1, building.floors || Math.round(building.height / 2.8));
    // Interior levels match the facade count, capped by what the straight
    // continuous stair can fit in this room depth (3–4 story towers keep
    // their extra floors instead of collapsing to a two-story room).
    const floors = Math.max(1, Math.min(facadeFloors, maxStairFloorsForDepth(roomDepth)));
    const twoStory = floors >= 2;
    building.gtaInterior = {
      id: `${building.id}-interior`,
      facadeId: building.id,
      variant: building.variant,
      type: building.type === 'courtyard' || building.type === 'manor' ? 'rect' : building.type,
      roofStyle: 'flat',
      width: roomWidth * variation,
      depth: roomDepth * variation,
      // The room's entry door keeps the facade door's proportional offset,
      // so the axis you enter on outside continues inside instead of
      // snapping to the room centre.
      doorOffset: (building.doorOffset || 0) * (roomWidth / Math.max(1, building.width || roomWidth)),
      // Facades of two or more stories get matching interior levels
      // (continuous stair + stacked slabs, see getInteriorStairSpec), with
      // window bands that follow the taller shell automatically. Legacy
      // two-story rooms keep their exact 6.0 m height.
      height: floors >= 2 ? floors * 3.0 : 3.2,
      floors,
      // Anchor on a 26 m grid around the settlement origin, far below it:
      // neighbouring facades are metres apart but interior rooms are up to
      // ~20 m wide with annex wings, so anchoring under each facade would overlap the rooms
      // underground. The grid spacing clears the largest room diagonal,
      // stays island-local for streamed merges, and different settlements
      // keep unique anchors through their own origins.
      position: { x: anchorOrigin.x + gridX, y: -80 - layer * 30, z: anchorOrigin.z + gridZ },
      rotation: building.rotation || 0,
      massing: pseudoMassing,
      gtaInterior: null,
      // Facade measurements for 1:1 dressing alignment: interior windows,
      // balconies, and chimneys are mapped proportionally from the facade
      // layout instead of being re-rolled from room dimensions.
      facadeWidth: building.width,
      facadeDepth: building.depth,
      facadeHeight: building.height,
      facadeFloors,
      facadeType: building.type,
      facadeRoofStyle: building.roofStyle,
      facadeWallTone: building.wallTone || 0,
      facadeMassing: building.massing || null,
    };
  }
}

/** Distance from one facade side to the nearest neighbouring footprint. */
function massingClearance(buildings, building, direction, maxDist = 3) {
  const delta = direction === 'front' ? [0, 1]
    : direction === 'rear' ? [0, -1]
    : direction === 'right' ? [1, 0] : [-1, 0];
  let best = maxDist;
  for (const step of [-0.3, 0, 0.3]) {
    const localX = delta[0] * (building.width / 2) + (delta[1] !== 0 ? step * building.width : 0);
    const localZ = delta[1] * (building.depth / 2) + (delta[0] !== 0 ? step * building.depth : 0);
    for (let distance = 0.15; distance <= maxDist + 0.001; distance += 0.15) {
      const point = localToWorld(building, localX + delta[0] * distance, localZ + delta[1] * distance);
      if (buildings.some((other) => other !== building && buildingContains(other, point.x, point.z, 0.02))) {
        best = Math.min(best, distance);
        break;
      }
    }
  }
  return best;
}

const MASSING_SKIP_VARIANTS = new Set(['castle', 'lighthouse', 'observatory', 'capital-landmark']);

/**
 * Pick a massing enhancement per building (side/rear annex wing, corner
 * turrets, front bay, roof penthouse or front arcade) from a deterministic
 * roll, gated by the real neighbour clearance on each side so wings never
 * grow through a party wall. The choice is stored as `building.massing`
 * metadata only: the layout footprint, collision and roster are unchanged,
 * and the kit builds the extra volume from it. Landmark crowns (castle,
 * lighthouse, observatory), courtyard plans and towers keep their silhouettes.
 */
/**
 * Yard extents around one building: from each facade to the nearest
 * neighbour (capped at 4 m), falling back to the full cap when the layout
 * is unknown. Lot dressing (paths and planting) reads these to stay
 * off neighbouring plots.
 */
function assignLotClearances(buildings) {
  for (const building of buildings) {
    if (!building || !building.position) {
      building.lotClearance = { front: 4, rear: 4, left: 4, right: 4 };
      continue;
    }
    building.lotClearance = {
      front: massingClearance(buildings, building, 'front', 4),
      rear: massingClearance(buildings, building, 'rear', 4),
      left: massingClearance(buildings, building, 'left', 4),
      right: massingClearance(buildings, building, 'right', 4),
    };
  }
}

/**
 * Protrusion rectangles (building-local) for a candidate massing, from
 * the same specs the kit builds. Annexes reuse getAnnexSpec directly;
 * bay/arcade/turret mirror the kit formulas. Penthouses sit on the
 * roof and never protrude, so they need no rectangle.
 */
function massingProtrusionRects(building, massing) {
  const W = building.width;
  const D = building.depth;
  switch (massing.kind) {
    case 'side-annex':
    case 'rear-annex': {
      const spec = getAnnexSpec({ ...building, massing });
      return spec ? [{ x: spec.cx, z: spec.cz, w: spec.w, d: spec.d }] : null;
    }
    case 'bay-front': {
      const bayW = Math.min(Math.max(W * 0.36, 1.6), 2.7);
      const bayD = massing.extension || 0.85;
      return [{ x: massing.side * (W / 2 - bayW / 2 - 0.3), z: D / 2 + bayD / 2 - 0.06, w: bayW, d: bayD }];
    }
    case 'arcade':
      return [{ x: 0, z: D / 2 + 0.45, w: W * 0.9, d: 1.0 }];
    case 'turret': {
      const tr = Math.min(Math.max(Math.min(W, D) * 0.105, 0.5), 0.8);
      return (massing.corners || []).map((side) => ({
        x: side * (W / 2 - tr * 0.38), z: D / 2 - tr * 0.38, w: tr * 2.16, d: tr * 2.16,
      }));
    }
    default:
      return [];
  }
}

function segmentDistance(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let t = ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1e-9);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
}

/**
 * Hard geometric gate for candidate massing: its protrusion rects must
 * not intersect any neighbour footprint (exact SAT) nor cross a road
 * edge or plaza rim. Facade-probe clearances alone missed rotated
 * neighbours and never saw streets, letting annexes grow into the
 * adjacent house and arcades hang over the roadway.
 */
function massingFits(buildings, building, massing, roadPaths, plazas) {
  const rects = massingProtrusionRects(building, massing);
  if (!rects) return false;
  for (const rect of rects) {
    if (![rect.x, rect.z, rect.w, rect.d].every(Number.isFinite)) continue;
    const w = Math.abs(rect.w);
    const d = Math.abs(rect.d);
    const center = localToWorld(building, rect.x, rect.z);
    const pseudo = {
      position: { x: center.x, y: building.position.y, z: center.z },
      width: w, depth: d, rotation: building.rotation || 0,
    };
    for (const other of buildings) {
      if (other === building || !other.position) continue;
      if (buildingFootprintsOverlap(pseudo, other, 0.02)) return false;
    }
    if (roadPaths.length || plazas.length) {
      const hw = w / 2;
      const hd = d / 2;
      const probes = [
        [-hw, -hd], [0, -hd], [hw, -hd], [hw, 0],
        [hw, hd], [0, hd], [-hw, hd], [-hw, 0],
      ];
      for (const [lx, lz] of probes) {
        const point = localToWorld(building, rect.x + lx, rect.z + lz);
        for (const { path, half } of roadPaths) {
          for (let i = 0; i < path.length - 1; i++) {
            if (segmentDistance(point.x, point.z, path[i], path[i + 1]) - half < 0.03) return false;
          }
        }
        for (const plaza of plazas) {
          if (Math.hypot(point.x - plaza.x, point.z - plaza.z) - plaza.radius < 0.03) return false;
        }
      }
    }
  }
  return true;
}

function assignBuildingMassing(buildings, options = {}) {
  const roadPaths = (options.roads || []).map((road) => ({ path: roadPath(road), half: (road.width || 0) / 2 }));
  const plazas = options.plazas || [];
  for (const building of buildings) {
    building.massing = null;
    if (!building.position || building.type === 'courtyard' || building.type === 'manor' || building.type === 'tower' || building.type === 'spire') continue;
    if (building.width < 4.6 || building.depth < 3.6 || building.height < 2.8) continue;
    if (MASSING_SKIP_VARIANTS.has(building.variant)) continue;
    const clear = {
      front: massingClearance(buildings, building, 'front'),
      rear: massingClearance(buildings, building, 'rear'),
      left: massingClearance(buildings, building, 'left'),
      right: massingClearance(buildings, building, 'right'),
    };
    const sidePref = hashUnit(building.id, 'massing-side-v1') < 0.5 ? 1 : -1;
    const sideAnnex = () => {
      for (const side of [sidePref, -sidePref]) {
        const extension = Math.min((side > 0 ? clear.right : clear.left) - 0.35, 2.3);
        if (extension >= 1.3) return { kind: 'side-annex', side, extension: Number(extension.toFixed(2)) };
      }
      return null;
    };
    const rearAnnex = () => {
      const extension = Math.min(clear.rear - 0.35, 2.1);
      return extension >= 1.25
        ? { kind: 'rear-annex', side: sidePref, extension: Number(extension.toFixed(2)) }
        : null;
    };
    const turret = () => {
      const corners = [];
      if (clear.front >= 0.55 && clear.left >= 0.55) corners.push(-1);
      if (clear.front >= 0.55 && clear.right >= 0.55) corners.push(1);
      return corners.length ? { kind: 'turret', corners } : null;
    };
    const bayFront = () => (clear.front >= 1.05
      ? { kind: 'bay-front', side: sidePref, extension: Number(Math.min(clear.front - 0.25, 0.95).toFixed(2)) }
      : null);
    const penthouse = () => (building.roofStyle === 'dome' ? null : { kind: 'penthouse', side: sidePref });
    const arcade = () => (['shop', 'inn', 'tavern', 'workshop'].includes(building.variant) && clear.front >= 1.15
      ? { kind: 'arcade', side: sidePref } : null);
    const roll = hashUnit(building.id, 'massing-v1');
    const commercial = ['shop', 'inn', 'tavern', 'workshop'].includes(building.variant)
      && hashUnit(building.id, 'massing-commercial-v1') < 0.3;
    const options = commercial ? [arcade, bayFront, penthouse, turret]
      : roll < 0.16 ? []
      : roll < 0.32 ? [sideAnnex, penthouse, bayFront, turret]
      : roll < 0.50 ? [rearAnnex, penthouse, sideAnnex, bayFront]
      : roll < 0.66 ? [turret, penthouse, bayFront]
      : roll < 0.80 ? [bayFront, penthouse, turret]
      : [penthouse, bayFront, turret];
    for (const make of options) {
      const massing = make();
      if (massing && massingFits(buildings, building, massing, roadPaths, plazas)) {
        building.massing = massing;
        break;
      }
    }
  }
}

function materialSet(materials, building) {
  const wall = materials.wall || materials.walls?.[0] || materials.plinth || materials.foundation;
  const roof = materials.roof || materials.roofVariants?.tile || materials.door;
  const trim = materials.trim || materials.plinth || materials.foundation || wall;
  const wood = materials.trunk || materials.wood || materials.door;
  const door = materials.door || wood;
  const windowMaterial = materials.window || materials.glass || door;
  const shutter = materials.shutter || windowMaterial;
  const dome = materials.dome || roof;
  const water = materials.water || windowMaterial;
  const light = materials.light || windowMaterial;
  const leaf = materials.leaf || shutter;
  return {
    wall,
    roof,
    trim,
    wood,
    door,
    window: windowMaterial,
    shutter,
    dome,
    metal: materials.metal || trim,
    water,
    light,
    leaf,
    roofStyle: materials.roofStyle || building.roofStyle || 'flat',
  };
}

/**
 * Add silhouette and close-range details through the shared part-kit interface.
 * The streamed settlement renderer absorbs these same parts into its material
 * batches, so the spawn village and streamed islands use identical variants.
 */
const signTextMaterialCache = new Map();

/** Painted Arabic role signs: one cached canvas texture per word, drawn
 * once and shared by every board of that role. Falls back to null (plain
 * materials) outside a browser (tests/showcase generation). */
function signTextMaterial(text) {
  let material = signTextMaterialCache.get(text);
  if (material) return material;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4b3520';
  ctx.fillRect(0, 0, 256, 80);
  ctx.strokeStyle = '#c9a45c';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 244, 68);
  ctx.fillStyle = '#f3e2b8';
  ctx.font = 'bold 38px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 44);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85, metalness: 0 });
  signTextMaterialCache.set(text, material);
  return material;
}

export function addBuildingVariantDetails(kit, group, building, materials) {
  const variant = VARIANT_IDS.has(building.variant) ? building.variant : 'house';
  const palette = materialSet(materials, building);
  const id = building.id;
  const width = Math.max(0.8, building.width || 2.8);
  const depth = Math.max(0.8, building.depth || 2.8);
  const height = Math.max(1.2, building.height || 2.8);
  const frontZ = depth / 2 + 0.13;
  const doorX = building.type === 'courtyard' || building.type === 'manor' ? 0 : (building.doorOffset || 0);

  group.userData.buildingVariant = variant;
  group.userData.buildingVariantRole = BUILDING_VARIANTS[variant].role;
  group.userData.buildingSizeClass = normalizeSizeClass(building.sizeClass);

  const box = (material, dimensions, position, name, detail = 'high', rotation = [0, 0, 0]) => (
    kit.box(group, material, dimensions, position, `${id}-${name}`, detail, name, rotation)
  );
  const cylinder = (material, radii, heightValue, segments, position, name, detail = 'high', rotation = [0, 0, 0]) => (
    kit.cylinder(group, material, radii, heightValue, segments, position, `${id}-${name}`, detail, name, rotation)
  );
  const sphere = (material, radius, position, name, detail = 'high', scale = [1, 0.8, 1]) => (
    kit.sphere(group, material, radius, position, `${id}-${name}`, detail, name, scale)
  );
  const torus = (material, radius, tube, position, name, detail = 'high', rotation = [Math.PI / 2, 0, 0]) => (
    kit.torus(group, material, radius, tube, position, `${id}-${name}`, detail, name, rotation)
  );
  // Real-model landmark parts share the procedural slots: kit.asset reports
  // false when a part is unavailable and the primitive builders below take
  // over unchanged. Sizes keep the model's own proportions via its canonical
  // aspect so a width target can drive any of the three axes.
  const assetSizeFor = (partId, targetWidth) => {
    const canonical = kit.assetLibrary?.parts?.get(partId)?.canonical
      || kit.assetLibrary?.manifest?.parts?.find((part) => part.id === partId)?.canonical;
    if (!canonical?.width || !canonical?.height) return [targetWidth, targetWidth, targetWidth];
    return [
      targetWidth,
      (targetWidth * canonical.height) / canonical.width,
      (targetWidth * (canonical.depth || canonical.width)) / canonical.width,
    ];
  };
  const placeAsset = (partId, options) => (
    typeof kit.asset === 'function' ? kit.asset(group, partId, options) : false
  );

  if (building.sizeClass === 'landmark' && variant !== 'castle') {
    for (const side of [-1, 1]) {
      box(palette.trim, [0.28, 0.48, 0.28], [side * (width / 2 - 0.18), height + 0.24, depth / 2 - 0.18], 'landmark-corner', 'base');
    }
  }

  if (variant === 'shop') {
    const awningWidth = Math.min(width * 0.82, 2.5);
    const door = getDoorSpec(building);
    const awningY = Math.min(height - 0.08, Math.max(2.55, INTERIOR_FLOOR_HEIGHT + door.height + 0.18));
    const strips = 5;
    for (let index = 0; index < strips; index += 1) {
      const stripWidth = awningWidth / strips;
      box(
        index % 2 === 0 ? palette.roof : palette.shutter,
        [stripWidth + 0.015, 0.08, 0.72],
        [-awningWidth / 2 + stripWidth * (index + 0.5), awningY, frontZ + 0.34],
        'shop-awning',
        'base',
        [0.12, 0, 0],
      );
    }
    for (const side of [-1, 1]) {
      box(
        palette.wood,
        [0.07, awningY, 0.07],
        [doorX + side * awningWidth * 0.42, awningY / 2, frontZ + 0.56],
        'shop-awning-post',
      );
    }
    const signY = Math.min(height - 0.22, awningY + 0.18);
    box(palette.wood, [0.92, 0.28, 0.09], [doorX, signY, frontZ + 0.04], 'shop-sign', 'base');
    box(signTextMaterial('دكان') || palette.shutter, [0.42, 0.16, 0.035], [doorX, signY, frontZ + 0.10], 'shop-sign-emblem');
    box(palette.wood, [0.38, 0.32, 0.32], [width * 0.32, 0.22, frontZ + 0.18], 'shop-crate');
    box(palette.wood, [0.30, 0.26, 0.30], [width * 0.32 - 0.42, 0.18, frontZ + 0.18], 'shop-crate-small');
  }

  if (variant === 'workshop') {
    for (const side of [-1, 1]) {
      box(palette.wood, [0.10, height, 0.10], [side * (width / 2 - 0.12), height / 2, frontZ], 'workshop-timber');
    }
    box(palette.wood, [width, 0.12, 0.12], [0, height - 0.18, frontZ], 'workshop-beam');
    box(palette.wood, [width, 0.10, 0.12], [0, Math.max(2.55, height * 0.52), frontZ], 'workshop-beam-low');
    const chimneyX = width * 0.27;
    const chimneyZ = -depth * 0.22;
    const placedChimney = placeAsset('factory-chimney', {
      position: [chimneyX, height - 0.08, chimneyZ],
      size: [0.46, 1.30, 0.46],
      name: `${id}-workshop-chimney`,
      detail: 'base',
      part: 'factory-chimney',
    });
    if (!placedChimney) {
      box(palette.trim, [0.38, 1.25, 0.38], [chimneyX, height + 0.55, chimneyZ], 'workshop-chimney', 'base');
      box(palette.trim, [0.48, 0.12, 0.48], [chimneyX, height + 1.20, chimneyZ], 'workshop-chimney-cap');
    }
    box(palette.wood, [1.0, 0.12, 0.42], [width * 0.25, 0.72, frontZ + 0.28], 'workshop-bench');
    for (const side of [-1, 1]) {
      box(palette.wood, [0.08, 0.68, 0.08], [width * 0.25 + side * 0.40, 0.34, frontZ + 0.28], 'workshop-bench-leg');
    }
  }

  if (variant === 'villa') {
    const door = getDoorSpec(building);
    const balconySpec = getBalconySpec(building);
    const balconyWidth = balconySpec?.width ?? Math.min(width * 0.72, 2.2);
    if (height >= 4) {
      const balconyY = balconySpec?.y ?? Math.max(2.65, INTERIOR_FLOOR_HEIGHT + door.height + 0.25);
      box(palette.trim, [balconyWidth, 0.12, 0.65], [0, balconyY, frontZ + 0.32], 'villa-balcony', 'base');
      for (const x of [-balconyWidth / 2, 0, balconyWidth / 2]) {
        box(palette.shutter, [0.06, 0.62, 0.06], [x, balconyY + 0.34, frontZ + 0.58], 'villa-balcony-post');
      }
      box(palette.shutter, [balconyWidth, 0.07, 0.07], [0, balconyY + 0.62, frontZ + 0.58], 'villa-balcony-rail');
      for (const side of [-1, 1]) {
        const columnHeight = Math.max(0.5, balconyY - 0.10);
        cylinder(palette.trim, [0.09], columnHeight, 10, [doorX + side * 0.62, columnHeight / 2, frontZ + 0.18], 'villa-column');
        box(palette.trim, [0.28, 0.12, 0.28], [doorX + side * 0.62, balconyY - 0.15, frontZ + 0.18], 'villa-capital');
      }
    } else {
      // A single-storey villa gets a portico above the door, not a balcony
      // floating across the entrance at head height.
      const canopyY = Math.min(height - 0.08, Math.max(2.55, INTERIOR_FLOOR_HEIGHT + door.height + 0.20));
      const columnHeight = Math.max(0.5, canopyY - 0.10);
      for (const side of [-1, 1]) {
        cylinder(palette.trim, [0.09], columnHeight, 10, [doorX + side * 0.62, columnHeight / 2, frontZ + 0.18], 'villa-column');
        box(palette.trim, [0.28, 0.12, 0.28], [doorX + side * 0.62, canopyY - 0.15, frontZ + 0.18], 'villa-capital');
      }
      box(palette.roof, [1.55, 0.10, 0.65], [doorX, canopyY, frontZ + 0.28], palette.roofStyle === 'flat' ? 'villa-canopy' : 'villa-balcony', 'base');
      if (palette.roofStyle === 'flat') {
        const terraceY = height + 0.18;
        box(palette.trim, [balconyWidth, 0.12, 0.65], [0, terraceY, -depth * 0.18], 'villa-balcony', 'base');
        box(palette.shutter, [balconyWidth, 0.07, 0.07], [0, terraceY + 0.48, -depth * 0.18 + 0.30], 'villa-balcony-rail');
      }
    }
    if (palette.roofStyle === 'flat') {
      const pergolaY = height + 0.48;
      for (const side of [-1, 1]) {
        box(palette.wood, [0.07, 0.65, 0.07], [side * width * 0.28, pergolaY, -depth * 0.20], 'villa-pergola-post');
      }
      box(palette.wood, [width * 0.62, 0.08, 0.08], [0, pergolaY + 0.65, -depth * 0.20], 'villa-pergola-beam');
    }
    sphere(palette.leaf, 0.28, [-width * 0.35, 0.35, frontZ + 0.18], 'villa-garden');
  }

  if (variant === 'bathhouse') {
    for (const side of [-1, 1]) {
      cylinder(palette.trim, [0.10], 1.55, 10, [doorX + side * 0.78, 0.98, frontZ + 0.18], 'bath-column', 'base');
      box(palette.trim, [0.28, 0.12, 0.28], [doorX + side * 0.78, 1.78, frontZ + 0.18], 'bath-capital');
    }
    const bathDoor = getDoorSpec(building);
    const bathSignY = Math.min(height - 0.25, INTERIOR_FLOOR_HEIGHT + bathDoor.height + 0.28);
    box(palette.wood, [0.86, 0.28, 0.08], [doorX, bathSignY, frontZ - 0.07], 'bath-sign', 'base');
    box(signTextMaterial('حمّام') || palette.shutter, [0.6, 0.17, 0.035], [doorX, bathSignY, frontZ - 0.012], 'bath-sign-emblem');
    const basinX = width * 0.32;
    const basinZ = frontZ + 0.25;
    cylinder(palette.trim, [0.42, 0.46], 0.20, 16, [basinX, 0.18, basinZ], 'bath-basin', 'base');
    cylinder(palette.water, [0.34], 0.035, 16, [basinX, 0.30, basinZ], 'bath-water');
    torus(palette.trim, 0.42, 0.05, [basinX, 0.31, basinZ], 'bath-basin-rim');
    if (building.type !== 'dome') {
      sphere(palette.dome, Math.min(0.48, width * 0.18), [0, height + 0.35, 0], 'bath-dome', 'base', [1, 0.65, 1]);
    }
  }

  if (variant === 'watchtower') {
    const balconyY = height * 0.68;
    const balconyWidth = width * 0.90;
    box(palette.wood, [balconyWidth, 0.12, 0.65], [0, balconyY, frontZ + 0.30], 'watch-balcony', 'base');
    for (const x of [-balconyWidth / 2, 0, balconyWidth / 2]) {
      box(palette.wood, [0.06, 0.62, 0.06], [x, balconyY + 0.34, frontZ + 0.56], 'watch-balcony-post');
    }
    box(palette.wood, [balconyWidth, 0.07, 0.07], [0, balconyY + 0.62, frontZ + 0.56], 'watch-balcony-rail');
    box(palette.window, [0.42, 0.52, 0.12], [0, height * 0.84, frontZ], 'watch-window', 'base');
    box(palette.window, [0.12, 0.52, 0.42], [width / 2 + 0.07, height * 0.78, 0], 'watch-side-window', 'base');
    const poleY = height + (building.roofHeight || 0.8) + 0.65;
    cylinder(palette.wood, [0.035], 1.3, 8, [width * 0.28, poleY, 0], 'watch-flagpole', 'base');
    box(palette.shutter, [0.65, 0.32, 0.04], [width * 0.28 + 0.32, poleY + 0.45, 0], 'watch-flag');
    if (palette.roofStyle === 'flat') {
      for (const x of [-width * 0.38, 0, width * 0.38]) {
        box(palette.trim, [0.25, 0.35, 0.25], [x, height + 0.35, depth / 2], 'watch-battlement', 'base');
      }
    }
  }

  if (variant === 'boathouse') {
    box(palette.wood, [1.0, 0.12, 1.0], [doorX, 0.16, frontZ + 0.52], 'boat-ramp', 'base', [-0.12, 0, 0]);
    for (const side of [-1, 1]) {
      box(palette.wood, [0.08, 0.55, 0.08], [doorX + side * 0.42, 0.28, frontZ + 0.88], 'boat-ramp-post');
    }
    const buoyPlaced = placeAsset('lifebuoy', {
      position: [width * 0.35, 0.30, frontZ + 0.24],
      size: [0.55, 0.59, 0.12],
      name: 'boat-lifebuoy',
      detail: 'high',
    });
    if (!buoyPlaced) {
      sphere(palette.shutter, 0.18, [width * 0.35, 0.32, frontZ + 0.22], 'boat-buoy', 'high', [1, 1.2, 1]);
      torus(palette.wood, 0.22, 0.025, [width * 0.35, 0.20, frontZ + 0.22], 'boat-rope');
    }
  }

  if (variant === 'lighthouse') {
    const roofRise = palette.roofStyle === 'hip' || palette.roofStyle === 'gable'
      ? (building.roofHeight || 0.9)
      : 0.25;
    const lanternBaseY = height + roofRise;
    const lanternWidth = Math.min(Math.max(Math.min(width, depth) * 0.5, 1.2), 2.3);
    const lanternSize = assetSizeFor('lighthouse-lantern', lanternWidth);
    // The shaft is an open tapered tube (top radius = min(w,d)*0.42*0.82),
    // so the crown needs a corbelled drum that caps the opening and seats
    // the gallery slab: without it the harvested lantern floats ~0.2 m
    // above the rim and reads as a garden gazebo on a silo.
    const shaftTopRadius = Math.min(width, depth) * 0.42 * 0.82;
    cylinder(
      palette.wall,
      [lanternWidth * 0.42, shaftTopRadius + 0.05],
      0.55,
      20,
      [0, height - 0.02, 0],
      'lighthouse-drum',
      'base',
    );
    const lanternY = lanternBaseY - 0.01;
    const placedLantern = placeAsset('lighthouse-lantern', {
      position: [0, lanternY, 0],
      size: lanternSize,
      name: `${id}-lighthouse-lantern`,
      detail: 'base',
      part: 'lighthouse-lantern',
    });
    if (placedLantern) {
      // Glazed lamp room inside the colonnade: the dark glass cylinder turns
      // the open column ring into a real lantern room (the columns read as
      // its frame), instead of see-through pergola bays.
      const glassBottomY = lanternY + lanternSize[1] * 0.13;
      const glassHeight = lanternSize[1] * 0.45;
      cylinder(
        palette.window,
        [lanternWidth * 0.315],
        glassHeight,
        20,
        [0, glassBottomY + glassHeight / 2, 0],
        'lighthouse-lamp-glass',
        'base',
      );
      sphere(
        palette.light,
        Math.max(0.07, lanternWidth * 0.045),
        [0, lanternY + lanternSize[1] + 0.02, 0],
        'lighthouse-beacon',
      );
    } else {
      cylinder(palette.trim, [0.48, 0.55], 0.35, 16, [0, lanternBaseY + 0.15, 0], 'lighthouse-base', 'base');
      cylinder(palette.wall, [0.38], 1.1, 16, [0, lanternBaseY + 0.85, 0], 'lighthouse-stem', 'base');
      cylinder(palette.window, [0.32], 0.65, 16, [0, lanternBaseY + 1.65, 0], 'lighthouse-lantern', 'base');
      cylinder(palette.light, [0.20], 0.45, 12, [0, lanternBaseY + 1.65, 0], 'lighthouse-light');
      torus(palette.trim, 0.40, 0.05, [0, lanternBaseY + 1.98, 0], 'lighthouse-ring', 'base');
      cylinder(palette.roof, [0.05, 0.42], 0.35, 16, [0, lanternBaseY + 2.15, 0], 'lighthouse-cap', 'base');
      sphere(palette.light, 0.09, [0, lanternBaseY + 2.38, 0], 'lighthouse-beacon');
    }
  }

  if (variant === 'tavern') {
    const door = getDoorSpec(building);
    const awningY = Math.min(height - 0.12, Math.max(2.45, INTERIOR_FLOOR_HEIGHT + door.height + 0.22));
    const awningWidth = Math.min(width * 0.76, 2.6);
    box(palette.roof, [awningWidth, 0.09, 0.68], [doorX, awningY, frontZ + 0.30], 'tavern-awning', 'base', [0.10, 0, 0]);
    for (const side of [-1, 1]) {
      box(palette.wood, [0.07, awningY, 0.07], [doorX + side * awningWidth * 0.42, awningY / 2, frontZ + 0.56], 'tavern-porch-post');
    }
    const signY = Math.min(height - 0.24, awningY + 0.24);
    box(palette.wood, [1.0, 0.30, 0.09], [doorX, signY, frontZ + 0.05], 'tavern-sign', 'base');
    box(signTextMaterial('حانة') || palette.shutter, [0.72, 0.18, 0.035], [doorX, signY, frontZ + 0.11], 'tavern-sign-emblem');
    sphere(palette.light, 0.12, [doorX - width * 0.28, signY - 0.36, frontZ + 0.16], 'tavern-lantern', 'high', [1, 1.25, 1]);
    for (const side of [-1, 1]) {
      const x = side * width * 0.34;
      cylinder(palette.wood, [0.17, 0.20], 0.46, 12, [x, 0.48, -depth * 0.25], 'tavern-barrel', 'base');
      torus(palette.trim, 0.18, 0.018, [x, 0.48, -depth * 0.25], 'tavern-barrel-rim');
    }
  }

  if (variant === 'granary') {
    const binHeight = Math.min(1.25, Math.max(0.65, height * 0.42));
    for (const side of [-1, 1]) {
      cylinder(
        palette.wood,
        [0.25, 0.29],
        binHeight,
        12,
        [side * width * 0.22, INTERIOR_FLOOR_HEIGHT + binHeight / 2, -depth * 0.24],
        'granary-bin',
        'base',
      );
      cylinder(palette.trim, [0.27], 0.08, 12, [side * width * 0.22, INTERIOR_FLOOR_HEIGHT + binHeight + 0.04, -depth * 0.24], 'granary-bin-lid');
    }
    box(palette.wood, [1.25, 0.12, 0.12], [0, height + 0.42, -depth * 0.18], 'granary-hoist', 'base');
    cylinder(palette.trim, [0.025], 0.85, 8, [width * 0.28, height + 0.02, -depth * 0.18], 'granary-hoist-rope');
    for (const side of [-1, 1]) {
      sphere(palette.shutter, 0.20, [side * width * 0.34, 0.34, frontZ + 0.16], 'granary-sack', 'high', [0.85, 1.1, 0.85]);
    }
  }

  if (variant === 'inn') {
    const door = getDoorSpec(building);
    const porchY = Math.min(height - 0.10, Math.max(2.50, INTERIOR_FLOOR_HEIGHT + door.height + 0.20));
    const porchWidth = Math.min(width * 0.82, 2.8);
    box(palette.roof, [porchWidth, 0.11, 0.78], [doorX, porchY, frontZ + 0.32], 'inn-porch', 'base');
    for (const side of [-1, 1]) {
      cylinder(palette.wood, [0.075], porchY - 0.10, 10, [doorX + side * porchWidth * 0.40, (porchY - 0.10) / 2, frontZ + 0.58], 'inn-porch-column');
      sphere(palette.leaf, 0.24, [side * width * 0.38, 0.34, frontZ + 0.18], 'inn-planter', 'high', [1, 0.8, 1]);
    }
    box(palette.wood, [0.86, 0.28, 0.09], [doorX, Math.min(height - 0.22, porchY + 0.22), frontZ + 0.06], 'inn-sign', 'base');
    box(signTextMaterial('نزل') || palette.shutter, [0.38, 0.15, 0.035], [doorX, Math.min(height - 0.22, porchY + 0.22), frontZ + 0.12], 'inn-sign-emblem');
  }

  if (variant === 'factory') {
    const chimneyX = -width * 0.28;
    const chimneyZ = -depth * 0.22;
    const chimneyHeight = Math.min(2.0, Math.max(1.35, height * 0.32));
    const placedChimney = placeAsset('factory-chimney', {
      position: [chimneyX, height - 0.28, chimneyZ],
      size: [0.68, chimneyHeight, 0.68],
      name: `${id}-factory-chimney`,
      detail: 'base',
      part: 'factory-chimney',
    });
    if (!placedChimney) {
      box(palette.trim, [0.44, 1.75, 0.44], [chimneyX, height + 0.78, chimneyZ], 'factory-chimney', 'base');
      box(palette.trim, [0.54, 0.12, 0.54], [chimneyX, height + 1.70, chimneyZ], 'factory-chimney-cap');
    }
    cylinder(palette.trim, [0.10], depth * 0.72, 12, [width / 2 + 0.12, 0.68, 0], 'factory-pipe', 'base', [Math.PI / 2, 0, 0]);
    const gearX = width * 0.30;
    const gearY = 0.78;
    torus(palette.shutter, 0.31, 0.055, [gearX, gearY, frontZ + 0.12], 'factory-gear', 'base', [0, 0, 0]);
    box(palette.wood, [width * 0.64, 0.12, 0.46], [0, 0.58, -depth * 0.27], 'factory-loading-dock', 'base');
  }

  if (variant === 'observatory') {
    const pitchedRoof = palette.roofStyle === 'hip' || palette.roofStyle === 'gable';
    const roofHeight = building.roofHeight || 0.9;
    // The dome is sized around the pier refractor it houses: wide enough
    // that the tube, finder and counterweights swing clear of the shell,
    // and raised on a taller turret drum so the pier stands on the drum
    // floor with the tube pivot near the dome centre, as in real
    // observatories. The widened slit baked into the dome part clears
    // the tube diameter plus the finder riding on top of it.
    const domeWidth = Math.min(Math.max(Math.min(width, depth) * 0.62, 1.8), 4.0);
    const domeBaseY = height + (pitchedRoof ? roofHeight + 0.19 : 0.63) + domeWidth * 0.12;
    const domeSize = assetSizeFor('observatory-dome', domeWidth);
    // A round turret drum carries the dome out of the roof: it pierces the
    // pitched slopes (or the flat slab) instead of balancing the shell on a
    // floating square pad. A round corbel ring flares from the drum top to
    // the dome skirt, so nothing overhangs the roof slopes at the corners.
    const drumBottomY = pitchedRoof ? height + 0.02 : height - 0.25;
    const drumTopY = domeBaseY - 0.08;
    cylinder(
      palette.wall,
      [domeWidth * 0.54, domeWidth * 0.60],
      drumTopY - drumBottomY,
      24,
      [0, (drumTopY + drumBottomY) / 2, 0],
      'observatory-drum',
      'base',
    );
    cylinder(
      palette.trim,
      [domeWidth * 0.56, domeWidth * 0.64],
      0.14,
      24,
      [0, domeBaseY - 0.07, 0],
      'observatory-platform',
      'base',
    );
    const domePlaced = placeAsset('observatory-dome', {
      position: [0, domeBaseY, 0],
      size: domeSize,
      name: `${id}-observatory-dome`,
      detail: 'base',
      part: 'observatory-dome',
    });
    if (!domePlaced) {
      sphere(palette.wall, domeWidth * 0.5, [0, domeBaseY, 0], 'observatory-dome', 'base', [1, 0.62, 1]);
    }
    // Pier-mounted equatorial refractor modelled at dome scale. A
    // tripod toy telescope hides inside the shell and only a dark tip
    // reads through the slit, so the instrument is built like the real
    // thing: a long pale tube on a concrete pier with a tilted polar
    // housing, declination shaft, counterweights and a finder scope.
    // The tube pitches ~42 degrees toward the slit (+Z) and balances
    // mostly forward of the mount axis, so the dew shield and objective
    // emerge well clear of the shell through the slit instead of lying
    // along it, as in real observatory photographs.
    const domeH = domeSize[1];
    const elevation = 0.733; // 42 degrees above the horizon, toward +Z
    const axisY = Math.sin(elevation);
    const axisZ = Math.cos(elevation);
    const tubeTilt = Math.PI / 2 - elevation; // cylinder +Y tips toward +Z
    const pivotY = domeBaseY + domeH * 0.52;
    // Point at `along` metres along the tube axis from the mount pivot
    // and `perp` metres across it (positive rides over the top of the tube).
    const tubePoint = (along, perp = 0) => [
      0,
      pivotY + axisY * along + axisZ * perp,
      axisZ * along - axisY * perp,
    ];
    const tubeLength = domeH * 1.45;
    const tubeRadius = domeWidth * 0.05;
    box(
      palette.trim,
      [domeWidth * 0.3, domeH * 0.09, domeWidth * 0.3],
      [0, domeBaseY + domeH * 0.045, -domeWidth * 0.03],
      'observatory-pier-base',
      'base',
    );
    cylinder(
      palette.wall,
      [domeWidth * 0.085, domeWidth * 0.12],
      domeH * 0.56,
      20,
      [0, domeBaseY + domeH * 0.26, -domeWidth * 0.03],
      'observatory-pier',
      'base',
    );
    cylinder(
      palette.wood,
      [domeWidth * 0.052],
      tubeLength * 0.4,
      16,
      tubePoint(-tubeLength * 0.02),
      'observatory-mount',
      'base',
      [tubeTilt, 0, 0],
    );
    cylinder(
      palette.wood,
      [domeWidth * 0.022],
      domeWidth * 0.22,
      12,
      tubePoint(tubeLength * 0.34),
      'observatory-declination-shaft',
      'base',
      [-elevation, 0, 0],
    );
    cylinder(
      palette.wood,
      [domeWidth * 0.016],
      domeH * 0.42,
      10,
      tubePoint(tubeLength * 0.02, -domeH * 0.2),
      'observatory-counterweight-shaft',
      'base',
      [-elevation, 0, 0],
    );
    for (const drop of [0.31, 0.4]) {
      cylinder(
        palette.window,
        [domeWidth * 0.062],
        domeH * 0.07,
        16,
        tubePoint(tubeLength * 0.02, -domeH * drop),
        'observatory-counterweight',
        'base',
        [-elevation, 0, 0],
      );
    }
    cylinder(
      palette.trim,
      [tubeRadius, tubeRadius * 0.95],
      tubeLength,
      20,
      tubePoint(tubeLength * 0.24),
      'observatory-telescope',
      'base',
      [tubeTilt, 0, 0],
    );
    cylinder(
      palette.window,
      [tubeRadius * 1.16],
      tubeLength * 0.17,
      20,
      tubePoint(tubeLength * 0.655),
      'observatory-dewshield',
      'base',
      [tubeTilt, 0, 0],
    );
    cylinder(
      palette.wood,
      [tubeRadius * 1.08],
      tubeLength * 0.02,
      20,
      tubePoint(tubeLength * 0.738),
      'observatory-objective',
      'base',
      [tubeTilt, 0, 0],
    );
    for (const ringAt of [0.34, 0.54]) {
      cylinder(
        palette.wood,
        [tubeRadius * 1.1],
        tubeLength * 0.05,
        20,
        tubePoint(tubeLength * ringAt),
        'observatory-tube-ring',
        'base',
        [tubeTilt, 0, 0],
      );
    }
    cylinder(
      palette.trim,
      [tubeRadius * 0.26],
      tubeLength * 0.36,
      12,
      tubePoint(tubeLength * 0.34, tubeRadius * 1.55),
      'observatory-finder',
      'base',
      [tubeTilt, 0, 0],
    );
    cylinder(
      palette.window,
      [tubeRadius * 0.3],
      tubeLength * 0.05,
      12,
      tubePoint(tubeLength * 0.54, tubeRadius * 1.55),
      'observatory-finder-tip',
      'base',
      [tubeTilt, 0, 0],
    );
    cylinder(
      palette.window,
      [tubeRadius * 0.3, tubeRadius * 0.4],
      tubeLength * 0.07,
      12,
      tubePoint(-tubeLength * 0.295),
      'observatory-eyepiece',
      'base',
      [tubeTilt, 0, 0],
    );
    box(palette.window, [0.48, 0.30, 0.04], [width * 0.28, height * 0.72, frontZ - 0.035], 'observatory-star-chart', 'high');
  }

  if (variant === 'castle') {
    const door = getDoorSpec(building);
    for (const side of [-1, 1]) {
      for (const x of [-width * 0.36, 0, width * 0.36]) {
        box(palette.trim, [0.32, 0.58, 0.32], [x, height + 0.78, side * (depth / 2 - 0.16)], 'castle-battlement', 'base');
      }
      const towerX = side * (width / 2 - 0.18);
      const towerZ = depth / 2 - 0.18;
      const towerHeight = height + 0.95;
      cylinder(palette.wall, [0.32, 0.38], towerHeight, 12, [towerX, towerHeight / 2, towerZ], 'castle-corner-tower', 'base');
      cylinder(palette.trim, [0.39], 0.14, 12, [towerX, towerHeight + 0.07, towerZ], 'castle-tower-cap');
      box(palette.trim, [0.14, door.height + 0.20, 0.18], [door.x + side * (door.width / 2 + 0.12), (door.height + 0.20) / 2, door.z + 0.08], 'castle-gate-post', 'base');
    }
    box(palette.trim, [door.width + 0.50, 0.16, 0.22], [door.x, door.height + 0.36, door.z + 0.08], 'castle-gate-lintel', 'base');
    cylinder(palette.wood, [0.035], 1.55, 8, [width * 0.28, height + 1.05, 0], 'castle-flagpole', 'base');
    box(palette.shutter, [0.58, 0.32, 0.04], [width * 0.28 + 0.29, height + 1.58, 0], 'castle-banner');
  }

  // Lot cladding: door path and planting,
  // sized from neighbour clearances (getLotSpec) so pieces stay on the
  // plot. Path slabs and planting follow sampled terrain when the caller
  // supplies a lotHeightSampler (both settlement renderers do).
  const lot = getLotSpec(building);
  if (lot) {
    const lotSampler = typeof materials?.lotHeightSampler === 'function' ? materials.lotHeightSampler : null;
    const baseY = building.position?.y || 0;
    const groundYAt = (lx, lz) => {
      if (lotSampler && building.position) {
        const w = localToWorld(building, lx, lz);
        const h = lotSampler(w.x, w.z);
        if (Number.isFinite(h)) return h - baseY;
      }
      return -0.14;
    };
    const pathMaterial = materials?.path || palette.trim;

    // Stepped slabs from the threshold out to the street.
    const segs = 4;
    const segLen = lot.path.length / segs;
    for (let i = 0; i < segs; i++) {
      const zA = lot.path.z0 + segLen * i;
      const zB = zA + segLen;
      const yA = groundYAt(lot.path.x, zA);
      const yB = groundYAt(lot.path.x, zB);
      const pitch = Math.atan2(yA - yB, segLen);
      box(pathMaterial, [lot.path.width, 0.07, segLen + 0.05],
        [lot.path.x, (yA + yB) / 2 + 0.045, (zA + zB) / 2],
        'lot-path', 'base', [pitch, 0, 0]);
    }

    if (lot.planting) {
      for (let i = 0; i < lot.planting.spots.length; i++) {
        const spot = lot.planting.spots[i];
        const gy = groundYAt(spot.x, spot.z);
        const v = hashUnit(id, `lot-plant-spot-${i}`);
        if (spot.big) {
          const hgt = 1.5 + v * 0.5;
          cylinder(palette.wood, [0.09, 0.13], hgt, 7,
            [spot.x, gy + hgt / 2 - 0.1, spot.z], 'lot-tree-trunk', 'base');
          sphere(palette.leaf, 0.85 + v * 0.3,
            [spot.x, gy + hgt + 0.5, spot.z], 'lot-tree-canopy', 'base', [1, 0.85, 1]);
          sphere(palette.leaf, 0.55,
            [spot.x + 0.45, gy + hgt + 0.2, spot.z + 0.2], 'lot-tree-canopy-side', 'base', [1, 0.8, 1]);
        } else {
          const r = 0.32 + v * 0.22;
          sphere(palette.leaf, r, [spot.x, gy + r * 0.55, spot.z], 'lot-bush', 'base', [1, 0.72, 1]);
        }
      }
    }
  }

  if (!building.gtaInterior) addBuildingInterior(kit, group, building, materials);
  return group;
}
