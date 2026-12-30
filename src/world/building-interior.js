import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildingContains, buildingCorners, localToWorld } from './building-geometry.js';
import { hash32, hashUnit, seededRandom } from './random.js';

/** Shared architectural dimensions for the enterable building shell. */
export const INTERIOR_WALL_THICKNESS = 0.18;
export const INTERIOR_FLOOR_HEIGHT = 0.25;
export const INTERIOR_PLAYER_RADIUS = 0.14;
export const INTERIOR_PLAYER_HEIGHT = 1.4;

export function courtyardDimensions(building) {
  // Keep substantial side/end wings, but leave a usable open court rather than
  // the old 36% strip that was mostly too small for furniture and movement.
  const openingWidth = Math.max(0.2, Math.min(
    building.width - 0.36,
    Math.max(1.1, building.width * 0.58),
  ));
  const openingDepth = Math.max(0.2, Math.min(
    building.depth - 0.36,
    Math.max(1.1, building.depth * 0.60),
  ));
  return {
    openingWidth,
    openingDepth,
    sideWidth: (building.width - openingWidth) / 2,
    endDepth: (building.depth - openingDepth) / 2,
  };
}

export function worldToBuildingLocal(building, x, z) {
  const dx = x - building.position.x;
  const dz = z - building.position.z;
  const cosine = Math.cos(building.rotation || 0);
  const sine = Math.sin(building.rotation || 0);
  return {
    x: dx * cosine - dz * sine,
    z: dx * sine + dz * cosine,
  };
}

/**
 * Entrance steps for a downhill door. Buildings sit at their highest
 * corner height, so on a slope the front door's threshold can float
 * above the ground/road; stone treads bridge from the threshold down
 * to the terrain the toes land on. `ground` is terrain height
 * relative to the building base: either a scalar (constant profile,
 * the legacy/test path) or a function localZ -> localY sampling the
 * facing ray from the facade outward. Returns null when the ground
 * at the wall is essentially level with the threshold (< 0.10m drop:
 * the plinth alone grounds such a door). Visual only: steps live
 * outside the footprint and never affect collision or interiors.
 *
 * Consistency: every staircase uses even risers (~0.18m target) from
 * sill to landing, sized by the drop at its own toe (refined against
 * the profile), with uniform 0.34m treads whose blocks bury into
 * their own footprint's slope. The old fixed 0.26m rhythm with a
 * -0.02 first tread ended in an arbitrary final cliff (0.06-0.35m by
 * house), which read as mismatched, improvised blocks house to house.
 */
export function getDoorStepSpec(building, groundLocalY) {
  if (!building) return null;
  const door = getDoorSpec(building);
  const probe = typeof groundLocalY === 'function' ? groundLocalY : () => groundLocalY;
  const facadeZ = building.depth / 2;
  const wallZ = facadeZ + 0.11;
  const gWall = probe(wallZ);
  if (!Number.isFinite(gWall)) return null;
  const dropWall = -gWall;
  if (dropWall < 0.10) return null;
  const safeProbe = (localZ) => {
    const y = probe(localZ);
    return Number.isFinite(y) ? y : gWall;
  };
  const width = Math.min(Math.max(door.width + 0.5, 1.1), Math.max(0.6, building.width - 0.3));
  const RISER_TARGET = 0.18;
  const TREAD_D = 0.34;
  const MAX_TREADS = 8;
  // Risers including the landing step down to the terrain at the toe.
  const countForDrop = (drop) => Math.min(MAX_TREADS, Math.max(1, Math.round(drop / RISER_TARGET) - 1));
  let count = countForDrop(dropWall);
  let dropUse = dropWall;
  for (let iter = 0; iter < 3; iter += 1) {
    const refined = Math.max(-safeProbe(wallZ + count * TREAD_D), dropWall * 0.55);
    const next = countForDrop(refined);
    dropUse = refined;
    if (next === count) break;
    count = next;
  }
  let treadD = TREAD_D;
  let frontZ = wallZ;
  let lipTop = null;
  // Entrance steps belong to the lot, never to the street: the toe
  // must stop a margin inside the road edge / plaza rim the door
  // serves (frontageGap, measured door-to-edge in the layout).
  // Unmeasured buildings keep the legacy reach. When no full tread
  // fits past the facade offset, one threshold stone sits flush
  // with the front wall, as deep as the lot allows; when the facade
  // is effectively at the street edge, the plinth alone grounds the
  // door and no step is projected at all.
  if (Number.isFinite(building.frontageGap)) {
    const toeRoom = building.frontageGap - 0.25;
    if (toeRoom < 0.05) return null;
    const fit = Math.floor((toeRoom - 0.11) / TREAD_D);
    if (fit >= 1 && fit < count) {
      count = fit;
      dropUse = Math.max(-safeProbe(wallZ + count * TREAD_D), dropWall * 0.55);
    } else if (fit < 1) {
      count = 1;
      treadD = toeRoom;
      frontZ = facadeZ;
      lipTop = -0.02;
    }
  }
  const riser = lipTop === null ? dropUse / (count + 1) : 0;
  const steps = [];
  for (let i = 0; i < count; i += 1) {
    const topY = lipTop === null ? -riser * (i + 1) : lipTop;
    const zBack = frontZ + i * treadD;
    const zFront = zBack + treadD;
    const bottomY = Math.min(safeProbe(zBack), safeProbe(zFront)) - 0.25;
    const h = Math.max(0.3, topY - bottomY);
    steps.push({
      w: width,
      h,
      d: treadD,
      x: door.x,
      y: topY - h / 2,
      z: zBack + treadD / 2,
      topY,
    });
  }
  return { steps, run: treadD * count, groundLocalY: gWall };
}

export function getDoorSpec(building) {
  const lighthouse = building.variant === 'lighthouse';
  const radius = lighthouse ? Math.min(building.width, building.depth) * 0.42 : 0;
  const width = Math.min(1.05, Math.max(0.58, Math.min(building.width, building.depth) * 0.32));
  const height = Math.max(0.5, Math.min(2.15, building.height - INTERIOR_FLOOR_HEIGHT - 0.12));
  const maxOffset = Math.max(0, building.width / 2 - width / 2 - 0.16);
  const requestedX = (building.type === 'courtyard' || building.type === 'manor') || lighthouse ? 0 : (building.doorOffset || 0);
  return {
    x: Math.max(-maxOffset, Math.min(maxOffset, requestedX)),
    z: lighthouse ? radius : building.depth / 2,
    width,
    height,
    radius,
  };
}

export function createLighthouseWallGeometry(building, inner = false) {
  const door = getDoorSpec(building);
  const thickness = INTERIOR_WALL_THICKNESS;
  const radius = Math.max(0.12, door.radius - (inner ? thickness : 0));
  const topRadius = radius * 0.82;
  const halfAngle = Math.min(0.85, door.width / Math.max(0.2, door.radius * 2));
  const lowerHeight = Math.min(INTERIOR_FLOOR_HEIGHT + door.height, building.height);
  const upperHeight = Math.max(0, building.height - lowerHeight);
  const radiusAtDoor = radius + (topRadius - radius) * (lowerHeight / Math.max(0.01, building.height));
  const lower = new THREE.CylinderGeometry(
    radiusAtDoor,
    radius,
    lowerHeight,
    24,
    1,
    true,
    halfAngle,
    Math.PI * 2 - halfAngle * 2,
  );
  // Callers place this geometry at y = building.height / 2. Keep the
  // authored cylinder centred around that origin instead of translating it
  // twice and covering the lantern above the tower.
  lower.translate(0, lowerHeight / 2 - building.height / 2, 0);
  if (upperHeight < 0.001) return lower;
  // Keep the shaft open at the floor transition. The interior ceiling is
  // added separately at the top of the room; a cap here would create a
  // misleading solid disk halfway up the lighthouse.
  const upper = new THREE.CylinderGeometry(
    topRadius,
    radiusAtDoor,
    upperHeight,
    24,
    1,
    true,
  );
  upper.translate(0, lowerHeight + upperHeight / 2 - building.height / 2, 0);
  const geometry = mergeGeometries([lower, upper], false);
  lower.dispose();
  upper.dispose();
  if (!geometry) throw new Error('Could not create lighthouse wall geometry');
  geometry.computeVertexNormals();
  return geometry;
}

function rect(x, z, w, d, minY, maxY, kind = 'wall') {
  return { x, z, w, d, minY, maxY, kind };
}

function wallThickness(building) {
  return Math.min(INTERIOR_WALL_THICKNESS, building.width * 0.12, building.depth * 0.12);
}

const interiorWallCache = new WeakMap();

/** Warm-tinted clone of a facade wall material for interior shell faces. */
export function getInteriorWallMaterial(baseMaterial) {
  if (!baseMaterial) return baseMaterial;
  let material = interiorWallCache.get(baseMaterial);
  if (!material) {
    material = baseMaterial.clone();
    material.color = baseMaterial.color.clone().multiply(new THREE.Color(1.0, 0.9, 0.74));
    interiorWallCache.set(baseMaterial, material);
  }
  return material;
}

let emberMaterial = null;
/** Glowing coals for fireplaces; one shared material keeps merged buckets few. */
const canvasMaterialCache = new Map();
/** Muted canvas paints for seeded wall pictures (shared, bake-friendly). */
function canvasMaterial(color) {
  let material = canvasMaterialCache.get(color);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0 });
    canvasMaterialCache.set(color, material);
  }
  return material;
}

function getEmberMaterial() {
  if (!emberMaterial) {
    emberMaterial = new THREE.MeshStandardMaterial({
      color: 0x351708,
      emissive: 0xff6a1a,
      emissiveIntensity: 1.7,
      roughness: 1,
    });
  }
  return emberMaterial;
}

function storyCount(building) {
  return Math.max(1, Math.floor(building.floors || Math.max(1, Math.round(building.height / 2.8))));
}

/**
 * Cap on interior window/story loops. The capital landmarks are
 * 1000-floor towers; windows are derived over at most this many
 * room stories (the facade proxy carries the same capped count, so
 * the GTA mapping stays consistent), keeping derivation cheap no
 * matter how tall a facade is. Story heights simply widen into
 * tall bands on the rare oversize buildings.
 */
const MAX_INTERIOR_STORIES = 12;

/**
 * Facade-shaped stand-in for a GTA pseudo room. The pseudo building
 * records its facade's measurements at assignment time (see
 * assignGtaInteriors); dressing specs (windows, balconies) are computed
 * once on the facade and mapped proportionally into the room, so the
 * window you see from the street is the window you stand beside inside.
 */
function facadeProxyFor(building) {
  if (!building?.facadeId || !building.facadeWidth) return null;
  return {
    id: building.facadeId,
    variant: building.variant,
    type: building.type,
    width: building.facadeWidth,
    depth: building.facadeDepth,
    height: building.facadeHeight,
    floors: building.facadeFloors,
    roofStyle: building.facadeRoofStyle || building.roofStyle,
    doorOffset: (building.doorOffset || 0)
      * (building.facadeWidth / Math.max(1, building.width || building.facadeWidth)),
    wallTone: building.facadeWallTone || 0,
    massing: building.facadeMassing || null,
  };
}

/**
 * Balcony dressing shared by the facade kit and the interior: slab size,
 * height, and centre on the front wall. The kit draws the slab and rails
 * on the street facade; the interior converts the upper front window at
 * the same centre into a walkable balcony door onto a matching slab.
 */
export function getBalconySpec(building) {
  if (!building || (building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse') return null;
  const proxy = facadeProxyFor(building);
  if (proxy) {
    const facadeSpec = getBalconySpec(proxy);
    if (!facadeSpec) return null;
    const scaleX = building.width / Math.max(1, proxy.width);
    const scaleZ = building.depth / Math.max(1, proxy.depth);
    return {
      x: facadeSpec.x * scaleX,
      width: Math.min(2.6, facadeSpec.width * scaleX),
      y: INTERIOR_UPPER_FLOOR_Y - 0.05,
      depth: Math.max(0.65, facadeSpec.depth * scaleZ),
    };
  }
  const door = getDoorSpec(building);
  if (building.variant === 'villa') {
    if (!building.height || building.height < 4) return null;
    return {
      x: 0,
      width: Math.min(building.width * 0.72, 2.2),
      y: Math.max(2.65, INTERIOR_FLOOR_HEIGHT + door.height + 0.25),
      depth: 0.65,
    };
  }
  const hash = hash32(building.id || 'building', 'building-kit-v1', building.wallTone || 0);
  const eligible = building.height > 4 && building.variant !== 'watchtower'
    && (building.type === 'tower' || ((building.floors || 0) > 1 && hash % 2 === 0));
  if (!eligible) return null;
  return { x: 0, width: Math.min(1.8, building.width * 0.68), y: 2.65, depth: 0.72 };
}

/** Ground-floor fireplace furniture spec (the hearth the chimney serves). */
function firstFireplaceSpec(building) {
  if (!building) return null;
  return getFurnitureSpecs(building).find(
    (spec) => spec.kind === 'fireplace' && (spec.baseY ?? 0) < 1,
  ) || null;
}

/**
 * Chimney placement aligned to the ground-floor fireplace: the stack
 * rises through the rear roof slope directly above the hearth furniture
 * inside. GTA facades derive it proportionally from the pseudo room's
 * fireplace. Returns null for roles without a hearth (workshops and
 * factories vent industrially instead).
 */
export function getChimneySpec(building) {
  if (!building || (building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse') return null;
  if (['workshop', 'factory'].includes(building.variant)) return null;
  // GTA facades align to the pseudo room's actual hearth (the facade's
  // own furniture specs are never built), mapped to facade scale.
  let fireplace = null;
  let scaleX = 1;
  if (building.gtaInterior?.facadeId) {
    fireplace = firstFireplaceSpec(building.gtaInterior);
    if (fireplace) scaleX = (building.width || 1) / Math.max(1, building.gtaInterior.width || 1);
  }
  if (!fireplace) fireplace = firstFireplaceSpec(building);
  if (!fireplace) return null;
  return {
    x: fireplace.x * scaleX,
    z: -building.depth / 2 + wallThickness(building) / 2 + 0.3,
    fireplaceX: fireplace.x * scaleX,
    fireplaceZ: fireplace.z,
  };
}

/**
 * Window openings are shared by the shell and the decorative window kit. A
 * window is a real hole in the render wall, but a solid glass collider; only
 * the front door is a traversable opening.
 */
/**
 * Wall intervals covered by attached massing (annex wings, front bay,
 * corner turrets), derived with the same formulas the kit builds from.
 * An original main-wall window falling inside one of these intervals is
 * buried by the attached volume: half of it would show beside the annex
 * front wall and its casement would clip the annex wall. Such windows are
 * dropped from the main shell; annexes provide their own junction window
 * (and shell windows), bays and turrets carry their own openings.
 */
function massingWallFootprints(building) {
  const massing = building.massing;
  if (!massing) return [];
  const { width: W, depth: D, height: H } = building;
  if (!Number.isFinite(W) || !Number.isFinite(D) || !Number.isFinite(H)) return [];
  const out = [];
  if (massing.kind === 'side-annex' || massing.kind === 'rear-annex') {
    const side = massing.side || 1;
    const h = Math.min(Math.max(H * 0.62, 2.25), Math.max(2.25, H - 0.9));
    if (massing.kind === 'side-annex') {
      const w = massing.extension || 1.6;
      const d = Math.min(Math.max(D * 0.55, 2.0), D * 0.72);
      const cz = -D / 2 + d / 2;
      out.push({ side: side > 0 ? 'right' : 'left', lo: cz - d / 2, hi: cz + d / 2, top: h });
    } else {
      const d = massing.extension || 1.6;
      const w = Math.min(Math.max(W * 0.66, 2.4), W * 0.86);
      const cx = Math.max(-W / 2 + w / 2 - 0.1, Math.min(W / 2 - w / 2 + 0.1, side * W * 0.1));
      out.push({ side: 'back', lo: cx - w / 2, hi: cx + w / 2, top: h });
    }
  } else if (massing.kind === 'bay-front') {
    const side = massing.side || 1;
    const bayW = Math.min(Math.max(W * 0.36, 1.6), 2.7);
    const bayH = Math.min(Math.max(H * 0.58, 2.2), Math.max(2.2, H - 0.5));
    const cx = side * (W / 2 - bayW / 2 - 0.3);
    out.push({ side: 'front', lo: cx - bayW / 2, hi: cx + bayW / 2, top: bayH });
  } else if (massing.kind === 'turret') {
    const tr = Math.min(Math.max(Math.min(W, D) * 0.105, 0.5), 0.8);
    const chord = Math.sqrt(Math.max(0, (tr * 1.08) ** 2 - (tr * 0.38) ** 2));
    for (const side of massing.corners || []) {
      const cx = side * (W / 2 - tr * 0.38);
      const cz = D / 2 - tr * 0.38;
      out.push({ side: 'front', lo: cx - chord, hi: cx + chord, top: H + 2 });
      out.push({ side: side > 0 ? 'right' : 'left', lo: cz - chord, hi: cz + chord, top: H + 2 });
    }
  }
  return out;
}

/**
 * Window openings for one building. Embedded buildings compute directly
 * (the facade kit renders the same specs, so outside and inside match
 * 1:1). GTA pseudo rooms map the facade layout proportionally: same
 * story, same relative position along the wall, band heights scaled to
 * the room's story height. Stories the capped room does not have drop
 * their windows instead of floating above the interior ceiling.
 */
export function getWindowSpecs(building) {
  const proxy = facadeProxyFor(building);
  if (!proxy) return computeWindowSpecs(building);
  const facadeSpecs = computeWindowSpecs(proxy);
  const thickness = wallThickness(building);
  const halfW = building.width / 2;
  const halfD = building.depth / 2;
  const scaleX = building.width / Math.max(1, proxy.width);
  const scaleZ = building.depth / Math.max(1, proxy.depth);
  const facadeStories = storyCount(proxy);
  const roomStories = Math.min(storyCount(building), MAX_INTERIOR_STORIES);
  const facadeStoryH = (proxy.height || 3) / facadeStories;
  const roomStoryH = (building.height || 3) / roomStories;
  const yScale = roomStoryH / Math.max(0.1, facadeStoryH);
  const mapped = [];
  for (const spec of facadeSpecs) {
    const story = Math.min(facadeStories - 1, Math.max(0, Math.floor(spec.centerY / facadeStoryH)));
    if (story >= roomStories) continue;
    const centerY = story * roomStoryH + (spec.centerY - story * facadeStoryH) * yScale;
    const height = Math.max(0.5, spec.height * yScale);
    const minY = Math.max(0.28, centerY - height / 2);
    const maxY = Math.min(building.height - 0.16, minY + height);
    if (maxY - minY < 0.22) continue;
    const out = { ...spec, centerY: (minY + maxY) / 2, minY, maxY, height: maxY - minY };
    if (spec.side === 'front' || spec.side === 'back') {
      out.alongWidth = Math.max(0.46, Math.min(spec.alongWidth * scaleX, building.width * 0.5));
      const maxAlong = Math.max(0, halfW - out.alongWidth / 2 - 0.12);
      out.along = Math.max(-maxAlong, Math.min(maxAlong, spec.along * scaleX));
      out.x = out.along;
      out.z = spec.side === 'front' ? halfD - thickness / 2 : -halfD + thickness / 2;
      out.w = out.alongWidth;
      out.d = thickness;
    } else {
      out.alongWidth = Math.max(0.46, Math.min(spec.alongWidth * scaleZ, building.depth * 0.5));
      const maxAlong = Math.max(0, halfD - out.alongWidth / 2 - 0.12);
      out.along = Math.max(-maxAlong, Math.min(maxAlong, spec.along * scaleZ));
      out.z = out.along;
      out.x = spec.side === 'right' ? halfW - thickness / 2 : -halfW + thickness / 2;
      out.w = thickness;
      out.d = out.alongWidth;
    }
    mapped.push(out);
  }
  return mapped;
}

function computeWindowSpecs(building) {
  if ((building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse') return [];
  const thickness = wallThickness(building);
  const halfW = building.width / 2;
  const halfD = building.depth / 2;
  const door = getDoorSpec(building);
  const stories = Math.min(storyCount(building), MAX_INTERIOR_STORIES);
  const storyHeight = building.height / stories;
  // Vertical, human-scaled openings read as architecture rather than the
  // tiny square holes of a toy block. Small island plots still shrink the
  // opening so the existing wall and entrance clearances remain intact.
  const windowHeight = Math.max(0.60, Math.min(1.35, storyHeight * 0.42));
  const windowWidth = Math.max(0.46, Math.min(1.15, building.width * 0.25));
  const specs = [];
  const add = (side, along, centerY) => {
    const minY = Math.max(0.28, centerY - windowHeight / 2);
    const maxY = Math.min(building.height - 0.16, centerY + windowHeight / 2);
    if (maxY - minY < 0.22) return;
    const spec = {
      side,
      along,
      centerY: (minY + maxY) / 2,
      alongWidth: windowWidth,
      height: maxY - minY,
      minY,
      maxY,
    };
    if (side === 'front' || side === 'back') {
      spec.x = along;
      spec.z = side === 'front' ? halfD - thickness / 2 : -halfD + thickness / 2;
      spec.w = windowWidth;
      spec.d = thickness;
    } else {
      spec.x = side === 'right' ? halfW - thickness / 2 : -halfW + thickness / 2;
      spec.z = along;
      spec.w = thickness;
      spec.d = windowWidth;
    }
    specs.push(spec);
  };
  const fits = (along, width, start, end) => along - width / 2 >= start + 0.12
    && along + width / 2 <= end - 0.12;
  const overlaps = (a, b, aWidth, bWidth, margin = 0.12) => (
    Math.abs(a - b) < (aWidth + bWidth) / 2 + margin
  );

  for (let story = 0; story < stories; story += 1) {
    const centerY = story * storyHeight + storyHeight * 0.58;
    const frontCandidates = story === 0
      ? [
          door.x - door.width / 2 - windowWidth / 2 - 0.18,
          door.x + door.width / 2 + windowWidth / 2 + 0.18,
        ]
      : (building.width >= 3.35 ? [-building.width * 0.25, building.width * 0.25] : [0]);
    const front = frontCandidates.filter((along) => (
      fits(along, windowWidth, -halfW, halfW)
      && (story > 0 || !overlaps(along, door.x, windowWidth, door.width))
    ));
    const selectedFront = front.slice(0, 2);
    for (const along of selectedFront) add('front', along, centerY);

    const sideAlong = building.depth >= 3.6 && story % 2 === 1 ? building.depth * 0.20 : 0;
    if (fits(sideAlong, windowWidth, -halfD, halfD)) {
      add('left', sideAlong, centerY);
      add('right', sideAlong, centerY);
    }
    const backAlong = building.width >= 3.4 ? building.width * 0.22 : 0;
    if (fits(backAlong, windowWidth, -halfW, halfW)) add('back', backAlong, centerY);
  }
  // Commercial frontage: ground-floor shopfront glazing (wide, low sill)
  // for market-facing roles, shifted outward so it clears the door arch.
  if (['shop', 'tavern', 'inn'].includes(building.variant)) {
    const shopWidth = Math.min(building.width * 0.44, 2.6);
    for (const spec of specs) {
      if (spec.side !== 'front' || spec.centerY >= storyHeight) continue;
      const dir = spec.along >= door.x ? 1 : -1;
      let along = spec.along + dir * (shopWidth - spec.alongWidth) / 2;
      along = Math.max(-halfW + shopWidth / 2 + 0.12, Math.min(halfW - shopWidth / 2 - 0.12, along));
      if (Math.abs(along - door.x) < door.width / 2 + 0.15 + shopWidth / 2) continue;
      const origHeight = spec.height;
      spec.along = along;
      spec.x = along;
      spec.alongWidth = shopWidth;
      spec.w = shopWidth;
      spec.minY = Math.max(INTERIOR_FLOOR_HEIGHT + 0.5, spec.minY - 0.55);
      spec.maxY = Math.min(building.height - 0.16, spec.minY + origHeight + 0.3);
      spec.height = spec.maxY - spec.minY;
      spec.centerY = (spec.minY + spec.maxY) / 2;
    }
  }
  // A front bay replaces the main-wall section it stands on: the bay's
  // own glass serves that span, so facade windows inside it are dropped.
  const baySpec = getBaySpec(building);
  if (baySpec) {
    for (let i = specs.length - 1; i >= 0; i -= 1) {
      const win = specs[i];
      if (win.side === 'front'
        && Math.abs(win.along - baySpec.cx) < baySpec.bayW / 2 + win.alongWidth / 2 - 0.02) {
        specs.splice(i, 1);
      }
    }
  }
  // Balcony alignment: the upper front window nearest the balcony centre
  // becomes a full-height balcony door opening onto the facade slab
  // (the kit draws the matching slab/rails outside; the floor sampler
  // and rail colliders make it standable).
  const balconySpec = getBalconySpec(building);
  if (balconySpec && stories >= 2) {
    let doorWindow = null;
    for (const spec of specs) {
      if (spec.side !== 'front') continue;
      if (Math.floor(spec.centerY / storyHeight) < 1) continue;
      if (!doorWindow || Math.abs(spec.along - balconySpec.x) < Math.abs(doorWindow.along - balconySpec.x)) {
        doorWindow = spec;
      }
    }
    if (doorWindow) {
      const baseY = getInteriorStairSpec(building) ? INTERIOR_UPPER_FLOOR_Y : storyHeight;
      doorWindow.along = balconySpec.x;
      doorWindow.x = balconySpec.x;
      doorWindow.alongWidth = Math.min(balconySpec.width * 0.55, 1.05);
      doorWindow.w = doorWindow.alongWidth;
      // Sill 6 cm below the floor surface (like the main door opening):
      // the wall strip under the sill must not clip a body standing
      // exactly at floor level inside the doorway.
      doorWindow.minY = baseY - 0.06;
      doorWindow.maxY = Math.min(building.height - 0.16, baseY + 1.89);
      doorWindow.height = doorWindow.maxY - doorWindow.minY;
      doorWindow.centerY = (doorWindow.minY + doorWindow.maxY) / 2;
      doorWindow.balconyDoor = true;
    }
  }
  const footprints = massingWallFootprints(building);
  if (!footprints.length) return specs;
  return specs.filter((spec) => !footprints.some((footprint) => footprint.side === spec.side
    && spec.minY < footprint.top
    && spec.along - spec.alongWidth / 2 < footprint.hi
    && spec.along + spec.alongWidth / 2 > footprint.lo));
}

/**
 * Subtract rectangular openings from a wall using horizontal strips. This
 * handles doors and windows on different floors without overlapping boxes.
 */
function subtractWallOpenings(start, end, openings, height, makeRect) {
  const yCuts = [0, height];
  for (const opening of openings) {
    yCuts.push(Math.max(0, Math.min(height, opening.minY)));
    yCuts.push(Math.max(0, Math.min(height, opening.maxY)));
  }
  const uniqueY = [...new Set(yCuts.map((value) => Number(value.toFixed(5))))].sort((a, b) => a - b);
  const result = [];
  for (let yIndex = 0; yIndex < uniqueY.length - 1; yIndex += 1) {
    const minY = uniqueY[yIndex];
    const maxY = uniqueY[yIndex + 1];
    if (maxY - minY < 0.005) continue;
    const midY = (minY + maxY) / 2;
    const active = openings.filter((opening) => opening.minY <= midY && opening.maxY >= midY);
    const alongCuts = [start, end];
    for (const opening of active) {
      alongCuts.push(Math.max(start, opening.along - opening.alongWidth / 2));
      alongCuts.push(Math.min(end, opening.along + opening.alongWidth / 2));
    }
    const uniqueAlong = [...new Set(alongCuts.map((value) => Number(value.toFixed(5))))].sort((a, b) => a - b);
    let runStart = null;
    const emit = (from, to) => {
      if (to - from < 0.005) return;
      const part = makeRect(from, to, minY, maxY);
      if (part) result.push(part);
    };
    for (let index = 0; index < uniqueAlong.length - 1; index += 1) {
      const from = uniqueAlong[index];
      const to = uniqueAlong[index + 1];
      const mid = (from + to) / 2;
      const covered = active.some((opening) => (
        mid > opening.along - opening.alongWidth / 2 && mid < opening.along + opening.alongWidth / 2
      ));
      if (!covered && runStart === null) runStart = from;
      if (covered && runStart !== null) {
        emit(runStart, from);
        runStart = null;
      }
    }
    if (runStart !== null) emit(runStart, end);
  }
  return result;
}

/** Thin structural wall rectangles with real door and window openings. */
export function getWallRects(building) {
  if (building.variant === 'lighthouse') return [];
  if ((building.type === 'courtyard' || building.type === 'manor')) return getCourtyardWallRects(building);
  const thickness = wallThickness(building);
  const halfW = building.width / 2;
  const halfD = building.depth / 2;
  const height = building.height;
  const door = getDoorSpec(building);
  const windows = getWindowSpecs(building);
  const doorOpening = {
    along: door.x,
    alongWidth: door.width,
    minY: 0,
    maxY: INTERIOR_FLOOR_HEIGHT + door.height,
  };
  const walls = [];
  const frontOpenings = [doorOpening, ...windows.filter((spec) => spec.side === 'front')];
  // Front bay alcove: wide opening into the bay volume (facades with
  // separate GTA rooms keep the solid street bay instead).
  const baySpec = getBaySpec(building);
  if (baySpec) frontOpenings.push(baySpec.opening);
  const backOpenings = windows.filter((spec) => spec.side === 'back');
  // Rear service door (walk-in buildings only; see getServiceDoorSpec).
  const serviceDoor = getServiceDoorSpec(building);
  if (serviceDoor) {
    backOpenings.push({
      along: serviceDoor.x,
      alongWidth: serviceDoor.width,
      minY: 0,
      maxY: INTERIOR_FLOOR_HEIGHT + serviceDoor.height,
    });
  }
  const leftOpenings = windows.filter((spec) => spec.side === 'left');
  const rightOpenings = windows.filter((spec) => spec.side === 'right');
  // Annex junction: carve the connecting doorway (and its side window)
  // into the shared main wall so the annex room is reachable from inside.
  const annexSpec = getAnnexSpec(building);
  if (annexSpec) {
    const junctionOpenings = [annexSpec.junction.door,
      ...(annexSpec.junction.window && !annexSpec.junction.windowAdopted ? [annexSpec.junction.window] : [])];
    if (annexSpec.junction.wall === 'left') leftOpenings.push(...junctionOpenings);
    else if (annexSpec.junction.wall === 'right') rightOpenings.push(...junctionOpenings);
    else backOpenings.push(...junctionOpenings);
  }
  walls.push(...subtractWallOpenings(-halfW, halfW, frontOpenings, height, (from, to, minY, maxY) => (
    rect((from + to) / 2, halfD - thickness / 2, to - from, thickness, minY, maxY)
  )));
  walls.push(...subtractWallOpenings(-halfW, halfW, backOpenings, height, (from, to, minY, maxY) => (
    rect((from + to) / 2, -halfD + thickness / 2, to - from, thickness, minY, maxY)
  )));
  walls.push(...subtractWallOpenings(-halfD, halfD, leftOpenings, height, (from, to, minY, maxY) => (
    rect(-halfW + thickness / 2, (from + to) / 2, thickness, to - from, minY, maxY)
  )));
  walls.push(...subtractWallOpenings(-halfD, halfD, rightOpenings, height, (from, to, minY, maxY) => (
    rect(halfW - thickness / 2, (from + to) / 2, thickness, to - from, minY, maxY)
  )));
  return walls;
}

/** Window glass is rendered through the openings but remains solid to players. */
export function getCollisionRects(building) {
  if (building.variant === 'lighthouse') return [];
  const walls = (building.type === 'courtyard' || building.type === 'manor') ? getCourtyardWallRects(building) : getWallRects(building);
  // Foundations extend below the blueprint base. Keep structural walls solid
  // below that base too, while leaving the door opening itself traversable.
  const structuralWalls = walls.map((wall) => wall.minY <= 0 ? { ...wall, minY: -20 } : wall);
  if ((building.type === 'courtyard' || building.type === 'manor')) {
    // Wing window glass stays solid; the court doorways stay open.
    const wing = getCourtyardWingSpec(building);
    return wing ? [...structuralWalls, ...wing.windows] : structuralWalls;
  }
  const annex = getAnnexSpec(building);
  const annexRects = annex ? [
    ...getAnnexWallRects(building).map((wall) => (wall.minY <= 0 ? { ...wall, minY: -20 } : wall)),
    ...annex.windows,
    ...(annex.junction.windowRect ? [annex.junction.windowRect] : []),
  ] : [];
  const bay = getBaySpec(building);
  const bayRects = bay ? [
    ...bay.walls.map((wall) => (wall.minY <= 0 ? { ...wall, minY: -20 } : wall)),
    ...bay.windows,
  ] : [];
  const penthouse = getPenthouseSpec(building);
  const volumeRects = penthouse ? [
    ...penthouse.walls.map((wall) => (wall.minY <= 0 ? { ...wall, minY: -20 } : wall)),
    ...penthouse.windows,
  ] : [];
  // Solid-volume fallback colliders: when the enterable spec is null
  // (GTA facades keep the solid street bay/penthouse, door-axis clash
  // falls back to a solid bay, embedded multi-story penthouses have no
  // stair), the kit still places the bay/penthouse volume from the
  // shared formulas — give the footprint a solid rect matching that
  // placement so the volume cannot be walked through.
  const massingKind = building.massing?.kind;
  if (!bay && massingKind === 'bay-front') {
    const bayW = Math.min(Math.max(building.width * 0.36, 1.6), 2.7);
    const bayD = building.massing.extension || 0.85;
    const bayH = Math.min(Math.max(building.height * 0.58, 2.2), Math.max(2.2, building.height - 0.5));
    const bayCx = (building.massing.side || 1) * (building.width / 2 - bayW / 2 - 0.3);
    const bayCz = building.depth / 2 + bayD / 2 - 0.06;
    volumeRects.push(rect(bayCx, bayCz, bayW, bayD, -20, bayH, 'bay'));
  }
  if (!penthouse && massingKind === 'penthouse') {
    const pw = building.width * 0.44;
    const pd = building.depth * 0.42;
    const ph = Math.min(Math.max(building.height * 0.3, 1.7), 2.4);
    const floorY = (building.roofStyle || 'flat') === 'flat' ? building.height - 0.06 : building.height + 0.18;
    volumeRects.push(rect(building.width * 0.1, -building.depth * 0.14, pw, pd, floorY, floorY + ph, 'penthouse'));
  }
  const rects = [
    ...structuralWalls,
    // Balcony doors are walkable openings, not glass: no collider.
    ...getWindowSpecs(building).filter((spec) => !spec.balconyDoor)
      .map((spec) => rect(spec.x, spec.z, spec.w, spec.d, spec.minY, spec.maxY, 'window')),
    ...getPartitionRects(building),
    ...getRoomDividerRects(building),
    ...annexRects,
    ...bayRects,
    ...volumeRects,
  ];
  if (building.gtaInterior) {
    // GTA-style separate interior: the facade doorway is dressed with a
    // closed door panel and stays solid; entering happens through the
    // door transition trigger, not by walking through the shell.
    const door = getDoorSpec(building);
    rects.push(rect(door.x, door.z, door.width + 0.1, wallThickness(building) + 0.12,
      -20, INTERIOR_FLOOR_HEIGHT + door.height, 'door'));
  }
  // Balcony rails keep the player on the slab (the pseudo room balcony
  // otherwise opens onto the anchor void).
  const balcony = getBalconySpec(building);
  if (balcony) {
    const railT = 0.07;
    const railMinY = balcony.y - 0.05;
    const railMaxY = balcony.y + 1.02;
    const frontZ = building.depth / 2 + balcony.depth;
    rects.push(rect(balcony.x, frontZ - railT / 2, balcony.width, railT, railMinY, railMaxY, 'balcony-rail'));
    rects.push(rect(balcony.x - balcony.width / 2, building.depth / 2 + balcony.depth / 2, railT, balcony.depth, railMinY, railMaxY, 'balcony-rail'));
    rects.push(rect(balcony.x + balcony.width / 2, building.depth / 2 + balcony.depth / 2, railT, balcony.depth, railMinY, railMaxY, 'balcony-rail'));
  }
  return rects;
}

export function getInteriorCeilingHeight(building) {
  // Two-story GTA rooms span both floors: the ceiling plane belongs to
  // the upper room (the ground floor ceiling is the upper slab soffit).
  if (building.gtaInterior === null && building.floors >= 2) {
    return Math.max(2.8, building.height - 0.25);
  }
  const storyHeight = building.height / storyCount(building);
  return Math.max(1.2, Math.min(3.05, storyHeight - 0.14));
}

export const INTERIOR_STAIR_RISE = 2.55;
export const INTERIOR_UPPER_FLOOR_Y = INTERIOR_FLOOR_HEIGHT + INTERIOR_STAIR_RISE;
const UPPER_SLAB_THICKNESS = 0.18;
const STAIR_STEPS = 11;
const STAIR_TREAD = 0.26;
const STAIR_RUN = STAIR_STEPS * STAIR_TREAD;

/**
 * How many interior levels fit a room of this depth with the straight
 * continuous stair (one flight per level along the same wall strip).
 * The last flight's slab edge must keep a usable back room (>= 2.2 m).
 */
export function maxStairFloorsForDepth(depth) {
  const floorD = Math.max(0.2, depth - 0.36);
  const zBottom = floorD / 2 - 0.45;
  let levels = 1;
  for (let floors = 2; floors <= 5; floors += 1) {
    const lastEdge = zBottom - (floors - 2) * STAIR_RUN - (STAIR_STEPS - 1) * STAIR_TREAD;
    if (lastEdge < -floorD / 2 + 2.2) break;
    levels = floors;
  }
  return levels;
}

/**
 * Layout of the internal stair + upper floors for multi-story GTA rooms
 * (pseudo buildings carry `gtaInterior: null` and `floors >= 2`). Each
 * flight hugs the same side wall in the entry hall and continues the
 * climb to the next slab over the back room (slabs have a stairwell
 * notch), so a 3–4 story facade gets matching interior levels. The
 * partition wall sits under the first slab edge so flights never cross
 * it. Legacy fields describe the first flight for existing callers.
 * Returns null for single-story rooms.
 */
export function getInteriorStairSpec(building) {
  if (building.gtaInterior !== null || !building.floors || building.floors < 2) return null;
  if ((building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse' || building.variant === 'observatory') return null;
  const thickness = wallThickness(building);
  const floorW = Math.max(0.2, building.width - thickness * 2);
  const floorD = Math.max(0.2, building.depth - thickness * 2);
  const annex = getAnnexSpec(building);
  const side = annex && annex.side === 'left' ? 1 : -1;
  const stairWidth = 1.7;
  const steps = STAIR_STEPS;
  const tread = STAIR_TREAD;
  const run = STAIR_RUN;
  // Cap levels to what fits this depth instead of dropping the stair
  // entirely on shallow tall buildings (the GTA assignment caps too, but
  // embedded/test buildings rely on this).
  const levels = Math.min(
    Math.max(2, Math.floor(building.floors)),
    maxStairFloorsForDepth(building.depth),
  );
  if (levels < 2) return null;
  const zBottom = floorD / 2 - 0.45;
  const flights = [];
  for (let i = 0; i < levels - 1; i += 1) {
    const flightBottomZ = zBottom - i * run;
    flights.push({
      index: i,
      baseY: INTERIOR_FLOOR_HEIGHT + INTERIOR_STAIR_RISE * i,
      topY: INTERIOR_FLOOR_HEIGHT + INTERIOR_STAIR_RISE * (i + 1),
      zBottom: flightBottomZ,
      slabEdgeZ: flightBottomZ - (steps - 1) * tread,
      steps,
      tread,
      run,
      rise: INTERIOR_STAIR_RISE,
    });
  }
  const slabEdgeZ = flights[0].slabEdgeZ;
  const edgeX = side * floorW / 2;
  const innerX = edgeX - side * stairWidth;
  return {
    side,
    width: stairWidth,
    steps,
    tread,
    run,
    rise: INTERIOR_STAIR_RISE,
    floorW,
    floorD,
    zBottom,
    slabEdgeZ,
    minX: Math.min(edgeX, innerX),
    maxX: Math.max(edgeX, innerX),
    centerX: (edgeX + innerX) / 2,
    openX: innerX,
    upperY: INTERIOR_UPPER_FLOOR_Y,
    soffitY: INTERIOR_UPPER_FLOOR_Y - UPPER_SLAB_THICKNESS,
    levels,
    flights,
    slabEdges: flights.map((flight) => flight.slabEdgeZ),
    upperYs: flights.map((flight) => flight.topY),
  };
}

export function getInteriorGroundCeilingHeight(building) {
  return getInteriorStairSpec(building)
    ? INTERIOR_UPPER_FLOOR_Y - UPPER_SLAB_THICKNESS
    : getInteriorCeilingHeight(building);
}

/**
 * Floor surface height (building-local) under a point, given the player's
 * current eye height. Candidates (ground, stair tread slope, upper slab)
 * only count when their eye height is reachable from below within a step
 * allowance, so walking under the slab stays on the ground floor while
 * climbing the flight follows the slope continuously.
 */
export function getInteriorFloorSurfaceAt(building, localPoint, eyeRelY) {
  let best = INTERIOR_FLOOR_HEIGHT;
  const consider = (surface) => {
    if (surface + INTERIOR_PLAYER_HEIGHT <= eyeRelY + 0.55 && surface > best) best = surface;
  };
  const stair = getInteriorStairSpec(building);
  const inStrip = Boolean(stair) && localPoint.x >= stair.minX && localPoint.x <= stair.maxX;
  const flights = stair ? (stair.flights || [stair]) : [];
  for (const flight of flights) {
    if (inStrip && localPoint.z <= flight.zBottom && localPoint.z >= flight.zBottom - flight.run) {
      const t = Math.max(0, Math.min(1, (flight.zBottom - localPoint.z) / flight.run));
      consider(flight.baseY + flight.rise * t);
    }
  }
  // Slab at each upper level: covered back zone, minus the stairwell
  // notch where the next flight rises through it (top slab has none).
  for (let k = 0; k < flights.length; k += 1) {
    if (localPoint.z > flights[k].slabEdgeZ) continue;
    const nextEdge = k + 1 < flights.length ? flights[k + 1].slabEdgeZ : -Infinity;
    if (inStrip && localPoint.z > nextEdge) continue;
    consider(flights[k].topY);
  }
  // Penthouse flight + floor above the top level (see getPenthouseSpec).
  const penthouse = getPenthouseSpec(building);
  if (penthouse && localPoint.x >= penthouse.inner.minX - 0.05 && localPoint.x <= penthouse.inner.maxX + 0.05
    && localPoint.z >= penthouse.inner.minZ - 0.05 && localPoint.z <= penthouse.inner.maxZ + 0.05) {
    if (localPoint.x >= penthouse.stripMinX && localPoint.z > penthouse.zTop) {
      const t = Math.max(0, Math.min(1, (penthouse.zBottom - localPoint.z) / penthouse.run));
      consider(penthouse.lowerY + penthouse.rise * t);
    } else {
      consider(penthouse.floorY);
    }
  }
  // Balcony slab outside the front wall (see getBalconySpec); the eye
  // guard in `consider` keeps ground-floor walkers under it on the street.
  const balcony = getBalconySpec(building);
  if (balcony && Math.abs(localPoint.x - balcony.x) <= balcony.width / 2 + 0.05
    && localPoint.z >= building.depth / 2 - 0.05
    && localPoint.z <= building.depth / 2 + balcony.depth + 0.05) {
    consider(balcony.y);
  }
  return best;
}

/**
 * Vertical circulation for the walk-in embedded buildings. The spiral in
 * the lighthouse climbs around a central column to a keeper's deck under
 * the lantern; the observatory deck is a raised rear gallery reached by
 * a short flight; the courtyard gallery is a rear balcony over the court
 * reached by a straight flight along its own strip.
 */
export function getLighthouseStairSpec(building) {
  if (!building || building.variant !== 'lighthouse' || building.gtaInterior) return null;
  if (!building.height || building.height < 5) return null;
  const door = getDoorSpec(building);
  const innerR = Math.max(0.8, door.radius - wallThickness(building) - 0.05);
  const groundY = INTERIOR_FLOOR_HEIGHT;
  const deckY = building.height - 2.75;
  const riseTotal = deckY - groundY;
  if (riseTotal < 1.8 || innerR < 1.2) return null;
  const rMid = Math.max(0.5, innerR * 0.55);
  const stepsPerTurn = Math.max(12, Math.round((Math.PI * 2 * rMid) / 0.55));
  const risePerTurn = 2.9;
  const totalSteps = Math.ceil((riseTotal / risePerTurn) * stepsPerTurn);
  const anglePerStep = (Math.PI * 2) / stepsPerTurn;
  return {
    innerR, groundY, deckY, riseTotal, stepsPerTurn, risePerTurn, totalSteps,
    anglePerStep, riser: riseTotal / totalSteps, rMid,
    startAngle: Math.PI,
    arrivalAngle: Math.PI + totalSteps * anglePerStep,
    columnR: 0.16,
  };
}

export function getObservatoryDeckSpec(building) {
  if (!building || building.variant !== 'observatory' || building.gtaInterior) return null;
  const thickness = wallThickness(building);
  const innerR = Math.max(0.8, Math.min(building.width, building.depth) / 2 - thickness - 0.05);
  if (innerR < 2.4) return null;
  const groundY = INTERIOR_FLOOR_HEIGHT;
  const deckY = groundY + 1.15;
  const chordZ = -innerR + 1.5;
  const steps = 6;
  const tread = 0.3;
  return {
    innerR, groundY, deckY, chordZ, steps, tread,
    riser: (deckY - groundY) / steps,
    stairMinX: 0.05, stairMaxX: 1.05,
    stairFrontZ: chordZ + steps * tread,
  };
}

export function getCourtyardGallerySpec(building) {
  if (!building || (building.type !== 'courtyard' && building.type !== 'manor') || building.gtaInterior) return null;
  const { openingWidth: ow, openingDepth: od } = courtyardDimensions(building);
  if (ow < 3.0 || od < 2.9) return null;
  const stripDepth = 1.15;
  const run = od - 1.4;
  const steps = Math.max(6, Math.min(9, Math.floor(run / 0.24)));
  const riser = 0.28;
  return {
    ow, od, stripDepth, steps, tread: run / steps, riser, run,
    groundY: INTERIOR_FLOOR_HEIGHT,
    galleryY: INTERIOR_FLOOR_HEIGHT + steps * riser,
    stairMinX: -ow / 2 - 0.02, stairMaxX: -ow / 2 + 1.0,
    stairFrontZ: od / 2 - 0.25,
    stripMinZ: -od / 2 - 0.05, stripMaxZ: -od / 2 + stripDepth,
    stripCenterZ: -od / 2 + stripDepth / 2,
  };
}

/** Best reachable upper surface (building-local) at a point, or null. */
function embeddedUpperSurfaceAt(building, point, eyeRelY) {
  let best = null;
  const consider = (surface) => {
    if (surface + INTERIOR_PLAYER_HEIGHT <= eyeRelY + 0.55 && (best === null || surface > best)) best = surface;
  };
  const lighthouse = getLighthouseStairSpec(building);
  if (lighthouse) {
    const r = Math.hypot(point.x, point.z);
    if (r <= lighthouse.innerR + 0.05) {
      consider(lighthouse.deckY);
      if (r >= 0.35) {
        const prog = (((Math.atan2(point.x, point.z) - lighthouse.startAngle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const turns = Math.ceil(lighthouse.totalSteps / lighthouse.stepsPerTurn);
        for (let k = 0; k <= turns; k += 1) {
          const surface = lighthouse.groundY
            + (k * lighthouse.stepsPerTurn + prog / lighthouse.anglePerStep) * lighthouse.riser;
          if (surface < lighthouse.deckY - 0.01) consider(surface);
        }
      }
    }
    return best;
  }
  const observatory = getObservatoryDeckSpec(building);
  if (observatory) {
    const r = Math.hypot(point.x, point.z);
    if (r <= observatory.innerR + 0.05 && point.z <= observatory.chordZ) consider(observatory.deckY);
    if (point.x >= observatory.stairMinX && point.x <= observatory.stairMaxX
      && point.z >= observatory.chordZ && point.z <= observatory.stairFrontZ) {
      const t = (observatory.stairFrontZ - point.z) / (observatory.steps * observatory.tread);
      consider(observatory.groundY + (observatory.deckY - observatory.groundY) * Math.max(0, Math.min(1, t)));
    }
    return best;
  }
  const penthouse = getPenthouseSpec(building);
  if (penthouse && point.x >= penthouse.inner.minX - 0.05 && point.x <= penthouse.inner.maxX + 0.05
    && point.z >= penthouse.inner.minZ - 0.05 && point.z <= penthouse.inner.maxZ + 0.05) {
    if (point.x >= penthouse.stripMinX && point.z > penthouse.zTop) {
      const t = Math.max(0, Math.min(1, (penthouse.zBottom - point.z) / penthouse.run));
      consider(penthouse.lowerY + penthouse.rise * t);
    } else {
      consider(penthouse.floorY);
    }
    return best;
  }
  const gallery = getCourtyardGallerySpec(building);
  if (gallery) {
    if (point.x >= -gallery.ow / 2 - 0.05 && point.x <= gallery.ow / 2 + 0.05
      && point.z >= gallery.stripMinZ && point.z <= gallery.stripMaxZ) {
      consider(gallery.galleryY);
    }
    if (point.x >= gallery.stairMinX && point.x <= gallery.stairMaxX
      && point.z >= gallery.stripMinZ && point.z <= gallery.stairFrontZ) {
      const t = Math.max(0, Math.min(1, (gallery.stairFrontZ - point.z) / gallery.run));
      consider(gallery.groundY + (gallery.galleryY - gallery.groundY) * t);
    }
    return best;
  }
  return null;
}

export function getHorizontalCollisionRects(building) {
  if (building.variant === 'lighthouse' || (building.type === 'courtyard' || building.type === 'manor')) return [];
  const thickness = wallThickness(building);
  const floorW = Math.max(0.2, building.width - thickness * 2);
  const floorD = Math.max(0.2, building.depth - thickness * 2);
  const ceilingY = getInteriorCeilingHeight(building);
  const roofHeight = building.type === 'dome'
    ? Math.max(0.25, (building.domeRadius || Math.min(building.width, building.depth) * 0.3) * 0.8)
    : Math.max(0.16, building.roofHeight || 0.16);
  const ceilingRect = rect(0, 0, floorW, floorD, ceilingY - 0.05, ceilingY + 0.05, 'ceiling');
  const roofRect = rect(0, 0, building.width, building.depth, building.height, building.height + roofHeight, 'roof');
  // An enterable penthouse opens the ceiling plane at its stairwell hatch
  // and the roof band over its floor, so cut those holes out.
  const penthouse = getPenthouseSpec(building);
  if (!penthouse) return [ceilingRect, roofRect];
  return [
    ...subtractHoleFromRect(ceilingRect, penthouse.hatch),
    ...subtractHoleFromRect(roofRect, penthouse.inner),
  ];
}

const ANNEX_WINDOW_MIN_Y = INTERIOR_FLOOR_HEIGHT + 0.72;
const ANNEX_WINDOW_MAX_Y = ANNEX_WINDOW_MIN_Y + 0.95;
const annexSpecCache = new WeakMap();

/**
 * Geometry of a massing annex wing (side/rear) as an enterable room: its
 * shell walls with window openings, the junction doorway + window carved
 * into the main wall, and the clear interior bounds. The kit builds the
 * exterior from these rects, the interior pass floors/ceilings/furnishes
 * the room, and collision uses the same rects, so the wing the player
 * sees from the street is the room they can walk into from the main room.
 * Dimensions mirror the kit massing formulas exactly (single source here).
 */
function computeAnnexSpec(building) {
  const massing = building.massing;
  if (!massing || (massing.kind !== 'side-annex' && massing.kind !== 'rear-annex')) return null;
  if (!Number.isFinite(building.width) || !Number.isFinite(building.depth) || !Number.isFinite(building.height)) return null;
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  const thickness = wallThickness(building);
  const side = massing.side || 1;
  const h = Math.min(Math.max(H * 0.62, 2.25), Math.max(2.25, H - 0.9));
  let cx; let cz; let w; let d; let junctionWall;
  if (massing.kind === 'side-annex') {
    w = massing.extension || 1.6;
    d = Math.min(Math.max(D * 0.55, 2.0), D * 0.72);
    cx = side * (W / 2 + w / 2 - 0.06);
    cz = -D / 2 + d / 2;
    junctionWall = side > 0 ? 'right' : 'left';
  } else {
    d = massing.extension || 1.6;
    w = Math.min(Math.max(W * 0.66, 2.4), W * 0.86);
    cx = Math.max(-W / 2 + w / 2 - 0.1, Math.min(W / 2 - w / 2 + 0.1, side * W * 0.1));
    cz = -(D / 2 + d / 2 - 0.06);
    junctionWall = 'back';
  }
  const span = junctionWall === 'back' ? w : d;
  const spanLo = junctionWall === 'back' ? cx - w / 2 : cz - d / 2;
  const spanHi = junctionWall === 'back' ? cx + w / 2 : cz + d / 2;
  const doorWidth = Math.min(0.85, Math.max(0.62, span * 0.3));
  const winWidth = 0.6;
  const edge = 0.18;
  const pier = 0.18;
  const wallWindows = getWindowSpecs(building).filter((spec) => spec.side === junctionWall);
  const overlapsWindow = (along, width) => wallWindows.some((spec) => Math.abs(spec.along - along) < (spec.alongWidth + width) / 2 + 0.1
    && spec.minY < ANNEX_WINDOW_MAX_Y && spec.maxY > ANNEX_WINDOW_MIN_Y);
  // Prefer the doorway toward one end of the shared wall so a full window
  // bay fits beside it: a centred door leaves too little pier on each side
  // of a short annex span. Candidates are checked against the main wall's
  // existing windows; if no new bay fits, an existing window centred inside
  // the span serves as the junction window (already carved and glazed).
  const loDoor = spanLo + edge + doorWidth / 2;
  const hiDoor = spanHi - edge - doorWidth / 2;
  const midDoor = (spanLo + spanHi) / 2;
  const candidates = [
    { door: loDoor, win: loDoor + doorWidth / 2 + pier + winWidth / 2 },
    { door: hiDoor, win: hiDoor - doorWidth / 2 - pier - winWidth / 2 },
    { door: midDoor, win: midDoor + doorWidth / 2 + pier + winWidth / 2 },
    { door: midDoor, win: midDoor - doorWidth / 2 - pier - winWidth / 2 },
  ];
  let doorAlong = midDoor;
  let winAlong = null;
  for (const candidate of candidates) {
    if (candidate.win < spanLo + edge + winWidth / 2 || candidate.win > spanHi - edge - winWidth / 2) continue;
    if (overlapsWindow(candidate.door, doorWidth) || overlapsWindow(candidate.win, winWidth)) continue;
    doorAlong = candidate.door;
    winAlong = candidate.win;
    break;
  }
  let junctionWindow = null;
  let junctionWindowRect = null;
  let windowAdopted = false;
  if (winAlong !== null) {
    junctionWindow = { along: winAlong, alongWidth: winWidth, minY: ANNEX_WINDOW_MIN_Y, maxY: ANNEX_WINDOW_MAX_Y };
    junctionWindowRect = junctionWall === 'back'
      ? rect(winAlong, -(D / 2 - thickness / 2), winWidth, thickness, ANNEX_WINDOW_MIN_Y, ANNEX_WINDOW_MAX_Y, 'window')
      : rect(side * (W / 2 - thickness / 2), winAlong, thickness, winWidth, ANNEX_WINDOW_MIN_Y, ANNEX_WINDOW_MAX_Y, 'window');
  } else {
    // Adopt an existing window centred in the span, shifting the doorway
    // to the far side of it when the centred door would crowd its pier.
    for (const spec of wallWindows) {
      if (spec.along < spanLo || spec.along > spanHi) continue;
      const doorSpots = [midDoor,
        spec.along - spec.alongWidth / 2 - pier - doorWidth / 2,
        spec.along + spec.alongWidth / 2 + pier + doorWidth / 2];
      const spot = doorSpots.find((along) => along - doorWidth / 2 >= spanLo + edge
        && along + doorWidth / 2 <= spanHi - edge
        && Math.abs(spec.along - along) >= (spec.alongWidth + doorWidth) / 2 + pier - 0.04
        && !wallWindows.some((other) => other !== spec && Math.abs(other.along - along) < (other.alongWidth + doorWidth) / 2 + 0.1
          && other.minY < ANNEX_WINDOW_MAX_Y && other.maxY > ANNEX_WINDOW_MIN_Y));
      if (spot === undefined) continue;
      doorAlong = spot;
      windowAdopted = true;
      junctionWindow = { along: spec.along, alongWidth: spec.alongWidth, minY: spec.minY, maxY: spec.maxY };
      junctionWindowRect = rect(spec.x, spec.z, spec.w, spec.d, spec.minY, spec.maxY, 'window');
      break;
    }
  }
  const inner = massing.kind === 'side-annex' ? {
    minX: side > 0 ? W / 2 - thickness : cx - w / 2 + thickness,
    maxX: side > 0 ? cx + w / 2 - thickness : -W / 2 + thickness,
    minZ: cz - d / 2 + thickness,
    maxZ: cz + d / 2 - thickness,
  } : {
    minX: cx - w / 2 + thickness,
    maxX: cx + w / 2 - thickness,
    minZ: cz - d / 2 + thickness,
    maxZ: -D / 2 + thickness,
  };
  const walls = [];
  const windows = [];
  const addWallWindow = (wallAxis, at, along, width) => {
    if (wallAxis === 'z') windows.push(rect(at, along, thickness, width, ANNEX_WINDOW_MIN_Y, ANNEX_WINDOW_MAX_Y, 'window'));
    else windows.push(rect(along, at, width, thickness, ANNEX_WINDOW_MIN_Y, ANNEX_WINDOW_MAX_Y, 'window'));
  };
  if (massing.kind === 'side-annex') {
    const outerAt = cx + side * (w / 2 - thickness / 2);
    const outerWindows = [-d * 0.26, d * 0.26].map((off) => ({ along: cz + off, width: 0.62 }));
    walls.push({ axis: 'z', at: outerAt, from: cz - d / 2, to: cz + d / 2, windows: outerWindows });
    for (const win of outerWindows) addWallWindow('z', outerAt, win.along, win.width);
    const spanLo = side > 0 ? W / 2 - 0.06 : cx - w / 2 + thickness;
    const spanHi = side > 0 ? cx + w / 2 - thickness : -W / 2 + 0.06;
    const frontAt = cz + d / 2 - thickness / 2;
    const rearAt = cz - d / 2 + thickness / 2;
    const frontWindows = spanHi - spanLo >= 1.5 ? [{ along: (spanLo + spanHi) / 2, width: 0.66 }] : [];
    walls.push({ axis: 'x', at: frontAt, from: spanLo, to: spanHi, windows: frontWindows });
    walls.push({ axis: 'x', at: rearAt, from: spanLo, to: spanHi, windows: [] });
    for (const win of frontWindows) addWallWindow('x', frontAt, win.along, win.width);
  } else {
    const rearAt = cz - d / 2 + thickness / 2;
    const rearWindows = [-w * 0.26, w * 0.26].map((off) => ({ along: cx + off, width: 0.62 }));
    walls.push({ axis: 'x', at: rearAt, from: cx - w / 2, to: cx + w / 2, windows: rearWindows });
    for (const win of rearWindows) addWallWindow('x', rearAt, win.along, win.width);
    const sideFrom = cz - d / 2 + thickness;
    const sideTo = -D / 2 + 0.06;
    const outerSideAt = cx + side * (w / 2 - thickness / 2);
    const innerSideAt = cx - side * (w / 2 - thickness / 2);
    const sideWindows = d >= 1.45 ? [{ along: (sideFrom + sideTo) / 2, width: 0.6 }] : [];
    walls.push({ axis: 'z', at: outerSideAt, from: sideFrom, to: sideTo, windows: sideWindows });
    walls.push({ axis: 'z', at: innerSideAt, from: sideFrom, to: sideTo, windows: [] });
    for (const win of sideWindows) addWallWindow('z', outerSideAt, win.along, win.width);
  }
  return {
    kind: massing.kind, side, cx, cz, w, d, h, thickness,
    inner,
    bounds: { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 },
    junction: {
      wall: junctionWall,
      door: { along: doorAlong, alongWidth: doorWidth, minY: 0, maxY: INTERIOR_FLOOR_HEIGHT + 2.0 },
      window: junctionWindow,
      windowRect: junctionWindowRect,
      windowAdopted,
    },
    windows,
    walls,
  };
}

/** Memoized annex spec (player queries call this every frame). */
export function getAnnexSpec(building) {
  let spec = annexSpecCache.get(building);
  if (spec === undefined) {
    spec = computeAnnexSpec(building) || false;
    annexSpecCache.set(building, spec);
  }
  return spec || null;
}

/** Annex shell wall rectangles with real window openings subtracted. */
export function getAnnexWallRects(building) {
  const spec = getAnnexSpec(building);
  if (!spec) return [];
  const walls = [];
  for (const wall of spec.walls) {
    const openings = wall.windows.map((win) => ({
      along: win.along, alongWidth: win.width, minY: ANNEX_WINDOW_MIN_Y, maxY: ANNEX_WINDOW_MAX_Y,
    }));
    walls.push(...subtractWallOpenings(wall.from, wall.to, openings, spec.h, (from, to, minY, maxY) => (
      wall.axis === 'z'
        ? rect(wall.at, (from + to) / 2, spec.thickness, to - from, minY, maxY)
        : rect((from + to) / 2, wall.at, to - from, spec.thickness, minY, maxY)
    )));
  }
  return walls;
}

/**
 * Geometry of a front bay (massing `bay-front`) as an enterable alcove:
 * shell walls with window openings matching the kit bay formulas, a wide
 * opening carved into the main front wall, and the bay's clear interior
 * bounds. The kit renders the shell + glass from this spec (solid
 * fallback when the door axis would collide), the interior pass floors
 * it and adds a window seat, and collision uses the same rects. Facades
 * with separate GTA rooms keep the solid street bay — the spec applies
 * to embedded hosts and pseudo rooms only.
 */
const baySpecCache = new WeakMap();

export function getBaySpec(building) {
  if (!building || building.gtaInterior) return null;
  let spec = baySpecCache.get(building);
  if (spec === undefined) {
    spec = computeBaySpec(building) || false;
    baySpecCache.set(building, spec);
  }
  return spec || null;
}

function computeBaySpec(building) {
  const massing = building.massing;
  if (!massing || massing.kind !== 'bay-front') return null;
  if ((building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse') return null;
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  if (!Number.isFinite(W) || !Number.isFinite(D) || !Number.isFinite(H)) return null;
  const t = wallThickness(building);
  const side = massing.side || 1;
  // Mirror the kit bay-front formulas exactly (single source here).
  const bayW = Math.min(Math.max(W * 0.36, 1.6), 2.7);
  const bayD = massing.extension || 0.85;
  const bayH = Math.min(Math.max(H * 0.58, 2.2), Math.max(2.2, H - 0.5));
  const cx = side * (W / 2 - bayW / 2 - 0.3);
  const cz = D / 2 + bayD / 2 - 0.06;
  const door = getDoorSpec(building);
  if (Math.abs(cx - door.x) < bayW / 2 + door.width / 2 + 0.2) return null;
  const winW = bayW * 0.6;
  const winH = 0.8;
  const winMinY = bayH * 0.55 - winH / 2;
  const winMaxY = winMinY + winH;
  const frontZ = cz + bayD / 2 - t / 2;
  const outerX = cx + side * (bayW / 2 - t / 2);
  const innerX = cx - side * (bayW / 2 - t / 2);
  const spanLo = D / 2 - 0.06;
  const spanHi = cz + bayD / 2;
  const windows = [
    rect(cx, frontZ, winW, t, winMinY, winMaxY, 'window'),
    rect(outerX, cz, t, 0.5, winMinY, winMaxY, 'window'),
  ];
  const walls = [];
  walls.push(...subtractWallOpenings(cx - bayW / 2, cx + bayW / 2,
    [{ along: cx, alongWidth: winW, minY: winMinY, maxY: winMaxY }], bayH,
    (from, to, minY, maxY) => rect((from + to) / 2, frontZ, to - from, t, minY, maxY)));
  walls.push(...subtractWallOpenings(spanLo, spanHi,
    [{ along: cz, alongWidth: 0.5, minY: winMinY, maxY: winMaxY }], bayH,
    (from, to, minY, maxY) => rect(outerX, (from + to) / 2, t, to - from, minY, maxY)));
  walls.push(...subtractWallOpenings(spanLo, spanHi, [], bayH,
    (from, to, minY, maxY) => rect(innerX, (from + to) / 2, t, to - from, minY, maxY)));
  return {
    side, bayW, bayD, bayH, cx, cz, thickness: t,
    walls, windows,
    opening: {
      along: cx,
      alongWidth: bayW - 2 * t + 0.1,
      minY: 0,
      maxY: INTERIOR_FLOOR_HEIGHT + bayH - 0.35,
    },
    inner: {
      minX: cx - bayW / 2 + t,
      maxX: cx + bayW / 2 - t,
      minZ: D / 2 - t,
      maxZ: cz + bayD / 2 - t,
    },
    bounds: {
      minX: cx - bayW / 2, maxX: cx + bayW / 2,
      minZ: D / 2 - 0.06, maxZ: cz + bayD / 2,
    },
  };
}

export function getBayWallRects(building) {
  const spec = getBaySpec(building);
  return spec ? spec.walls : [];
}

function bayFurnitureSpecs(building, spec) {
  const { inner } = spec;
  const iw = inner.maxX - inner.minX;
  const id = inner.maxZ - inner.minZ;
  if (iw < 0.9 || id < 0.62) return [];
  // Window seat stretched along the bay front glass, facing the room;
  // shallow enough to leave standing room between seat and opening.
  return [{
    kind: 'bench',
    x: spec.cx,
    z: inner.maxZ - 0.21,
    w: Math.min(iw - 0.2, 1.7),
    d: 0.38,
    h: 0.46,
    material: 'fabric',
    baseY: 0,
  }];
}

/**
 * Geometry of a roof penthouse (massing `penthouse`) as an enterable
 * room: hollow shell walls with a window, a floor at roof level, and a
 * straight flight climbing from the top floor (or the ground floor of a
 * single-story room) through a hatch cut in the host ceiling. The kit
 * renders the shell + glass from this spec (solid fallback when the
 * flight cannot fit or land on a slab), the interior pass builds the
 * flight/floor and cuts the ceiling hatch, horizontal collision leaves
 * the hatch and penthouse volume open, and both floor samplers treat
 * the flight slope + penthouse floor as reachable surfaces. Facades
 * with separate GTA rooms keep the solid street penthouse.
 */
const PENTHOUSE_STEPS = 11;
const PENTHOUSE_TREAD = 0.24;
const PENTHOUSE_RUN = PENTHOUSE_STEPS * PENTHOUSE_TREAD;
const penthouseSpecCache = new WeakMap();

export function getPenthouseSpec(building) {
  if (!building || building.gtaInterior) return null;
  let spec = penthouseSpecCache.get(building);
  if (spec === undefined) {
    spec = computePenthouseSpec(building) || false;
    penthouseSpecCache.set(building, spec);
  }
  return spec || null;
}

function computePenthouseSpec(building) {
  const massing = building.massing;
  if (!massing || massing.kind !== 'penthouse') return null;
  if ((building.type === 'courtyard' || building.type === 'manor') || building.type === 'tower' || building.type === 'spire') return null;
  if (building.variant === 'lighthouse' || building.variant === 'observatory') return null;
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  if (!Number.isFinite(W) || !Number.isFinite(D) || !Number.isFinite(H)) return null;
  const roofStyle = building.roofStyle || 'flat';
  if (roofStyle === 'dome') return null;
  const t = wallThickness(building);
  // Mirror the kit penthouse formulas exactly (single source here).
  const pw = W * 0.44;
  const pd = D * 0.42;
  const ph = Math.min(Math.max(H * 0.3, 1.7), 2.4);
  const cx = W * 0.1;
  const cz = -D * 0.14;
  const floorY = roofStyle === 'flat' ? H - 0.06 : H + 0.18;
  const topY = floorY + ph;
  // The level the flight starts from: top slab of the main stair, or the
  // ground floor of a single-story room. Embedded multi-story rooms have
  // no stair, so their penthouses stay solid.
  const stair = getInteriorStairSpec(building);
  let lowerY;
  if (stair) lowerY = stair.upperYs[stair.upperYs.length - 1];
  else if ((building.floors || 1) >= 2) return null;
  else lowerY = INTERIOR_FLOOR_HEIGHT;
  const rise = floorY - lowerY;
  if (rise < 1.2 || rise > 3.4) return null;
  const inner = {
    minX: cx - pw / 2 + t,
    maxX: cx + pw / 2 - t,
    minZ: cz - pd / 2 + t,
    maxZ: cz + pd / 2 - t,
  };
  const stripW = 1.05;
  if (inner.maxX - inner.minX < stripW + 0.5) return null;
  const stripMinX = inner.maxX - stripW;
  const stripMaxX = inner.maxX;
  const run = PENTHOUSE_RUN;
  const zBottom = inner.maxZ - 0.35;
  const zTop = zBottom - run;
  if (zTop < inner.minZ + 0.55) return null;
  if (stair && zBottom > stair.slabEdges[stair.slabEdges.length - 1] + 0.05) return null;
  const ceilingY = getInteriorCeilingHeight(building);
  const headT = Math.max(0, Math.min(1, (ceilingY - 1.45 - lowerY) / rise));
  const hatch = {
    minX: stripMinX,
    maxX: stripMaxX,
    minZ: zTop - 0.15,
    maxZ: Math.min(zBottom, zBottom - run * headT + 0.25),
  };
  if (hatch.maxZ - hatch.minZ < 0.1) return null;
  const winMinY = floorY + ph * 0.58 - 0.3;
  const windows = [
    rect(cx + pw * 0.24, cz + pd / 2 - t / 2, 0.55, t, winMinY, winMinY + 0.6, 'window'),
  ];
  const belowFloor = (from, to) => [{ along: (from + to) / 2, alongWidth: to - from + 1, minY: 0, maxY: floorY }];
  const walls = [];
  walls.push(...subtractWallOpenings(cx - pw / 2, cx + pw / 2,
    [...belowFloor(cx - pw / 2, cx + pw / 2),
      { along: cx + pw * 0.24, alongWidth: 0.55, minY: winMinY, maxY: winMinY + 0.6 }], topY,
    (from, to, minY, maxY) => rect((from + to) / 2, cz + pd / 2 - t / 2, to - from, t, minY, maxY)));
  walls.push(...subtractWallOpenings(cx - pw / 2, cx + pw / 2,
    belowFloor(cx - pw / 2, cx + pw / 2), topY,
    (from, to, minY, maxY) => rect((from + to) / 2, cz - pd / 2 + t / 2, to - from, t, minY, maxY)));
  for (const sideX of [cx - pw / 2 + t / 2, cx + pw / 2 - t / 2]) {
    walls.push(...subtractWallOpenings(cz - pd / 2, cz + pd / 2,
      belowFloor(cz - pd / 2, cz + pd / 2), topY,
      (from, to, minY, maxY) => rect(sideX, (from + to) / 2, t, to - from, minY, maxY)));
  }
  const floorPieces = [
    { minX: inner.minX, maxX: inner.maxX, minZ: inner.minZ, maxZ: zTop },
    { minX: inner.minX, maxX: stripMinX, minZ: zTop, maxZ: inner.maxZ },
  ];
  const ceilingPieces = subtractHoleFromRect({ x: 0, z: 0, w: W, d: D }, hatch)
    .map((piece) => ({ x: piece.x, z: piece.z, w: piece.w, d: piece.d }));
  return {
    pw, pd, ph, cx, cz, floorY, topY, ceilingY,
    lowerY, rise, run, steps: PENTHOUSE_STEPS, tread: PENTHOUSE_TREAD,
    stripMinX, stripMaxX, zBottom, zTop, hatch,
    inner, walls, windows, floorPieces, ceilingPieces,
  };
}

/** Cover of rect `r` minus an axis-aligned hole (same y band/kind). */
function subtractHoleFromRect(r, hole) {
  const x0 = r.x - r.w / 2;
  const x1 = r.x + r.w / 2;
  const z0 = r.z - r.d / 2;
  const z1 = r.z + r.d / 2;
  const hx0 = hole.minX;
  const hx1 = hole.maxX;
  const hz0 = hole.minZ;
  const hz1 = hole.maxZ;
  if (hx1 <= x0 || hx0 >= x1 || hz1 <= z0 || hz0 >= z1) return [r];
  const out = [];
  const push = (ax0, ax1, az0, az1) => {
    if (ax1 - ax0 > 0.01 && az1 - az0 > 0.01) {
      out.push({ ...r, x: (ax0 + ax1) / 2, z: (az0 + az1) / 2, w: ax1 - ax0, d: az1 - az0 });
    }
  };
  push(x0, x1, hz1, z1);
  push(x0, x1, z0, hz0);
  push(x0, hx0, hz0, hz1);
  push(hx1, x1, hz0, hz1);
  return out;
}

function penthouseFurnitureSpecs(building, spec) {
  const { inner } = spec;
  const rearDepth = spec.zTop - inner.minZ;
  const innerW = inner.maxX - inner.minX;
  const specs = [];
  const at = (kind, x, z, w, d, h, material) => {
    specs.push({ kind, x, z, w, d, h, material: material || 'wood', baseY: spec.floorY });
  };
  if (rearDepth >= 1.5) {
    const bedD = Math.min(2.0, rearDepth - 0.35);
    at('bed', inner.minX + 1.0, inner.minZ + 0.18 + bedD / 2, 1.5, bedD, 0.66, 'fabric');
    if (innerW >= 2.6) at('nightstand', inner.minX + 2.05, inner.minZ + 0.4, 0.55, 0.45, 0.62);
  } else if (rearDepth >= 0.95) {
    at('desk', inner.minX + 0.85, inner.minZ + 0.32, 1.3, 0.55, 0.76);
    at('chair', inner.minX + 0.85, inner.minZ + 0.85, 0.42, 0.42, 0.5);
  }
  const frontPieceLen = inner.maxZ - spec.zTop;
  if (spec.stripMinX - inner.minX >= 1.3 && frontPieceLen >= 0.8) {
    at('shelf', inner.minX + 0.2, (spec.zTop + inner.maxZ) / 2, 0.32,
      Math.min(1.6, frontPieceLen - 0.3), 1.3);
  }
  return specs;
}

function annexFurnitureSpecs(building, spec) {
  const { inner } = spec;
  const innerW = inner.maxX - inner.minX;
  const innerD = inner.maxZ - inner.minZ;
  if (innerW < 0.9 || innerD < 0.9) return [];
  const door = spec.junction.door;
  const corridor = spec.kind === 'side-annex' ? {
    minX: spec.side > 0 ? building.width / 2 : -building.width / 2 - 0.85,
    maxX: spec.side > 0 ? building.width / 2 + 0.85 : -building.width / 2,
    minZ: door.along - door.alongWidth / 2 - 0.15,
    maxZ: door.along + door.alongWidth / 2 + 0.15,
  } : {
    minX: door.along - door.alongWidth / 2 - 0.15,
    maxX: door.along + door.alongWidth / 2 + 0.15,
    minZ: -building.depth / 2 - 0.85,
    maxZ: -building.depth / 2,
  };
  const overlaps = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
  const rectOf = (x, z, w, d) => ({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  const specs = [];
  const alongZ = spec.kind === 'side-annex';
  const longMin = alongZ ? inner.minZ : inner.minX;
  const longMax = alongZ ? inner.maxZ : inner.maxX;
  const bedLong = Math.min(1.95, Math.max(1.3, longMax - longMin - 0.85));
  const bedShort = 0.92;
  const bedW = alongZ ? bedShort : bedLong;
  const bedD = alongZ ? bedLong : bedShort;
  const crossOuter = alongZ ? (spec.side > 0 ? inner.maxX : inner.minX) : inner.minZ;
  let bedRect = null;
  if (longMax - longMin >= bedLong + 0.45 && (alongZ ? innerW : innerD) >= bedShort + 0.1) {
    for (const atMin of [true, false]) {
      const alongCentre = atMin ? longMin + bedLong / 2 + 0.04 : longMax - bedLong / 2 - 0.04;
      const x = alongZ ? crossOuter - spec.side * (bedW / 2 + 0.04) : alongCentre;
      const z = alongZ ? alongCentre : crossOuter + bedD / 2 + 0.04;
      const candidate = rectOf(x, z, bedW, bedD);
      if (!overlaps(candidate, corridor)) {
        bedRect = candidate;
        specs.push({ kind: 'bed', x, z, w: bedW, d: bedD, h: 0.62, material: 'fabric' });
        break;
      }
    }
  }
  const tableSize = 0.85;
  if ((alongZ ? innerW : innerD) >= tableSize + 0.1 && longMax - longMin >= tableSize + 0.1) {
    for (const atMin of [false, true]) {
      const alongCentre = atMin ? longMin + tableSize / 2 + 0.04 : longMax - tableSize / 2 - 0.04;
      const x = alongZ ? crossOuter - spec.side * (tableSize / 2 + 0.04) : alongCentre;
      const z = alongZ ? alongCentre : crossOuter + tableSize / 2 + 0.04;
      const candidate = rectOf(x, z, tableSize, tableSize);
      if (!overlaps(candidate, corridor) && (!bedRect || !overlaps(candidate, bedRect))) {
        specs.push({ kind: 'table', x, z, w: tableSize, d: tableSize, h: 0.74, material: 'wood' });
        break;
      }
    }
  }
  return specs;
}

/** A second room is added only when there is enough clear floor around it. */
export function getPartitionSpec(building) {
  if ((building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse') return null;
  if (building.width < 4.4 || building.depth < 3.6 || building.height < 2.8) return null;
  const thickness = Math.min(0.12, wallThickness(building));
  const innerW = Math.max(0.5, building.width - wallThickness(building) * 2 - 0.12);
  const innerD = Math.max(0.5, building.depth - wallThickness(building) * 2 - 0.12);
  const openingWidth = Math.min(0.92, Math.max(0.58, innerW * 0.28));
  const door = getDoorSpec(building);
  const openingX = Math.max(-innerW / 2 + openingWidth / 2, Math.min(innerW / 2 - openingWidth / 2, door.x));
  const stair = getInteriorStairSpec(building);
  const ceiling = stair ? getInteriorGroundCeilingHeight(building) : getInteriorCeilingHeight(building);
  return {
    // In two-story rooms the partition sits 0.35 m behind the slab edge:
    // at the slab edge itself its top (soffit height) would clip the
    // climber's body span on the last treads.
    z: stair ? stair.slabEdgeZ - 0.35 : building.depth * 0.08,
    thickness,
    innerW,
    innerD,
    openingX,
    openingWidth,
    minY: INTERIOR_FLOOR_HEIGHT,
    maxY: ceiling - 0.06,
    openingTop: INTERIOR_FLOOR_HEIGHT + Math.min(2.05, Math.max(1.2, ceiling - INTERIOR_FLOOR_HEIGHT - 0.18)),
  };
}

export const EMBEDDED_INTERIOR_LIGHT_RADIUS = 24;

/**
 * Warm point-light specs for the walk-in (embedded) interiors: courtyards,
 * lighthouses and observatories. GTA rooms get two real point lights toggled
 * by the door transition; these buildings are entered on foot, so their
 * fixtures were emissive-only and the rooms read flat. Each spec sits at the
 * fixture the layout already builds (lantern core / lighthouse top lamp);
 * hosts parent the lights to the building and gate them by player distance
 * (EMBEDDED_INTERIOR_LIGHT_RADIUS) so villages never light every court at
 * once. Returns [] for GTA-interior and ordinary facade buildings.
 */
export function getEmbeddedInteriorLightSpecs(building) {
  if (!building || building.gtaInterior) return [];
  if (building.variant === 'lighthouse') {
    const h = Math.max(3, building.height || 6);
    if (h < 4.5) {
      return [{ color: 0xffc98a, position: [0, h * 0.55, 0], intensity: 12, distance: 12, decay: 1.7 }];
    }
    return [
      { color: 0xffc98a, position: [0, Math.min(2.6, h * 0.3), 0], intensity: 12, distance: 15, decay: 1.7 },
      { color: 0xffc98a, position: [0, Math.max(3.4, h - 0.55), 0], intensity: 13, distance: 17, decay: 1.7 },
    ];
  }
  if ((building.type === 'courtyard' || building.type === 'manor')) {
    return [{ color: 0xffc98a, position: [0, 2.45, 0], intensity: 12, distance: 18, decay: 1.7 }];
  }
  if (building.variant === 'observatory') {
    return [{ color: 0xffc98a, position: [0, 2.45, 0], intensity: 13, distance: 18, decay: 1.7 }];
  }
  return [];
}

export function getPartitionRects(building) {
  const partition = getPartitionSpec(building);
  if (!partition) return [];
  const { z, thickness, innerW, openingX, openingWidth, minY, maxY, openingTop } = partition;
  const leftEnd = openingX - openingWidth / 2;
  const rightStart = openingX + openingWidth / 2;
  const leftWidth = Math.max(0, leftEnd + innerW / 2);
  const rightWidth = Math.max(0, innerW / 2 - rightStart);
  const result = [];
  if (leftWidth > 0.01) result.push(rect(-innerW / 2 + leftWidth / 2, z, leftWidth, thickness, minY, maxY, 'partition'));
  if (rightWidth > 0.01) result.push(rect(innerW / 2 - rightWidth / 2, z, rightWidth, thickness, minY, maxY, 'partition'));
  if (openingTop < maxY - 0.01) result.push(rect(openingX, z, openingWidth, thickness, openingTop, maxY, 'lintel'));
  return result;
}

/**
 * Second room divider: splits the rear zone behind the main partition into
 * two real rooms (bedroom / kitchen side for homes, stockroom / office for
 * shops, twin guest rooms for inns, ...). It runs from the main partition
 * to the back wall with one open doorway near the partition, so both rear
 * rooms stay reachable from the entry hall. Only where the rear zone is
 * deep enough and the role has two distinct rear functions; wet/industrial
 * halls that need one open workspace (bathhouse pool, granary stores,
 * boathouse hull, watch post) keep the single-room plan.
 */
const ROOM_DIVIDER_SKIP_VARIANTS = new Set([
  'bathhouse', 'granary', 'boathouse', 'watchtower', 'tower', 'observatory', 'lighthouse',
]);

export function getRoomDividerSpec(building) {
  const partition = getPartitionSpec(building);
  if (!partition) return null;
  if (ROOM_DIVIDER_SKIP_VARIANTS.has(building.variant || 'house')) return null;
  const rearDepth = partition.z + partition.innerD / 2;
  if (rearDepth < 3.4 || partition.innerW < 6.0) return null;
  const thickness = partition.thickness;
  const openingWidth = 0.88;
  // Doorway flush with the main partition: entering the rear zone through
  // the partition opening leads straight through the divider doorway, so
  // the centreline route is never walled off by a stub segment.
  const openingZ = partition.z - openingWidth / 2;
  if (openingZ - openingWidth / 2 < -partition.innerD / 2 + 0.55) return null;
  // Offset from the centreline, on the side opposite the door offset, so
  // the entry axis (door -> partition opening -> room centre) never runs
  // into the divider wall itself; the doorway sits just behind the
  // partition for a short diagonal step into either rear room.
  const door = getDoorSpec(building);
  const x = (door.x >= 0 ? -1 : 1) * partition.innerW * 0.16;
  return {
    x,
    thickness,
    minY: partition.minY,
    maxY: partition.maxY,
    openingTop: partition.openingTop,
    openingZ,
    openingWidth,
    zFrom: partition.z,
    zTo: -partition.innerD / 2 + thickness / 2,
    innerW: partition.innerW,
    innerD: partition.innerD,
  };
}

/** Wall rectangles of the rear room divider, with its doorway gap. */
export function getRoomDividerRects(building) {
  const divider = getRoomDividerSpec(building);
  if (!divider) return [];
  const { x, thickness, minY, maxY, openingTop, openingZ, openingWidth, zFrom, zTo } = divider;
  const result = [];
  const segBackLen = (openingZ - openingWidth / 2) - zTo;
  if (segBackLen > 0.01) {
    result.push(rect(x, zTo + segBackLen / 2, thickness, segBackLen, minY, maxY, 'partition'));
  }
  const segFrontLen = zFrom - (openingZ + openingWidth / 2);
  if (segFrontLen > 0.01) {
    result.push(rect(x, openingZ + openingWidth / 2 + segFrontLen / 2, thickness, segFrontLen, minY, maxY, 'partition'));
  }
  if (openingTop < maxY - 0.01) {
    result.push(rect(x, openingZ, thickness, openingWidth, openingTop, maxY, 'lintel'));
  }
  return result;
}

/**
 * Enterable courtyard wing rooms: the side and rear wings become hollow
 * shell rooms reached by doorways in the court-facing walls, with real
 * windows in the outer walls (glass rendered by the shell builders from
 * `windows`, solid in collision). Undersized wings stay solid blocks,
 * matching the previous silhouette. Side-wing doorways sit toward the
 * front of the court (clear of the gallery stair climb along the left
 * wall); the rear-wing doorway sits right of centre, clear of the
 * gallery stair strip and passing under its deck.
 */
const wingSpecCache = new WeakMap();

export function getCourtyardWingSpec(building) {
  if (!building || (building.type !== 'courtyard' && building.type !== 'manor') || building.gtaInterior) return null;
  let spec = wingSpecCache.get(building);
  if (spec !== undefined) return spec || null;
  spec = computeCourtyardWingSpec(building);
  wingSpecCache.set(building, spec || false);
  return spec;
}

function computeCourtyardWingSpec(building) {
  const { openingWidth: ow, openingDepth: od, sideWidth, endDepth } = courtyardDimensions(building);
  const t = wallThickness(building);
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  if (!Number.isFinite(W) || !Number.isFinite(D) || !Number.isFinite(H)) return null;
  const winMinY = INTERIOR_FLOOR_HEIGHT + 0.95;
  const winH = 0.95;
  const leftActive = sideWidth >= 1.05;
  const rightActive = leftActive;
  const rearActive = endDepth >= 1.0;
  const doorW = 0.8;
  const doorTop = INTERIOR_FLOOR_HEIGHT + 2.0;
  const sideDoorAlong = od / 2 - 0.85;
  const gallery = getCourtyardGallerySpec(building);
  const rearDoorAlong = gallery ? ow * 0.25 : 0;
  const windows = [];
  const addWindow = (x, z, w, d) => {
    const r = rect(x, z, w, d, winMinY, winMinY + winH, 'window');
    windows.push(r);
    return r;
  };
  const frontWinW = Math.min(0.8, sideWidth - 0.3);
  const backWinW = Math.min(0.9, D * 0.24);
  const sideWinW = Math.min(0.9, D * 0.26);
  const rearWinW = Math.min(1.1, ow * 0.42);
  const sideWinAlong = -D * 0.08;
  const frontOpenings = [];
  const backOpenings = [];
  if (leftActive) {
    const x = -(ow / 2 + sideWidth / 2);
    frontOpenings.push({ along: x, alongWidth: frontWinW, minY: winMinY, maxY: winMinY + winH });
    backOpenings.push({ along: x, alongWidth: backWinW, minY: winMinY, maxY: winMinY + winH });
    addWindow(x, D / 2 - t / 2, frontWinW, t);
    addWindow(x, -D / 2 + t / 2, backWinW, t);
    addWindow(-(W / 2 - t / 2), sideWinAlong, t, sideWinW);
  }
  if (rightActive) {
    const x = ow / 2 + sideWidth / 2;
    frontOpenings.push({ along: x, alongWidth: frontWinW, minY: winMinY, maxY: winMinY + winH });
    backOpenings.push({ along: x, alongWidth: backWinW, minY: winMinY, maxY: winMinY + winH });
    addWindow(x, D / 2 - t / 2, frontWinW, t);
    addWindow(x, -D / 2 + t / 2, backWinW, t);
    addWindow(W / 2 - t / 2, sideWinAlong, t, sideWinW);
  }
  if (rearActive) {
    backOpenings.push({ along: rearDoorAlong, alongWidth: rearWinW, minY: winMinY, maxY: winMinY + winH });
    addWindow(rearDoorAlong, -D / 2 + t / 2, rearWinW, t);
  }
  const sideDoor = { along: sideDoorAlong, width: doorW, top: doorTop };
  const rearDoor = { along: rearDoorAlong, width: doorW, top: doorTop };
  return {
    thickness: t, ow, od, sideWidth, endDepth, windows,
    left: {
      active: leftActive,
      inner: { minX: -W / 2 + t, maxX: -ow / 2 - t, minZ: -D / 2 + t, maxZ: D / 2 - t },
      door: leftActive ? sideDoor : null,
    },
    right: {
      active: rightActive,
      inner: { minX: ow / 2 + t, maxX: W / 2 - t, minZ: -D / 2 + t, maxZ: D / 2 - t },
      door: rightActive ? sideDoor : null,
    },
    rear: {
      active: rearActive,
      inner: { minX: -ow / 2 - t, maxX: ow / 2 + t, minZ: -D / 2 + t, maxZ: -od / 2 - t },
      door: rearActive ? rearDoor : null,
    },
    frontOpenings, backOpenings,
    sideWinAlong, sideWinW, winMinY, winH,
  };
}

/**
 * Courtyard shell walls with real openings: front wall with the entrance
 * door (and wing windows), back wall with wing windows, hollow wing
 * shells with court doorways, or solid blocks for undersized wings.
 * These rectangles deliberately mirror the shell builders' rendering.
 */
export function getCourtyardWallRects(building) {
  const spec = getCourtyardWingSpec(building);
  const { openingWidth, sideWidth, endDepth } = courtyardDimensions(building);
  const t = wallThickness(building);
  const W = building.width;
  const D = building.depth;
  const H = building.height;
  const walls = [];
  if (!spec) {
    // Fallback (non-finite dims): previous solid-block shell.
    const sideOffset = W / 2 - sideWidth / 2;
    walls.push(rect(-sideOffset, 0, sideWidth, D, 0, H));
    walls.push(rect(sideOffset, 0, sideWidth, D, 0, H));
    walls.push(rect(0, -(D / 2 - endDepth / 2), openingWidth, endDepth, 0, H));
    return walls;
  }
  const door = getDoorSpec(building);
  const frontSpan = [
    spec.left.active ? -W / 2 : -openingWidth / 2,
    spec.right.active ? W / 2 : openingWidth / 2,
  ];
  const frontOpenings = [
    { along: door.x, alongWidth: door.width, minY: 0, maxY: INTERIOR_FLOOR_HEIGHT + door.height },
    ...spec.frontOpenings,
  ];
  walls.push(...subtractWallOpenings(frontSpan[0], frontSpan[1], frontOpenings, H, (from, to, minY, maxY) => (
    rect((from + to) / 2, D / 2 - t / 2, to - from, t, minY, maxY)
  )));
  const backSpans = spec.rear.active
    ? [[frontSpan[0], frontSpan[1]]]
    : [[frontSpan[0], -openingWidth / 2], [openingWidth / 2, frontSpan[1]]];
  for (const [from, to] of backSpans) {
    if (to - from < 0.01) continue;
    const spanOpenings = spec.backOpenings.filter((o) => o.along > from && o.along < to);
    walls.push(...subtractWallOpenings(from, to, spanOpenings, H, (f2, t2, minY, maxY) => (
      rect((f2 + t2) / 2, -D / 2 + t / 2, t2 - f2, t, minY, maxY)
    )));
  }
  const innerDoorOpening = (doorSpec) => ({
    along: doorSpec.along, alongWidth: doorSpec.width, minY: 0, maxY: doorSpec.top,
  });
  for (const [wing, sign] of [[spec.left, -1], [spec.right, 1]]) {
    if (wing.active) {
      const outerX = sign * (W / 2 - t / 2);
      const outerOpenings = [{ along: spec.sideWinAlong, alongWidth: spec.sideWinW, minY: spec.winMinY, maxY: spec.winMinY + spec.winH }];
      walls.push(...subtractWallOpenings(-D / 2, D / 2, outerOpenings, H, (from, to, minY, maxY) => (
        rect(outerX, (from + to) / 2, t, to - from, minY, maxY)
      )));
      const innerX = sign * (spec.ow / 2 + t / 2);
      walls.push(...subtractWallOpenings(-spec.od / 2 - t, D / 2 - t, [innerDoorOpening(wing.door)], H, (from, to, minY, maxY) => (
        rect(innerX, (from + to) / 2, t, to - from, minY, maxY)
      )));
    } else {
      walls.push(rect(sign * (W / 2 - sideWidth / 2), 0, sideWidth, D, 0, H));
    }
  }
  if (spec.rear.active) {
    const rearZ = -(spec.od / 2 + t / 2);
    walls.push(...subtractWallOpenings(-(spec.ow / 2 + t), spec.ow / 2 + t, [innerDoorOpening(spec.rear.door)], H, (from, to, minY, maxY) => (
      rect((from + to) / 2, rearZ, to - from, t, minY, maxY)
    )));
  } else {
    walls.push(rect(0, -(D / 2 - endDepth / 2), openingWidth, endDepth, 0, H));
  }
  return walls;
}

function pointInRect(point, rectangle, margin = INTERIOR_PLAYER_RADIUS) {
  return Math.abs(point.x - rectangle.x) <= rectangle.w / 2 + margin
    && Math.abs(point.z - rectangle.z) <= rectangle.d / 2 + margin;
}

function furnitureRect(spec) {
  return { x: spec.x, z: spec.z, w: spec.w, d: spec.d };
}

const NON_SOLID_FURNITURE = new Set([
  'rug', 'goods', 'towel', 'oars', 'star-chart', 'tool-rack', 'weapon-rack', 'lifebuoy',
]);

function isSolidFurniture(spec) {
  return !NON_SOLID_FURNITURE.has(spec.kind);
}

/**
 * Interactive doors: one deterministic state record per real building id.
 * Embedded walk-in doors default open (their panels rest swung inside, as
 * before); GTA facade doors default closed and gate the fade transition.
 * The separate GTA room registers its entry panel under the facade id, so
 * a single toggle swings both sides of the same doorway. Records exist
 * independently of meshes (blueprint queries and save restore run before
 * any pivot is built); `progress` animates 0 (shut) -> 1 (fully swung).
 */
const doorRecords = new Map();
const DOOR_SWING_SECONDS = 0.55;

export function doorKeyFor(building) {
  return building?.facadeId || building?.id || null;
}

/** Registry key for a host's interior partition door (independent of the
 * entrance door record, so F can toggle it separately). */
export function partitionDoorKeyFor(building) {
  const key = doorKeyFor(building);
  return key ? `${key}#partition` : null;
}

/** Registry key for a host's rear service door (independent toggle). */
export function serviceDoorKeyFor(building) {
  const key = doorKeyFor(building);
  return key ? `${key}#service` : null;
}

const SERVICE_DOOR_VARIANTS = new Set([
  'house', 'shop', 'tavern', 'inn', 'workshop', 'factory', 'villa', 'granary',
]);
const serviceDoorSpecCache = new WeakMap();

/**
 * Rear service door for walk-in (embedded) buildings: a second closable
 * door in the back wall, on the opposite side from the entrance, leading
 * from the rear room to the yard/alley behind. GTA facades and their
 * pseudo rooms never get one (it would open into the void); courtyards,
 * towers and landmarks keep their single entrance. Returns null when the
 * preferred spot collides with a back window or the rear annex junction
 * (the mirror spot is tried before giving up).
 */
export function getServiceDoorSpec(building) {
  if (!building) return null;
  let spec = serviceDoorSpecCache.get(building);
  if (spec !== undefined) return spec || null;
  spec = computeServiceDoorSpec(building);
  serviceDoorSpecCache.set(building, spec || false);
  return spec;
}

function computeServiceDoorSpec(building) {
  if (building.gtaInterior || building.facadeId) return null;
  if ((building.type === 'courtyard' || building.type === 'manor') || building.variant === 'lighthouse'
    || building.variant === 'observatory' || building.variant === 'tower') return null;
  if (!SERVICE_DOOR_VARIANTS.has(building.variant)) return null;
  const W = building.width;
  const D = building.depth;
  if (!Number.isFinite(W) || !Number.isFinite(D) || W < 4.2 || D < 3.6 || building.height < 2.6) return null;
  const door = getDoorSpec(building);
  const width = Math.min(0.9, Math.max(0.62, door.width));
  const height = Math.min(2.05, door.height);
  if (height < 1.2) return null;
  const backWindows = getWindowSpecs(building).filter((s) => s.side === 'back');
  const annex = getAnnexSpec(building);
  const blockedAt = (x) => backWindows.some(
    (s) => Math.abs(s.along - x) < (s.alongWidth + width) / 2 + 0.18,
  ) || (annex && annex.junction.wall === 'back'
    && Math.abs(annex.junction.door.along - x) < (annex.junction.door.alongWidth + width) / 2 + 0.25);
  const preferred = (door.x >= 0 ? -1 : 1) * (W / 2 - width / 2 - 0.45);
  let x = preferred;
  if (blockedAt(x)) {
    if (blockedAt(-preferred)) return null;
    x = -preferred;
  }
  return {
    x,
    z: -D / 2 + wallThickness(building) / 2,
    width,
    height,
  };
}

function doorRecord(key, defaultOpen) {
  let record = doorRecords.get(key);
  if (!record) {
    const open = Boolean(defaultOpen);
    record = { open, defaultOpen: open, progress: open ? 1 : 0, touched: false, pivots: new Set() };
    doorRecords.set(key, record);
  }
  return record;
}

export function registerDoorPivot(key, pivot, openAngle, defaultOpen = true) {
  if (!key || !pivot) return null;
  const record = doorRecord(key, defaultOpen);
  const entry = { pivot, openAngle: Number.isFinite(openAngle) ? openAngle : Math.PI * 0.46 };
  record.pivots.add(entry);
  pivot.rotation.y = record.progress * entry.openAngle;
  pivot.userData.doorPivotKey = key;
  return record;
}

export function setDoorOpen(key, open) {
  const record = doorRecords.get(key);
  if (!record) return false;
  record.open = Boolean(open);
  record.touched = true;
  return true;
}

export function toggleDoor(key) {
  const record = doorRecords.get(key);
  if (!record) return false;
  setDoorOpen(key, !record.open);
  return record.open;
}

export function getDoorRecordFor(key) {
  return doorRecords.get(key) || null;
}

/** Doors without a record (never built interactively) never block anyone. */
export function isDoorPassable(key) {
  const record = doorRecords.get(key);
  return !record || record.progress > 0.75;
}

export function isDoorClosedForCollision(key) {
  const record = doorRecords.get(key);
  return Boolean(record && !record.open && record.progress < 0.15);
}

function doorPivotAttached(pivot) {
  let node = pivot;
  while (node.parent) node = node.parent;
  return Boolean(node.isScene);
}

export function updateDoorPivots(dt) {
  const step = Math.max(0, Number.isFinite(dt) ? dt : 0) / DOOR_SWING_SECONDS;
  for (const record of doorRecords.values()) {
    const target = record.open ? 1 : 0;
    if (record.progress < target) record.progress = Math.min(target, record.progress + step);
    else if (record.progress > target) record.progress = Math.max(target, record.progress - step);
    for (const entry of [...record.pivots]) {
      if (!doorPivotAttached(entry.pivot)) {
        record.pivots.delete(entry);
        continue;
      }
      entry.pivot.rotation.y = record.progress * entry.openAngle;
    }
  }
}

export function getDoorStatesSnapshot() {
  const states = {};
  for (const [key, record] of doorRecords) {
    if (record.touched) states[key] = record.open;
  }
  return states;
}

export function restoreDoorStates(states) {
  if (!states || typeof states !== 'object') return;
  for (const [key, open] of Object.entries(states)) {
    if (typeof key !== 'string' || typeof open !== 'boolean') continue;
    const record = doorRecord(key, open);
    record.open = open;
    record.touched = true;
    record.progress = open ? 1 : 0;
    for (const entry of record.pivots) entry.pivot.rotation.y = record.progress * entry.openAngle;
  }
}

export function resetDoorStates() {
  for (const record of doorRecords.values()) {
    record.open = record.defaultOpen;
    record.touched = false;
  }
}

/**
 * Toggleable interior lamps. Hosts register their real PointLights here
 * (embedded distance-gated lights and the GTA room pair); gating code
 * multiplies visibility by the record state, so F can switch a lamp off
 * without fighting the per-frame distance gate. Defaults on. Lights of
 * disposed fields are pruned on access (same attached check as doors).
 */
const lampRecords = new Map();

export function lampKeyFor(building, index) {
  const key = doorKeyFor(building);
  return key ? `${key}#lamp${index}` : null;
}

/** Light fixtures of a GTA pseudo room (single source for host builders
 * and interaction targeting). Index 0: main room lamp, 1: entry zone. */
export function getGtaRoomLampSpecs(pseudo) {
  return [
    { position: [0, 2.5, 0], intensity: 14, distance: 20, decay: 1.7 },
    { position: [0, 2.35, (pseudo?.depth || 6) * 0.26], intensity: 10, distance: 16, decay: 1.7 },
  ];
}

function lampRecord(key) {
  let record = lampRecords.get(key);
  if (!record) {
    record = { on: true, defaultOn: true, touched: false, lights: new Set() };
    lampRecords.set(key, record);
  }
  return record;
}

function lampPrune(record) {
  for (const light of [...record.lights]) {
    if (!doorPivotAttached(light)) record.lights.delete(light);
  }
}

export function registerLampLight(key, light) {
  if (!key || !light) return null;
  const record = lampRecord(key);
  record.lights.add(light);
  return record;
}

export function getLampRecordFor(key) {
  const record = lampRecords.get(key) || null;
  if (record) lampPrune(record);
  return record;
}

export function setLampOn(key, on) {
  const record = lampRecords.get(key);
  if (!record) return false;
  record.on = Boolean(on);
  record.touched = true;
  return true;
}

export function toggleLamp(key) {
  const record = lampRecords.get(key);
  if (!record) return false;
  setLampOn(key, !record.on);
  return record.on;
}

export function isLampOn(key) {
  const record = lampRecords.get(key);
  return !record || record.on;
}

/** 0/1 multiplier for host light gating; prunes lights of disposed fields. */
export function lampVisibleFactor(key) {
  const record = lampRecords.get(key);
  if (!record) return 1;
  lampPrune(record);
  return record.on ? 1 : 0;
}

export function getLampStatesSnapshot() {
  const states = {};
  for (const [key, record] of lampRecords) {
    if (record.touched) states[key] = record.on;
  }
  return states;
}

export function restoreLampStates(states) {
  if (!states || typeof states !== 'object') return;
  for (const [key, on] of Object.entries(states)) {
    if (typeof key !== 'string' || typeof on !== 'boolean') continue;
    const record = lampRecord(key);
    record.on = on;
    record.touched = true;
  }
}

export function resetLampStates() {
  for (const record of lampRecords.values()) {
    record.on = record.defaultOn;
    record.touched = false;
  }
}

/**
 * Player-placed furniture. Template furniture keeps each building's
 * identity (fixed themed pieces such as the boathouse boat or bathhouse
 * pool stay); the owner adds personal pieces from this catalog, sourced
 * from dungeon loot, pickups (gathering back what was placed) and the
 * shop. Placed pieces are plain specs merged into getFurnitureSpecs, so
 * collision, seats and audits see them immediately; rendering routes
 * them into a dynamic subgroup that the settlement bake skips (same
 * trick as door pivots) and refreshes can rebuild in place.
 */
export const PLAYER_FURNITURE_CATALOG = {
  chair: { w: 0.45, d: 0.58, h: 0.95, material: 'wood', price: 5, label: 'كرسي' },
  bench: { w: 1.1, d: 0.32, h: 0.44, material: 'wood', price: 6, label: 'مقعد خشبي' },
  rug: { w: 1.8, d: 1.2, h: 0.03, material: 'fabric', price: 8, label: 'سجادة' },
  table: { w: 1.2, d: 0.8, h: 0.75, material: 'wood', price: 12, label: 'طاولة' },
  'tool-chest': { w: 0.68, d: 0.41, h: 0.65, material: 'wood', price: 15, label: 'صندوق أدوات' },
  shelf: { w: 1.4, d: 0.35, h: 1.8, material: 'wood', price: 15, label: 'رف كتب' },
  armchair: { w: 0.85, d: 0.77, h: 1.07, material: 'fabric', price: 18, label: 'كرسي استرخاء' },
  bed: { w: 0.95, d: 1.95, h: 0.62, material: 'fabric', price: 20, label: 'سرير' },
  cabinet: { w: 1.72, d: 1.13, h: 2.36, material: 'wood', price: 25, label: 'خزانة' },
  'spinning-wheel': { w: 0.8, d: 0.6, h: 1.1, material: 'wood', price: 30, label: 'دولاب غزل' },
  sofa: { w: 1.81, d: 0.81, h: 0.71, material: 'fabric', price: 35, label: 'أريكة' },
  'drill-press': { w: 0.7, d: 0.5, h: 1.2, material: 'wood', price: 45, label: 'مثقاب عمودي' },
  // Cultural decor furniture (CC0 GLBs converted by tools/build-decor-assets.mjs).
  pouf: { w: 0.88, d: 0.62, h: 0.62, material: 'fabric', price: 14, label: 'وسادة عثمانية' },
  'chinese-armchair': { w: 0.85, d: 0.79, h: 1.59, material: 'wood', price: 38, label: 'كرسي صيني تقليدي' },
  'chinese-tea-table': { w: 0.84, d: 0.83, h: 0.5, material: 'wood', price: 22, label: 'طاولة شاي صينية' },
  'chinese-stool': { w: 0.6, d: 0.5, h: 0.63, material: 'wood', price: 10, label: 'مقعد صيني' },
  'rocking-chair': { w: 0.71, d: 0.83, h: 0.99, material: 'wood', price: 24, label: 'كرسي هزاز' },
  nightstand: { w: 0.57, d: 0.42, h: 0.7, material: 'wood', price: 12, label: 'طاولة سرير جانبية' },
  'round-table': { w: 1.4, d: 1.4, h: 1.0, material: 'wood', price: 26, label: 'طاولة مستديرة خشبية' },
  'painted-chair': { w: 0.42, d: 0.54, h: 0.96, material: 'wood', price: 9, label: 'كرسي شعبي ملوّن' },
  'lounge-chair': { w: 1.01, d: 1.19, h: 1.17, material: 'fabric', price: 34, label: 'كرسي استرخاء اسكندنافي' },
  'monobloc-chair': { w: 0.64, d: 0.63, h: 0.88, material: 'fabric', price: 4, label: 'كرسي بلاستيك' },
  'side-table': { w: 0.55, d: 0.45, h: 0.55, material: 'wood', price: 8, label: 'طاولة جانبية' },
  // Procedural decor (no external model needed).
  'potted-plant': { w: 0.45, d: 0.45, h: 0.95, material: 'stone', price: 7, label: 'نبتة في أصيص' },
  'floor-lamp': { w: 0.35, d: 0.35, h: 1.6, material: 'wood', price: 16, label: 'مصباح أرضي' },
  lantern: { w: 0.3, d: 0.3, h: 0.55, material: 'wood', price: 11, label: 'فانوس مغربي' },
  'floor-cushion': { w: 0.7, d: 0.7, h: 0.28, material: 'fabric', price: 6, label: 'وسادة أرضية شرقيّة' },
  'room-divider': { w: 1.8, d: 0.12, h: 1.7, material: 'wood', price: 28, label: 'حاجز ياباني' },
  amphora: { w: 0.5, d: 0.5, h: 1.0, material: 'stone', price: 13, label: 'أمفورة فخارية' },
  basket: { w: 0.45, d: 0.45, h: 0.4, material: 'wood', price: 5, label: 'سلة فواكه منسوجة' },
  crate: { w: 0.45, d: 0.45, h: 0.42, material: 'wood', price: 6, label: 'صندوق خشبي' },
  barrel: { w: 0.55, d: 0.55, h: 0.85, material: 'wood', price: 9, label: 'برميل خشبي' },
  // Fixed kitchen/bath fixtures (procedural, also used by default room plans).
  'kitchen-counter': { w: 1.8, d: 0.65, h: 0.92, material: 'wood', price: 38, label: 'كونتر مطبخ بحوض' },
  stove: { w: 0.65, d: 0.68, h: 0.92, material: 'stone', price: 30, label: 'موقد' },
  toilet: { w: 0.5, d: 0.72, h: 0.82, material: 'stone', price: 18, label: 'مرحاض' },
  bathtub: { w: 1.75, d: 0.8, h: 0.62, material: 'stone', price: 34, label: 'حوض استحمام' },
  shower: { w: 0.95, d: 0.95, h: 2.15, material: 'metal', price: 28, label: 'كشك دش' },
  wardrobe: { w: 1.6, d: 0.62, h: 2.05, material: 'wood', price: 32, label: 'خزانة ملابس' },
  // Bulk CC0 decor collection (tools/bulk-assets.json, lazy-loaded parts).
  'bar-chair-round-01': { w: 0.48, d: 0.49, h: 0.75, material: 'wood', price: 12, label: 'كرسي' },
  'barbershopchair-01': { w: 0.76, d: 1.33, h: 1.49, material: 'wood', price: 26, label: 'Barbershopchair' },
  'chinese-cabinet': { w: 1.26, d: 0.54, h: 2.87, material: 'wood', price: 26, label: 'خزانة صيني' },
  'chinese-console-table': { w: 1.72, d: 0.34, h: 0.66, material: 'wood', price: 12, label: 'طاولة كونسول صيني' },
  'chinese-sofa': { w: 2.28, d: 0.97, h: 0.86, material: 'fabric', price: 26, label: 'أريكة صيني' },
  'classicconsole-01': { w: 1.54, d: 0.59, h: 0.95, material: 'wood', price: 18, label: 'Classicconsole' },
  'coffee-table-round-01': { w: 1.3, d: 1.3, h: 0.49, material: 'wood', price: 18, label: 'طاولة' },
  'coffeecart-01': { w: 2.17, d: 1.07, h: 1.72, material: 'wood', price: 36, label: 'Coffeecart' },
  'coffeetable-01': { w: 1.54, d: 0.97, h: 0.52, material: 'wood', price: 18, label: 'Coffeetable' },
  'dining-table': { w: 2.26, d: 1.39, h: 0.88, material: 'wood', price: 36, label: 'طاولة' },
  'drawer-cabinet': { w: 1.14, d: 0.49, h: 1.88, material: 'wood', price: 26, label: 'خزانة' },
  'folding-wooden-stool': { w: 0.53, d: 0.55, h: 0.44, material: 'wood', price: 8, label: 'مقعد' },
  'gallinera-chair': { w: 0.58, d: 0.6, h: 1.03, material: 'wood', price: 12, label: 'كرسي' },
  'gallinera-table': { w: 0.83, d: 0.51, h: 0.49, material: 'wood', price: 12, label: 'طاولة' },
  'gothic-coffee-table': { w: 1.44, d: 1.44, h: 0.56, material: 'wood', price: 26, label: 'طاولة' },
  'gothicbed-01': { w: 1.49, d: 2.04, h: 1.53, material: 'wood', price: 36, label: 'Gothicbed' },
  'gothiccommode-01': { w: 1.2, d: 0.58, h: 1.21, material: 'wood', price: 18, label: 'Gothiccommode' },
  'greenchair-01': { w: 0.67, d: 0.66, h: 1.06, material: 'wood', price: 18, label: 'Greenchair' },
  'industrial-coffee-table': { w: 0.77, d: 0.75, h: 0.64, material: 'wood', price: 12, label: 'طاولة' },
  'metal-office-desk': { w: 2, d: 0.95, h: 0.79, material: 'wood', price: 26, label: 'مكتب معدني' },
  'metal-stool-01': { w: 0.35, d: 0.35, h: 0.88, material: 'wood', price: 8, label: 'مقعد معدني' },
  'metal-stool-02': { w: 0.45, d: 0.47, h: 0.46, material: 'wood', price: 8, label: 'مقعد معدني' },
  'metal-stool-03': { w: 0.46, d: 0.47, h: 1.02, material: 'wood', price: 12, label: 'مقعد معدني' },
  'modern-arm-chair-01': { w: 0.82, d: 0.99, h: 1.02, material: 'wood', price: 18, label: 'كرسي' },
  'modern-coffee-table-01': { w: 0.6, d: 1.2, h: 0.39, material: 'wood', price: 12, label: 'طاولة' },
  'modern-coffee-table-02': { w: 1.2, d: 1.2, h: 0.37, material: 'wood', price: 18, label: 'طاولة' },
  'modern-wooden-cabinet': { w: 2.44, d: 0.52, h: 0.68, material: 'wood', price: 18, label: 'خزانة' },
  'old-bed-frame': { w: 0.9, d: 2, h: 1.2, material: 'wood', price: 26, label: 'إطار صورة عتيق' },
  'painted-wooden-cabinet': { w: 1.19, d: 0.62, h: 1.18, material: 'wood', price: 18, label: 'خزانة شعبي ملوّن' },
  'painted-wooden-cabinet-02': { w: 1, d: 0.73, h: 2.57, material: 'wood', price: 26, label: 'خزانة شعبي ملوّن' },
  'painted-wooden-chair-02': { w: 0.63, d: 0.66, h: 1.26, material: 'wood', price: 18, label: 'كرسي شعبي ملوّن' },
  'painted-wooden-nightstand': { w: 0.5, d: 0.51, h: 0.62, material: 'wood', price: 12, label: 'Painted Wooden Nightstand شعبي ملوّن' },
  'painted-wooden-sofa': { w: 2.45, d: 0.79, h: 1.28, material: 'fabric', price: 26, label: 'أريكة شعبي ملوّن' },
  'painted-wooden-stool': { w: 0.38, d: 0.4, h: 0.58, material: 'wood', price: 8, label: 'مقعد شعبي ملوّن' },
  'painted-wooden-table': { w: 2.4, d: 1.14, h: 0.96, material: 'wood', price: 36, label: 'طاولة شعبي ملوّن' },
  'round-wooden-table-02': { w: 0.8, d: 0.8, h: 0.75, material: 'wood', price: 18, label: 'طاولة' },
  'schoolchair-01': { w: 0.57, d: 0.67, h: 1, material: 'wood', price: 12, label: 'Schoolchair' },
  'schooldesk-01': { w: 0.71, d: 0.54, h: 0.88, material: 'wood', price: 12, label: 'Schooldesk' },
  'shelf-01': { w: 1, d: 0.26, h: 2.08, material: 'wood', price: 18, label: 'رفوف' },
  'side-table-tall-01': { w: 0.38, d: 0.38, h: 0.76, material: 'wood', price: 8, label: 'طاولة' },
  'small-wooden-table-01': { w: 0.92, d: 0.44, h: 0.53, material: 'wood', price: 12, label: 'طاولة' },
  'sofa-01': { w: 1.57, d: 0.66, h: 0.8, material: 'fabric', price: 18, label: 'أريكة' },
  'sofa-03': { w: 2.73, d: 0.92, h: 1.12, material: 'fabric', price: 36, label: 'أريكة' },
  'steel-frame-shelves-02': { w: 0.59, d: 0.5, h: 2.14, material: 'wood', price: 18, label: 'إطار صورة فولاذي' },
  'steel-frame-shelves-03': { w: 2.35, d: 0.72, h: 2.31, material: 'wood', price: 36, label: 'إطار صورة فولاذي' },
  'vintage-cabinet-01': { w: 2.02, d: 0.67, h: 2.24, material: 'wood', price: 36, label: 'خزانة عتيق' },
  'vintage-wooden-drawer-01': { w: 1.71, d: 1.01, h: 1.09, material: 'wood', price: 26, label: 'خزانة أدراج عتيق' },
  'wooden-bookshelf-worn': { w: 1.37, d: 0.58, h: 2.06, material: 'wood', price: 26, label: 'Wooden Bookshelf Worn خشبي' },
  'wooden-display-shelves-01': { w: 0.37, d: 1.08, h: 1.56, material: 'wood', price: 18, label: 'رفوف خشبي' },
  'wooden-picnic-table': { w: 2.24, d: 3.02, h: 0.75, material: 'wood', price: 36, label: 'طاولة نزهة خارجية خشبي' },
  'wooden-stool-01': { w: 0.42, d: 0.44, h: 0.44, material: 'wood', price: 8, label: 'مقعد خشبي' },
  'wooden-stool-02': { w: 0.27, d: 0.18, h: 0.18, material: 'wood', price: 3, label: 'مقعد خشبي' },
  'woodentable-01': { w: 1.79, d: 0.66, h: 0.55, material: 'wood', price: 18, label: 'Woodentable' },
  'woodentable-02': { w: 0.3, d: 0.3, h: 0.42, material: 'wood', price: 5, label: 'Woodentable' },
  'woodentable-03': { w: 1.33, d: 0.57, h: 0.83, material: 'wood', price: 18, label: 'Woodentable' },
  'worn-metal-rack': { w: 0.92, d: 0.6, h: 1.9, material: 'wood', price: 26, label: 'رف تخزين' },
  'antique-ceramic-vase-01': { w: 0.25, d: 0.26, h: 0.44, material: 'wood', price: 5, label: 'مزهرية' },
  'brass-vase-01': { w: 0.23, d: 0.23, h: 0.69, material: 'wood', price: 5, label: 'مزهرية نحاسي' },
  'brass-vase-02': { w: 0.21, d: 0.21, h: 0.53, material: 'wood', price: 5, label: 'مزهرية نحاسي' },
  'brass-vase-03': { w: 0.08, d: 0.08, h: 0.2, material: 'wood', price: 3, label: 'مزهرية نحاسي' },
  'brass-vase-04': { w: 0.08, d: 0.06, h: 0.17, material: 'wood', price: 3, label: 'مزهرية نحاسي' },
  'bronze-ray-statue': { w: 0.54, d: 0.71, h: 0.59, material: 'stone', price: 12, label: 'تمثال برونزي' },
  'bronze-shark-statue': { w: 0.35, d: 0.76, h: 0.43, material: 'stone', price: 8, label: 'تمثال برونزي' },
  'bronze-whale-statue': { w: 0.93, d: 1.37, h: 1.07, material: 'stone', price: 26, label: 'تمثال برونزي' },
  'bull-head': { w: 0.31, d: 0.28, h: 0.43, material: 'wood', price: 5, label: 'Bull Head' },
  'carved-wooden-elephant': { w: 0.11, d: 0.06, h: 0.1, material: 'wood', price: 3, label: 'فيل منحوت' },
  'ceramic-vase-01': { w: 0.2, d: 0.2, h: 0.4, material: 'wood', price: 5, label: 'مزهرية خزفي' },
  'ceramic-vase-02': { w: 0.22, d: 0.22, h: 0.31, material: 'wood', price: 5, label: 'مزهرية خزفي' },
  'ceramic-vase-03': { w: 0.11, d: 0.11, h: 0.41, material: 'wood', price: 3, label: 'مزهرية خزفي' },
  'ceramic-vase-04': { w: 0.18, d: 0.18, h: 0.34, material: 'wood', price: 5, label: 'مزهرية خزفي' },
  'chinese-screen-panels': { w: 1.29, d: 0.38, h: 1.6, material: 'wood', price: 18, label: 'حاجز صيني' },
  'concrete-cat-statue': { w: 0.15, d: 0.25, h: 0.28, material: 'stone', price: 5, label: 'تمثال خرساني' },
  'fancy-picture-frame-01': { w: 0.6, d: 0.06, h: 0.46, material: 'wood', price: 5, label: 'إطار صورة' },
  'fancy-picture-frame-02': { w: 0.66, d: 0.09, h: 0.77, material: 'wood', price: 5, label: 'إطار صورة' },
  'garden-gnome': { w: 0.26, d: 0.21, h: 0.6, material: 'wood', price: 5, label: 'تمثال حديقة' },
  'gothic-statue': { w: 1.47, d: 1.56, h: 1.74, material: 'stone', price: 36, label: 'تمثال' },
  'hanging-picture-frame-01': { w: 0.59, d: 0.06, h: 0.84, material: 'wood', price: 5, label: 'إطار صورة' },
  'hanging-picture-frame-02': { w: 0.75, d: 0.06, h: 0.5, material: 'wood', price: 5, label: 'إطار صورة' },
  'hanging-picture-frame-03': { w: 0.38, d: 0.06, h: 0.5, material: 'wood', price: 5, label: 'إطار صورة' },
  'horse-head': { w: 0.21, d: 0.33, h: 0.42, material: 'wood', price: 5, label: 'Horse Head' },
  'horse-statue-01': { w: 0.16, d: 0.11, h: 0.22, material: 'stone', price: 3, label: 'تمثال' },
  'katana-stand-01': { w: 0.3, d: 0.06, h: 0.18, material: 'wood', price: 3, label: 'قاعدة عرض' },
  'lambis-shell': { w: 0.14, d: 0.07, h: 0.06, material: 'wood', price: 3, label: 'صدفة بحرية' },
  'lion-head': { w: 0.32, d: 0.21, h: 0.44, material: 'wood', price: 5, label: 'Lion Head' },
  'marble-bust-01': { w: 0.27, d: 0.3, h: 0.51, material: 'stone', price: 5, label: 'Marble Bust رخامي' },
  'ornate-mirror-01': { w: 0.49, d: 0.06, h: 0.74, material: 'wood', price: 5, label: 'مرآة مزخرفة' },
  'planter-pot-clay': { w: 0.27, d: 0.26, h: 0.22, material: 'wood', price: 5, label: 'أصيص زرع' },
  'standing-picture-frame-01': { w: 0.1, d: 0.2, h: 0.25, material: 'wood', price: 3, label: 'إطار صورة' },
  'standing-picture-frame-02': { w: 0.1, d: 0.22, h: 0.27, material: 'wood', price: 3, label: 'إطار صورة' },
  'throw-pillows-01': { w: 1.02, d: 0.63, h: 0.45, material: 'wood', price: 12, label: 'Throw Pillows' },
  'vintage-telephone-wall-clock': { w: 0.34, d: 0.19, h: 0.5, material: 'wood', price: 5, label: 'Vintage Telephone Wall Clock عتيق' },
  'wall-clock': { w: 0.32, d: 0.06, h: 0.32, material: 'wood', price: 3, label: 'Wall Clock' },
  'american-football': { w: 0.45, d: 0.26, h: 0.26, material: 'wood', price: 5, label: 'كرة قدم' },
  'baseball-01': { w: 0.07, d: 0.08, h: 0.08, material: 'wood', price: 3, label: 'كرة قاعدة' },
  'baseball-bat': { w: 0.06, d: 0.06, h: 0.91, material: 'wood', price: 3, label: 'كرة قاعدة' },
  'chess-set': { w: 0.55, d: 0.55, h: 0.11, material: 'wood', price: 5, label: 'طقم شطرنج' },
  'dartboard': { w: 0.45, d: 0.06, h: 0.45, material: 'wood', price: 5, label: 'لوحة سهام' },
  'dirty-football': { w: 0.22, d: 0.22, h: 0.22, material: 'wood', price: 5, label: 'كرة قدم' },
  'football': { w: 0.22, d: 0.51, h: 0.22, material: 'wood', price: 5, label: 'كرة قدم' },
  'rubber-duck-toy': { w: 0.21, d: 0.3, h: 0.28, material: 'wood', price: 5, label: 'لعبة بطة مطاطية' },
  'sungka-board': { w: 0.14, d: 0.6, h: 0.06, material: 'wood', price: 3, label: 'لعبة مانكالا' },
  'sungka-board-02': { w: 0.93, d: 0.18, h: 0.06, material: 'wood', price: 5, label: 'لعبة مانكالا' },
  'ukulele-01': { w: 0.18, d: 0.06, h: 0.53, material: 'wood', price: 3, label: 'عكوليل' },
  'ammo-box': { w: 0.09, d: 0.26, h: 0.18, material: 'wood', price: 3, label: 'صندوق ذخيرة' },
  'barrel-01': { w: 0.56, d: 0.56, h: 0.88, material: 'wood', price: 12, label: 'برميل' },
  'barrel-02': { w: 0.49, d: 0.48, h: 0.88, material: 'wood', price: 12, label: 'برميل' },
  'barrel-03': { w: 0.63, d: 0.64, h: 0.93, material: 'wood', price: 12, label: 'برميل' },
  'can-rusted': { w: 0.12, d: 0.12, h: 0.15, material: 'wood', price: 3, label: 'علبة معدنية' },
  'cardboard-box-01': { w: 0.39, d: 0.52, h: 0.34, material: 'wood', price: 8, label: 'صندوق كرتون' },
  'cheesebox-01': { w: 0.24, d: 0.11, h: 0.07, material: 'wood', price: 3, label: 'Cheesebox' },
  'metal-jerrycan': { w: 0.35, d: 0.17, h: 0.46, material: 'wood', price: 5, label: 'جركن معدني' },
  'metal-jerrycan-green': { w: 0.37, d: 0.17, h: 0.5, material: 'wood', price: 5, label: 'جركن معدني' },
  'metal-trash-can': { w: 1.84, d: 0.55, h: 0.91, material: 'wood', price: 18, label: 'سلة مهملات معدنية معدني' },
  'oil-tin': { w: 0.11, d: 0.15, h: 0.21, material: 'wood', price: 3, label: 'علبة زيت' },
  'old-military-crate': { w: 0.98, d: 1.81, h: 0.3, material: 'wood', price: 18, label: 'صندوق عتيق' },
  'planter-box-01': { w: 0.91, d: 0.41, h: 0.43, material: 'wood', price: 12, label: 'أصيص زرع' },
  'planter-box-02': { w: 1.25, d: 0.47, h: 0.45, material: 'wood', price: 12, label: 'أصيص زرع' },
  'planter-box-03': { w: 0.91, d: 0.66, h: 0.86, material: 'wood', price: 18, label: 'أصيص زرع' },
  'small-oil-can-01': { w: 0.1, d: 0.27, h: 0.24, material: 'wood', price: 3, label: 'علبة زيت معدنية' },
  'trashbag': { w: 0.53, d: 0.46, h: 0.57, material: 'wood', price: 8, label: 'Trashbag' },
  'treasure-chest': { w: 0.96, d: 0.52, h: 0.62, material: 'wood', price: 12, label: 'Treasure Chest' },
  'wicker-basket-01': { w: 0.38, d: 0.3, h: 0.12, material: 'wood', price: 5, label: 'Wicker Basket' },
  'wicker-basket-02': { w: 0.37, d: 0.27, h: 0.22, material: 'wood', price: 5, label: 'Wicker Basket' },
  'wine-barrel-01': { w: 0.74, d: 0.76, h: 0.87, material: 'wood', price: 18, label: 'برميل' },
  'wooden-bucket-01': { w: 0.37, d: 0.34, h: 0.55, material: 'wood', price: 8, label: 'Wooden Bucket خشبي' },
  'wooden-bucket-02': { w: 0.61, d: 0.61, h: 0.35, material: 'wood', price: 8, label: 'Wooden Bucket خشبي' },
  'wooden-crate-01': { w: 0.82, d: 0.41, h: 0.35, material: 'wood', price: 8, label: 'صندوق خشبي' },
  'wooden-crate-02': { w: 0.53, d: 1.16, h: 0.46, material: 'wood', price: 12, label: 'صندوق خشبي' },
  'wooden-military-crate': { w: 1.24, d: 0.52, h: 0.46, material: 'wood', price: 12, label: 'صندوق خشبي' },
  'brass-candleholders': { w: 1.05, d: 0.36, h: 0.84, material: 'wood', price: 12, label: 'شمعدان نحاسي نحاسي' },
  'brass-diya-lantern': { w: 0.12, d: 0.12, h: 0.38, material: 'wood', price: 3, label: 'فانوس نحاسي' },
  'desk-lamp-arm-01': { w: 0.2, d: 0.61, h: 0.89, material: 'wood', price: 8, label: 'مصباح' },
  'industrial-caged-sconce': { w: 1.21, d: 0.39, h: 0.91, material: 'wood', price: 18, label: 'Industrial Caged Sconce' },
  'industrial-pipe-lamp': { w: 0.18, d: 0.26, h: 0.36, material: 'wood', price: 5, label: 'مصباح' },
  'lantern-01': { w: 0.12, d: 0.1, h: 0.29, material: 'wood', price: 3, label: 'فانوس' },
  'modern-ceiling-lamp-01': { w: 0.43, d: 0.43, h: 0.95, material: 'wood', price: 12, label: 'مصباح' },
  'small-plastic-torch': { w: 0.1, d: 0.23, h: 0.06, material: 'wood', price: 3, label: 'مشعل يدوي' },
  'vintage-oil-lamp': { w: 0.22, d: 0.22, h: 0.8, material: 'wood', price: 5, label: 'مصباح عتيق' },
  'wooden-candlestick': { w: 0.1, d: 0.1, h: 0.22, material: 'wood', price: 3, label: 'شمعدان خشبي' },
  'wooden-lantern-01': { w: 0.22, d: 0.23, h: 0.53, material: 'wood', price: 5, label: 'فانوس خشبي' },
  'anthurium-botany-01': { w: 2.8, d: 1.8, h: 0.5, material: 'wood', price: 36, label: 'نبتة استوائية' },
  'bark-debris-01': { w: 1.21, d: 0.67, h: 0.11, material: 'wood', price: 8, label: 'حطام طبيعي' },
  'boulder-01': { w: 1.27, d: 1.83, h: 1, material: 'stone', price: 26, label: 'صخرة طبيعية' },
  'calathea-orbifolia-01': { w: 1.19, d: 2.49, h: 0.42, material: 'wood', price: 26, label: 'نبتة زينة' },
  'celandine-01': { w: 0.31, d: 2.24, h: 0.19, material: 'wood', price: 8, label: 'نبتة زينة' },
  'cheiridopsis-succulent': { w: 2.16, d: 0.96, h: 0.27, material: 'wood', price: 18, label: 'عصارية زينة' },
  'coast-rocks-05': { w: 3.75, d: 4.04, h: 1.33, material: 'stone', price: 36, label: 'صخور طبيعية' },
  'crystalline-iceplant': { w: 1.69, d: 0.74, h: 0.08, material: 'wood', price: 8, label: 'عصارية زينة' },
  'dead-quiver-branch-01': { w: 0.25, d: 0.23, h: 0.44, material: 'wood', price: 5, label: 'أغصان طبيعية' },
  'dead-quiver-branch-02': { w: 0.29, d: 0.2, h: 0.53, material: 'wood', price: 5, label: 'أغصان طبيعية' },
  'dead-quiver-trunk': { w: 0.31, d: 0.27, h: 1.99, material: 'wood', price: 12, label: 'جذع شجرة' },
  'dead-tree-trunk': { w: 0.28, d: 3.05, h: 0.29, material: 'wood', price: 12, label: 'جذع شجرة' },
  'dead-tree-trunk-02': { w: 4.05, d: 1.05, h: 1.05, material: 'wood', price: 36, label: 'جذع شجرة' },
  'didelta-spinosa': { w: 2.12, d: 4.56, h: 2.07, material: 'wood', price: 36, label: 'نبتة زينة' },
  'dry-branches-medium-01': { w: 1.3, d: 1.06, h: 0.34, material: 'wood', price: 18, label: 'أغصان طبيعية' },
  'dry-quiver-leaf': { w: 0.4, d: 0.19, h: 0.43, material: 'wood', price: 5, label: 'أوراق جافة' },
  'fern-02': { w: 1.97, d: 1.72, h: 0.43, material: 'wood', price: 26, label: 'سرخس زينة' },
  'tea-set-01': { w: 0.48, d: 0.92, h: 0.17, material: 'wood', price: 8, label: 'طقم شاي' },
  'jug-01': { w: 0.28, d: 0.17, h: 0.21, material: 'wood', price: 3, label: 'إبريق' },
  'brass-pot-01': { w: 0.3, d: 0.3, h: 0.29, material: 'wood', price: 5, label: 'قدر نحاسي' },
  'brass-goblets': { w: 0.45, d: 0.3, h: 0.27, material: 'wood', price: 5, label: 'كؤوس معدنية نحاسي' },
  'ceramic-pot': { w: 0.66, d: 0.5, h: 0.37, material: 'wood', price: 8, label: 'قدر خزفي' },
  'wooden-bowl-01': { w: 0.31, d: 0.31, h: 0.09, material: 'wood', price: 3, label: 'وعاء خشبي' },
  'book-encyclopedia-set-01': { w: 0.55, d: 0.16, h: 0.24, material: 'wood', price: 5, label: 'موسوعة' },
  'standing-chalkboard-01': { w: 0.92, d: 0.76, h: 1.51, material: 'wood', price: 26, label: 'سبورة قائمة' },
};

const playerFurnitureByKey = new Map();
const playerFurnitureLayers = new Map();
let playerFurnitureEpoch = 0;

export function makePlayerFurnitureSpec(kind, x, z, rot = 0, baseY = 0) {
  const entry = PLAYER_FURNITURE_CATALOG[kind];
  if (!entry) return null;
  const quarter = ((Math.round(rot) % 4) + 4) % 4;
  const swap = quarter % 2 === 1;
  return {
    kind, x, z,
    w: swap ? entry.d : entry.w,
    d: swap ? entry.w : entry.d,
    h: entry.h,
    material: entry.material,
    baseY: baseY || 0,
    rotY: (quarter * Math.PI) / 2,
    rot: quarter,
    playerOwned: true,
  };
}

export function getPlayerFurnitureSpecs(building) {
  const key = doorKeyFor(building);
  return key ? [...(playerFurnitureByKey.get(key) || [])] : [];
}

function playerAabbOverlap(ax, az, aw, ad, bx, bz, bw, bd) {
  return Math.abs(ax - bx) < (aw + bw) / 2 - 0.02 && Math.abs(az - bz) < (ad + bd) / 2 - 0.02;
}

/** Placement rules: inside the room (or annex), clear of partition walls,
 * the entry swing zone, stairs, and every solid piece already there. */
export function validatePlayerFurniturePlacement(host, spec) {
  if (!host || !spec || !PLAYER_FURNITURE_CATALOG[spec.kind]) return { ok: false, reason: 'invalid' };
  const baseY = spec.baseY ?? 0;
  const reject = (reason) => ({ ok: false, reason });
  const partition = getPartitionSpec(host);
  const halfW = (partition ? partition.innerW : Math.max(0.4, host.width - 0.5)) / 2;
  const halfD = (partition ? partition.innerD : Math.max(0.4, host.depth - 0.5)) / 2;
  const inside = (b) => b
    && spec.x - spec.w / 2 >= b.minX - 0.02 && spec.x + spec.w / 2 <= b.maxX + 0.02
    && spec.z - spec.d / 2 >= b.minZ - 0.02 && spec.z + spec.d / 2 <= b.maxZ + 0.02;
  // Every standable plate is a zone: main room, annex wing, bay alcove,
  // courtyard wings, gallery strip, penthouse floor, balcony slab.
  const mainZone = { minX: -halfW, maxX: halfW, minZ: -halfD, maxZ: halfD };
  const annexSpec = getAnnexSpec(host);
  const baySpec = getBaySpec(host);
  const wingSpec = getCourtyardWingSpec(host);
  const gallery = getCourtyardGallerySpec(host);
  const galleryZone = gallery
    ? { minX: -gallery.ow / 2, maxX: gallery.ow / 2, minZ: gallery.stripMinZ, maxZ: gallery.stripMaxZ }
    : null;
  const balcony = getBalconySpec(host);
  const balconyZone = balcony
    ? {
      minX: balcony.x - balcony.width / 2, maxX: balcony.x + balcony.width / 2,
      minZ: host.depth / 2 - 0.05, maxZ: host.depth / 2 + balcony.depth,
    }
    : null;
  const penthouse = getPenthouseSpec(host);
  const zones = [mainZone, annexSpec?.inner || annexSpec?.bounds, baySpec?.inner || baySpec?.bounds];
  if (wingSpec) {
    for (const side of ['left', 'right', 'rear']) {
      if (wingSpec[side]?.active) zones.push(wingSpec[side].inner);
    }
  }
  if (galleryZone) zones.push(galleryZone);
  if (balconyZone) zones.push(balconyZone);
  if (penthouse) zones.push(penthouse.inner);
  let zone = zones.some(inside);
  // Level-matched plates: at penthouse/gallery heights the piece must sit
  // on that plate itself, not float inside the main plan rect. The
  // balcony slab (outside the main rect) instead rejects wrong heights.
  if (penthouse && Math.abs(baseY - penthouse.floorY) < 0.45) {
    zone = inside(penthouse.inner);
  } else if (gallery
    && (Math.abs(baseY - gallery.galleryY) < 0.45
      || Math.abs(baseY - (gallery.galleryY - INTERIOR_FLOOR_HEIGHT)) < 0.45)) {
    zone = inside(galleryZone);
  } else if (balcony && inside(balconyZone) && Math.abs(baseY - balcony.y) >= 0.6) {
    zone = false;
  }
  if (!zone) return reject('bounds');
  // The penthouse stairwell stays clear through the whole flight band.
  if (penthouse
    && baseY >= penthouse.lowerY - 0.6 && baseY <= penthouse.floorY + 0.6
    && spec.x + spec.w / 2 > penthouse.stripMinX && spec.x - spec.w / 2 < penthouse.stripMaxX
    && spec.z + spec.d / 2 > penthouse.zTop && spec.z - spec.d / 2 < penthouse.zBottom) {
    return reject('penthouse');
  }
  for (const rect of getPartitionRects(host)) {
    if (baseY < rect.maxY && baseY + spec.h > rect.minY
      && playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, rect.x, rect.z, rect.w, rect.d)) {
      return reject('partition');
    }
  }
  // Every stair flight (one per upper level) keeps its strip clear at its
  // own level; baseY conventions differ between callers, so accept either
  // the floor-relative or the building-local level height.
  const stair = getInteriorStairSpec(host);
  if (stair) {
    for (const flight of stair.flights || [stair]) {
      const levelMatches = Math.abs(baseY - (flight.baseY - INTERIOR_FLOOR_HEIGHT)) < 0.6
        || Math.abs(baseY - flight.baseY) < 0.6
        || (flight.index === 0 && baseY < 0.1);
      if (!levelMatches) continue;
      const cz = (flight.slabEdgeZ + flight.zBottom) / 2;
      const cd = flight.zBottom - flight.slabEdgeZ + 0.2;
      if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, stair.centerX, cz, stair.width, cd)) return reject('stair');
    }
  }
  if (baseY < 0.1) {
    const door = getDoorSpec(host);
    if (door) {
      const entryZ = Math.min(door.z - 0.45, host.depth / 2 - 0.3);
      if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, door.x, entryZ, 1.25, 1.05)) return reject('entry');
    }
    const service = getServiceDoorSpec(host);
    if (service) {
      const laneZ = -host.depth / 2 + 0.65;
      if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, service.x, laneZ, service.width + 0.5, 1.3)) {
        return reject('service');
      }
    }
    if (gallery) {
      const cz = (gallery.stripMinZ + gallery.stairFrontZ) / 2;
      const cd = gallery.stairFrontZ - gallery.stripMinZ;
      const cx = (gallery.stairMinX + gallery.stairMaxX) / 2;
      const cw = gallery.stairMaxX - gallery.stairMinX;
      if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, cx, cz, cw, cd)) return reject('stair');
    }
  }
  // Gallery flight stays clear at every level it passes through.
  if (gallery && baseY > 0.1 && baseY < gallery.galleryY + 0.6) {
    const cz = (gallery.stripMinZ + gallery.stairFrontZ) / 2;
    const cd = gallery.stairFrontZ - gallery.stripMinZ;
    const cx = (gallery.stairMinX + gallery.stairMaxX) / 2;
    const cw = gallery.stairMaxX - gallery.stairMinX;
    if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, cx, cz, cw, cd)) return reject('stair');
  }
  // Balcony door lanes stay clear on both sides of the front wall.
  if (balcony) {
    const doorWindow = getWindowSpecs(host).find((s) => s.balconyDoor);
    if (doorWindow && Math.abs(baseY - doorWindow.minY) < 0.6
      && playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, balcony.x, host.depth / 2 - 0.55, 1.05, 1.1)) {
      return reject('balcony');
    }
    // Narrow lane: the slab is only ~0.72 m deep, so the clear path is
    // just the doorway frontage — a chair can still fit beside it.
    if (Math.abs(baseY - balcony.y) < 0.6
      && playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, balcony.x, host.depth / 2 + 0.3, 0.7, 0.6)) {
      return reject('balcony');
    }
  }
  if (isSolidFurniture(spec)) {
    for (const other of getFurnitureSpecs(host)) {
      if (!isSolidFurniture(other)) continue;
      if (Math.abs((other.baseY ?? 0) - baseY) > 0.6) continue;
      if (playerAabbOverlap(spec.x, spec.z, spec.w, spec.d, other.x, other.z, other.w, other.d)) return reject('overlap');
    }
  }
  return { ok: true };
}

export function addPlayerFurniture(host, spec) {
  const key = doorKeyFor(host);
  if (!key || !validatePlayerFurniturePlacement(host, spec).ok) return null;
  const placed = { ...spec };
  const list = playerFurnitureByKey.get(key) || [];
  list.push(placed);
  playerFurnitureByKey.set(key, list);
  playerFurnitureEpoch += 1;
  refreshPlayerFurnitureLayers(key);
  return placed;
}

export function removePlayerFurnitureAt(host, index) {
  const key = doorKeyFor(host);
  const list = key ? playerFurnitureByKey.get(key) : null;
  if (!list || index < 0 || index >= list.length) return null;
  const [removed] = list.splice(index, 1);
  playerFurnitureEpoch += 1;
  refreshPlayerFurnitureLayers(key);
  return removed;
}

export function findPlayerFurnitureAt(building, x, z, baseY = 0, maxDist = 1.8) {
  const key = doorKeyFor(building);
  const list = key ? playerFurnitureByKey.get(key) || [] : [];
  let best = null;
  list.forEach((spec, index) => {
    if (Math.abs((spec.baseY ?? 0) - baseY) > 0.6) return;
    const dist = Math.hypot(spec.x - x, spec.z - z);
    if (dist <= maxDist && (!best || dist < best.dist)) best = { index, spec, dist };
  });
  return best;
}

function renderPlayerFurnitureLayer(layer) {
  const { group, host, kit, materials, key } = layer;
  while (group.children.length) group.remove(group.children[0]);
  (playerFurnitureByKey.get(key) || []).forEach((spec, index) => {
    const holder = new THREE.Group();
    holder.position.set(spec.x, 0, spec.z);
    holder.rotation.y = spec.rotY || 0;
    group.add(holder);
    addFurniture(kit, holder, host, { ...spec, x: 0, z: 0 }, materials, index);
  });
}

export function registerPlayerFurnitureLayer(key, group, host, kit, materials) {
  if (!key || !group) return;
  let layers = playerFurnitureLayers.get(key);
  if (!layers) {
    layers = new Set();
    playerFurnitureLayers.set(key, layers);
  }
  const layer = { group, host, kit, materials, key };
  layers.add(layer);
  renderPlayerFurnitureLayer(layer);
}

export function refreshPlayerFurnitureLayers(key) {
  const layers = playerFurnitureLayers.get(key);
  if (!layers) return;
  for (const layer of [...layers]) {
    if (!doorPivotAttached(layer.group)) {
      layers.delete(layer);
      continue;
    }
    renderPlayerFurnitureLayer(layer);
  }
}

export function refreshAllPlayerFurnitureLayers() {
  for (const key of playerFurnitureLayers.keys()) refreshPlayerFurnitureLayers(key);
}

export function getPlayerFurnitureSnapshot() {
  const snapshot = {};
  for (const [key, list] of playerFurnitureByKey) {
    if (!list.length) continue;
    snapshot[key] = list.map((spec) => ({
      kind: spec.kind,
      x: Math.round(spec.x * 1000) / 1000,
      z: Math.round(spec.z * 1000) / 1000,
      rot: spec.rot || 0,
      baseY: Math.round((spec.baseY || 0) * 1000) / 1000,
    }));
  }
  return snapshot;
}

export function restorePlayerFurniture(states) {
  if (!states || typeof states !== 'object') return;
  for (const [key, items] of Object.entries(states)) {
    if (typeof key !== 'string' || !Array.isArray(items)) continue;
    const list = items
      .map((item) => (item ? makePlayerFurnitureSpec(item.kind, item.x, item.z, item.rot, item.baseY) : null))
      .filter(Boolean);
    if (list.length) playerFurnitureByKey.set(key, list);
    playerFurnitureEpoch += 1;
    refreshPlayerFurnitureLayers(key);
  }
}

export function resetPlayerFurniture() {
  const keys = [...playerFurnitureByKey.keys()];
  playerFurnitureByKey.clear();
  playerFurnitureEpoch += 1;
  for (const key of keys) refreshPlayerFurnitureLayers(key);
}

/** Furniture kinds the player can sit on, with the seat top above its base. */
export const SITTABLE_KINDS = new Set([
  'chair', 'armchair', 'sofa', 'bench', 'bed',
  'pouf', 'chinese-armchair', 'chinese-stool', 'rocking-chair',
  'painted-chair', 'lounge-chair', 'monobloc-chair', 'floor-cushion',
  'bar-chair-round-01',
  'chinese-sofa',
  'folding-wooden-stool',
  'gallinera-chair',
  'metal-stool-01',
  'metal-stool-02',
  'metal-stool-03',
  'modern-arm-chair-01',
  'old-bed-frame',
  'painted-wooden-chair-02',
  'painted-wooden-sofa',
  'painted-wooden-stool',
  'sofa-01',
  'sofa-03',
  'wooden-stool-01',
  'wooden-stool-02',
]);
const SEAT_TOP_METERS = { chair: 0.45, armchair: 0.47, sofa: 0.47 };

export function seatEyeHeight(spec) {
  const top = spec.kind === 'bench' ? spec.h
    : spec.kind === 'bed' ? spec.h * 0.95
      : (SEAT_TOP_METERS[spec.kind] ?? 0.45);
  return top + 0.82;
}

/**
 * Nearest sittable furniture spec for a building-local point standing on
 * the same floor surface. Uses the cached collision furniture list.
 */
export function findSeatSpec(building, localPoint, relativeY, maxDistance = 1.7) {
  if (!building || !localPoint) return null;
  const surface = getInteriorFloorSurfaceAt(building, localPoint, relativeY);
  let best = null;
  let bestDistance = maxDistance;
  for (const spec of collisionData(building).furniture) {
    if (!SITTABLE_KINDS.has(spec.kind)) continue;
    const base = spec.baseY ?? INTERIOR_FLOOR_HEIGHT;
    if (Math.abs(base - surface) > 0.35) continue;
    const distance = Math.hypot(spec.x - localPoint.x, spec.z - localPoint.z);
    if (distance < bestDistance) {
      best = spec;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Deterministic furniture layout. A clear central aisle is preserved from the
 * front door; collision uses these same rectangles as the visible furniture.
 */
function upperFurnitureSpecs(building, stair) {
  const specs = [];
  const backZ = -stair.floorD / 2;
  const bedroomKinds = new Set(['house', 'inn', 'villa', 'castle', 'tavern', 'tower', 'watchtower']);
  const furnishLevel = (levelY, frontEdgeZ) => {
    const add = (kind, x, z, w, d, h, material = 'wood') => {
      specs.push({ kind, x, z, w, d, h, material, baseY: levelY });
    };
    if (bedroomKinds.has(building.variant)) {
      add('bed', stair.floorW / 2 - 1.15, backZ + 1.35, 1.7, 2.2, 0.75, 'fabric');
      add('rug', stair.floorW * 0.14, frontEdgeZ - 1.5, 1.8, 1.1, 0.025, 'fabric');
    } else {
      add('bench', stair.floorW / 2 - 1.4, backZ + 0.85, 2.2, 0.55, 0.5);
    }
    add('shelf', -stair.floorW / 2 + 1.25, backZ + 0.35, 1.9, 0.45, 1.7);
    // Second shelf beside the first, clear of the bed/bench on the other side.
    add('shelf', -stair.floorW / 2 + 3.3, backZ + 0.35, 1.9, 0.45, 1.7);
  };
  furnishLevel(stair.upperY, stair.slabEdgeZ);
  // Intermediate/top levels of 3+ story rooms: same back-wall arrangement
  // on each slab, keyed to that level's own front edge.
  const flights = stair.flights || [];
  for (let k = 1; k < flights.length; k += 1) {
    furnishLevel(flights[k].topY, flights[k].slabEdgeZ);
  }
  return specs;
}

/**
 * Seeded per-building variation of the base templates: identical layouts
 * everywhere read as stamped-out copies, so a deterministic stream keyed
 * by the building id swaps some pieces in place (sofa <-> armchair pair,
 * hearth benches -> armchairs, cabinet <-> shelf, rug sizes). Every swap
 * is footprint-guarded against the other specs, so routes and collisions
 * stay valid; the same building always yields the same variation.
 */
function varyFurnitureSpecs(building, specs) {
  const rand = seededRandom(hash32('furniture-variation-v1', building.id || building.facadeId || ''));
  const fireplaces = specs.filter((s) => s.kind === 'fireplace');
  const sameFloor = (a, b) => Math.round(a.baseY || 0) === Math.round(b.baseY || 0);
  const overlaps = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 0.02
    && Math.abs(a.z - b.z) < (a.d + b.d) / 2 + 0.02;
  const result = [];
  for (const spec of specs) {
    let replacement = null;
    if (spec.kind === 'sofa' && rand() < 0.12) {
      replacement = [-0.46, 0.46].map((off) => ({
        ...spec, kind: 'armchair', x: spec.x + off, w: 0.82, d: 0.76, h: 0.98,
      }));
    } else if (spec.kind === 'bench'
      && fireplaces.some((f) => Math.hypot(f.x - spec.x, f.z - spec.z) < 2.4) && rand() < 0.4) {
      replacement = [{ ...spec, kind: 'armchair', w: 0.82, d: 0.76, h: 0.98, material: 'fabric' }];
    } else if (spec.kind === 'cabinet' && rand() < 0.25) {
      replacement = [{ ...spec, kind: 'shelf', h: Math.min(spec.h, 1.35) }];
    } else if (spec.kind === 'shelf' && rand() < 0.2) {
      replacement = [{ ...spec, kind: 'cabinet', h: Math.min(spec.h, 1.6) }];
    } else if (spec.kind === 'rug' && rand() < 0.3) {
      const k = 0.85 + rand() * 0.3;
      replacement = [{ ...spec, w: spec.w * k, d: spec.d * k }];
    }
    if (!replacement) { result.push(spec); continue; }
    const clash = replacement.some((r) => isSolidFurniture(r) && specs.some((other) => (
      other !== spec && sameFloor(other, r) && isSolidFurniture(other) && overlaps(r, other))));
    if (clash) result.push(spec);
    else result.push(...replacement);
  }
  return result;
}

export function getFurnitureSpecs(building) {
  const specs = varyFurnitureSpecs(building, getFurnitureSpecsBase(building));
  const stair = getInteriorStairSpec(building);
  if (stair) specs.push(...upperFurnitureSpecs(building, stair));
  const gallery = getCourtyardGallerySpec(building);
  if (gallery) {
    // Ground pieces must clear the solid gallery stair along the left
    // court wall: slide them east past the flight, stepping toward the
    // court centre only when a neighbour already occupies that row.
    const rectsOverlap = (ax, az, aw, ad, b) => Math.abs(ax - b.x) < (aw + b.w) / 2 - 0.015
      && Math.abs(az - b.z) < (ad + b.d) / 2 - 0.015;
    for (const spec of specs) {
      const overlapsStair = spec.x + spec.w / 2 > gallery.stairMinX
        && spec.x - spec.w / 2 < gallery.stairMaxX
        && spec.z + spec.d / 2 > gallery.stripMinZ && spec.z - spec.d / 2 < gallery.stairFrontZ;
      if (!overlapsStair) continue;
      const minX = -gallery.ow / 2 + 0.04 + spec.w / 2;
      const maxX = gallery.ow / 2 - 0.04 - spec.w / 2;
      const eastX = Math.max(minX, Math.min(maxX, gallery.stairMaxX + 0.06 + spec.w / 2));
      let placed = null;
      for (let dx = 0; dx <= 1.2 && !placed; dx += 0.15) {
        for (const cz of [spec.z, spec.z + 0.55, spec.z - 0.4]) {
          const cx = eastX + dx;
          if (cx < minX - 0.001 || cx > maxX + 0.001) continue;
          if (cz + spec.d / 2 > gallery.od / 2 - 0.15) continue;
          const hitsStair = cx + spec.w / 2 > gallery.stairMinX && cx - spec.w / 2 < gallery.stairMaxX
            && cz + spec.d / 2 > gallery.stripMinZ && cz - spec.d / 2 < gallery.stairFrontZ;
          if (hitsStair) continue;
          const hitsOther = specs.some((other) => other !== spec && (other.baseY ?? 0) === 0
            && rectsOverlap(cx, cz, spec.w, spec.d, other));
          if (!hitsOther) { placed = [cx, cz]; break; }
        }
      }
      if (placed) {
        const dx = placed[0] - spec.x;
        const dz = placed[1] - spec.z;
        const followers = specs.filter((other) => other !== spec
          && Math.abs(other.x - spec.x) < spec.w / 2 && Math.abs(other.z - spec.z) < spec.d / 2);
        spec.x = placed[0];
        spec.z = placed[1];
        for (const follower of followers) { follower.x += dx; follower.z += dz; }
      }
    }
    specs.push({
      kind: 'bench', x: gallery.ow / 2 - 0.55, z: gallery.stripMinZ + 0.25,
      w: 0.9, d: 0.4, h: 0.45, material: 'wood', baseY: gallery.galleryY,
    });
  }
  const lighthouseStair = getLighthouseStairSpec(building);
  if (lighthouseStair) {
    const innerR = lighthouseStair.innerR;
    const bedAngle = lighthouseStair.arrivalAngle + Math.PI - 0.85;
    const bedR = Math.max(0.5, innerR - 1.0);
    specs.push({
      kind: 'bed', x: Math.sin(bedAngle) * bedR, z: Math.cos(bedAngle) * bedR,
      w: 1.2, d: 1.9, h: 0.7, material: 'fabric', baseY: lighthouseStair.deckY,
    });
    const shelfAngle = lighthouseStair.arrivalAngle + Math.PI - 1.55;
    const shelfR = Math.max(0.5, innerR - 0.6);
    specs.push({
      kind: 'shelf', x: Math.sin(shelfAngle) * shelfR, z: Math.cos(shelfAngle) * shelfR,
      w: 1.2, d: 0.4, h: 1.6, material: 'wood', baseY: lighthouseStair.deckY,
    });
  }
  // Player-placed pieces join the same spec stream (collision, seats,
  // audits); rendering routes them into the dynamic layer instead.
  const owned = playerFurnitureByKey.get(doorKeyFor(building));
  if (owned?.length) for (const spec of owned) specs.push({ ...spec });
  return specs;
}

function getFurnitureSpecsBase(building) {
  if (building.width < 1.45 || building.depth < 1.45 || building.height < 1.7) return [];
  const door = getDoorSpec(building);
  const thickness = Math.min(INTERIOR_WALL_THICKNESS, building.width * 0.12, building.depth * 0.12);
  const innerW = Math.max(0.35, building.width - thickness * 2 - 0.18);
  const innerD = Math.max(0.35, building.depth - thickness * 2 - 0.18);
  const specs = [];
  const annexSpec = getAnnexSpec(building);
  if (annexSpec) specs.push(...annexFurnitureSpecs(building, annexSpec));
  const baySpec = getBaySpec(building);
  if (baySpec) specs.push(...bayFurnitureSpecs(building, baySpec));
  const penthouseSpec = getPenthouseSpec(building);
  if (penthouseSpec) specs.push(...penthouseFurnitureSpecs(building, penthouseSpec));
  const partition = getPartitionSpec(building);
  const divider = getRoomDividerSpec(building);
  const add = (kind, x, z, w, d, h, material = 'wood', avoidOverlap = true) => {
    const actualW = Math.min(w, innerW);
    const actualD = Math.min(d, innerD);
    const maxX = Math.max(0, innerW / 2 - actualW / 2);
    const maxZ = Math.max(0, innerD / 2 - actualD / 2);
    const spec = {
      kind,
      x: Math.max(-maxX, Math.min(maxX, x)),
      z: Math.max(-maxZ, Math.min(maxZ, z)),
      w: actualW,
      d: actualD,
      h: Math.min(h, Math.max(0.12, getInteriorCeilingHeight(building) - INTERIOR_FLOOR_HEIGHT - 0.12)),
      material,
    };
    if (kind === 'fireplace') {
      // The rendered hearth slab overhangs the collision footprint
      // (+0.4 wide, +0.5 deep centred 0.22 toward the room); clamp the
      // spec so the visual slab also stays inside the inner walls.
      const hearthW = actualW + 0.4;
      const hearthD = actualD + 0.5;
      if (hearthW > innerW || hearthD > innerD) return;
      const hearthMaxX = innerW / 2 - hearthW / 2;
      spec.x = Math.max(-hearthMaxX, Math.min(hearthMaxX, spec.x));
      const rearLimit = -innerD / 2 + hearthD / 2 - 0.22;
      const frontLimit = innerD / 2 - hearthD / 2 - 0.22;
      spec.z = Math.max(rearLimit, Math.min(frontLimit, spec.z));
    }
    if (partition) {
      const clearance = partition.thickness / 2 + 0.08;
      const crossesPartition = Math.abs(spec.z - partition.z) < clearance + spec.d / 2;
      const blocksPartitionOpening = crossesPartition
        && Math.abs(spec.x - partition.openingX) < partition.openingWidth / 2 + spec.w / 2 + 0.06;
      if (crossesPartition && (blocksPartitionOpening || spec.kind === 'rug')) return;
      if (crossesPartition) {
        const targetZ = spec.z >= partition.z
          ? partition.z + clearance + spec.d / 2
          : partition.z - clearance - spec.d / 2;
        if (targetZ + spec.d / 2 > innerD / 2 || targetZ - spec.d / 2 < -innerD / 2) return;
        spec.z = targetZ;
      }
    }
    if (divider && isSolidFurniture(spec)) {
      // Keep solid pieces out of the rear divider wall and out of the
      // doorway approach on both sides of it: slide to the piece's own
      // side when it fits, otherwise drop the piece (route safety first).
      const inSpanZ = spec.z + spec.d / 2 > divider.zTo && spec.z - spec.d / 2 < divider.zFrom;
      if (inSpanZ) {
        const halfT = divider.thickness / 2 + 0.08;
        if (Math.abs(spec.x - divider.x) < halfT + spec.w / 2) {
          const side = spec.x >= divider.x ? 1 : -1;
          const targetX = divider.x + side * (halfT + spec.w / 2);
          const targetHalfW = partition ? partition.innerW : innerW;
          if (Math.abs(targetX) + spec.w / 2 > targetHalfW / 2 + 0.001) return;
          spec.x = targetX;
        }
        const corridorHalfX = divider.openingWidth / 2 + 0.35;
        const corridorHalfZ = divider.openingWidth / 2 + 0.35;
        if (Math.abs(spec.x - divider.x) < corridorHalfX + spec.w / 2
          && Math.abs(spec.z - divider.openingZ) < corridorHalfZ + spec.d / 2) {
          const sideZ = spec.z >= divider.openingZ ? 1 : -1;
          const targetZ = divider.openingZ + sideZ * (corridorHalfZ + spec.d / 2);
          if (targetZ + spec.d / 2 > innerD / 2 || targetZ - spec.d / 2 < -innerD / 2) return;
          spec.z = targetZ;
        }
      }
    }
    if (annexSpec && isSolidFurniture(spec)) {
      const jd = annexSpec.junction.door;
      const halfAlong = jd.alongWidth / 2 + 0.18;
      let blocksJunction = false;
      if (annexSpec.junction.wall === 'back') {
        blocksJunction = spec.z - spec.d / 2 < -building.depth / 2 + 0.95
          && spec.z + spec.d / 2 > -building.depth / 2
          && Math.abs(spec.x - jd.along) < halfAlong + spec.w / 2;
      } else {
        const wallX = annexSpec.side * building.width / 2;
        const innerX = wallX - annexSpec.side * 0.95;
        const corridorMinX = Math.min(wallX, innerX);
        const corridorMaxX = Math.max(wallX, innerX);
        blocksJunction = spec.x + spec.w / 2 > corridorMinX && spec.x - spec.w / 2 < corridorMaxX
          && Math.abs(spec.z - jd.along) < halfAlong + spec.d / 2;
      }
      if (blocksJunction) return;
    }
    // Reserve a real player-width route from the door to the central room (or
    // to the connecting partition opening). A table merely being in the front
    // half is not enough to reject it if it stands beside this route; conversely
    // a counter touching the route must move back instead of silently sealing it.
    const aisleHalf = Math.max(0.30, Math.min(0.42, door.width * 0.42));
    const aisleEnd = partition ? partition.z : 0;
    const aisleStart = Math.min(aisleEnd, door.z - 0.12) - INTERIOR_PLAYER_RADIUS;
    const aisleFinish = door.z + 0.10 + INTERIOR_PLAYER_RADIUS;
    const overlapsFrontAisle = spec.z + spec.d / 2 > aisleStart
      && spec.z - spec.d / 2 < aisleFinish
      && Math.abs(spec.x - door.x) < aisleHalf + spec.w / 2 + INTERIOR_PLAYER_RADIUS;
    // Only same-floor pieces collide: penthouse/annex specs pushed earlier
    // carry a baseY on their own level and may share XZ with the ground
    // floor freely (the test suite's overlap check skips cross-floor too).
    const overlapsFurniture = avoidOverlap && isSolidFurniture(spec) && specs.some((other) => (
      isSolidFurniture(other)
      && Math.abs(other.baseY ?? 0) < 0.1
      && Math.abs(spec.x - other.x) < (spec.w + other.w) / 2 + 0.06
      && Math.abs(spec.z - other.z) < (spec.d + other.d) / 2 + 0.06
    ));
    if ((!overlapsFrontAisle || spec.kind === 'rug') && !overlapsFurniture) specs.push(spec);
  };
  const variant = building.variant || 'house';
  // Put tables and work surfaces on the side away from the entrance. This is
  // deterministic and works for either door offset without narrowing the door.
  const clearSide = door.x >= 0 ? -1 : 1;
  const clearSideX = (fraction = 0.30) => clearSide * innerW * fraction;

  if (variant === 'lighthouse') {
    const radius = Math.max(0.3, door.radius - thickness - 0.16);
    add('bench', -radius * 0.34, -radius * 0.22, Math.min(0.58, radius * 0.62), 0.28, 0.42);
    add('table', radius * 0.34, radius * 0.10, Math.min(0.48, radius * 0.52), Math.min(0.48, radius * 0.52), 0.62);
    add('chair', radius * 0.34, -radius * 0.18, 0.34, 0.34, 0.46);
    add('star-chart', -radius * 0.30, radius * 0.24, 0.34, 0.10, 0.46, 'fabric');
    return specs.filter((spec) => Math.hypot(spec.x, spec.z) + Math.max(spec.w, spec.d) / 2 < radius);
  }

  if ((building.type === 'courtyard' || building.type === 'manor')) {
    // Courtyard furniture belongs in the open court and in the hollow
    // wing rooms. Keep the entrance-to-court lane and every wing doorway
    // lane clear.
    const court = courtyardDimensions(building);
    const courtW = Math.max(0.60, court.openingWidth - 0.24);
    const courtD = Math.max(0.60, court.openingDepth - 0.24);
    const leftX = -courtW * 0.26;
    const rightX = courtW * 0.26;
    const backZ = -courtD * 0.36;
    const backD = Math.min(0.52, courtD * 0.20);
    const wingSpec = getCourtyardWingSpec(building);
    if (wingSpec) {
      for (const sideWing of [wingSpec.left, wingSpec.right]) {
        if (!sideWing.active) continue;
        const inner = sideWing.inner;
        const iw = inner.maxX - inner.minX;
        const id = inner.maxZ - inner.minZ;
        const doorZ = sideWing.door.along;
        const outerSign = inner.minX + inner.maxX >= 0 ? 1 : -1;
        const shelfX = outerSign > 0 ? inner.maxX - 0.17 : inner.minX + 0.17;
        const wingCX = (inner.minX + inner.maxX) / 2;
        // Guest bed in the rear of the right wing (lodging roles); it takes
        // the wing's rear run, so no shelf there in that case.
        let bedPlaced = false;
        if (sideWing === wingSpec.right && iw >= 1.0
          && ['inn', 'house', 'villa', 'castle'].includes(variant)) {
          const bedD = Math.min(1.9, id * 0.42);
          const bedZ = inner.minZ + 0.2 + bedD / 2;
          if (bedZ + bedD / 2 < doorZ - 0.6) {
            add('bed', wingCX, bedZ, 0.92, bedD, 0.62, 'fabric');
            bedPlaced = true;
          }
        }
        const benchPlanned = sideWing === wingSpec.left && variant === 'bathhouse'
          && iw >= 0.95 && inner.minZ + 0.65 + 0.6 < doorZ - 0.55;
        // Storage shelf run along the outer wall in the rear half of the
        // wing, stopping well before the doorway lane. Tight wings stay
        // empty store rooms so the lane past the shelf stays walkable.
        const shelfLen = Math.min(1.9, Math.max(0.5, id * 0.34));
        const shelfZ = inner.minZ + 0.35 + shelfLen / 2;
        if (!bedPlaced && !benchPlanned && iw >= 0.95 && shelfZ + shelfLen / 2 < doorZ - 0.62) {
          add('shelf', shelfX, shelfZ, 0.28, shelfLen, 1.3);
          const crateZ = shelfZ + shelfLen / 2 + 0.34;
          if (iw >= 1.05 && crateZ + 0.2 < doorZ - 0.55) add('crate', shelfX, crateZ, 0.4, 0.4, 0.4);
        }
        if (benchPlanned) add('bench', shelfX, inner.minZ + 0.65, 0.36, 1.2, 0.44);
      }
      if (wingSpec.rear.active) {
        const inner = wingSpec.rear.inner;
        const idD = inner.maxZ - inner.minZ;
        const doorX = wingSpec.rear.door.along;
        const tubX = -wingSpec.ow * 0.18;
        if (variant === 'bathhouse' && idD >= 0.95 && wingSpec.ow >= 3.0
          && tubX + 0.85 < doorX - 0.5) {
          add('bathtub', tubX, inner.minZ + 0.4, 1.7, 0.75, 0.62, 'stone');
        } else {
          const shelfW = Math.min(1.5, wingSpec.ow * 0.46);
          const shelfCX = -wingSpec.ow * 0.17;
          const shelfRight = shelfCX + shelfW / 2;
          if (shelfRight < doorX - 0.55 && idD >= 0.9) {
            const kind = (variant === 'workshop' || variant === 'factory') ? 'workbench' : 'shelf';
            add(kind, shelfCX, inner.minZ + 0.16, shelfW, 0.28, kind === 'shelf' ? 1.35 : 0.76);
            if (shelfRight + 0.53 < doorX - 0.5) {
              add('crate', shelfRight + 0.32, inner.minZ + 0.22, 0.42, 0.42, 0.42);
            }
          }
        }
      }
    }
    if (variant === 'inn') {
      add('bed', leftX, -courtD * 0.30, Math.min(0.82, courtW * 0.28), courtD * 0.36, 0.68, 'fabric');
      add('counter', rightX, -courtD * 0.30, Math.min(0.90, courtW * 0.30), backD, 0.76);
      add('cabinet', rightX, courtD * 0.30, Math.min(0.48, courtW * 0.22), 0.34, 0.82);
      add('rug', 0, courtD * 0.02, Math.min(0.90, courtW * 0.34), Math.min(0.60, courtD * 0.24), 0.025, 'fabric');
      return specs;
    }
    if (variant === 'tavern' || variant === 'shop') {
      add('counter', leftX, backZ, Math.min(1.10, courtW * 0.34), backD, 0.76);
      add('table', rightX, backZ, Math.min(0.72, courtW * 0.30), backD, 0.74);
      add('shelf', -courtW * 0.40, -courtD * 0.30, Math.min(0.28, courtW * 0.16), backD, 1.20);
      add('goods', leftX, backZ, Math.min(0.60, courtW * 0.20), 0.20, 0.16, 'fabric');
      add('rug', 0, courtD * 0.10, Math.min(0.90, courtW * 0.34), Math.min(0.60, courtD * 0.24), 0.025, 'fabric');
      return specs;
    }
    if (variant === 'bathhouse') {
      add('pool', 0, -courtD * 0.30, courtW * 0.48, courtD * 0.30, 0.18, 'water');
      add('planter', -courtW * 0.40, backZ, Math.min(0.28, courtW * 0.16), backD, 0.42, 'stone');
      add('planter', courtW * 0.40, backZ, Math.min(0.28, courtW * 0.16), backD, 0.42, 'stone');
      add('towel', rightX, courtD * 0.30, 0.36, 0.22, 0.08, 'fabric');
      return specs;
    }
    if (variant === 'factory' || variant === 'observatory') {
      add(variant === 'factory' ? 'machine' : 'desk', leftX, backZ, Math.min(0.90, courtW * 0.34), backD, variant === 'factory' ? 0.96 : 0.76, variant === 'factory' ? 'stone' : 'wood');
      add(variant === 'factory' ? 'workbench' : 'cabinet', rightX, backZ, Math.min(0.72, courtW * 0.28), backD, 0.76);
      add(variant === 'factory' ? 'tool-rack' : 'star-chart', 0, -courtD * 0.42, Math.min(0.70, courtW * 0.26), 0.10, 0.62, 'fabric');
      return specs;
    }
    if (variant === 'castle') {
      add('table', leftX, backZ, Math.min(0.72, courtW * 0.30), backD, 0.74);
      add('bench', rightX, backZ, Math.min(0.68, courtW * 0.28), backD, 0.44);
      add('weapon-rack', 0, -courtD * 0.42, Math.min(0.70, courtW * 0.26), 0.10, 0.92, 'fabric');
      add('rug', 0, courtD * 0.10, Math.min(0.90, courtW * 0.34), Math.min(0.60, courtD * 0.24), 0.025, 'fabric');
      return specs;
    }
    add('table', leftX, backZ, Math.min(0.72, courtW * 0.30), backD, 0.74);
    add('bench', rightX, backZ, Math.min(0.68, courtW * 0.28), backD, 0.44);
    add('planter', 0, courtD * 0.30, Math.min(0.34, courtW * 0.18), Math.min(0.34, courtD * 0.20), 0.42, 'stone');
    add('rug', 0, courtD * 0.02, Math.min(0.90, courtW * 0.34), Math.min(0.60, courtD * 0.24), 0.025, 'fabric');
    return specs;
  }

  if (variant === 'shop') {
    const counterWidth = Math.min(1.8, innerW * 0.42);
    add('counter', 0, -innerD * 0.30, counterWidth, 0.42, 0.76);
    add('shelf', -innerW * 0.38, -innerD * 0.38, 0.30, innerD * 0.20, 1.35);
    add('shelf', innerW * 0.38, -innerD * 0.38, 0.30, innerD * 0.20, 1.35);
    add('crate', clearSideX(0.34), innerD * 0.24, 0.40, 0.40, 0.42);
    add('crate', -clearSideX(0.34), innerD * 0.24, 0.36, 0.36, 0.36);
    add('goods', 0, -innerD * 0.30, counterWidth * 0.62, 0.24, 0.16, 'fabric');
    add('table', 0, innerD * 0.16, Math.min(1.6, innerW * 0.4), 0.6, 0.74);
    add('goods', 0, innerD * 0.16, 1.0, 0.38, 0.9, 'fabric');
    add('crate', -innerW * 0.42, innerD * 0.34, 0.4, 0.4, 0.4);
    add('crate', innerW * 0.42, innerD * 0.34, 0.4, 0.4, 0.4);
    add('shelf', -innerW * 0.42, innerD * 0.02, 0.3, innerD * 0.2, 1.35);
    add('shelf', innerW * 0.42, innerD * 0.02, 0.3, innerD * 0.2, 1.35);
    // Rear divider splits shop back into stockroom (right wall: tall shelf
    // + crate stack) and a small office with a desk (left rear).
    add('shelf', innerW / 2 - 0.35, -innerD * 0.18, 0.5, 1.6, 1.7);
    add('crate', innerW / 2 - 0.38, -innerD * 0.02, 0.48, 0.48, 0.48);
    add('crate', innerW / 2 - 0.38, innerD * 0.06, 0.42, 0.42, 0.42);
    add('desk', -innerW * 0.30, -innerD * 0.22, 1.1, 0.55, 0.76);
    add('chair', -innerW * 0.30, -innerD * 0.22 + 0.62, 0.4, 0.4, 0.48);
    return specs;
  }
  if (variant === 'workshop') {
    add('workbench', 0, -innerD * 0.32, Math.min(1.10, innerW * 0.42), 0.46, 0.76);
    add('shelf', -innerW * 0.38, -innerD * 0.36, 0.30, innerD * 0.24, 1.25);
    add('crate', clearSideX(0.32), innerD * 0.25, 0.40, 0.40, 0.40);
    add('chair', clearSideX(0.30), innerD * 0.10, 0.40, 0.40, 0.48);
    add('tool-rack', -clearSideX(0.36), innerD * 0.30, 0.42, 0.16, 0.72);
    add('drill-press', -clearSideX(0.30), -innerD * 0.30, 0.56, 0.92, 1.40, 'stone');
    add('cabinet', clearSideX(0.38), -innerD * 0.34, 0.52, 0.36, 0.9);
    add('spinning-wheel', -clearSideX(0.30), innerD * 0.18, 0.56, 1.18, 1.11);
    add('tool-chest', innerW * 0.40, innerD * 0.30, 0.62, 0.40, 0.65, 'stone');
    // Forge corner on the left wall (rear divider keeps it out of the
    // machine room's main bench) plus a tall tool cabinet by the door.
    add('stove', -(innerW / 2 - 0.45), -innerD * 0.12, 0.68, 0.85, 0.92, 'stone');
    add('cabinet', -(innerW / 2 - 0.4), innerD * 0.24, 0.55, 1.1, 1.5);
    return specs;
  }
  if (variant === 'bathhouse') {
    add('pool', 0, -innerD * 0.32, innerW * 0.52, innerD * 0.26, 0.18, 'water');
    add('bench', -innerW * 0.36, innerD * 0.12, 0.68, 0.30, 0.42);
    add('bench', innerW * 0.36, innerD * 0.12, 0.68, 0.30, 0.42);
    add('planter', -innerW * 0.36, innerD * 0.32, 0.38, 0.38, 0.42, 'stone');
    add('planter', innerW * 0.36, innerD * 0.32, 0.38, 0.38, 0.42, 'stone');
    add('towel', clearSideX(0.34), innerD * 0.30, 0.42, 0.24, 0.08, 'fabric');
    add('bench', -innerW * 0.36, -innerD * 0.10, 0.68, 0.3, 0.42);
    add('bench', innerW * 0.36, -innerD * 0.10, 0.68, 0.3, 0.42);
    add('towel', -innerW * 0.36, innerD * 0.12, 0.42, 0.24, 0.52, 'fabric');
    add('cabinet', 0, -innerD * 0.44, 0.7, 0.32, 0.8);
    // Shower stalls and WCs along both rear side walls, flanking the pool.
    for (const side of [-1, 1]) {
      add('shower', side * (innerW / 2 - 0.55), -innerD * 0.30, 0.95, 0.95, 2.1, 'stone');
      add('toilet', side * (innerW / 2 - 0.42), -innerD * 0.08, 0.5, 0.72, 0.8, 'stone');
    }
    return specs;
  }
  if (variant === 'boathouse') {
    // Proportional miniature of the pinnace hull (canonical 9.24 x 12.63 x
    // 35.25 m): length along z, so the stored hull keeps its real silhouette
    // instead of being stretched into a slab.
    const boatLength = innerD * 0.48;
    add('boat', 0, -innerD * 0.22, boatLength * 0.262, boatLength, boatLength * 0.358);
    add('crate', clearSideX(0.34), innerD * 0.25, 0.38, 0.38, 0.38);
    add('crate', -clearSideX(0.34), innerD * 0.25, 0.34, 0.34, 0.34);
    add('rope', clearSideX(0.34), -innerD * 0.10, 0.28, 0.28, 0.12);
    add('oars', -clearSideX(0.34), -innerD * 0.12, 0.46, 0.16, 0.12);
    add('crate', -clearSideX(0.34), -innerD * 0.34, 0.36, 0.36, 0.36);
    add('bench', clearSideX(0.34), -innerD * 0.28, 0.62, 0.3, 0.42);
    add('lifebuoy', innerW * 0.38, -innerD * 0.47, 0.55, 0.12, 1.15, 'fabric');
    return specs;
  }
  if (variant === 'tavern') {
    add('counter', 0, -innerD * 0.32, Math.min(2.4, innerW * 0.56), 0.42, 0.76);
    const firstTableX = clearSideX(0.30);
    const secondTableX = -clearSideX(0.30);
    const firstTableZ = innerD * 0.16;
    const secondTableZ = -innerD * 0.04;
    add('table', firstTableX, firstTableZ, 0.76, 0.52, 0.74);
    add('table', secondTableX, secondTableZ, 0.72, 0.50, 0.74);
    add('bench', firstTableX, firstTableZ + 0.34, 0.64, 0.28, 0.42);
    add('chair', firstTableX, firstTableZ - 0.52, 0.38, 0.38, 0.48);
    add('chair', secondTableX, secondTableZ + 0.50, 0.38, 0.38, 0.48);
    add('fireplace', innerW * 0.42, -innerD * 0.36, 1.5, 0.55, 1.3, 'stone');
    add('armchair', innerW * 0.42, -innerD * 0.36 + 0.98, 0.82, 0.76, 0.98, 'fabric');
    add('barrel', -innerW * 0.40, -innerD * 0.34, 0.38, 0.38, 0.50);
    add('barrel', innerW * 0.40, -innerD * 0.34, 0.38, 0.38, 0.50);
    add('rug', 0, partition ? (partition.z + innerD * 0.48) * 0.5 : innerD * 0.10, Math.min(1.2, innerW * 0.42), Math.min(0.8, innerD * 0.20), 0.025, 'fabric');
    add('table', 0, innerD * 0.28, 0.8, 0.52, 0.74);
    add('bench', 0, innerD * 0.28 + 0.42, 0.68, 0.28, 0.42);
    add('barrel', -innerW * 0.40, innerD * 0.30, 0.38, 0.38, 0.5);
    add('chair', -firstTableX, innerD * 0.16, 0.38, 0.38, 0.48);
    // Kitchen run along the left wall behind the bar (counter + stove);
    // the rear divider keeps it apart from the fireside seats opposite.
    add('kitchen-counter', -(innerW / 2 - 0.42), -innerD * 0.20, 0.62, 1.9, 0.9);
    add('stove', -(innerW / 2 - 0.42), -innerD * 0.02, 0.62, 0.7, 0.92, 'stone');
    return specs;
  }
  if (variant === 'inn') {
    const bedWidth = Math.min(1.0, innerW * 0.24);
    const bedDepth = Math.min(1.9, innerD * 0.48);
    const bedZ = -innerD * 0.30;
    add('counter', 0, bedZ, Math.min(1.1, innerW * 0.26), 0.42, 0.76);
    add('fireplace', -innerW * 0.42, -innerD * 0.38, 1.5, 0.55, 1.3, 'stone');
    add('armchair', -innerW * 0.42, -innerD * 0.38 + 0.98, 0.82, 0.76, 0.98, 'fabric');
    add('bed', -innerW * 0.30, bedZ, bedWidth, bedDepth, 0.68, 'fabric');
    add('bed', innerW * 0.30, bedZ, bedWidth, bedDepth, 0.68, 'fabric');
    const tableX = clearSideX(0.30);
    const tableZ = innerD * 0.20;
    const tableWidth = Math.min(0.82, innerW * 0.25);
    const tableDepth = Math.min(0.52, innerD * 0.22);
    add('table', tableX, tableZ, tableWidth, tableDepth, 0.74);
    add('chair', tableX, tableZ - tableDepth / 2 - 0.27, 0.38, 0.38, 0.48);
    add('chair', tableX, tableZ + tableDepth / 2 + 0.27, 0.38, 0.38, 0.48);
    add('cabinet', -clearSideX(0.38), innerD * 0.30, 0.52, 0.38, 0.88);
    add('barrel', clearSideX(0.38), innerD * 0.32, 0.34, 0.34, 0.46);
    add('rug', 0, innerD * 0.02, Math.min(1.1, innerW * 0.34), Math.min(0.72, innerD * 0.20), 0.025, 'fabric');
    add('cabinet', clearSideX(0.38), -innerD * 0.36, 0.52, 0.38, 0.88);
    add('chair', 0, innerD * 0.34, 0.4, 0.4, 0.48);
    add('rug', 0, -innerD * 0.18, Math.min(1.3, innerW * 0.4), Math.min(0.85, innerD * 0.2), 0.025, 'fabric');
    // The rear divider makes the two rear beds separate guest rooms; the
    // right-hand room gains an ensuite bath corner, the left wall a
    // kitchen run serving the hearth side.
    add('bathtub', innerW / 2 - 0.55, -innerD * 0.30, 0.8, 1.8, 0.62, 'stone');
    add('toilet', innerW / 2 - 0.42, -innerD * 0.03, 0.5, 0.72, 0.8, 'stone');
    add('kitchen-counter', -(innerW / 2 - 0.42), -innerD * 0.18, 0.62, 1.9, 0.9);
    add('stove', -(innerW / 2 - 0.42), innerD * 0.02, 0.62, 0.7, 0.92, 'stone');
    return specs;
  }
  if (variant === 'granary') {
    add('grain-bin', -innerW * 0.25, -innerD * 0.16, Math.min(0.88, innerW * 0.30), Math.min(0.68, innerD * 0.30), 0.88, 'stone');
    add('grain-bin', innerW * 0.25, -innerD * 0.16, Math.min(0.88, innerW * 0.30), Math.min(0.68, innerD * 0.30), 0.88, 'stone');
    add('sack', clearSideX(0.34), innerD * 0.20, 0.36, 0.36, 0.40, 'fabric');
    add('sack', -clearSideX(0.34), innerD * 0.20, 0.36, 0.36, 0.40, 'fabric');
    add('sack', 0, innerD * 0.32, 0.34, 0.34, 0.38, 'fabric');
    add('shelf', 0, -innerD * 0.42, innerW * 0.42, innerD * 0.18, 1.20);
    add('crate', clearSideX(0.36), -innerD * 0.02, 0.38, 0.38, 0.38);
    add('sack', -innerW * 0.30, -innerD * 0.36, 0.36, 0.36, 0.4, 'fabric');
    add('sack', innerW * 0.30, -innerD * 0.36, 0.36, 0.36, 0.4, 'fabric');
    add('grain-bin', 0, -innerD * 0.08, Math.min(0.8, innerW * 0.28), 0.6, 0.88, 'stone');
    return specs;
  }
  if (variant === 'factory') {
    add('machine', 0, -innerD * 0.34, Math.min(1.25, innerW * 0.42), 0.42, 0.96, 'stone');
    add('workbench', clearSideX(0.30), innerD * 0.18, 0.82, 0.44, 0.76);
    add('crate', -clearSideX(0.34), innerD * 0.25, 0.40, 0.40, 0.40);
    add('crate', clearSideX(0.36), innerD * 0.32, 0.36, 0.36, 0.36);
    add('shelf', innerW * 0.38, -innerD * 0.36, 0.30, innerD * 0.22, 1.20);
    add('tool-rack', -clearSideX(0.36), -innerD * 0.10, 0.46, 0.16, 0.78);
    add('drill-press', -clearSideX(0.32), -innerD * 0.08, 0.56, 0.92, 1.40, 'stone');
    add('workbench', -clearSideX(0.30), innerD * 0.30, 0.82, 0.44, 0.76);
    add('tool-chest', innerW * 0.40, innerD * 0.30, 0.62, 0.40, 0.65, 'stone');
    // Forge hearth on the left wall plus spare-parts storage on the right;
    // the rear divider keeps both clear of the central machine.
    add('stove', -(innerW / 2 - 0.45), -innerD * 0.26, 0.68, 0.85, 0.92, 'stone');
    add('cabinet', innerW / 2 - 0.4, -innerD * 0.10, 0.55, 1.2, 1.5);
    add('crate', -(innerW / 2 - 0.4), innerD * 0.24, 0.44, 0.44, 0.44);
    return specs;
  }
  if (variant === 'observatory') {
    add('desk', 0, -innerD * 0.34, Math.min(1.10, innerW * 0.42), 0.42, 0.76);
    add('chair', clearSideX(0.30), innerD * 0.16, 0.40, 0.40, 0.48);
    add('chair', -clearSideX(0.30), innerD * 0.16, 0.40, 0.40, 0.48);
    add('shelf', innerW * 0.38, -innerD * 0.36, 0.30, innerD * 0.22, 1.25);
    add('cabinet', -innerW * 0.38, -innerD * 0.36, 0.48, 0.34, 0.82);
    add('star-chart', 0, -innerD * 0.42, Math.min(1.0, innerW * 0.42), 0.10, 0.62, 'fabric');
    add('rug', 0, innerD * 0.02, Math.min(1.1, innerW * 0.40), Math.min(0.76, innerD * 0.20), 0.025, 'fabric');
    return specs;
  }
  if (variant === 'castle') {
    add('fireplace', 0, -innerD * 0.40, 1.7, 0.6, 1.45, 'stone');
    add('bench', -innerW * 0.32, -innerD * 0.24, 0.78, 0.32, 0.44);
    add('armchair', innerW * 0.30, -innerD * 0.40 + 1.0, 0.82, 0.76, 0.98, 'fabric');
    add('table', clearSideX(0.30), innerD * 0.16, 0.82, 0.52, 0.74);
    add('chair', clearSideX(0.30), innerD * 0.16 + 0.54, 0.38, 0.38, 0.48);
    add('crate', -clearSideX(0.32), innerD * 0.24, 0.38, 0.38, 0.40);
    add('weapon-rack', -clearSideX(0.36), -innerD * 0.34, 0.52, 0.18, 0.92);
    add('rug', 0, innerD * 0.02, Math.min(1.2, innerW * 0.42), Math.min(0.82, innerD * 0.22), 0.025, 'fabric');
    add('table', 0, -innerD * 0.18, Math.min(2.3, innerW * 0.5), 0.72, 0.76);
    add('bench', 0, -innerD * 0.18 + 0.55, 1.1, 0.3, 0.44);
    add('weapon-rack', innerW * 0.38, -innerD * 0.34, 0.52, 0.18, 0.92);
    // The rear divider makes the left rear a private bedchamber (bed +
    // wardrobe) apart from the armory/hearth side opposite.
    add('bed', -innerW * 0.42, -innerD * 0.32, 1.4, 2.0, 0.72, 'fabric');
    add('wardrobe', -innerW * 0.42, -innerD * 0.06, 1.5, 0.5, 2.0);
    return specs;
  }
  if (variant === 'watchtower' || variant === 'tower') {
    // A watch post, not a bedroom: weapon racks flanking a rear map table,
    // stools, stores and a bench in the entry zone. No bed, no hearth.
    add('weapon-rack', -clearSideX(0.36), -innerD * 0.34, 0.52, 0.18, 0.92);
    add('weapon-rack', clearSideX(0.36), -innerD * 0.34, 0.52, 0.18, 0.92);
    add('table', 0, -innerD * 0.30, Math.min(1.3, innerW * 0.34), 0.62, 0.74);
    add('chair', -0.5, -innerD * 0.30 + 0.68, 0.4, 0.4, 0.5);
    add('chair', 0.5, -innerD * 0.30 + 0.68, 0.4, 0.4, 0.5);
    add('barrel', clearSideX(0.38), -innerD * 0.28, 0.4, 0.4, 0.55);
    add('crate', clearSideX(0.34), innerD * 0.28, 0.4, 0.4, 0.4);
    add('crate', -clearSideX(0.34), innerD * 0.28, 0.36, 0.36, 0.36);
    add('bench', -clearSideX(0.30), innerD * 0.14, 0.68, 0.28, 0.42);
    add('rug', 0, partition ? (partition.z + innerD * 0.48) * 0.5 : innerD * 0.12, Math.min(1.2, innerW * 0.4), Math.min(0.8, innerD * 0.2), 0.025, 'fabric');
    return specs;
  }
  if (variant === 'villa') {
    // A villa keeps the residential core but furnished generously: a wide
    // bed with a bench at its foot, fireplace, writing desk, a dining table
    // with chairs, wardrobe and shelves — not the farmhouse layout.
    const bedX = -clearSideX(0.34);
    const bedZ = -innerD * 0.30;
    const bedW = Math.min(1.25, innerW * 0.26);
    const bedD = Math.min(2.1, innerD * 0.40);
    add('bed', bedX, bedZ, bedW, bedD, 0.72, 'fabric');
    add('bench', bedX, bedZ + bedD / 2 + 0.3, Math.min(1.1, bedW), 0.3, 0.44);
    add('fireplace', clearSideX(0.36), -innerD * 0.38, 1.6, 0.6, 1.4, 'stone');
    add('sofa', clearSideX(0.36), -innerD * 0.38 + 1.15, 1.7, 0.8, 0.72, 'fabric');
    add('armchair', clearSideX(0.36) - 1.52, -innerD * 0.38 + 0.95, 0.82, 0.76, 0.98, 'fabric');
    add('armchair', clearSideX(0.36) + 1.52, -innerD * 0.38 + 0.95, 0.82, 0.76, 0.98, 'fabric');
    add('desk', clearSideX(0.36), innerD * 0.30, 1.15, 0.55, 0.76);
    add('chair', clearSideX(0.36), innerD * 0.30 - 0.62, 0.42, 0.42, 0.52);
    const diningX = -clearSideX(0.32);
    const diningZ = innerD * 0.22;
    add('table', diningX, diningZ, 1.5, 0.85, 0.74);
    add('chair', diningX - 1.02, diningZ, 0.4, 0.4, 0.5);
    add('chair', diningX + 1.02, diningZ, 0.4, 0.4, 0.5);
    add('chair', diningX, diningZ + 0.85, 0.4, 0.4, 0.5);
    add('shelf', -clearSideX(0.40), innerD * 0.36, 0.6, 0.4, 1.35);
    add('cabinet', clearSideX(0.40), -innerD * 0.30, 0.72, 0.44, 1.6);
    add('rug', 0, partition ? (partition.z + innerD * 0.48) * 0.5 : innerD * 0.14, Math.min(1.6, innerW * 0.46), Math.min(1.0, innerW * 0.2), 0.025, 'fabric');
    // Rear divider: kitchen run along the hearth wall, ensuite bath strip
    // along the bedroom wall.
    add('kitchen-counter', clearSide * (innerW / 2 - 0.42), -innerD * 0.12, 0.62, 1.9, 0.9);
    add('stove', clearSide * (innerW / 2 - 0.42), innerD * 0.10, 0.62, 0.7, 0.92, 'stone');
    add('bathtub', -clearSide * (innerW / 2 - 0.55), -innerD * 0.30, 0.8, 1.8, 0.62, 'stone');
    add('toilet', -clearSide * (innerW / 2 - 0.42), -innerD * 0.03, 0.5, 0.72, 0.8, 'stone');
    return specs;
  }

  // Residential rooms use real-world furniture proportions where the shell
  // has space for them. The bed and table occupy opposite sides, leaving the
  // entrance route open even when the door is offset. The same rectangles drive
  // rendering and collision, including the optional external GLB assets.
  const bedWidth = Math.min(1.05, innerW * 0.32);
  const bedDepth = Math.min(2.0, innerD * 0.40);
  const bedHeight = Math.min(0.78, Math.max(0.46, bedDepth * 0.42));
  add('bed', -clearSideX(0.30), -innerD * 0.27, bedWidth, bedDepth, bedHeight, 'fabric');
  add('fireplace', clearSideX(0.34), -innerD * 0.36, 1.5, 0.55, 1.3, 'stone');
  if (innerW >= 10) add('sofa', clearSideX(0.34), -innerD * 0.36 + 1.05, 1.7, 0.8, 0.72, 'fabric');
  else add('armchair', clearSideX(0.34), -innerD * 0.36 + 0.98, 0.82, 0.76, 0.98, 'fabric');
  const tableWidth = Math.min(0.95, innerW * 0.30);
  const tableDepth = Math.min(0.72, innerD * 0.22);
  const tableX = clearSideX(0.30);
  const tableZ = partition ? Math.min(innerD * 0.34, partition.z + innerD * 0.20) : innerD * 0.16;
  add('table', tableX, tableZ, tableWidth, tableDepth, 0.74);
  add('chair', tableX, tableZ - tableDepth / 2 - 0.27, 0.38, 0.38, 0.48);
  add('chair', tableX, tableZ + tableDepth / 2 + 0.27, 0.38, 0.38, 0.48);
  add(
    'shelf', -clearSideX(0.38), innerD * 0.30,
    Math.min(0.64, innerW * 0.18), Math.min(0.42, innerD * 0.16), 1.35,
  );
  add(
    'cabinet', clearSideX(0.38), -innerD * 0.34,
    Math.min(0.58, innerW * 0.18), Math.min(0.42, innerD * 0.14), 0.82,
  );
  add('rug', 0, innerD * 0.12, Math.min(1.15, innerW * 0.46), Math.min(0.88, innerD * 0.24), 0.025, 'fabric');
  add('chair', -clearSideX(0.30), innerD * 0.32, 0.44, 0.44, 0.52);
  add('cabinet', -clearSideX(0.38), -innerD * 0.34, 0.58, 0.42, 0.82);
  add('shelf', clearSideX(0.38), innerD * 0.34, 0.6, 0.4, 1.35);
  add('rug', 0, -innerD * 0.14, Math.min(1.3, innerW * 0.44), Math.min(0.85, innerD * 0.22), 0.025, 'fabric');
  // Room program behind the rear divider: kitchen run (counter + stove)
  // along the hearth wall, bath strip (tub + WC) along the bedroom wall.
  add('kitchen-counter', clearSide * (innerW / 2 - 0.42), -innerD * 0.12, 0.62, 1.9, 0.9);
  add('stove', clearSide * (innerW / 2 - 0.42), innerD * 0.10, 0.62, 0.7, 0.92, 'stone');
  add('bathtub', -clearSide * (innerW / 2 - 0.55), -innerD * 0.30, 0.8, 1.8, 0.62, 'stone');
  add('toilet', -clearSide * (innerW / 2 - 0.42), -innerD * 0.03, 0.5, 0.72, 0.8, 'stone');
  return specs;
}

function bodyIntersects(rectangle, relativeY, margin = 0.04) {
  const bottom = relativeY - INTERIOR_PLAYER_HEIGHT;
  const top = relativeY;
  return top > rectangle.minY - margin && bottom < rectangle.maxY + margin;
}

const collisionCache = new WeakMap();

function collisionData(building) {
  let data = collisionCache.get(building);
  if (!data || data.playerEpoch !== playerFurnitureEpoch) {
    data = {
      walls: building.variant === 'lighthouse' ? [] : getCollisionRects(building),
      horizontal: getHorizontalCollisionRects(building),
      furniture: getFurnitureSpecs(building),
      playerEpoch: playerFurnitureEpoch,
    };
    collisionCache.set(building, data);
  }
  return data;
}

function furnitureBlocked(building, point, relativeY, specs = null) {
  return (specs || getFurnitureSpecs(building)).some((spec) => {
    if (!isSolidFurniture(spec)) return false;
    const furniture = {
      ...furnitureRect(spec),
      minY: spec.baseY ?? INTERIOR_FLOOR_HEIGHT,
      maxY: (spec.baseY ?? INTERIOR_FLOOR_HEIGHT) + spec.h,
    };
    return bodyIntersects(furniture, relativeY, 0.02) && pointInRect(point, furniture, 0.04);
  });
}

function lighthouseBlocked(building, point, relativeY, furnitureSpecs) {
  const door = getDoorSpec(building);
  const outer = door.radius;
  const inner = Math.max(0.1, outer - INTERIOR_WALL_THICKNESS);
  const radius = Math.hypot(point.x, point.z);
  const bottom = relativeY - INTERIOR_PLAYER_HEIGHT;
  const top = relativeY;
  const ceilingY = building.height - 0.12;
  if (radius <= outer && bodyIntersects({ minY: ceilingY - 0.05, maxY: ceilingY + 0.05 }, relativeY, 0)) return true;
  if (radius <= outer && bodyIntersects({ minY: building.height, maxY: building.height + 0.35 }, relativeY, 0)) return true;
  if (bottom > building.height + 0.2) return false;
  const wallVertical = top > -20 && bottom < building.height;
  if (wallVertical && radius >= inner - INTERIOR_PLAYER_RADIUS && radius <= outer + INTERIOR_PLAYER_RADIUS) {
    const angle = Math.atan2(point.x, point.z);
    const doorHalfAngle = Math.min(0.85, door.width / Math.max(0.2, outer * 2));
    const inDoor = Math.abs(angle) < doorHalfAngle && top <= INTERIOR_FLOOR_HEIGHT + door.height + 0.02;
    if (!inDoor) return true;
  }
  // The upper cylinder is closed above the doorway, just like a real lintel.
  if (top > INTERIOR_FLOOR_HEIGHT + door.height && bottom < building.height
    && radius <= outer + INTERIOR_PLAYER_RADIUS && radius >= inner - INTERIOR_PLAYER_RADIUS) return true;
  const stairSpec = getLighthouseStairSpec(building);
  if (stairSpec && radius < stairSpec.columnR + INTERIOR_PLAYER_RADIUS
    && bottom < stairSpec.deckY && top > INTERIOR_FLOOR_HEIGHT) return true;
  return furnitureBlocked(building, point, relativeY, furnitureSpecs);
}

/** Player collision query in world space, including walls, glass and furniture. */
const LOT_GARDEN_VARIANTS = new Set(['house', 'villa', 'inn', 'tavern', 'bathhouse', 'observatory']);
const LOT_YARD_VARIANTS = new Set(['workshop', 'factory', 'granary', 'boathouse']);
const LOT_NONE_VARIANTS = new Set(['shop', 'castle', 'lighthouse', 'watchtower']);

/**
 * Deterministic lot dressing for one building: a door path that spills out
 * to the street and garden/yard planting counts. Everything is sized from
 * the neighbour clearances so pieces never reach into the next plot.
 * Visual only.
 */
export function getLotSpec(building) {
  if (!building || building.facadeId) return null;
  const variant = building.variant;
  // Buildings that never went through layout assignment (unit-test
  // literals) get a tight urban plot: short path only.
  const clear = building.lotClearance || { front: 1.2, rear: 1.2, left: 1.0, right: 1.0 };
  const width = Math.max(0.8, building?.width || 2.8);
  const depth = Math.max(0.8, building?.depth || 2.8);
  const seed = building?.id || 'building';
  let kind = 'garden';
  if (LOT_NONE_VARIANTS.has(variant)) kind = 'none';
  else if (LOT_YARD_VARIANTS.has(variant)) kind = 'yard';
  else if (!LOT_GARDEN_VARIANTS.has(variant)) {
    kind = hashUnit(seed, 'lot-kind-v1') < 0.5 ? 'garden' : 'yard';
  }
  if (kind === 'none') return null;

  const front = Math.max(0.1, clear.front || 0.1);
  const side = Math.max(0.1, Math.min(clear.left || 0.1, clear.right || 0.1));
  const rear = Math.max(0.1, clear.rear || 0.1);

  // Door path: from the threshold out past the plot edge toward the road.
  const doorX = (building.type === 'courtyard' || building.type === 'manor') ? 0 : (building.doorOffset || 0);
  const pathWidth = 0.85;
  const massing = building.massing || null;
  let pathZ0 = depth / 2;
  if (massing?.kind === 'bay-front') {
    // A street bay sits beside the door; start the path past it when the
    // door axis would otherwise run through the bay box.
    const bayW = Math.min(2.7, Math.max(1.6, width * 0.36));
    const bayX = massing.side * (width / 2 - bayW / 2 - 0.3);
    if (Math.abs(doorX - bayX) < (bayW + pathWidth) / 2 + 0.1) {
      pathZ0 = depth / 2 + (massing.extension || 0.85);
    }
  }

  // Reach the street it serves: the layout measured the door-to-edge
  // distance (frontageGap); end the path a touch past the edge so the
  // apron merges with the road/plaza ribbon instead of dying on grass.
  let pathLength = Math.min(front + 0.5, 2.8) + 0.55;
  if (Number.isFinite(building.frontageGap)) {
    pathLength = Math.max(0.55, building.frontageGap + 0.3 - (pathZ0 - depth / 2));
  }

  // A side annex uses one strip itself, so planting skips that side.
  const annexSide = massing?.kind === 'side-annex' ? massing.side : 0;

  // Planting clusters hug the walls and corners the path does not use.
  const plantChance = kind === 'garden' ? 0.85 : 0.55;
  const hasPlanting = hashUnit(seed, 'lot-plant-v1') < plantChance
    && (side >= 0.9 || rear >= 1.2);
  let planting = null;
  if (hasPlanting) {
    const leftClear = Math.max(0.1, clear.left || 0.1);
    const rightClear = Math.max(0.1, clear.right || 0.1);
    const candidates = [];
    if (leftClear >= 1.15 && annexSide !== -1) {
      candidates.push({ x: -(width / 2 + 0.6), z: -depth * 0.15, zone: 'side' });
    }
    if (rightClear >= 1.15 && annexSide !== 1) {
      candidates.push({ x: width / 2 + 0.6, z: depth * 0.1, zone: 'side' });
    }
    if (rear >= 1.25 && !(massing?.kind === 'rear-annex' && massing.side < 0)) {
      candidates.push({ x: -width * 0.25, z: -(depth / 2 + 0.65), zone: 'rear' });
    }
    if (rear >= 1.25 && !(massing?.kind === 'rear-annex' && massing.side > 0)) {
      candidates.push({ x: width * 0.25, z: -(depth / 2 + 0.65), zone: 'rear' });
    }
    if (front >= 1.2) {
      candidates.push({ x: -(width / 2 + 0.5), z: depth / 2 + 0.55, zone: 'front' });
      candidates.push({ x: width / 2 + 0.5, z: depth / 2 + 0.55, zone: 'front' });
    }
    // Deterministic rotation so neighbouring houses vary their clusters.
    const rot = Math.floor(hashUnit(seed, 'lot-spot-v1') * Math.max(1, candidates.length));
    const ordered = candidates.map((_, i) => candidates[(i + rot) % candidates.length]);
    const bushCount = Math.min(
      ordered.length,
      1 + Math.floor(hashUnit(seed, 'lot-bushes-v1') * (kind === 'garden' ? 3 : 2)),
    );
    const spots = ordered.slice(0, bushCount).map((spot) => ({ ...spot, big: false }));
    const wantsTree = (leftClear >= 1.9 || rightClear >= 1.9 || rear >= 2.0)
      && hashUnit(seed, 'lot-trees-v1') < 0.5;
    if (wantsTree && spots.length < ordered.length) {
      const rest = ordered.slice(spots.length);
      const treeSpot = rest.find((spot) => spot.zone !== 'front') || rest[0];
      if (treeSpot) spots.push({ ...treeSpot, big: true });
    }
    if (spots.length) planting = { spots };
  }

  return {
    kind,
    path: { x: doorX, z0: pathZ0, length: pathLength, width: pathWidth },
    planting,
  };
}

export function isBuildingBlocked(building, x, z, y = 0) {
  const point = worldToBuildingLocal(building, x, z);
  const relativeY = y - building.position.y;
  const data = collisionData(building);
  if (building.variant === 'lighthouse') return lighthouseBlocked(building, point, relativeY, data.furniture);
  for (const wall of data.walls) {
    if (bodyIntersects(wall, relativeY) && pointInRect(point, wall)) return true;
  }
  for (const horizontal of data.horizontal) {
    if (bodyIntersects(horizontal, relativeY, 0) && pointInRect(point, horizontal, 0.02)) return true;
  }
  if (furnitureBlocked(building, point, relativeY, data.furniture)) return true;
  // Closable embedded doors: the static rects leave walk-in doorways open,
  // so a shut interactive door adds its rectangle on the fly. GTA facades
  // already carry a permanent solid door rect in the cached walls.
  if (!building.gtaInterior && building.variant !== 'lighthouse') {
    const key = doorKeyFor(building);
    if (key && isDoorClosedForCollision(key)) {
      const door = getDoorSpec(building);
      if (!door.radius && relativeY > -1 && relativeY < INTERIOR_FLOOR_HEIGHT + door.height) {
        const thickness = wallThickness(building);
        if (Math.abs(point.x - door.x) <= door.width / 2 + 0.03
          && Math.abs(point.z - door.z) <= thickness / 2 + 0.05) return true;
      }
    }
  }
  // Interior partition doors leave their opening open in the static rects,
  // so a shut partition panel adds its doorway rectangle on the fly. The
  // GTA recursion below reaches this check with the pseudo host.
  if (!building.gtaInterior && building.variant !== 'lighthouse') {
    const partition = getPartitionSpec(building);
    if (partition) {
      const pkey = partitionDoorKeyFor(building);
      if (pkey && isDoorClosedForCollision(pkey)
        && relativeY > partition.minY - 1 && relativeY < partition.openingTop + 0.15
        && Math.abs(point.x - partition.openingX) <= partition.openingWidth / 2 + 0.03
        && Math.abs(point.z - partition.z) <= partition.thickness / 2 + 0.05) return true;
    }
  }
  // Closable rear service doors leave their opening open in the static
  // rects, so a shut service panel adds its doorway rectangle on the fly.
  if (!building.gtaInterior && building.variant !== 'lighthouse') {
    const service = getServiceDoorSpec(building);
    if (service) {
      const skey = serviceDoorKeyFor(building);
      if (skey && isDoorClosedForCollision(skey)
        && relativeY > -1 && relativeY < INTERIOR_FLOOR_HEIGHT + service.height + 0.15
        && Math.abs(point.x - service.x) <= service.width / 2 + 0.03
        && Math.abs(point.z - service.z) <= wallThickness(building) / 2 + 0.05) return true;
    }
  }
  if (building.gtaInterior) {
    // The separate interior room lives at its own anchor far below the
    // facade; only test it when the player is actually down there (the
    // height band keeps surface collision queries at facade cost).
    const pseudo = building.gtaInterior;
    const pseudoRelativeY = y - pseudo.position.y;
    if (pseudoRelativeY > -1 && pseudoRelativeY < pseudo.height + 2) {
      return isBuildingBlocked(pseudo, x, z, y);
    }
  }
  return false;
}

/** Floor height inside a building, or null when the point is outside it. */
export function getBuildingFloor(building, x, z, eyeY = null) {
  if (building.gtaInterior) return null;
  const point = worldToBuildingLocal(building, x, z);
  const door = getDoorSpec(building);
  let base = null;
  if (building.variant !== 'lighthouse') {
    const halfD = building.depth / 2;
    const approachLength = 0.85;
    if (point.z >= halfD && point.z <= halfD + approachLength
      && Math.abs(point.x - door.x) <= door.width / 2 + 0.18) {
      const t = 1 - (point.z - halfD) / approachLength;
      base = building.position.y - INTERIOR_FLOOR_HEIGHT + INTERIOR_FLOOR_HEIGHT * 2 * t;
    }
  }
  if (base === null) {
    const annex = getAnnexSpec(building);
    if (annex && point.x >= annex.inner.minX - 0.05 && point.x <= annex.inner.maxX + 0.05
      && point.z >= annex.inner.minZ - 0.05 && point.z <= annex.inner.maxZ + 0.05) {
      base = building.position.y + INTERIOR_FLOOR_HEIGHT;
    }
  }
  if (base === null) {
    const bay = getBaySpec(building);
    if (bay && point.x >= bay.inner.minX - 0.05 && point.x <= bay.inner.maxX + 0.05
      && point.z >= bay.inner.minZ - 0.05 && point.z <= bay.inner.maxZ + 0.05) {
      base = building.position.y + INTERIOR_FLOOR_HEIGHT;
    }
  }
  if (base === null) {
    let inside = buildingContains(building, x, z, 0.02);
    if (building.variant === 'lighthouse') {
      inside = Math.hypot(point.x, point.z) <= door.radius - INTERIOR_WALL_THICKNESS * 0.5;
    }
    if (inside) base = building.position.y + INTERIOR_FLOOR_HEIGHT;
  }
  // Balcony slab: only for callers whose eye is already at balcony level,
  // so street walkers under the slab keep the terrain height.
  const balcony = getBalconySpec(building);
  if (balcony && Number.isFinite(eyeY)
    && point.z >= building.depth / 2 - 0.05
    && point.z <= building.depth / 2 + balcony.depth + 0.05
    && Math.abs(point.x - balcony.x) <= balcony.width / 2 + 0.05
    && eyeY - building.position.y >= balcony.y + 0.3) {
    const balAbs = building.position.y + balcony.y;
    base = base === null ? balAbs : Math.max(base, balAbs);
  }
  if (eyeY === null || !Number.isFinite(eyeY)) return base;
  const upper = embeddedUpperSurfaceAt(building, point, eyeY - building.position.y);
  if (upper === null) return base;
  const upperAbs = building.position.y + upper;
  return base === null ? upperAbs : Math.max(base, upperAbs);
}

export function getBuildingEntrance(building, inside = false) {
  const door = getDoorSpec(building);
  const localZ = inside ? door.z - 0.62 : door.z + 0.72;
  const point = localToWorld(building, door.x, localZ);
  return {
    x: point.x,
    y: building.position.y + INTERIOR_FLOOR_HEIGHT + 1.4,
    z: point.z,
    rotation: building.rotation || 0,
    buildingId: building.id,
  };
}

/**
 * GTA-style separate interiors: the facade is a dressed shell and the real
 * room is built at the building's anchor far below (same xz/rotation,
 * independent width/depth). Crossing the doorway threshold fades and
 * teleports the player between the facade door and the interior door.
 * These pure helpers describe the trigger zones and arrival points; the
 * movement layer performs the actual transition.
 */
export function isAtBuildingDoor(building, x, z, inside = false) {
  if (!building) return false;
  const door = getDoorSpec(building);
  if (door.radius) return false;
  const point = worldToBuildingLocal(building, x, z);
  if (Math.abs(point.x - door.x) > 0.85) return false;
  return inside
    ? point.z >= door.z - 1.0 && point.z <= door.z + 0.3
    : point.z >= door.z - 0.3 && point.z <= door.z + 1.05;
}

/** Arrival point just inside (entering) or just outside (leaving) the door. */
export function getGtaTransition(building, inside) {
  const pseudo = building?.gtaInterior;
  if (!pseudo) return null;
  if (inside) {
    const door = getDoorSpec(building);
    const point = localToWorld(building, door.x, door.z + 1.45);
    return { x: point.x, z: point.z, yaw: (building.rotation || 0) + Math.PI };
  }
  const door = getDoorSpec(pseudo);
  const point = localToWorld(pseudo, door.x, door.z - 1.45);
  return {
    x: point.x,
    y: pseudo.position.y + INTERIOR_FLOOR_HEIGHT + 1.4,
    z: point.z,
    yaw: pseudo.rotation || 0,
  };
}

/** Axis-aligned safety bounds + eye height for movement inside the room. */
export function getGtaInteriorBounds(pseudo) {
  const corners = buildingCorners(pseudo, -0.35);
  return {
    minX: Math.min(...corners.map((corner) => corner.x)),
    maxX: Math.max(...corners.map((corner) => corner.x)),
    minZ: Math.min(...corners.map((corner) => corner.z)),
    maxZ: Math.max(...corners.map((corner) => corner.z)),
    floorY: pseudo.position.y + INTERIOR_FLOOR_HEIGHT + INTERIOR_PLAYER_HEIGHT,
    // Stair-aware floor: the eye height follows the flight slope and the
    // upper slab instead of staying pinned to the ground floor.
    floorAt: (x, z, eyeY) => pseudo.position.y
      + getInteriorFloorSurfaceAt(pseudo, worldToBuildingLocal(pseudo, x, z), eyeY - pseudo.position.y)
      + INTERIOR_PLAYER_HEIGHT,
  };
}

function addBox(kit, group, material, dimensions, position, name, detail = 'base', part = 'interior', rotation = [0, 0, 0]) {
  return kit.box(group, material, dimensions, position, name, detail, part, rotation);
}

function addFurniture(kit, group, building, spec, materials, index) {
  const id = `${building.id}-furniture-${index}`;
  const wood = materials.trunk || materials.door;
  const fabric = materials.fabric || materials.shutter || wood;
  const stone = materials.plinth || materials.foundation || wood;
  const material = spec.material === 'fabric' ? fabric
    : spec.material === 'water' ? (materials.water || stone)
      : spec.material === 'stone' ? stone : wood;
  const y = (spec.baseY ?? INTERIOR_FLOOR_HEIGHT) + 0.04;
  const furnitureAsset = {
    bed: 'bed',
    table: 'table',
    counter: 'table',
    workbench: 'table',
    desk: 'table',
    shelf: 'shelf',
    bench: 'bench',
    chair: 'chair',
    armchair: 'armchair',
    sofa: 'sofa',
    cabinet: 'cabinet',
    'tool-chest': 'tool-chest',
    boat: 'boat',
    'drill-press': 'drill-press',
    'spinning-wheel': 'spinning-wheel',
    pouf: 'pouf',
    'chinese-armchair': 'chinese-armchair',
    'chinese-tea-table': 'chinese-tea-table',
    'chinese-stool': 'chinese-stool',
    'rocking-chair': 'rocking-chair',
    nightstand: 'nightstand',
    'round-table': 'round-table',
    'painted-chair': 'painted-chair',
    'lounge-chair': 'lounge-chair',
    'monobloc-chair': 'monobloc-chair',
    'side-table': 'side-table',
  }[spec.kind] || (kit.assetLibrary?.parts?.has(spec.kind) ? spec.kind : undefined);
  if (furnitureAsset) {
    const placed = kit.asset?.(group, furnitureAsset, {
      position: [spec.x, y, spec.z],
      size: [spec.w, spec.h, spec.d],
      name: `${id}-${spec.kind}-asset`,
      detail: 'base',
      part: spec.kind,
    });
    if (placed) return;
  }
  if (spec.kind === 'fireplace') {
    const dark = materials.metal || wood;
    addBox(kit, group, stone, [spec.w + 0.4, 0.1, spec.d + 0.5], [spec.x, y + 0.05, spec.z + 0.22], `${id}-hearth`, 'base', 'fireplace');
    addBox(kit, group, stone, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-fireplace`, 'base', 'fireplace');
    addBox(kit, group, dark, [spec.w * 0.52, spec.h * 0.52, 0.07], [spec.x, y + spec.h * 0.34, spec.z + spec.d / 2 + 0.015], `${id}-firebox`, 'base', 'fireplace');
    addBox(kit, group, wood, [spec.w + 0.18, 0.09, spec.d + 0.14], [spec.x, y + spec.h + 0.03, spec.z + 0.04], `${id}-mantel`, 'base', 'fireplace');
    addBox(kit, group, stone, [spec.w * 0.5, 0.75, spec.d * 0.75], [spec.x, y + spec.h + 0.42, spec.z - 0.05], `${id}-chimney`, 'base', 'fireplace');
    kit.cylinder(group, wood, [0.05], spec.w * 0.4, 7, [spec.x, y + 0.17, spec.z + spec.d / 2 + 0.07], `${id}-log`, 'high', 'fireplace', [0, 0, Math.PI / 2]);
    kit.cylinder(group, wood, [0.045], spec.w * 0.34, 7, [spec.x + 0.1, y + 0.26, spec.z + spec.d / 2 + 0.07], `${id}-log`, 'high', 'fireplace', [0, 0, Math.PI / 2]);
    for (const [dx, dz, r] of [[-0.2, 0.09, 0.085], [0.05, 0.11, 0.1], [0.26, 0.08, 0.075]]) {
      kit.sphere(group, getEmberMaterial(), r, [spec.x + dx, y + 0.16, spec.z + spec.d / 2 + dz], `${id}-ember`, 'high', 'fireplace', [1.35, 0.55, 1]);
    }
    return;
  }
  if (spec.kind === 'rug') {
    addBox(kit, group, material, [spec.w, 0.025, spec.d], [spec.x, y, spec.z], `${id}-rug`, 'high', 'rug');
    return;
  }
  if (spec.kind === 'pool') {
    addBox(kit, group, stone, [spec.w + 0.12, spec.h, spec.d + 0.12], [spec.x, y + spec.h / 2, spec.z], `${id}-pool-rim`, 'base', 'pool');
    addBox(kit, group, material, [spec.w, 0.035, spec.d], [spec.x, y + spec.h + 0.02, spec.z], `${id}-pool-water`, 'base', 'water');
    return;
  }
  if (spec.kind === 'kitchen-counter') {
    const metal = materials.metal || stone;
    const bodyH = spec.h * 0.84;
    addBox(kit, group, wood, [spec.w, bodyH, spec.d], [spec.x, y + bodyH / 2, spec.z], `${id}-kitchen-body`, 'base', 'kitchen-counter');
    addBox(kit, group, stone, [spec.w + 0.08, 0.07, spec.d + 0.08], [spec.x, y + spec.h - 0.035, spec.z], `${id}-kitchen-top`, 'high', 'kitchen-counter');
    // Sink basin near one end of the top, with a gooseneck tap behind it.
    const sinkZ = spec.z - spec.d / 2 + spec.d * 0.24;
    const sinkX = spec.d > spec.w ? spec.x : spec.x - spec.w / 2 + spec.w * 0.24;
    addBox(kit, group, metal, [Math.min(spec.w * 0.62, 0.5), 0.045, Math.min(spec.d * 0.3, 0.55)], [sinkX, y + spec.h + 0.005, sinkZ], `${id}-kitchen-sink`, 'high', 'kitchen-counter');
    kit.cylinder(group, metal, [0.022], 0.3, 8, [sinkX, y + spec.h + 0.15, sinkZ - 0.16], `${id}-kitchen-tap`, 'high', 'kitchen-counter');
    kit.cylinder(group, metal, [0.018], 0.22, 8, [sinkX, y + spec.h + 0.29, sinkZ - 0.05], `${id}-kitchen-spout`, 'high', 'kitchen-counter', [Math.PI / 2.4, 0, 0]);
    // Drawer fronts on the room-facing side (long axis decides the face).
    if (spec.d > spec.w) {
      const faceSign = spec.x >= 0 ? -1 : 1;
      for (const off of [-0.3, 0.05, 0.4]) {
        addBox(kit, group, materials.shutter || wood, [0.04, bodyH * 0.55, spec.d * 0.26],
          [spec.x + faceSign * (spec.w / 2 + 0.02), y + bodyH * 0.55, spec.z + off * spec.d], `${id}-kitchen-drawer`, 'high', 'kitchen-counter');
      }
    } else {
      for (const off of [-0.25, 0.25]) {
        addBox(kit, group, materials.shutter || wood, [spec.w * 0.4, bodyH * 0.55, 0.04],
          [spec.x + off * spec.w, y + bodyH * 0.55, spec.z + spec.d / 2 + 0.02], `${id}-kitchen-drawer`, 'high', 'kitchen-counter');
      }
    }
    return;
  }
  if (spec.kind === 'stove') {
    const metal = materials.metal || stone;
    addBox(kit, group, stone, [spec.w, spec.h * 0.8, spec.d], [spec.x, y + spec.h * 0.4, spec.z], `${id}-stove-body`, 'base', 'stove');
    addBox(kit, group, metal, [spec.w + 0.05, 0.06, spec.d + 0.05], [spec.x, y + spec.h * 0.83, spec.z], `${id}-stove-top`, 'high', 'stove');
    addBox(kit, group, metal, [spec.w * 0.62, spec.h * 0.42, 0.05], [spec.x, y + spec.h * 0.42, spec.z + spec.d / 2 + 0.025], `${id}-stove-door`, 'high', 'stove');
    kit.cylinder(group, metal, [0.085], 0.6, 10, [spec.x, y + spec.h + 0.28, spec.z - spec.d * 0.22], `${id}-stove-pipe`, 'high', 'stove');
    return;
  }
  if (spec.kind === 'toilet') {
    addBox(kit, group, stone, [0.44, 0.52, 0.16], [spec.x, y + 0.5, spec.z - spec.d / 2 + 0.08], `${id}-toilet-tank`, 'base', 'toilet');
    addBox(kit, group, stone, [0.48, 0.06, 0.2], [spec.x, y + 0.79, spec.z - spec.d / 2 + 0.08], `${id}-toilet-lid`, 'high', 'toilet');
    kit.cylinder(group, stone, [0.15, 0.19], 0.42, 12, [spec.x, y + 0.21, spec.z + 0.06], `${id}-toilet-bowl`, 'base', 'toilet');
    kit.cylinder(group, materials.water || stone, [0.21], 0.07, 14, [spec.x, y + 0.45, spec.z + 0.06], `${id}-toilet-seat`, 'high', 'toilet');
    return;
  }
  if (spec.kind === 'bathtub') {
    const metal = materials.metal || stone;
    addBox(kit, group, stone, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-bath-body`, 'base', 'bathtub');
    addBox(kit, group, stone, [spec.w + 0.08, 0.09, spec.d + 0.08], [spec.x, y + spec.h - 0.045, spec.z], `${id}-bath-rim`, 'high', 'bathtub');
    addBox(kit, group, materials.water || stone, [spec.w - 0.14, 0.04, spec.d - 0.14], [spec.x, y + spec.h - 0.07, spec.z], `${id}-bath-water`, 'high', 'water');
    kit.cylinder(group, metal, [0.022], 0.26, 8, [spec.x, y + spec.h + 0.1, spec.z - spec.d / 2 + 0.1], `${id}-bath-tap`, 'high', 'bathtub');
    return;
  }
  if (spec.kind === 'shower') {
    const metal = materials.metal || stone;
    addBox(kit, group, stone, [spec.w, 0.09, spec.d], [spec.x, y + 0.045, spec.z], `${id}-shower-tray`, 'base', 'shower');
    addBox(kit, group, metal, [spec.w, spec.h * 0.82, 0.06], [spec.x, y + spec.h * 0.5, spec.z - spec.d / 2 + 0.03], `${id}-shower-panel`, 'high', 'shower');
    kit.cylinder(group, metal, [0.026], spec.h * 0.78, 8, [spec.x - spec.w * 0.3, y + spec.h * 0.45, spec.z - spec.d / 2 + 0.16], `${id}-shower-pipe`, 'high', 'shower');
    kit.cylinder(group, metal, [0.095], 0.05, 12, [spec.x - spec.w * 0.3, y + spec.h * 0.84, spec.z - spec.d / 2 + 0.38], `${id}-shower-head`, 'high', 'shower', [Math.PI / 2, 0, 0]);
    return;
  }
  if (spec.kind === 'wardrobe') {
    addBox(kit, group, wood, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-wardrobe-body`, 'base', 'wardrobe');
    addBox(kit, group, wood, [spec.w + 0.1, 0.09, spec.d + 0.08], [spec.x, y + spec.h + 0.045, spec.z], `${id}-wardrobe-cornice`, 'high', 'wardrobe');
    for (const side of [-1, 1]) {
      addBox(kit, group, materials.shutter || fabric, [spec.w * 0.43, spec.h * 0.82, 0.045],
        [spec.x + side * spec.w * 0.235, y + spec.h * 0.47, spec.z + spec.d / 2 + 0.025], `${id}-wardrobe-door`, 'high', 'wardrobe');
      addBox(kit, group, materials.metal || stone, [0.04, 0.16, 0.05],
        [spec.x + side * 0.06, y + spec.h * 0.5, spec.z + spec.d / 2 + 0.06], `${id}-wardrobe-handle`, 'high', 'wardrobe');
    }
    return;
  }
  if (spec.kind === 'bed') {
    addBox(kit, group, wood, [spec.w, spec.h * 0.65, spec.d], [spec.x, y + spec.h * 0.325, spec.z], `${id}-bed-frame`, 'base', 'bed');
    addBox(kit, group, fabric, [spec.w * 0.92, spec.h * 0.32, spec.d * 0.92], [spec.x, y + spec.h * 0.78, spec.z], `${id}-mattress`, 'base', 'bed');
    addBox(kit, group, wood, [spec.w + 0.06, spec.h * 0.82, 0.10], [spec.x, y + spec.h * 0.41, spec.z - spec.d / 2], `${id}-headboard`, 'high', 'bed');
    addBox(kit, group, materials.shutter || fabric, [spec.w * 0.88, 0.055, spec.d * 0.42], [spec.x, y + spec.h * 0.98, spec.z + spec.d * 0.20], `${id}-blanket`, 'high', 'bed');
    for (const side of [-1, 1]) {
      addBox(kit, group, materials.plinth || fabric, [spec.w * 0.36, 0.10, 0.24], [spec.x + side * spec.w * 0.20, y + spec.h * 0.98, spec.z - spec.d * 0.30], `${id}-pillow`, 'high', 'bed');
    }
    return;
  }
  if (spec.kind === 'table' || spec.kind === 'counter' || spec.kind === 'workbench' || spec.kind === 'desk'
    || spec.kind === 'side-table' || spec.kind === 'chinese-tea-table') {
    addBox(kit, group, material, [spec.w, 0.10, spec.d], [spec.x, y + spec.h, spec.z], `${id}-top`, 'base', spec.kind);
    for (const xSide of [-1, 1]) {
      for (const zSide of [-1, 1]) {
        addBox(kit, group, wood, [0.07, spec.h, 0.07], [spec.x + xSide * (spec.w / 2 - 0.07), y + spec.h / 2, spec.z + zSide * (spec.d / 2 - 0.07)], `${id}-leg`, 'high', spec.kind);
      }
    }
    addBox(kit, group, wood, [spec.w * 0.82, 0.06, 0.06], [spec.x, y + spec.h * 0.28, spec.z], `${id}-brace`, 'high', spec.kind);
    if (spec.kind === 'counter') {
      addBox(kit, group, stone, [spec.w + 0.06, 0.08, spec.d + 0.06], [spec.x, y + spec.h + 0.09, spec.z], `${id}-counter-top`, 'high', 'counter');
      for (const side of [-1, 1]) addBox(kit, group, materials.shutter || wood, [spec.w * 0.38, spec.h * 0.48, 0.035], [spec.x + side * spec.w * 0.23, y + spec.h * 0.52, spec.z + spec.d / 2 + 0.02], `${id}-counter-drawer`, 'high', 'counter');
    }
    return;
  }
  if (spec.kind === 'shelf') {
    addBox(kit, group, wood, [spec.w, spec.h, 0.10], [spec.x, y + spec.h / 2, spec.z - spec.d / 2], `${id}-shelf-back`, 'base', 'shelf');
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.07, spec.h, spec.d], [spec.x + side * (spec.w / 2 - 0.035), y + spec.h / 2, spec.z], `${id}-shelf-side`, 'high', 'shelf');
    }
    for (let level = 0; level < 3; level += 1) {
      const shelfY = y + 0.18 + level * (spec.h - 0.25) / 2;
      addBox(kit, group, wood, [spec.w, 0.06, spec.d], [spec.x, shelfY, spec.z], `${id}-shelf`, 'high', 'shelf');
      for (let item = 0; item < 3; item += 1) {
        const itemX = spec.x + (item - 1) * spec.w * 0.27;
        addBox(kit, group, item % 2 ? (materials.shutter || fabric) : stone, [spec.w * 0.16, 0.16 + (item % 2) * 0.06, spec.d * 0.58], [itemX, shelfY + 0.11, spec.z], `${id}-shelf-item`, 'high', 'shelf');
      }
    }
    return;
  }
  if (spec.kind === 'barrel') {
    kit.cylinder(group, material, [spec.w * 0.43, spec.w * 0.50], spec.h, 12, [spec.x, y + spec.h / 2, spec.z], `${id}-barrel`, 'base', 'barrel');
    for (const level of [0.25, 0.75]) {
      kit.torus(group, material, spec.w * 0.47, 0.018, [spec.x, y + spec.h * level, spec.z], `${id}-barrel-rim`, 'high', 'barrel');
    }
    return;
  }
  if (spec.kind === 'grain-bin') {
    addBox(kit, group, material, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-grain-bin`, 'base', 'grain-bin');
    addBox(kit, group, wood, [spec.w + 0.06, 0.07, spec.d + 0.06], [spec.x, y + spec.h + 0.035, spec.z], `${id}-grain-lid`, 'high', 'grain-bin');
    return;
  }
  if (spec.kind === 'sack') {
    addBox(kit, group, material, [spec.w * 0.82, spec.h * 0.62, spec.d * 0.82], [spec.x, y + spec.h * 0.31, spec.z], `${id}-sack-body`, 'base', 'sack');
    kit.sphere(group, material, spec.w * 0.43, [spec.x, y + spec.h * 0.62, spec.z], `${id}-sack-top`, 'high', 'sack', [1, 0.65, 1]);
    return;
  }
  if (spec.kind === 'machine') {
    const metal = materials.metal || stone;
    // A workshop machine, not a table: plinth body, upper housing, rear
    // column with an exhaust stack, a front head with a hanging spindle, a
    // side flywheel on its axle and a small drive gear on the face.
    addBox(kit, group, material, [spec.w, spec.h * 0.52, spec.d], [spec.x, y + spec.h * 0.26, spec.z], `${id}-machine-body`, 'base', 'machine');
    addBox(kit, group, wood, [spec.w * 0.72, spec.h * 0.30, spec.d * 0.82], [spec.x, y + spec.h * 0.67, spec.z - spec.d * 0.06], `${id}-machine-housing`, 'base', 'machine');
    addBox(kit, group, material, [spec.w * 0.30, spec.h * 0.48, spec.d * 0.34], [spec.x - spec.w * 0.22, y + spec.h * 0.76, spec.z - spec.d * 0.30], `${id}-machine-column`, 'high', 'machine');
    addBox(kit, group, metal, [spec.w * 0.42, spec.h * 0.15, spec.d * 0.40], [spec.x + spec.w * 0.20, y + spec.h * 0.90, spec.z + spec.d * 0.24], `${id}-machine-head`, 'high', 'machine');
    kit.cylinder(group, metal, [spec.w * 0.045], spec.h * 0.20, 10, [spec.x + spec.w * 0.20, y + spec.h * 0.74, spec.z + spec.d * 0.34], `${id}-machine-spindle`, 'high', 'machine');
    kit.cylinder(group, metal, [spec.w * 0.06], spec.h * 0.26, 10, [spec.x - spec.w * 0.28, y + spec.h * 0.87, spec.z - spec.d * 0.30], `${id}-machine-stack`, 'high', 'machine');
    kit.torus(group, wood, spec.h * 0.30, 0.035, [spec.x + spec.w / 2 + 0.04, y + spec.h * 0.42, spec.z - spec.d * 0.08], `${id}-machine-flywheel`, 'high', 'machine', [0, Math.PI / 2, 0]);
    kit.cylinder(group, metal, [spec.w * 0.04], spec.w * 0.16, 10, [spec.x + spec.w / 2 + 0.02, y + spec.h * 0.42, spec.z - spec.d * 0.08], `${id}-machine-axle`, 'high', 'machine', [0, 0, Math.PI / 2]);
    kit.torus(group, materials.shutter || wood, spec.w * 0.16, 0.03, [spec.x + spec.w * 0.20, y + spec.h * 0.62, spec.z + spec.d / 2 + 0.03], `${id}-machine-gear`, 'high', 'machine', [0, 0, 0]);
    return;
  }
  if (spec.kind === 'drill-press') {
    // Procedural fallback for the CC0 drill-press GLB: base, column, motor,
    // head, chuck and bit over a work table, with a three-spoke feed handle.
    const metal = materials.metal || stone;
    const hubX = spec.x + spec.w * 0.30;
    const hubY = y + spec.h * 0.80;
    const hubZ = spec.z + spec.d * 0.30;
    addBox(kit, group, material, [spec.w, spec.h * 0.05, spec.d], [spec.x, y + spec.h * 0.025, spec.z], `${id}-drill-base`, 'base', 'drill-press');
    kit.cylinder(group, metal, [spec.w * 0.12], spec.h * 0.74, 14, [spec.x, y + spec.h * 0.42, spec.z - spec.d * 0.30], `${id}-drill-column`, 'base', 'drill-press');
    kit.cylinder(group, wood, [spec.w * 0.17], spec.d * 0.30, 14, [spec.x, y + spec.h * 0.85, spec.z - spec.d * 0.30], `${id}-drill-motor`, 'high', 'drill-press', [Math.PI / 2, 0, 0]);
    addBox(kit, group, material, [spec.w * 0.52, spec.h * 0.15, spec.d * 0.70], [spec.x, y + spec.h * 0.85, spec.z + spec.d * 0.04], `${id}-drill-head`, 'base', 'drill-press');
    addBox(kit, group, metal, [spec.w * 0.16, spec.h * 0.45, spec.d * 0.16], [spec.x, y + spec.h * 0.27, spec.z - spec.d * 0.05], `${id}-drill-tablepost`, 'high', 'drill-press');
    addBox(kit, group, metal, [spec.w * 0.85, spec.h * 0.03, spec.d * 0.40], [spec.x, y + spec.h * 0.50, spec.z + spec.d * 0.17], `${id}-drill-table`, 'base', 'drill-press');
    kit.cylinder(group, metal, [spec.w * 0.07], spec.h * 0.09, 12, [spec.x, y + spec.h * 0.72, spec.z + spec.d * 0.30], `${id}-drill-chuck`, 'high', 'drill-press');
    kit.cylinder(group, metal, [spec.w * 0.018], spec.h * 0.14, 8, [spec.x, y + spec.h * 0.61, spec.z + spec.d * 0.30], `${id}-drill-bit`, 'high', 'drill-press');
    kit.cylinder(group, wood, [spec.w * 0.055], spec.w * 0.22, 10, [hubX, hubY, hubZ], `${id}-drill-hub`, 'high', 'drill-press', [0, 0, Math.PI / 2]);
    for (const angle of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
      const dirY = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const len = spec.w * 0.34;
      kit.cylinder(group, wood, [0.014], len, 8,
        [hubX + spec.w * 0.10, hubY + dirY * len / 2, hubZ + dirZ * len / 2],
        `${id}-drill-feed`, 'high', 'drill-press', [angle, 0, 0]);
      kit.sphere(group, wood, spec.w * 0.045, [hubX + spec.w * 0.10, hubY + dirY * len, hubZ + dirZ * len], `${id}-drill-knob`, 'high', 'drill-press');
    }
    return;
  }
  if (spec.kind === 'spinning-wheel') {
    // Procedural fallback for the CC0 spinning-wheel GLB: side frames, seat,
    // a spoked drive wheel, and the spindle frame with its treadle.
    const wheelX = spec.x - spec.w * 0.10;
    const wheelY = y + spec.h * 0.55;
    const wheelZ = spec.z - spec.d * 0.24;
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.06, spec.h * 0.40, spec.d * 0.62], [spec.x + side * spec.w * 0.32, y + spec.h * 0.20, spec.z - spec.d * 0.08], `${id}-wheel-frame`, 'base', 'spinning-wheel');
    }
    addBox(kit, group, wood, [spec.w * 0.9, spec.h * 0.045, spec.d * 0.38], [spec.x, y + spec.h * 0.43, spec.z + spec.d * 0.24], `${id}-wheel-seat`, 'base', 'spinning-wheel');
    addBox(kit, group, wood, [spec.w * 0.7, 0.05, 0.05], [spec.x, y + spec.h * 0.08, spec.z + spec.d * 0.28], `${id}-wheel-stretcher`, 'high', 'spinning-wheel');
    addBox(kit, group, wood, [spec.w * 0.7, 0.05, 0.05], [spec.x, y + spec.h * 0.08, spec.z - spec.d * 0.35], `${id}-wheel-stretcher`, 'high', 'spinning-wheel');
    kit.torus(group, wood, spec.d * 0.30, 0.028, [wheelX, wheelY, wheelZ], `${id}-wheel-rim`, 'base', 'spinning-wheel', [0, Math.PI / 2, 0]);
    for (const angle of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
      addBox(kit, group, wood, [0.03, spec.d * 0.57, 0.03], [wheelX, wheelY, wheelZ], `${id}-wheel-spoke`, 'high', 'spinning-wheel', [angle, 0, 0]);
    }
    kit.cylinder(group, wood, [0.035], spec.w * 0.55, 10, [wheelX, wheelY, wheelZ], `${id}-wheel-hub`, 'high', 'spinning-wheel', [0, 0, Math.PI / 2]);
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.05, spec.h * 0.28, 0.05], [spec.x + side * spec.w * 0.18, y + spec.h * 0.58, spec.z + spec.d * 0.34], `${id}-wheel-upright`, 'high', 'spinning-wheel');
    }
    kit.cylinder(group, materials.metal || wood, [0.022], spec.w * 0.5, 8, [spec.x, y + spec.h * 0.70, spec.z + spec.d * 0.34], `${id}-wheel-spindle`, 'high', 'spinning-wheel', [0, 0, Math.PI / 2]);
    addBox(kit, group, wood, [spec.w * 0.5, 0.04, spec.d * 0.18], [spec.x + spec.w * 0.05, y + spec.h * 0.10, spec.z + spec.d * 0.30], `${id}-wheel-treadle`, 'high', 'spinning-wheel', [0.3, 0, 0]);
    return;
  }
  if (spec.kind === 'chair' || spec.kind === 'painted-chair' || spec.kind === 'monobloc-chair') {
    addBox(kit, group, material, [spec.w, 0.08, spec.d], [spec.x, y + spec.h * 0.55, spec.z], `${id}-chair-seat`, 'base', 'chair');
    addBox(kit, group, wood, [spec.w, spec.h * 0.48, 0.07], [spec.x, y + spec.h * 0.80, spec.z - spec.d * 0.40], `${id}-chair-back`, 'high', 'chair');
    for (const xSide of [-1, 1]) {
      for (const zSide of [-1, 1]) {
        addBox(kit, group, wood, [0.055, spec.h * 0.55, 0.055], [spec.x + xSide * spec.w * 0.36, y + spec.h * 0.275, spec.z + zSide * spec.d * 0.36], `${id}-chair-leg`, 'high', 'chair');
      }
    }
    return;
  }
  if (spec.kind === 'bench') {
    addBox(kit, group, wood, [spec.w, 0.10, spec.d], [spec.x, y + spec.h, spec.z], `${id}-seat`, 'base', 'bench');
    for (const xSide of [-1, 1]) {
      for (const zSide of [-1, 1]) {
        addBox(kit, group, wood, [0.07, spec.h, 0.07], [spec.x + xSide * (spec.w / 2 - 0.07), y + spec.h / 2, spec.z + zSide * (spec.d / 2 - 0.05)], `${id}-bench-leg`, 'high', 'bench');
      }
    }
    addBox(kit, group, wood, [spec.w * 0.90, 0.06, 0.06], [spec.x, y + spec.h * 0.48, spec.z], `${id}-bench-brace`, 'high', 'bench');
    return;
  }
  if (spec.kind === 'cabinet') {
    addBox(kit, group, wood, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-cabinet-body`, 'base', 'cabinet');
    for (const side of [-1, 1]) {
      addBox(kit, group, materials.shutter || fabric, [spec.w * 0.43, spec.h * 0.78, 0.045], [spec.x + side * spec.w * 0.23, y + spec.h * 0.52, spec.z + spec.d / 2 + 0.025], `${id}-cabinet-door`, 'high', 'cabinet');
      addBox(kit, group, materials.light || stone, [0.045, 0.045, 0.055], [spec.x + side * 0.07, y + spec.h * 0.52, spec.z + spec.d / 2 + 0.065], `${id}-cabinet-handle`, 'high', 'cabinet');
    }
    addBox(kit, group, stone, [spec.w + 0.06, 0.07, spec.d + 0.06], [spec.x, y + spec.h + 0.035, spec.z], `${id}-cabinet-top`, 'high', 'cabinet');
    return;
  }
  if (spec.kind === 'armchair' || spec.kind === 'chinese-armchair' || spec.kind === 'lounge-chair') {
    addBox(kit, group, fabric, [spec.w, 0.18, spec.d], [spec.x, y + 0.38, spec.z], `${id}-armchair-seat`, 'base', 'armchair');
    addBox(kit, group, fabric, [spec.w, spec.h * 0.58, 0.16], [spec.x, y + spec.h * 0.68, spec.z - spec.d / 2 + 0.08], `${id}-armchair-back`, 'high', 'armchair');
    for (const side of [-1, 1]) {
      addBox(kit, group, fabric, [0.14, 0.34, spec.d], [spec.x + side * (spec.w / 2 - 0.07), y + 0.60, spec.z], `${id}-armchair-arm`, 'high', 'armchair');
      addBox(kit, group, wood, [0.06, 0.30, 0.06], [spec.x + side * (spec.w / 2 - 0.08), y + 0.15, spec.z + spec.d / 2 - 0.08], `${id}-armchair-leg`, 'high', 'armchair');
      addBox(kit, group, wood, [0.06, 0.30, 0.06], [spec.x + side * (spec.w / 2 - 0.08), y + 0.15, spec.z - spec.d / 2 + 0.08], `${id}-armchair-leg`, 'high', 'armchair');
    }
    return;
  }
  if (spec.kind === 'sofa') {
    addBox(kit, group, fabric, [spec.w, 0.22, spec.d], [spec.x, y + 0.34, spec.z], `${id}-sofa-seat`, 'base', 'sofa');
    addBox(kit, group, fabric, [spec.w, spec.h * 0.52, 0.18], [spec.x, y + spec.h * 0.66, spec.z - spec.d / 2 + 0.09], `${id}-sofa-back`, 'high', 'sofa');
    for (const side of [-1, 1]) {
      addBox(kit, group, fabric, [0.16, 0.36, spec.d], [spec.x + side * (spec.w / 2 - 0.08), y + 0.58, spec.z], `${id}-sofa-arm`, 'high', 'sofa');
      addBox(kit, group, wood, [0.07, 0.24, 0.07], [spec.x + side * (spec.w / 2 - 0.10), y + 0.12, spec.z + spec.d / 2 - 0.09], `${id}-sofa-leg`, 'high', 'sofa');
      addBox(kit, group, wood, [0.07, 0.24, 0.07], [spec.x + side * (spec.w / 2 - 0.10), y + 0.12, spec.z - spec.d / 2 + 0.09], `${id}-sofa-leg`, 'high', 'sofa');
    }
    for (const side of [-1, 1]) {
      addBox(kit, group, material, [spec.w * 0.40, 0.12, spec.d * 0.62], [spec.x + side * spec.w * 0.22, y + 0.50, spec.z + 0.04], `${id}-sofa-cushion`, 'high', 'sofa');
    }
    return;
  }
  if (spec.kind === 'tool-chest') {
    addBox(kit, group, stone, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-tool-chest-body`, 'base', 'tool-chest');
    for (let drawer = 0; drawer < 3; drawer += 1) {
      addBox(kit, group, materials.shutter || wood, [spec.w * 0.86, spec.h * 0.22, 0.04], [spec.x, y + spec.h * (0.24 + drawer * 0.26), spec.z + spec.d / 2 + 0.02], `${id}-tool-chest-drawer`, 'high', 'tool-chest');
      addBox(kit, group, materials.light || stone, [spec.w * 0.30, 0.035, 0.05], [spec.x, y + spec.h * (0.24 + drawer * 0.26), spec.z + spec.d / 2 + 0.05], `${id}-tool-chest-handle`, 'high', 'tool-chest');
    }
    addBox(kit, group, wood, [spec.w * 0.5, 0.05, 0.08], [spec.x, y + spec.h + 0.025, spec.z], `${id}-tool-chest-top-handle`, 'high', 'tool-chest');
    return;
  }
  if (spec.kind === 'crate') {
    addBox(kit, group, wood, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-crate-body`, 'base', 'crate');
    for (const side of [-1, 1]) {
      addBox(kit, group, stone, [spec.w + 0.035, 0.055, 0.045], [spec.x, y + spec.h * (side > 0 ? 0.78 : 0.22), spec.z + spec.d / 2 + 0.025], `${id}-crate-band`, 'high', 'crate');
    }
    addBox(kit, group, stone, [0.055, spec.h * 0.82, 0.045], [spec.x, y + spec.h / 2, spec.z + spec.d / 2 + 0.03], `${id}-crate-brace`, 'high', 'crate', [0, 0, 0.65]);
    return;
  }
  if (spec.kind === 'planter' || spec.kind === 'potted-plant') {
    kit.cylinder(group, stone, [spec.w * 0.42, spec.w * 0.50], spec.h * 0.62, 12, [spec.x, y + spec.h * 0.31, spec.z], `${id}-planter-pot`, 'base', 'planter');
    kit.sphere(group, materials.leaf || fabric, spec.w * 0.46, [spec.x, y + spec.h * 0.82, spec.z], `${id}-planter-leaves`, 'high', 'planter', [1, 0.85, 1]);
    return;
  }
  if (spec.kind === 'goods') {
    const goodsY = y + 0.88;
    for (let item = 0; item < 4; item += 1) {
      const itemX = spec.x + (item - 1.5) * spec.w * 0.22;
      kit.sphere(group, item % 2 ? materials.leaf || fabric : material, 0.09 + (item % 2) * 0.025, [itemX, goodsY, spec.z], `${id}-goods`, 'high', 'goods', [1, 0.85, 1]);
    }
    return;
  }
  if (spec.kind === 'tool-rack' || spec.kind === 'weapon-rack') {
    const rackY = y + 0.52 + spec.h / 2;
    addBox(kit, group, wood, [spec.w, spec.h, 0.08], [spec.x, rackY, spec.z - spec.d / 2], `${id}-${spec.kind}-back`, 'base', spec.kind);
    for (let tool = 0; tool < 3; tool += 1) {
      const toolX = spec.x + (tool - 1) * spec.w * 0.28;
      kit.cylinder(group, tool === 1 ? stone : wood, [0.025], spec.h * 0.72, 8, [toolX, rackY, spec.z + 0.04], `${id}-${spec.kind}-tool`, 'high', spec.kind);
      addBox(kit, group, materials.shutter || stone, [0.16, 0.08, 0.06], [toolX, rackY + spec.h * 0.30, spec.z + 0.05], `${id}-${spec.kind}-head`, 'high', spec.kind);
    }
    return;
  }
  if (spec.kind === 'star-chart') {
    const chartY = y + 0.72 + spec.h / 2;
    addBox(kit, group, stone, [spec.w + 0.10, spec.h + 0.10, 0.07], [spec.x, chartY, spec.z], `${id}-star-chart-frame`, 'base', 'star-chart');
    addBox(kit, group, material, [spec.w, spec.h, 0.035], [spec.x, chartY, spec.z + 0.055], `${id}-star-chart-paper`, 'high', 'star-chart');
    for (let star = 0; star < 6; star += 1) {
      const starX = spec.x + ((star % 3) - 1) * spec.w * 0.27;
      const starY = chartY + (star < 3 ? -1 : 1) * spec.h * 0.22;
      kit.sphere(group, materials.light || stone, 0.025, [starX, starY, spec.z + 0.085], `${id}-star`, 'high', 'star-chart', [1, 1, 1]);
    }
    return;
  }
  if (spec.kind === 'towel') {
    addBox(kit, group, fabric, [spec.w, 0.045, spec.d], [spec.x, y + spec.h + 0.03, spec.z], `${id}-towel`, 'high', 'towel');
    addBox(kit, group, fabric, [spec.w * 0.82, 0.28, 0.035], [spec.x, y + spec.h - 0.10, spec.z + spec.d / 2], `${id}-towel-drape`, 'high', 'towel');
    return;
  }
  if (spec.kind === 'oars') {
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [spec.w, 0.055, 0.055], [spec.x, y + 0.07 + side * 0.07, spec.z], `${id}-oar`, 'high', 'oars', [0, 0, side * 0.18]);
      addBox(kit, group, wood, [spec.w * 0.28, 0.10, 0.12], [spec.x + side * spec.w * 0.38, y + 0.07 + side * 0.07, spec.z], `${id}-oar-blade`, 'high', 'oars', [0, 0, side * 0.18]);
    }
    return;
  }
  if (spec.kind === 'boat') {
    addBox(kit, group, wood, [spec.w, spec.h * 0.55, spec.d], [spec.x, y + spec.h * 0.28, spec.z], `${id}-hull`, 'base', 'boat');
    addBox(kit, group, materials.plinth || wood, [spec.w * 0.72, 0.06, spec.d * 0.82], [spec.x, y + spec.h * 0.62, spec.z], `${id}-boat-interior`, 'high', 'boat');
    return;
  }
  if (spec.kind === 'lifebuoy') {
    const placed = kit.asset?.(group, 'lifebuoy', {
      position: [spec.x, y + spec.h, spec.z],
      size: [spec.w, spec.w * 1.07, spec.d],
      name: `${id}-lifebuoy-asset`,
      detail: 'high',
      part: 'lifebuoy',
    });
    if (!placed) {
      kit.torus(group, materials.shutter || fabric, spec.w / 2, spec.d / 2, [spec.x, y + spec.h + spec.w / 2, spec.z], `${id}-lifebuoy-ring`, 'high', 'lifebuoy');
    }
    return;
  }
  if (spec.kind === 'rope') {
    kit.torus(group, material, spec.w * 0.42, 0.025, [spec.x, y + spec.h, spec.z], `${id}-rope`, 'high', 'rope', [Math.PI / 2, 0, 0]);
    return;
  }
  // Cultural decor fallbacks (the GLB kinds reach here only when their
  // canonical asset is unavailable; the rest are procedural by design).
  if (spec.kind === 'pouf') {
    kit.cylinder(group, fabric, [spec.w * 0.46, spec.w * 0.5], spec.h, 14, [spec.x, y + spec.h / 2, spec.z], `${id}-pouf-body`, 'base', 'pouf');
    kit.sphere(group, fabric, 0.045, [spec.x, y + spec.h + 0.01, spec.z], `${id}-pouf-button`, 'high', 'pouf', [1, 0.5, 1]);
    return;
  }
  if (spec.kind === 'chinese-stool') {
    addBox(kit, group, wood, [spec.w, 0.07, spec.d], [spec.x, y + spec.h - 0.035, spec.z], `${id}-stool-seat`, 'base', 'chinese-stool');
    for (const xSide of [-1, 1]) {
      for (const zSide of [-1, 1]) {
        addBox(kit, group, wood, [0.06, spec.h - 0.07, 0.06], [spec.x + xSide * (spec.w / 2 - 0.07), y + (spec.h - 0.07) / 2, spec.z + zSide * (spec.d / 2 - 0.07)], `${id}-stool-leg`, 'high', 'chinese-stool');
      }
    }
    addBox(kit, group, wood, [spec.w * 0.8, 0.05, 0.05], [spec.x, y + spec.h * 0.3, spec.z - spec.d / 2 + 0.07], `${id}-stool-stretcher`, 'high', 'chinese-stool');
    addBox(kit, group, wood, [spec.w * 0.8, 0.05, 0.05], [spec.x, y + spec.h * 0.3, spec.z + spec.d / 2 - 0.07], `${id}-stool-stretcher`, 'high', 'chinese-stool');
    return;
  }
  if (spec.kind === 'rocking-chair') {
    addBox(kit, group, wood, [spec.w, 0.08, spec.d * 0.72], [spec.x, y + spec.h * 0.48, spec.z + spec.d * 0.08], `${id}-rocker-seat`, 'base', 'rocking-chair');
    addBox(kit, group, wood, [spec.w, spec.h * 0.52, 0.07], [spec.x, y + spec.h * 0.74, spec.z - spec.d * 0.34], `${id}-rocker-back`, 'high', 'rocking-chair', [-0.16, 0, 0]);
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.06, spec.h * 0.48, 0.06], [spec.x + side * spec.w * 0.38, y + spec.h * 0.24, spec.z + spec.d * 0.3], `${id}-rocker-leg`, 'high', 'rocking-chair');
      addBox(kit, group, wood, [0.06, spec.h * 0.48, 0.06], [spec.x + side * spec.w * 0.38, y + spec.h * 0.24, spec.z - spec.d * 0.22], `${id}-rocker-leg`, 'high', 'rocking-chair');
      addBox(kit, group, wood, [0.055, 0.05, spec.d * 1.04], [spec.x + side * spec.w * 0.38, y + 0.035, spec.z], `${id}-rocker-runner`, 'high', 'rocking-chair');
      addBox(kit, group, wood, [0.07, 0.06, spec.d * 0.62], [spec.x + side * spec.w * 0.44, y + spec.h * 0.66, spec.z + spec.d * 0.05], `${id}-rocker-arm`, 'high', 'rocking-chair');
    }
    return;
  }
  if (spec.kind === 'nightstand') {
    addBox(kit, group, wood, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-nightstand-body`, 'base', 'nightstand');
    addBox(kit, group, materials.shutter || fabric, [spec.w * 0.82, spec.h * 0.34, 0.04], [spec.x, y + spec.h * 0.68, spec.z + spec.d / 2 + 0.02], `${id}-nightstand-drawer`, 'high', 'nightstand');
    addBox(kit, group, materials.light || stone, [0.05, 0.05, 0.05], [spec.x, y + spec.h * 0.68, spec.z + spec.d / 2 + 0.055], `${id}-nightstand-knob`, 'high', 'nightstand');
    addBox(kit, group, stone, [spec.w + 0.05, 0.05, spec.d + 0.05], [spec.x, y + spec.h + 0.025, spec.z], `${id}-nightstand-top`, 'high', 'nightstand');
    return;
  }
  if (spec.kind === 'round-table') {
    kit.cylinder(group, wood, [spec.w / 2, spec.w / 2], 0.06, 18, [spec.x, y + spec.h - 0.03, spec.z], `${id}-round-top`, 'base', 'round-table');
    kit.cylinder(group, wood, [0.07, 0.09], spec.h - 0.12, 10, [spec.x, y + (spec.h - 0.12) / 2, spec.z], `${id}-round-leg`, 'high', 'round-table');
    kit.cylinder(group, wood, [spec.w * 0.3, spec.w * 0.34], 0.05, 14, [spec.x, y + 0.025, spec.z], `${id}-round-base`, 'high', 'round-table');
    return;
  }
  if (spec.kind === 'floor-lamp') {
    const darkMetal = materials.metal || wood;
    kit.cylinder(group, darkMetal, [0.15, 0.17], 0.04, 12, [spec.x, y + 0.02, spec.z], `${id}-lamp-base`, 'base', 'floor-lamp');
    kit.cylinder(group, darkMetal, [0.02], spec.h * 0.78, 8, [spec.x, y + spec.h * 0.41, spec.z], `${id}-lamp-pole`, 'high', 'floor-lamp');
    kit.cylinder(group, materials.light || fabric, [spec.w * 0.36, spec.w * 0.52], spec.h * 0.2, 14, [spec.x, y + spec.h * 0.9, spec.z], `${id}-lamp-shade`, 'high', 'floor-lamp');
    kit.sphere(group, getEmberMaterial(), spec.w * 0.16, [spec.x, y + spec.h * 0.84, spec.z], `${id}-lamp-bulb`, 'high', 'floor-lamp', [1, 1.25, 1]);
    return;
  }
  if (spec.kind === 'lantern') {
    const darkMetal = materials.metal || wood;
    addBox(kit, group, darkMetal, [spec.w, 0.045, spec.d], [spec.x, y + 0.025, spec.z], `${id}-lantern-base`, 'base', 'lantern');
    addBox(kit, group, darkMetal, [spec.w, 0.05, spec.d], [spec.x, y + spec.h - 0.025, spec.z], `${id}-lantern-top`, 'high', 'lantern');
    kit.cylinder(group, getEmberMaterial(), [spec.w * 0.24], spec.h * 0.62, 10, [spec.x, y + spec.h / 2, spec.z], `${id}-lantern-glow`, 'high', 'lantern');
    for (const xSide of [-1, 1]) {
      for (const zSide of [-1, 1]) {
        addBox(kit, group, darkMetal, [0.035, spec.h * 0.82, 0.035], [spec.x + xSide * (spec.w / 2 - 0.02), y + spec.h / 2, spec.z + zSide * (spec.d / 2 - 0.02)], `${id}-lantern-post`, 'high', 'lantern');
      }
    }
    kit.torus(group, darkMetal, spec.w * 0.3, 0.018, [spec.x, y + spec.h + spec.w * 0.22, spec.z], `${id}-lantern-ring`, 'high', 'lantern');
    return;
  }
  if (spec.kind === 'floor-cushion') {
    addBox(kit, group, fabric, [spec.w, spec.h * 0.55, spec.d], [spec.x, y + spec.h * 0.27, spec.z], `${id}-cushion-base`, 'base', 'floor-cushion');
    addBox(kit, group, fabric, [spec.w * 0.8, spec.h * 0.5, spec.d * 0.8], [spec.x, y + spec.h * 0.72, spec.z], `${id}-cushion-top`, 'high', 'floor-cushion', [0, 0.5, 0]);
    return;
  }
  if (spec.kind === 'room-divider') {
    const panel = materials.interiorGlass || fabric;
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.06, spec.h, 0.06], [spec.x + side * (spec.w / 2 - 0.03), y + spec.h / 2, spec.z], `${id}-divider-post`, 'base', 'room-divider');
    }
    for (const fy of [0.06, 0.5, 0.94]) {
      addBox(kit, group, wood, [spec.w, 0.07, 0.055], [spec.x, y + spec.h * fy, spec.z], `${id}-divider-rail`, 'high', 'room-divider');
    }
    for (const side of [-1, 1]) {
      addBox(kit, group, panel, [spec.w * 0.44, spec.h * 0.38, 0.02], [spec.x + side * spec.w * 0.24, y + spec.h * 0.72, spec.z], `${id}-divider-panel`, 'high', 'room-divider');
      addBox(kit, group, panel, [spec.w * 0.44, spec.h * 0.36, 0.02], [spec.x + side * spec.w * 0.24, y + spec.h * 0.28, spec.z], `${id}-divider-panel`, 'high', 'room-divider');
    }
    return;
  }
  if (spec.kind === 'amphora') {
    kit.cylinder(group, stone, [0.13, 0.17], spec.h * 0.16, 12, [spec.x, y + spec.h * 0.08, spec.z], `${id}-amphora-base`, 'base', 'amphora');
    kit.cylinder(group, stone, [0.25, 0.14], spec.h * 0.42, 14, [spec.x, y + spec.h * 0.37, spec.z], `${id}-amphora-belly`, 'high', 'amphora');
    kit.cylinder(group, stone, [0.12, 0.25], spec.h * 0.16, 12, [spec.x, y + spec.h * 0.66, spec.z], `${id}-amphora-shoulder`, 'high', 'amphora');
    kit.cylinder(group, stone, [0.105, 0.12], spec.h * 0.18, 12, [spec.x, y + spec.h * 0.83, spec.z], `${id}-amphora-neck`, 'high', 'amphora');
    kit.torus(group, stone, 0.11, 0.022, [spec.x, y + spec.h * 0.94, spec.z], `${id}-amphora-rim`, 'high', 'amphora', [Math.PI / 2, 0, 0]);
    return;
  }
  if (spec.kind === 'basket') {
    kit.cylinder(group, wood, [spec.w * 0.46, spec.w * 0.34], spec.h * 0.78, 12, [spec.x, y + spec.h * 0.39, spec.z], `${id}-basket-body`, 'base', 'basket');
    kit.torus(group, wood, spec.w * 0.46, 0.028, [spec.x, y + spec.h * 0.79, spec.z], `${id}-basket-rim`, 'high', 'basket', [Math.PI / 2, 0, 0]);
    for (const [dx, dz] of [[-0.09, 0.02], [0.07, -0.06], [0.01, 0.1]]) {
      kit.sphere(group, materials.light || fabric, 0.075, [spec.x + dx, y + spec.h * 0.84, spec.z + dz], `${id}-basket-fruit`, 'high', 'basket', [1, 0.95, 1]);
    }
    return;
  }
  addBox(kit, group, material, [spec.w, spec.h, spec.d], [spec.x, y + spec.h / 2, spec.z], `${id}-${spec.kind}`, 'base', spec.kind);
}

/**
 * Interactive door dressing for a GTA-style facade: the doorway hole in
 * the shell gets a hinged plank panel (braces, handle, trim, entrance
 * steps) that defaults shut. The player opens it with the interact key;
 * only then does walking into the doorway fire the fade/teleport
 * transition. The panel hangs on a pivot Group so the settlement bake
 * step leaves it dynamic.
 */
export function addExteriorDoorDress(kit, group, building, materials) {
  const door = getDoorSpec(building);
  if (door.radius) return;
  const trim = materials.trim || materials.plinth || materials.foundation || materials.door;
  const wood = materials.door || materials.trunk || trim;
  const metal = materials.metal || trim;
  const id = building.id;
  const panelWidth = door.width * 0.96;
  const doorPivot = new THREE.Group();
  doorPivot.name = `${id}-door-pivot`;
  doorPivot.position.set(door.x - door.width / 2 + 0.02, INTERIOR_FLOOR_HEIGHT, door.z);
  group.add(doorPivot);
  addBox(kit, doorPivot, wood, [panelWidth, door.height, 0.07],
    [panelWidth / 2, door.height / 2, 0], `${id}-door-panel`, 'base', 'door-panel');
  for (const fraction of [0.26, 0.74]) {
    addBox(kit, doorPivot, wood, [panelWidth, 0.15, 0.035],
      [panelWidth / 2, door.height * fraction, 0.055],
      `${id}-door-brace`, 'base', 'door-panel');
  }
  addBox(kit, doorPivot, metal, [0.17, 0.05, 0.07],
    [door.width - 0.19, 1.0, 0.08],
    `${id}-door-handle`, 'base', 'door-trim');
  doorPivot.traverse((object) => {
    if (object.isMesh) {
      object.receiveShadow = true;
      object.castShadow = true;
    }
  });
  // Swings outward against the facade; the pseudo-room panel under the
  // same record swings inward inside the separate room.
  registerDoorPivot(doorKeyFor(building), doorPivot, -Math.PI * 0.52, false);
  for (const side of [-1, 1]) {
    addBox(kit, group, trim, [0.10, door.height, 0.16],
      [door.x + side * (door.width / 2 + 0.05), INTERIOR_FLOOR_HEIGHT + door.height / 2, door.z],
      `${id}-door-jamb`, 'high', 'door-trim');
  }
  addBox(kit, group, trim, [door.width + 0.20, 0.12, 0.18],
    [door.x, INTERIOR_FLOOR_HEIGHT + door.height + 0.06, door.z], `${id}-door-lintel`, 'high', 'door-trim');
  if (building.variant !== 'lighthouse' && building.variant !== 'boathouse') {
    for (let step = 0; step < 3; step += 1) {
      const stepHeight = 0.08 * (step + 1);
      addBox(kit, group, trim,
        [door.width + 0.28, stepHeight, 0.24],
        [door.x, stepHeight / 2, door.z + 0.72 - step * 0.22],
        `${id}-entrance-step`, 'base', 'entrance-step');
    }
  }
}


// Per-variant interior dressing: the partition wall, ceiling beams and the
// hanging lamp used to be one identical template in every GTA room. The
// collision spec (getPartitionSpec) is unchanged; only the visible style
// differs — wall material and flush rear-face decor, beam weight/material,
// and the lamp fixture hanging over the main point light at (0, 2.5, 0).
const PARTITION_STYLE = {
  castle: 'stone', tower: 'stone', watchtower: 'stone',
  bathhouse: 'bath',
  tavern: 'timber', inn: 'timber', granary: 'timber', boathouse: 'timber',
  factory: 'metal', workshop: 'metal',
};

const BEAM_STYLE = {
  castle: 'heavy', tavern: 'heavy', granary: 'heavy', boathouse: 'heavy',
  tower: 'heavy', watchtower: 'heavy',
  bathhouse: 'vault',
  factory: 'steel', workshop: 'steel',
};

const LAMP_STYLE = {
  castle: 'chandelier', tavern: 'chandelier', inn: 'chandelier', villa: 'chandelier',
  factory: 'pendant', workshop: 'pendant',
  bathhouse: 'bath-lantern',
  shop: 'lantern-row',
};

function addRodBetween(kit, group, material, from, to, radius, name, part) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0.001)) return;
  // Cylinder axis is +Y; Euler XYZ applies Rz then Ry: Y -> (-sinB, cosB, 0)
  // under Rz(B), then Ry(P) turns it to (-sinB*cosP, cosB, sinB*sinP).
  const beta = Math.acos(Math.max(-1, Math.min(1, dy / len)));
  const phi = Math.atan2(dz, -dx);
  kit.cylinder(
    group, material, [radius], len, 8,
    [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    name, 'high', part, [0, phi, beta],
  );
}

function addLanternFixture(kit, group, materials, id, x, z, topY, bulbY, scale, main) {
  const metal = materials.metal || materials.door;
  const suffix = main ? '' : '-side';
  const cordBottom = bulbY + 0.24 * scale;
  if (topY - cordBottom > 0.03) {
    kit.cylinder(group, metal, [0.016], topY - cordBottom, 8,
      [x, (topY + cordBottom) / 2, z], `${id}-lantern${suffix}-cord`, 'high', 'lamp-fixture');
  }
  kit.cylinder(group, metal, [0.05 * scale, 0.18 * scale], 0.09 * scale, 12,
    [x, bulbY + 0.21 * scale, z], `${id}-lantern${suffix}-cap`, 'high', 'lamp-fixture');
  kit.torus(group, metal, 0.155 * scale, 0.014, [x, bulbY + 0.16 * scale, z],
    `${id}-lantern${suffix}-ring`, 'high', 'lamp-fixture', [Math.PI / 2, 0, 0]);
  for (const px of [-1, 1]) {
    for (const pz of [-1, 1]) {
      addBox(kit, group, metal, [0.028, 0.34 * scale, 0.028],
        [x + px * 0.135 * scale, bulbY, z + pz * 0.135 * scale],
        `${id}-lantern${suffix}-post`, 'high', 'lamp-fixture');
    }
  }
  kit.torus(group, metal, 0.155 * scale, 0.014, [x, bulbY - 0.16 * scale, z],
    `${id}-lantern${suffix}-ring`, 'high', 'lamp-fixture', [Math.PI / 2, 0, 0]);
  kit.cylinder(group, metal, [0.13 * scale, 0.045 * scale], 0.07 * scale, 12,
    [x, bulbY - 0.20 * scale, z], `${id}-lantern${suffix}-base`, 'high', 'lamp-fixture');
  kit.sphere(group, materials.light || metal, 0.085 * scale, [x, bulbY, z],
    `${id}-interior-lamp${suffix}`, 'high', 'lamp', [1, 1, 1]);
}

function addChandelierFixture(kit, group, materials, id, topY, ringY) {
  // Procedural fallback for the CC0 lantern-chandelier GLB: two candle rings
  // joined by spokes, chains up to an apex ring, and a glowing core orb.
  const dark = materials.metal || materials.door;
  const candleMat = materials.trim || materials.plinth || dark;
  const hubY = ringY + 0.34;
  const apexY = ringY + 0.48;
  kit.cylinder(group, dark, [0.024], Math.max(0.05, topY - hubY), 10,
    [0, (topY + hubY) / 2, 0], `${id}-chandelier-stem`, 'high', 'lamp-fixture');
  kit.sphere(group, dark, 0.05, [0, hubY, 0], `${id}-chandelier-hub`, 'high', 'lamp-fixture', [1, 1, 1]);
  kit.torus(group, dark, 0.085, 0.016, [0, apexY, 0], `${id}-chandelier-apex`, 'high', 'lamp-fixture', [Math.PI / 2, 0, 0]);
  kit.torus(group, dark, 0.44, 0.032, [0, ringY, 0], `${id}-chandelier-ring`, 'high', 'lamp-fixture', [Math.PI / 2, 0, 0]);
  kit.torus(group, dark, 0.26, 0.022, [0, ringY + 0.20, 0], `${id}-chandelier-ring`, 'high', 'lamp-fixture', [Math.PI / 2, 0, 0]);
  for (const deg of [30, 150, 270]) {
    const a = deg * Math.PI / 180;
    addRodBetween(kit, group, dark, [0, hubY, 0],
      [Math.cos(a) * 0.44, ringY, Math.sin(a) * 0.44], 0.016, `${id}-chandelier-spoke`, 'lamp-fixture');
  }
  for (const deg of [90, 210, 330]) {
    const a = deg * Math.PI / 180;
    addRodBetween(kit, group, dark,
      [Math.cos(a) * 0.085, apexY, Math.sin(a) * 0.085],
      [Math.cos(a) * 0.44, ringY + 0.02, Math.sin(a) * 0.44], 0.012, `${id}-chandelier-chain`, 'lamp-fixture');
  }
  for (let i = 0; i < 6; i += 1) {
    const a = (i * 60 + 15) * Math.PI / 180;
    const cx = Math.cos(a) * 0.44;
    const cz = Math.sin(a) * 0.44;
    kit.cylinder(group, candleMat, [0.017], 0.15, 8, [cx, ringY + 0.10, cz],
      `${id}-chandelier-candle`, 'high', 'lamp-fixture');
    kit.sphere(group, getEmberMaterial(), 0.024, [cx, ringY + 0.205, cz],
      `${id}-chandelier-flame`, 'high', 'lamp', [1, 1.7, 1]);
  }
  kit.sphere(group, materials.light || dark, 0.065, [0, ringY + 0.20, 0],
    `${id}-interior-lamp`, 'high', 'lamp', [1, 1, 1]);
}

function addPendantFixture(kit, group, materials, id, topY, shadeY) {
  // Procedural fallback for the CC0 hanging industrial lamp GLB.
  const metal = materials.metal || materials.door;
  const rodBottom = shadeY + 0.15;
  if (topY - rodBottom > 0.03) {
    kit.cylinder(group, metal, [0.018], topY - rodBottom, 8,
      [0, (topY + rodBottom) / 2, 0], `${id}-pendant-rod`, 'high', 'lamp-fixture');
  }
  kit.cylinder(group, metal, [0.045], 0.07, 10, [0, shadeY + 0.14, 0],
    `${id}-pendant-collar`, 'high', 'lamp-fixture');
  kit.cylinder(group, metal, [0.06, 0.30], 0.22, 18, [0, shadeY, 0],
    `${id}-pendant-shade`, 'high', 'lamp-fixture');
  kit.sphere(group, materials.light || metal, 0.06, [0, shadeY - 0.13, 0],
    `${id}-interior-lamp`, 'high', 'lamp', [1, 1, 1]);
}

function addPartitionDecor(kit, group, building, materials, partition, rects, style, id) {
  // Flush dressing on the spec wall: opening trim on the entry face and
  // style-specific decor on the rear face. Everything stays within the
  // partition clearance the furniture layout already reserves (wall face
  // +0.08), so collision rectangles and routes are untouched.
  const wood = materials.trunk || materials.door;
  const trimMat = style === 'metal' ? (materials.metal || wood) : (materials.trim || wood);
  const floorY = partition.minY;
  const topY = partition.maxY;
  const midY = (floorY + topY) / 2;
  const wallH = topY - floorY;
  const zFront = partition.z + partition.thickness / 2;
  const zRear = partition.z - partition.thickness / 2;
  const openingH = partition.openingTop - floorY;
  for (const side of [-1, 1]) {
    addBox(kit, group, trimMat, [0.10, openingH + 0.06, 0.05],
      [partition.openingX + side * (partition.openingWidth / 2 + 0.05), floorY + openingH / 2, zFront + 0.025],
      `${id}-partition-jamb`, 'high', 'interior-partition');
  }
  addBox(kit, group, trimMat, [partition.openingWidth + 0.34, 0.16, 0.06],
    [partition.openingX, partition.openingTop + 0.04, zFront + 0.03],
    `${id}-partition-lintel-trim`, 'high', 'interior-partition');
  for (const faceZ of [zFront + 0.022, zRear - 0.022]) {
    addBox(kit, group, trimMat, [partition.innerW, 0.12, 0.045],
      [0, topY - 0.07, faceZ], `${id}-partition-rail`, 'high', 'interior-partition');
    addBox(kit, group, trimMat, [partition.innerW, 0.13, 0.04],
      [0, floorY + 0.07, faceZ], `${id}-partition-baseboard`, 'high', 'interior-partition');
  }
  const segments = rects
    .filter((r) => r.kind !== 'lintel' && r.w > 0.05)
    .map((r) => ({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, cx: r.x, w: r.w }));
  const variant = building.variant || '';
  if (style === 'stone') {
    for (const side of [-1, 1]) {
      const px = partition.openingX + side * (partition.openingWidth / 2 + 0.16);
      addBox(kit, group, materials.stone || trimMat, [0.24, wallH - 0.1, 0.055],
        [px, midY, zRear - 0.028], `${id}-partition-pilaster`, 'high', 'interior-partition');
      kit.sphere(group, getEmberMaterial(), 0.05, [px, floorY + 1.95, zRear - 0.09],
        `${id}-partition-flame`, 'high', 'lamp', [1, 1.5, 1]);
    }
  } else if (style === 'bath') {
    // Voussoir arch over the opening on the entry face.
    const cx = partition.openingX;
    const cy = partition.openingTop - 0.03;
    const radius = partition.openingWidth / 2 + 0.09;
    for (let i = 0; i < 7; i += 1) {
      const a = Math.PI * i / 6;
      addBox(kit, group, trimMat, [0.17, 0.10, 0.055],
        [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, zFront + 0.028],
        `${id}-partition-arch`, 'high', 'interior-partition', [0, 0, a + Math.PI / 2]);
    }
    addBox(kit, group, trimMat, [0.15, 0.24, 0.07],
      [cx, cy + radius + 0.03, zFront + 0.035], `${id}-partition-keystone`, 'high', 'interior-partition');
    for (const seg of segments) {
      if (seg.w < 1.4) continue;
      kit.cylinder(group, materials.metal || trimMat, [0.022], Math.min(1.6, seg.w * 0.5), 8,
        [seg.cx, floorY + 1.52, zRear - 0.06], `${id}-partition-towelrail`, 'high', 'interior-partition', [0, 0, Math.PI / 2]);
      addBox(kit, group, materials.fabric || wood, [0.30, 0.52, 0.03],
        [seg.cx - 0.3, floorY + 1.24, zRear - 0.055], `${id}-partition-towel`, 'high', 'interior-partition');
      addBox(kit, group, materials.fabric || wood, [0.30, 0.52, 0.03],
        [seg.cx + 0.3, floorY + 1.24, zRear - 0.055], `${id}-partition-towel`, 'high', 'interior-partition');
    }
  } else if (style === 'timber') {
    const grooveMat = materials.door || wood;
    for (const seg of segments) {
      for (let x = seg.x0 + 0.3; x < seg.x1 - 0.15; x += 0.5) {
        addBox(kit, group, grooveMat, [0.035, wallH - 0.3, 0.02],
          [x, midY, zRear - 0.012], `${id}-partition-groove`, 'high', 'interior-partition');
      }
      if (variant === 'granary') {
        addBox(kit, group, grooveMat, [Math.min(seg.w * 0.85, 2.2), 0.09, 0.025],
          [seg.cx, midY, zRear - 0.014], `${id}-partition-brace`, 'high', 'interior-partition', [0, 0, 0.45]);
      }
      if (variant === 'boathouse') {
        kit.torus(group, materials.fabric || wood, 0.15, 0.028,
          [seg.cx, floorY + 1.55, zRear - 0.035], `${id}-partition-rope`, 'high', 'interior-partition', [0, 0, 0]);
      }
    }
    if (variant === 'tavern') {
      for (const side of [-1, 1]) {
        const sx = partition.openingX + side * (partition.openingWidth / 2 + 0.2);
        addBox(kit, group, trimMat, [0.07, 0.16, 0.07],
          [sx, floorY + 1.72, zRear - 0.05], `${id}-partition-sconce`, 'high', 'sconce');
        kit.sphere(group, getEmberMaterial(), 0.045, [sx, floorY + 1.86, zRear - 0.07],
          `${id}-partition-flame`, 'high', 'lamp', [1, 1.5, 1]);
      }
    }
  } else if (style === 'metal') {
    for (let x = -partition.innerW / 2 + 0.4; x < partition.innerW / 2 - 0.2; x += 1.1) {
      if (Math.abs(x - partition.openingX) < partition.openingWidth / 2 + 0.15) continue;
      addBox(kit, group, trimMat, [0.055, wallH - 0.3, 0.025],
        [x, midY, zRear - 0.013], `${id}-partition-seam`, 'high', 'interior-partition');
      addBox(kit, group, trimMat, [0.055, wallH - 0.3, 0.025],
        [x, midY, zFront + 0.013], `${id}-partition-seam`, 'high', 'interior-partition');
    }
  } else if (variant === 'shop') {
    for (const seg of segments) {
      if (seg.w < 0.9) continue;
      const shelfW = Math.min(seg.w - 0.3, 1.7);
      for (const shelfY of [floorY + 1.12, floorY + 1.52]) {
        addBox(kit, group, wood, [shelfW, 0.045, 0.07],
          [seg.cx, shelfY, zRear - 0.035], `${id}-partition-shelf`, 'high', 'interior-partition');
      }
      for (const off of [-0.3, 0, 0.3]) {
        addBox(kit, group, materials.fabric || wood, [0.16, 0.2, 0.05],
          [seg.cx + off * shelfW, floorY + 1.24, zRear - 0.045], `${id}-partition-goods`, 'high', 'interior-partition');
      }
    }
  } else if (variant === 'villa' && segments.length) {
    const seg = segments[0];
    addBox(kit, group, trimMat, [0.85, 0.62, 0.04],
      [seg.cx, floorY + 1.55, zRear - 0.03], `${id}-partition-art-frame`, 'high', 'wall-art');
    addBox(kit, group, materials.fabric || wood, [0.72, 0.5, 0.02],
      [seg.cx, floorY + 1.55, zRear - 0.055], `${id}-partition-art`, 'high', 'wall-art');
  } else if (variant === 'dome' && segments.length) {
    const seg = segments[segments.length - 1];
    kit.torus(group, trimMat, 0.30, 0.035, [seg.cx, floorY + 1.7, zRear - 0.02],
      `${id}-partition-medallion`, 'high', 'interior-partition', [0, 0, 0]);
    kit.cylinder(group, materials.fabric || wood, [0.24], 0.03, 18,
      [seg.cx, floorY + 1.7, zRear - 0.02], `${id}-partition-medallion-core`, 'high', 'interior-partition', [Math.PI / 2, 0, 0]);
  }
  // Seeded wall picture on a wide rear-face segment (styles without a
  // dedicated rear-face feature; bath rails, shop shelves, villa art and
  // the dome medallion already dress theirs).
  if (style !== 'bath' && style !== 'metal' && variant !== 'shop' && variant !== 'villa' && variant !== 'dome') {
    const wide = segments.filter((s) => s.w >= 1.6);
    if (wide.length) {
      const rand = seededRandom(hash32('partition-wall-art-v1', id));
      const seg = wide[Math.floor(rand() * wide.length) % wide.length];
      const palette = [0x8a4b3a, 0x51606e, 0x6b7a4f, 0xa8894f, 0x704838];
      const canvas = canvasMaterial(palette[Math.floor(rand() * palette.length) % palette.length]);
      addBox(kit, group, trimMat, [0.95, 0.68, 0.045],
        [seg.cx, floorY + 1.58, zRear - 0.032], `${id}-partition-picture-frame`, 'high', 'wall-art');
      addBox(kit, group, canvas, [0.82, 0.55, 0.02],
        [seg.cx, floorY + 1.58, zRear - 0.055], `${id}-partition-picture`, 'high', 'wall-art');
    }
  }
  // Interactive partition door: a pivot panel hanging in the partition
  // opening, registered under its own key so F toggles it independently
  // of the entrance door. Defaults open (resting swung into the rear
  // room); shutting it adds a dynamic collision rect (isBuildingBlocked).
  const pKey = partitionDoorKeyFor(building);
  if (pKey) {
    const panelW = partition.openingWidth * 0.94;
    const panelH = Math.max(0.4, openingH - 0.08);
    const pivot = new THREE.Group();
    pivot.name = `${id}-partition-door-pivot`;
    pivot.position.set(
      partition.openingX - partition.openingWidth / 2 + 0.04,
      floorY + 0.03,
      partition.z,
    );
    group.add(pivot);
    const placed = kit.asset?.(pivot, 'door', {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [panelW, panelH / 2, 1],
      name: `${id}-partition-door-asset`,
      detail: 'base',
      part: 'door',
    });
    if (!placed) {
      addBox(kit, pivot, materials.door || wood, [panelW, panelH, 0.06],
        [panelW / 2, panelH / 2, 0], `${id}-partition-door`, 'base', 'door');
      addBox(kit, pivot, materials.metal || trimMat, [0.05, 0.05, 0.09],
        [panelW * 0.78, Math.min(1.0, panelH * 0.52), 0.07], `${id}-partition-door-handle`, 'high', 'door-trim');
    }
    pivot.traverse((object) => {
      if (object.isMesh) {
        object.receiveShadow = true;
        object.castShadow = false;
      }
    });
    registerDoorPivot(pKey, pivot, Math.PI * 0.46, true);
  }
}

function addInteriorStair(kit, group, building, materials, floorMaterial, trim, wood, stair) {
  const id = building.id;
  const groundY = INTERIOR_FLOOR_HEIGHT;
  const flights = stair.flights || [stair];
  const slabBackZ = -stair.floorD / 2 - 0.3;
  // Solid stacked treads per flight, hugging the side wall opposite any
  // annex wing; upper flights stand on the slab below and continue the
  // same climb through its stairwell notch.
  for (const flight of flights) {
    const baseY = flight.baseY ?? groundY;
    for (let i = 0; i < flight.steps; i += 1) {
      const topY = baseY + flight.rise * (i + 1) / flight.steps;
      const z = flight.zBottom - (i + 0.5) * flight.tread;
      addBox(kit, group, wood, [stair.width, topY - baseY + 0.12, flight.tread + 0.04],
        [stair.centerX, (topY + baseY) / 2 - 0.02, z], `${id}-stair-tread`, 'base', 'stair');
    }
    // Balustrade along the open side of the flight.
    const railLen = Math.hypot(flight.run, flight.rise) + 0.25;
    const railAngle = Math.atan2(flight.rise, flight.run);
    addBox(kit, group, trim, [0.07, 0.05, railLen],
      [stair.openX, baseY + flight.rise / 2 + 0.95, flight.zBottom - flight.run / 2],
      `${id}-stair-rail`, 'high', 'stair', [railAngle, 0, 0]);
    for (let i = 0; i < flight.steps; i += 2) {
      const topY = baseY + flight.rise * (i + 1) / flight.steps;
      const z = flight.zBottom - (i + 0.5) * flight.tread;
      addBox(kit, group, wood, [0.06, 0.95, 0.06],
        [stair.openX, topY + 0.475, z], `${id}-stair-baluster`, 'high', 'stair');
    }
  }
  // One slab per upper level over the back room, embedded into the side
  // walls; intermediate slabs keep side pieces beside the stairwell notch
  // where the next flight rises through.
  flights.forEach((flight, k) => {
    const slabY = flight.topY;
    const soffitY = slabY - UPPER_SLAB_THICKNESS;
    const frontEdge = flight.slabEdgeZ;
    const notchEdge = k + 1 < flights.length ? flights[k + 1].slabEdgeZ : frontEdge;
    addBox(kit, group, floorMaterial, [stair.floorW + 0.3, UPPER_SLAB_THICKNESS, notchEdge - slabBackZ],
      [0, slabY - UPPER_SLAB_THICKNESS / 2, (notchEdge + slabBackZ) / 2],
      `${id}-upper-floor`, 'base', 'upper-floor');
    if (notchEdge < frontEdge - 0.01) {
      const sideLen = frontEdge - notchEdge;
      const sideZ = (notchEdge + frontEdge) / 2;
      const pieces = [
        [-stair.floorW / 2 - 0.15, stair.minX + 0.15],
        [stair.maxX - 0.15, stair.floorW / 2 + 0.15],
      ];
      for (const [x0, x1] of pieces) {
        if (x1 - x0 < 0.05) continue;
        addBox(kit, group, floorMaterial, [x1 - x0, UPPER_SLAB_THICKNESS, sideLen],
          [(x0 + x1) / 2, slabY - UPPER_SLAB_THICKNESS / 2, sideZ],
          `${id}-upper-floor-side`, 'base', 'upper-floor');
      }
    }
    // Edge beam and support posts carry the slab over the room below.
    addBox(kit, group, trim, [stair.floorW, 0.24, 0.16],
      [0, slabY - 0.21, frontEdge + 0.02], `${id}-upper-edge-beam`, 'high', 'upper-floor');
    const belowY = k === 0 ? groundY : flights[k - 1].topY;
    for (const px of [-stair.floorW / 2 + 0.45, stair.floorW / 2 - 0.45]) {
      if (px >= stair.minX - 0.2 && px <= stair.maxX + 0.2) continue;
      addBox(kit, group, wood, [0.18, soffitY - belowY, 0.18],
        [px, (belowY + soffitY) / 2, frontEdge - 0.4], `${id}-upper-post`, 'high', 'upper-floor');
    }
    // Guardrail along the slab front edge, with a gap at the stair arrival.
    const guardEndX = -stair.side * stair.floorW / 2;
    const guardLen = Math.abs(guardEndX - stair.openX);
    addBox(kit, group, trim, [guardLen, 0.06, 0.08],
      [(guardEndX + stair.openX) / 2, slabY + 0.92, frontEdge - 0.06], `${id}-upper-guardrail`, 'high', 'upper-floor');
    for (let f = 0.08; f < 0.96; f += 0.14) {
      const gx = stair.openX + (guardEndX - stair.openX) * f;
      addBox(kit, group, wood, [0.05, 0.92, 0.05],
        [gx, slabY + 0.46, frontEdge - 0.06], `${id}-upper-baluster`, 'high', 'upper-floor');
    }
  });
  // Beams under the first slab finish the ground-floor ceiling of the back room.
  const firstSoffitY = flights[0].topY - UPPER_SLAB_THICKNESS;
  for (const bz of [flights[0].slabEdgeZ - 1.0, -stair.floorD * 0.22, -stair.floorD / 2 + 0.9]) {
    if (bz >= flights[0].slabEdgeZ) continue;
    addBox(kit, group, wood, [stair.floorW, 0.16, 0.14],
      [0, firstSoffitY - 0.08, bz], `${id}-upper-beam`, 'high', 'ceiling-beam');
  }
  // A lantern hangs from the first slab soffit over the back room's ground
  // floor; the main lamp serves the entry hall void and the floors above.
  addLanternFixture(kit, group, materials, id, 0, flights[0].slabEdgeZ - 1.7, firstSoffitY, firstSoffitY - 0.55, 1, false);
}

function addPenthouse(kit, group, building, materials, floorMaterial, trim, wood, spec) {
  const id = building.id;
  const stripW = spec.stripMaxX - spec.stripMinX;
  const stripCx = (spec.stripMinX + spec.stripMaxX) / 2;
  // Solid stacked treads climbing from the top floor (or ground floor)
  // through the ceiling hatch to the penthouse floor.
  for (let i = 0; i < spec.steps; i += 1) {
    const topY = spec.lowerY + spec.rise * (i + 1) / spec.steps;
    const z = spec.zBottom - (i + 0.5) * spec.tread;
    addBox(kit, group, wood, [stripW, topY - spec.lowerY + 0.12, spec.tread + 0.04],
      [stripCx, (topY + spec.lowerY) / 2 - 0.02, z], `${id}-penthouse-tread`, 'base', 'stair');
  }
  const railLen = Math.hypot(spec.run, spec.rise) + 0.25;
  addBox(kit, group, trim, [0.07, 0.05, railLen],
    [spec.stripMinX + 0.04, spec.lowerY + spec.rise / 2 + 0.95, spec.zBottom - spec.run / 2],
    `${id}-penthouse-rail`, 'high', 'stair', [Math.atan2(spec.rise, spec.run), 0, 0]);
  for (let i = 0; i < spec.steps; i += 2) {
    const topY = spec.lowerY + spec.rise * (i + 1) / spec.steps;
    const z = spec.zBottom - (i + 0.5) * spec.tread;
    addBox(kit, group, wood, [0.06, 0.95, 0.06],
      [spec.stripMinX + 0.04, topY + 0.475, z], `${id}-penthouse-baluster`, 'high', 'stair');
  }
  // Penthouse floor pieces around the stairwell notch.
  for (const piece of spec.floorPieces) {
    addBox(kit, group, floorMaterial, [piece.maxX - piece.minX, 0.08, piece.maxZ - piece.minZ],
      [(piece.minX + piece.maxX) / 2, spec.floorY - 0.04, (piece.minZ + piece.maxZ) / 2],
      `${id}-penthouse-floor`, 'base', 'interior-floor');
  }
  // Guardrail along the stairwell edge on the penthouse floor.
  const guardLen = spec.inner.maxZ - 0.15 - spec.zTop;
  if (guardLen > 0.25) {
    addBox(kit, group, trim, [0.07, 0.05, guardLen],
      [spec.stripMinX + 0.03, spec.floorY + 0.9, spec.zTop + guardLen / 2],
      `${id}-penthouse-guardrail`, 'high', 'upper-floor');
    for (let f = 0.12; f < 1; f += 0.22) {
      addBox(kit, group, wood, [0.05, 0.9, 0.05],
        [spec.stripMinX + 0.03, spec.floorY + 0.45, spec.zTop + guardLen * f],
        `${id}-penthouse-baluster`, 'high', 'upper-floor');
    }
  }
  addLanternFixture(kit, group, materials, id,
    (spec.inner.minX + spec.stripMinX) / 2 - 0.3, (spec.inner.minZ + spec.zTop) / 2,
    spec.topY - 0.05, spec.topY - 0.55, 1, false);
}

function addLighthouseStair(kit, group, building, floorMaterial, trim, wood, spec) {
  const id = building.id;
  const floorTop = INTERIOR_FLOOR_HEIGHT + 0.08;
  const ceilingBottom = building.height - 0.17;
  // Central column: the spiral treads hang between it and the tower wall,
  // and it continues through the deck as the lantern post.
  kit.cylinder(group, wood, [spec.columnR], Math.max(0.2, ceilingBottom - floorTop), 12,
    [0, (floorTop + ceilingBottom) / 2, 0], `${id}-lighthouse-column`, 'base', 'stair');
  // Keeper's deck under the lantern.
  kit.cylinder(group, floorMaterial, [spec.innerR + 0.12], 0.16, 24,
    [0, spec.deckY - 0.08, 0], `${id}-lighthouse-deck`, 'base', 'upper-floor');
  kit.torus(group, trim, spec.innerR - 0.04, 0.045, [0, spec.deckY - 0.2, 0], `${id}-lighthouse-deck-rim`, 'high', 'upper-floor', [Math.PI / 2, 0, 0]);
  const r0 = spec.columnR - 0.02;
  const r1 = spec.innerR - 0.02;
  const radialLen = r1 - r0;
  const rCenter = (r0 + r1) / 2;
  const arcLen = (Math.PI * 2 * spec.rMid) / spec.stepsPerTurn + 0.05;
  for (let i = 0; i < spec.totalSteps; i += 1) {
    const angle = spec.startAngle + (i + 0.5) * spec.anglePerStep;
    const topY = spec.groundY + (i + 1) * spec.riser;
    addBox(kit, group, wood, [radialLen, 0.09, arcLen],
      [Math.sin(angle) * rCenter, topY - 0.045, Math.cos(angle) * rCenter],
      `${id}-lighthouse-step`, 'base', 'stair', [0, angle - Math.PI / 2, 0]);
  }
}

function addObservatoryDeck(kit, group, building, floorMaterial, trim, wood, spec) {
  const id = building.id;
  const floorTop = INTERIOR_FLOOR_HEIGHT + 0.04;
  const deckTop = spec.deckY - 0.02;
  const deckH = Math.max(0.1, deckTop - floorTop);
  // Tiered plank rows form the rear gallery segment against the back wall.
  for (let z = spec.chordZ + 0.15; z > -spec.innerR; z -= 0.3) {
    const halfW = Math.sqrt(Math.max(0.01, spec.innerR * spec.innerR - z * z)) - 0.03;
    addBox(kit, group, floorMaterial, [halfW * 2, deckH, 0.32],
      [0, floorTop + deckH / 2, z], `${id}-observatory-deck`, 'base', 'upper-floor');
  }
  // Solid flight up the front edge of the deck, right of the pier.
  const stepCx = (spec.stairMinX + spec.stairMaxX) / 2;
  for (let i = 0; i < spec.steps; i += 1) {
    const topY = spec.groundY + (i + 1) * spec.riser;
    const z = spec.stairFrontZ - (i + 0.5) * spec.tread;
    addBox(kit, group, wood, [spec.stairMaxX - spec.stairMinX, Math.max(0.08, topY - floorTop), spec.tread + 0.04],
      [stepCx, (topY + floorTop) / 2 - 0.01, z], `${id}-observatory-step`, 'base', 'stair');
  }
  // Front fascia + railing, split around the stair arrival.
  const chordHalfW = Math.sqrt(Math.max(0.01, spec.innerR * spec.innerR - spec.chordZ * spec.chordZ)) - 0.03;
  const spans = [[-chordHalfW, spec.stairMinX - 0.06], [spec.stairMaxX + 0.06, chordHalfW]];
  for (const [x0, x1] of spans) {
    if (x1 - x0 < 0.1) continue;
    addBox(kit, group, trim, [x1 - x0, 0.18, 0.1],
      [(x0 + x1) / 2, spec.deckY - 0.11, spec.chordZ + 0.04], `${id}-observatory-fascia`, 'high', 'upper-floor');
    addBox(kit, group, trim, [x1 - x0, 0.06, 0.08],
      [(x0 + x1) / 2, spec.deckY + 0.92, spec.chordZ + 0.05], `${id}-observatory-rail`, 'high', 'upper-floor');
    for (let x = x0 + 0.15; x < x1 - 0.05; x += 0.7) {
      addBox(kit, group, wood, [0.055, 0.92, 0.055], [x, spec.deckY + 0.46, spec.chordZ + 0.05], `${id}-observatory-baluster`, 'high', 'upper-floor');
    }
  }
}

function addCourtyardGallery(kit, group, building, materials, floorMaterial, trim, wood, spec) {
  const id = building.id;
  const groundY = spec.groundY;
  const soffitY = spec.galleryY - 0.16;
  const stairCx = (spec.stairMinX + spec.stairMaxX) / 2;
  const stairW = spec.stairMaxX - spec.stairMinX;
  // Solid flight climbing the left court wall toward the rear gallery.
  for (let i = 0; i < spec.steps; i += 1) {
    const topY = groundY + (i + 1) * spec.riser;
    const cz = spec.stairFrontZ - (i + 0.5) * spec.tread;
    addBox(kit, group, wood, [stairW, topY - groundY + 0.1, spec.tread + 0.05],
      [stairCx, (topY + groundY) / 2 - 0.02, cz], `${id}-courtyard-gallery-step`, 'base', 'stair');
  }
  // Handrail along the open side of the flight.
  const railLen = Math.hypot(spec.run, spec.galleryY - groundY) + 0.2;
  addBox(kit, group, trim, [0.06, 0.05, railLen],
    [spec.stairMaxX - 0.04, groundY + (spec.galleryY - groundY) / 2 + 0.92, spec.stairFrontZ - spec.run / 2],
    `${id}-courtyard-gallery-stair-rail`, 'high', 'stair', [Math.atan2(spec.galleryY - groundY, spec.run), 0, 0]);
  for (let i = 0; i < spec.steps; i += 2) {
    const topY = groundY + (i + 1) * spec.riser;
    const cz = spec.stairFrontZ - (i + 0.5) * spec.tread;
    addBox(kit, group, wood, [0.055, 0.92, 0.055],
      [spec.stairMaxX - 0.04, topY + 0.46, cz], `${id}-courtyard-gallery-stair-baluster`, 'high', 'stair');
  }
  // Rear gallery deck spanning the court width.
  const deckCx = 0;
  addBox(kit, group, floorMaterial, [spec.ow + 0.16, 0.16, spec.stripMaxZ - spec.stripMinZ + 0.06],
    [deckCx, spec.galleryY - 0.08, (spec.stripMinZ + spec.stripMaxZ) / 2], `${id}-courtyard-gallery-deck`, 'base', 'upper-floor');
  addBox(kit, group, trim, [spec.ow + 0.1, 0.2, 0.12],
    [deckCx, spec.galleryY - 0.22, spec.stripMaxZ - 0.02], `${id}-courtyard-gallery-beam`, 'high', 'upper-floor');
  // Posts carry the deck front edge east of the stair arrival.
  for (let x = spec.stairMaxX + 0.35; x < spec.ow / 2 - 0.05; x += 1.05) {
    addBox(kit, group, wood, [0.12, soffitY - groundY, 0.12],
      [x, (groundY + soffitY) / 2, spec.stripMaxZ - 0.12], `${id}-courtyard-gallery-post`, 'high', 'upper-floor');
  }
  // Railing along the front edge from the stair arrival to the east wall.
  const railZ = spec.stripMaxZ - 0.05;
  const railStartX = spec.stairMaxX + 0.08;
  const railEndX = spec.ow / 2 - 0.05;
  if (railEndX > railStartX) {
    addBox(kit, group, trim, [railEndX - railStartX, 0.06, 0.08],
      [(railStartX + railEndX) / 2, spec.galleryY + 0.92, railZ], `${id}-courtyard-gallery-rail`, 'high', 'upper-floor');
    for (let x = railStartX + 0.12; x < railEndX - 0.05; x += 0.55) {
      addBox(kit, group, wood, [0.05, 0.9, 0.05], [x, spec.galleryY + 0.45, railZ], `${id}-courtyard-gallery-baluster`, 'high', 'upper-floor');
    }
  }
  addLanternFixture(kit, group, materials, id, spec.ow * 0.22, spec.stripCenterZ, soffitY, soffitY - 0.5, 1, false);
}

/** Add the visible doorway, floor, ceiling, furnishings, and warm lamp. */
export function addBuildingInterior(kit, group, building, materials, options = {}) {
  const door = getDoorSpec(building);
  const thickness = Math.min(INTERIOR_WALL_THICKNESS, building.width * 0.12, building.depth * 0.12);
  const trim = materials.trim || materials.plinth || materials.foundation || materials.door;
  const wood = materials.trunk || materials.door;
  const fabric = materials.fabric || materials.shutter || wood;
  const id = building.id;

  // One arched stone surround frames the opening on the facade: the authored
  // door-arch GLB when available, else a single extruded ring from the kit,
  // else the original jambs + lintel. Round (lighthouse) doors keep the loose
  // trim because a flat ring would float on the curved wall. The opening
  // itself, the open panel below, and all collision rectangles are unchanged.
  const surroundWidth = door.width + 0.30;
  const surroundHeight = door.height + 0.15;
  let surroundPlaced = false;
  if (!door.radius) {
    surroundPlaced = Boolean(kit.asset?.(group, 'door-arch', {
      position: [door.x, INTERIOR_FLOOR_HEIGHT, door.z + thickness / 2 + 0.06],
      rotation: [0, 0, 0],
      size: [surroundWidth, surroundHeight, 0.184],
      name: `${id}-door-arch-asset`,
      detail: 'base',
      part: 'door-trim',
    })) || Boolean(kit.archedSurround?.(
      group, trim, surroundWidth, surroundHeight,
      [door.x, INTERIOR_FLOOR_HEIGHT, door.z + thickness / 2 - 0.03],
      `${id}-door-arch`, 'high', 'door-trim',
    ));
  }
  if (!surroundPlaced) {
    for (const side of [-1, 1]) {
      addBox(kit, group, trim, [0.10, door.height, 0.16], [door.x + side * (door.width / 2 + 0.05), INTERIOR_FLOOR_HEIGHT + door.height / 2, door.z], `${id}-door-jamb`, 'high', 'door-trim');
    }
    addBox(kit, group, trim, [door.width + 0.20, 0.12, 0.18], [door.x, INTERIOR_FLOOR_HEIGHT + door.height + 0.06, door.z], `${id}-door-lintel`, 'high', 'door-trim');
  }
  const doorAngle = Math.PI * 0.46;
  const panelWidth = door.width * 0.92;
  const panelHeight = Math.max(0.35, door.height - 0.12);
  const hingeX = door.x - door.width / 2 + 0.03;
  const hingeZ = door.z - 0.03;
  // Interactive door: the panel hangs on a pivot at the hinge (local +x is
  // the closed direction) so it can swing shut/open. The pivot is a Group
  // child of the building group, which the settlement bake step skips, so
  // the panel stays dynamic. Embedded doors default open (resting swung
  // inside, as before); the GTA room side shares the facade record and
  // therefore defaults closed.
  const doorPivot = new THREE.Group();
  doorPivot.name = `${id}-door-pivot`;
  doorPivot.position.set(hingeX, INTERIOR_FLOOR_HEIGHT + 0.04, hingeZ);
  group.add(doorPivot);
  const doorAssetPlaced = kit.asset?.(doorPivot, 'door', {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [panelWidth, panelHeight / 2, 1],
    name: `${id}-${building.variant === 'boathouse' ? 'boat-door' : 'door-open'}-asset`,
    detail: 'base',
    part: 'door',
  });
  if (!doorAssetPlaced) {
    addBox(
      kit, doorPivot, materials.door || wood,
      [panelWidth, panelHeight, 0.07],
      [panelWidth / 2, panelHeight / 2, 0],
      `${id}-${building.variant === 'boathouse' ? 'boat-door' : 'door-open'}`, 'base', 'door',
    );
    for (const offset of [-0.28, 0, 0.28]) {
      addBox(
        kit, doorPivot, wood,
        [0.025, panelHeight * 0.88, 0.025],
        [panelWidth / 2 + panelWidth * offset, panelHeight / 2, 0.045],
        `${id}-door-plank`, 'high', 'door',
      );
    }
    addBox(kit, doorPivot, materials.metal || materials.light || trim, [0.05, 0.05, 0.09], [panelWidth * 0.78, 0.96, 0.08], `${id}-door-handle`, 'high', 'door-trim');
  }
  doorPivot.traverse((object) => {
    if (object.isMesh) {
      object.receiveShadow = true;
      object.castShadow = false;
    }
  });
  const isGtaDoorSide = Boolean(building.facadeId || building.gtaInterior);
  registerDoorPivot(doorKeyFor(building), doorPivot, doorAngle, !isGtaDoorSide);
  // Rear service door panel (walk-in buildings): hinges on the back wall
  // and registers independently (#service), resting swung into the rear
  // room. The mirror swing sign sends the panel toward +z (room side).
  const serviceDoor = getServiceDoorSpec(building);
  const serviceKey = serviceDoor ? serviceDoorKeyFor(building) : null;
  if (serviceDoor && serviceKey) {
    const servicePanelW = serviceDoor.width * 0.94;
    const servicePanelH = Math.max(0.4, serviceDoor.height - 0.06);
    const servicePivot = new THREE.Group();
    servicePivot.name = `${id}-service-door-pivot`;
    servicePivot.position.set(
      serviceDoor.x - serviceDoor.width / 2 + 0.04,
      INTERIOR_FLOOR_HEIGHT + 0.03,
      serviceDoor.z,
    );
    group.add(servicePivot);
    const servicePlaced = kit.asset?.(servicePivot, 'door', {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [servicePanelW, servicePanelH / 2, 1],
      name: `${id}-service-door-asset`,
      detail: 'base',
      part: 'door',
    });
    if (!servicePlaced) {
      addBox(kit, servicePivot, materials.door || wood, [servicePanelW, servicePanelH, 0.06],
        [servicePanelW / 2, servicePanelH / 2, 0], `${id}-service-door`, 'base', 'door');
      addBox(kit, servicePivot, materials.metal || trim, [0.05, 0.05, 0.09],
        [servicePanelW * 0.78, Math.min(1.0, servicePanelH * 0.52), 0.07], `${id}-service-door-handle`, 'high', 'door-trim');
    }
    servicePivot.traverse((object) => {
      if (object.isMesh) {
        object.receiveShadow = true;
        object.castShadow = false;
      }
    });
    registerDoorPivot(serviceKey, servicePivot, -Math.PI * 0.46, true);
  }
  if (options.entranceSteps !== false && building.variant !== 'lighthouse' && building.variant !== 'boathouse') {
    for (let step = 0; step < 3; step += 1) {
      const stepHeight = 0.08 * (step + 1);
      addBox(
        kit, group, trim,
        [door.width + 0.28, stepHeight, 0.24],
        [door.x, stepHeight / 2, door.z + 0.72 - step * 0.22],
        `${id}-entrance-step`, 'base', 'entrance-step',
      );
    }
  }

  const courtyard = (building.type === 'courtyard' || building.type === 'manor');
  const lighthouse = building.variant === 'lighthouse';
  const floorMaterial = materials.interiorFloor || wood;
  const ceilingMaterial = materials.ceiling || materials.plinth || trim;
  if (lighthouse) {
    kit.cylinder(group, floorMaterial, [Math.max(0.15, door.radius - thickness)], 0.08, 20, [0, INTERIOR_FLOOR_HEIGHT + 0.04, 0], `${id}-interior-floor`, 'base', 'interior-floor');
    kit.cylinder(group, ceilingMaterial, [Math.max(0.15, door.radius - thickness)], 0.10, 20, [0, building.height - 0.12, 0], `${id}-interior-ceiling`, 'base', 'interior-ceiling');
    const lighthouseStair = getLighthouseStairSpec(building);
    if (lighthouseStair) addLighthouseStair(kit, group, building, floorMaterial, trim, wood, lighthouseStair);
  } else {
    const floorW = Math.max(0.2, building.width - thickness * 2);
    const floorD = Math.max(0.2, building.depth - thickness * 2);
    addBox(kit, group, floorMaterial, [floorW, 0.08, floorD], [0, INTERIOR_FLOOR_HEIGHT + 0.04, 0], `${id}-interior-floor`, 'base', 'interior-floor');
    const stairSpec = getInteriorStairSpec(building);
    if (stairSpec) addInteriorStair(kit, group, building, materials, floorMaterial, trim, wood, stairSpec);
    const penthouseSpec = getPenthouseSpec(building);
    if (penthouseSpec) addPenthouse(kit, group, building, materials, floorMaterial, trim, wood, penthouseSpec);
    // Pseudo-room balcony slab + rails (the facade kit draws the street
    // version; embedded buildings reuse that same slab).
    const balconySpec = building.facadeId ? getBalconySpec(building) : null;
    if (balconySpec) {
      const slabZ = building.depth / 2 + balconySpec.depth / 2;
      kit.box(group, trim, [balconySpec.width, 0.12, balconySpec.depth + 0.15],
        [balconySpec.x, balconySpec.y - 0.06, slabZ], `${id}-balcony-slab`, 'base');
      for (const px of [-balconySpec.width / 2, 0, balconySpec.width / 2]) {
        kit.box(group, wood, [0.06, 0.95, 0.06],
          [balconySpec.x + px, balconySpec.y + 0.48, slabZ + balconySpec.depth / 2 - 0.04], `${id}-balcony-post`, 'base');
      }
      kit.box(group, wood, [balconySpec.width, 0.07, 0.07],
        [balconySpec.x, balconySpec.y + 0.95, slabZ + balconySpec.depth / 2 - 0.04], `${id}-balcony-rail`, 'base');
    }
    const observatoryDeck = getObservatoryDeckSpec(building);
    if (observatoryDeck) addObservatoryDeck(kit, group, building, floorMaterial, trim, wood, observatoryDeck);
    const courtyardGallery = getCourtyardGallerySpec(building);
    if (courtyardGallery) addCourtyardGallery(kit, group, building, materials, floorMaterial, trim, wood, courtyardGallery);
    // Plank joints come from the wood texture; loose groove boxes only
    // multiplied interior meshes without changing the readable floor.
    if (!courtyard) {
      const ceilingY = getInteriorCeilingHeight(building);
      // Span the full footprint so the slab edges embed in the walls: an
      // inset ceiling leaves a perimeter ring gap into the roof void.
      // With a penthouse, the stairwell hatch is cut out of the plane.
      if (penthouseSpec) {
        for (const piece of penthouseSpec.ceilingPieces) {
          addBox(kit, group, ceilingMaterial, [piece.w, 0.10, piece.d], [piece.x, ceilingY, piece.z], `${id}-interior-ceiling`, 'base', 'interior-ceiling');
        }
      } else {
        addBox(kit, group, ceilingMaterial, [building.width, 0.10, building.depth], [0, ceilingY, 0], `${id}-interior-ceiling`, 'base', 'interior-ceiling');
      }
      const beamStyle = BEAM_STYLE[building.variant] || 'light';
      if (beamStyle === 'vault') {
        const rise = 0.38;
        const ribCount = Math.max(2, Math.min(5, Math.round(floorD / 2.4)));
        const halfW = floorW / 2;
        const slopeLen = Math.hypot(halfW, rise) + 0.12;
        const ang = Math.atan2(rise, halfW);
        for (let rib = 0; rib < ribCount; rib += 1) {
          const z = ribCount === 1 ? 0 : (rib - (ribCount - 1) / 2) * (floorD * 0.8 / (ribCount - 1));
          if (penthouseSpec && z > penthouseSpec.hatch.minZ && z < penthouseSpec.hatch.maxZ) continue;
          addBox(kit, group, trim, [slopeLen, 0.13, 0.16], [-halfW / 2, ceilingY - 0.05 + rise / 2, z], `${id}-ceiling-rib`, 'high', 'ceiling-beam', [0, 0, ang]);
          addBox(kit, group, trim, [slopeLen, 0.13, 0.16], [halfW / 2, ceilingY - 0.05 + rise / 2, z], `${id}-ceiling-rib`, 'high', 'ceiling-beam', [0, 0, -ang]);
        }
        addBox(kit, group, trim, [0.15, 0.13, floorD], [0, ceilingY - 0.05 + rise - 0.05, 0], `${id}-ceiling-ridge`, 'high', 'ceiling-beam');
      } else {
        const heavy = beamStyle === 'heavy';
        const steel = beamStyle === 'steel';
        const thick = heavy ? 0.17 : steel ? 0.13 : 0.10;
        const beamDepth = steel ? 0.12 : thick;
        const beamMat = steel ? (materials.metal || wood) : (heavy ? (materials.door || wood) : wood);
        const beamCount = heavy
          ? Math.max(2, Math.min(6, Math.round(floorD / 1.9)))
          : steel
            ? Math.max(2, Math.min(5, Math.round(floorD / 2.3)))
            : (floorW >= 4 ? 3 : 2);
        for (let beam = 0; beam < beamCount; beam += 1) {
          const z = beamCount === 1 ? 0 : (beam - (beamCount - 1) / 2) * (floorD * 0.84 / (beamCount - 1));
          const beamY = ceilingY - 0.05 - thick / 2;
          if (penthouseSpec && z > penthouseSpec.hatch.minZ && z < penthouseSpec.hatch.maxZ) {
            // Split around the penthouse stairwell hatch.
            const h = penthouseSpec.hatch;
            for (const [sx0, sx1] of [[-floorW / 2, h.minX], [h.maxX, floorW / 2]]) {
              if (sx1 - sx0 < 0.05) continue;
              addBox(kit, group, beamMat, [sx1 - sx0, thick, beamDepth], [(sx0 + sx1) / 2, beamY, z], `${id}-ceiling-beam`, 'high', 'ceiling-beam');
            }
          } else {
            addBox(kit, group, beamMat, [floorW, thick, beamDepth], [0, beamY, z], `${id}-ceiling-beam`, 'high', 'ceiling-beam');
          }
        }
        if (!steel && floorW >= 4) {
          const crossY = ceilingY - 0.05 - thick - thick / 2 + 0.03;
          const hatch = penthouseSpec?.hatch;
          if (hatch && hatch.minX < thick / 2 && hatch.maxX > -thick / 2) {
            for (const [sz0, sz1] of [[-floorD / 2, hatch.minZ], [hatch.maxZ, floorD / 2]]) {
              if (sz1 - sz0 < 0.05) continue;
              addBox(kit, group, beamMat, [thick, thick, sz1 - sz0], [0, crossY, (sz0 + sz1) / 2], `${id}-ceiling-cross-beam`, 'high', 'ceiling-beam');
            }
          } else {
            addBox(kit, group, beamMat, [thick, thick, floorD], [0, crossY, 0], `${id}-ceiling-cross-beam`, 'high', 'ceiling-beam');
          }
        }
      }
    }
  }

  const annex = getAnnexSpec(building);
  if (annex && !courtyard && !lighthouse) {
    const annexW = Math.max(0.2, annex.inner.maxX - annex.inner.minX);
    const annexD = Math.max(0.2, annex.inner.maxZ - annex.inner.minZ);
    const annexCX = (annex.inner.minX + annex.inner.maxX) / 2;
    const annexCZ = (annex.inner.minZ + annex.inner.maxZ) / 2;
    addBox(kit, group, floorMaterial, [annexW, 0.08, annexD],
      [annexCX, INTERIOR_FLOOR_HEIGHT + 0.04, annexCZ], `${id}-annex-floor`, 'base', 'interior-floor');
    addBox(kit, group, ceilingMaterial, [annex.w, 0.08, annex.d],
      [annex.cx, annex.h - 0.06, annex.cz], `${id}-annex-ceiling`, 'base', 'interior-ceiling');
    const lampTop = annex.h - 0.12;
    const lampY = Math.max(INTERIOR_FLOOR_HEIGHT + 1.05, annex.h - 0.55);
    kit.cylinder(group, wood, [0.018], Math.max(0.08, lampTop - lampY), 8,
      [annexCX, (lampTop + lampY) / 2, annexCZ], `${id}-annex-lamp-cord`, 'high', 'lamp-fixture');
    kit.cylinder(group, (building.variant === 'factory' || building.variant === 'workshop') ? (materials.metal || trim) : trim, [0.20, 0.12], 0.16, 12,
      [annexCX, lampY + 0.12, annexCZ], `${id}-annex-lamp-shade`, 'high', 'lamp-fixture');
    kit.sphere(group, materials.light || trim, 0.10, [annexCX, lampY, annexCZ], `${id}-annex-lamp`, 'high', 'lamp', [1, 1, 1]);
  }

  const baySpec = getBaySpec(building);
  if (baySpec && !courtyard && !lighthouse) {
    const bayFloorD = Math.max(0.2, baySpec.inner.maxZ - baySpec.inner.minZ + 0.3);
    addBox(kit, group, floorMaterial, [baySpec.bayW - baySpec.thickness * 2, 0.08, bayFloorD],
      [baySpec.cx, INTERIOR_FLOOR_HEIGHT + 0.04, (baySpec.inner.minZ - 0.3 + baySpec.inner.maxZ) / 2],
      `${id}-bay-floor`, 'base', 'interior-floor');
  }

  const partition = getPartitionSpec(building);
  const partitionStyle = PARTITION_STYLE[building.variant] || 'plaster';
  const partitionWallMat = partitionStyle === 'timber'
    ? getInteriorWallMaterial(wood)
    : partitionStyle === 'stone' || partitionStyle === 'bath'
      ? getInteriorWallMaterial(materials.stone || materials.plinth || ceilingMaterial)
      : partitionStyle === 'metal'
        ? (materials.metal || wood)
        : getInteriorWallMaterial(materials.interiorWall || materials.wall || ceilingMaterial);
  const partitionRects = getPartitionRects(building);
  for (const part of partitionRects) {
    addBox(
      kit,
      group,
      partitionWallMat,
      [part.w, part.maxY - part.minY, part.d],
      [part.x, (part.minY + part.maxY) / 2, part.z],
      `${id}-interior-partition`,
      part.kind === 'lintel' ? 'high' : 'base',
      'interior-partition',
    );
  }
  if (partition && !courtyard && !lighthouse) {
    addPartitionDecor(kit, group, building, materials, partition, partitionRects, partitionStyle, id);
  }
  // Rear room divider (second room split behind the main partition): same
  // wall language as the partition, with jamb trim around its doorway.
  const divider = getRoomDividerSpec(building);
  if (divider && !courtyard && !lighthouse) {
    for (const part of getRoomDividerRects(building)) {
      addBox(kit, group, partitionWallMat, [part.w, part.maxY - part.minY, part.d],
        [part.x, (part.minY + part.maxY) / 2, part.z], `${id}-room-divider`, 'base', 'interior-partition');
    }
    const openingH = divider.openingTop - divider.minY;
    for (const side of [-1, 1]) {
      for (const face of [-1, 1]) {
        addBox(kit, group, trim,
          [0.05, openingH + 0.06, 0.1],
          [divider.x + face * (divider.thickness / 2 + 0.025), divider.minY + openingH / 2, divider.openingZ + side * (divider.openingWidth / 2 + 0.05)],
          `${id}-room-divider-jamb`, 'high', 'interior-partition');
      }
    }
    addBox(kit, group, trim, [0.06, 0.16, divider.openingWidth + 0.34],
      [divider.x + (divider.thickness / 2 + 0.03), divider.openingTop + 0.04, divider.openingZ],
      `${id}-room-divider-lintel`, 'high', 'interior-partition');
  }

  // Baseboards, wall art and a warm lamp make the room readable without
  // allocating a real-time shadow-casting light for every building.
  const floorW = Math.max(0.2, building.width - thickness * 2);
  const floorD = Math.max(0.2, building.depth - thickness * 2);
  if (!lighthouse) {
    addBox(kit, group, wood, [floorW, 0.12, 0.05], [0, INTERIOR_FLOOR_HEIGHT + 0.16, -floorD / 2 + 0.03], `${id}-baseboard`, 'high', 'baseboard');
    for (const side of [-1, 1]) {
      addBox(kit, group, wood, [0.05, 0.12, floorD], [side * (floorW / 2 - 0.03), INTERIOR_FLOOR_HEIGHT + 0.16, 0], `${id}-baseboard`, 'high', 'baseboard');
    }
    {
      for (const side of [-1, 1]) {
        // Side walls avoid the real window openings on the back facade. The
        // previous back-wall placement put paintings directly inside windows.
        const artX = side * (floorW / 2 - 0.06);
        const artZ = floorD * 0.25;
        const artY = INTERIOR_FLOOR_HEIGHT + 1.48;
        const artW = Math.min(0.68, floorD * 0.16);
        addBox(kit, group, trim, [0.07, 0.56, artW + 0.08], [artX, artY, artZ], `${id}-wall-art-frame`, 'high', 'wall-art');
        addBox(kit, group, fabric || materials.roof || wood, [0.035, 0.46, artW], [artX - side * 0.045, artY, artZ], `${id}-wall-art`, 'high', 'wall-art');
        addBox(kit, group, materials.light || trim, [0.018, 0.12, artW * 0.42], [artX - side * 0.068, artY + 0.06, artZ], `${id}-wall-art-motif`, 'high', 'wall-art');
      }
    }
  }
  const ceilingY = lighthouse ? building.height - 0.12 : getInteriorCeilingHeight(building);
  if (lighthouse) {
    const lampY = building.height - 0.35;
    const cordHeight = Math.max(0.10, ceilingY - lampY);
    kit.cylinder(group, wood, [0.018], cordHeight, 8, [0, lampY + cordHeight / 2, 0], `${id}-lamp-cord`, 'high', 'lamp-fixture');
    kit.cylinder(group, trim, [0.20, 0.12], 0.16, 12, [0, lampY + 0.12, 0], `${id}-lamp-shade`, 'high', 'lamp-fixture');
    kit.sphere(group, materials.light || trim, 0.10, [0, lampY, 0], `${id}-interior-lamp`, 'high', 'lamp', [1, 1, 1]);
  } else {
    const lampStyle = LAMP_STYLE[building.variant] || 'lantern';
    const bulbY = Math.max(1.95, Math.min(2.5, ceilingY - 0.72));
    if (lampStyle === 'pendant') {
      const lampH = 1.05;
      const placed = kit.asset?.(group, 'industrial-lamp', {
        position: [0, ceilingY - 0.04 - lampH, 0],
        size: [0.43, lampH, 0.43],
        name: `${id}-industrial-lamp-asset`,
        detail: 'high',
        part: 'lamp-fixture',
      });
      if (placed) {
        kit.sphere(group, materials.light || trim, 0.055, [0, ceilingY - 0.04 - lampH + 0.10, 0], `${id}-interior-lamp`, 'high', 'lamp', [1, 1, 1]);
      } else {
        addPendantFixture(kit, group, materials, id, ceilingY, bulbY - 0.05);
      }
    } else if (lampStyle === 'chandelier') {
      const lampH = 1.15;
      const placed = kit.asset?.(group, 'chandelier', {
        position: [0, ceilingY - 0.04 - lampH, 0],
        size: [0.76, lampH, 0.75],
        name: `${id}-chandelier-asset`,
        detail: 'high',
        part: 'lamp-fixture',
      });
      if (placed) {
        kit.cylinder(group, wood, [0.016], 0.10, 8, [0, ceilingY - 0.02, 0], `${id}-chandelier-cord`, 'high', 'lamp-fixture');
        kit.sphere(group, materials.light || trim, 0.07, [0, ceilingY - 0.04 - lampH * 0.55, 0], `${id}-interior-lamp`, 'high', 'lamp', [1, 1, 1]);
      } else {
        addChandelierFixture(kit, group, materials, id, ceilingY, bulbY - 0.18);
      }
    } else if (lampStyle === 'bath-lantern') {
      addLanternFixture(kit, group, materials, id, 0, 0, ceilingY, bulbY, 1.45, true);
    } else if (lampStyle === 'lantern-row') {
      addLanternFixture(kit, group, materials, id, 0, 0, ceilingY, bulbY, 1, true);
      if (floorW > 5.5) {
        for (const side of [-1, 1]) {
          addLanternFixture(kit, group, materials, id, side * 1.9, 0, ceilingY, bulbY, 0.72, false);
        }
      }
    } else {
      addLanternFixture(kit, group, materials, id, 0, 0, ceilingY, bulbY, 1, true);
    }
  }
  if (!lighthouse && floorW > 2.4) {
    for (const side of [-1, 1]) {
      const sconceX = side * (floorW / 2 - 0.09);
      const sconceZ = -floorD * 0.25;
      addBox(kit, group, trim, [0.10, 0.22, 0.10], [sconceX, 1.72, sconceZ], `${id}-sconce-bracket`, 'high', 'sconce');
      if (['castle', 'tower', 'watchtower', 'tavern'].includes(building.variant || '')) {
        kit.sphere(group, getEmberMaterial(), 0.055, [sconceX - side * 0.08, 1.84, sconceZ], `${id}-sconce`, 'high', 'sconce', [1, 1.5, 1]);
      } else {
        kit.sphere(group, materials.light || trim, 0.075, [sconceX - side * 0.08, 1.82, sconceZ], `${id}-sconce`, 'high', 'sconce', [1, 1, 1]);
      }
    }
  }

  getFurnitureSpecs(building).forEach((spec, index) => {
    if (!spec.playerOwned) addFurniture(kit, group, building, spec, materials, index);
  });
  // Player-owned pieces live in a dynamic subgroup (bake skips Group
  // children) so placing/picking up rebuilds only this layer.
  const playerLayer = new THREE.Group();
  playerLayer.name = `${building.id}-player-furniture`;
  playerLayer.userData.playerFurnitureLayer = true;
  group.add(playerLayer);
  registerPlayerFurnitureLayer(doorKeyFor(building), playerLayer, building, kit, materials);
  // Exterior door frames and steps stay visible from the street. Only the
  // room and furniture detail is eligible for distance LOD; the structural
  // shell and its collision rectangles never depend on this visual flag.
  const interiorParts = new Set([
    'interior-floor', 'interior-ceiling', 'interior-partition', 'ceiling-beam',
    'floor-detail', 'baseboard', 'lamp', 'lamp-fixture', 'wall-art', 'sconce',
    'bed', 'table', 'shelf', 'bench', 'rug', 'pool', 'cabinet', 'goods',
    'tool-rack', 'weapon-rack', 'star-chart', 'towel', 'oars',
    'water', 'boat', 'rope', 'counter', 'workbench', 'crate', 'planter',
    'tavern-barrel', 'tavern-barrel-rim', 'granary-bin', 'granary-bin-lid',
    'factory-loading-dock', 'fireplace', 'machine', 'drill-press', 'spinning-wheel',
  ]);
  for (const child of group.children) {
    if (!child.isMesh) continue;
    if (child.name.includes('-furniture-') || interiorParts.has(child.userData.kitPart)) {
      child.userData.interior = true;
    }
  }
  group.userData.interior = true;
  group.userData.interiorDoor = { x: door.x, z: door.z, width: door.width, height: door.height };
  return group;
}
