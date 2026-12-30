/**
 * Civilization building shells: real GLB models that replace the
 * procedural massing where a high-detail, freely licensed model
 * exists. Three shell sets ship today:
 *
 * - sacred dome slots use the photographic BabylonJS Romanesque
 *   Church (CC0 — stereoscopic geometry, Met public-domain stained
 *   glass, Poly Haven PBR; exterior-closed with added masonry).
 * - tech slots use buildings assembled from the Poly Haven
 *   modular_urban_apartments_facade kit (CC0): facade bays of
 *   window/door pieces with cornices, crown bands and parapet
 *   roofs, reassembled into complete four-sided buildings.
 * - every other slot (sacred non-dome, all demon/magic/xianxia)
 *   uses shells generated in-repo from the game's CC0 building
 *   textures: segmented walls with real window/door openings,
 *   recessed glass, eaves and chimneys, pagoda/onion/spire crowns
 *   per civilization. They replaced the low-poly KayKit packs
 *   (removed for reading far below the photo-textured facades)
 *   and complete coverage that no external CC0/CC-BY set offered.
 *
 * Selection is by structural type first (the tier cycles already gate
 * which types a settlement may raise), with authored-variant overrides
 * for the obvious civic roles (workshop → garage, factory → depot…).
 * Annex/bay massing resolves to junction variants whose carved doorway
 * meets the per-civilization GLB appendage volume the kit stretches onto
 * the shared interior spec over the type shell (penthouse likewise);
 * turret/arcade dressing is not built over shells at all.
 * The returned list is a fallback chain: variant override first, then
 * the type slot, so lazy parts degrade gracefully to the type shell.
 */

const TECH_TYPES = Object.freeze({
  flat: 'building-a',
  courtyard: 'building-d',
  hall: 'building-d',
  tower: 'building-e',
  spire: 'building-h',
  terrace: 'building-a',
  manor: 'building-f',
  dome: 'building-a',
});

const TECH_VARIANT_MODELS = Object.freeze({
  shop: 'building-a',
  workshop: 'garage',
  factory: 'cargodepot',
  castle: 'building-h',
});

const STRUCTURAL_TYPE_IDS = Object.freeze([
  'flat', 'courtyard', 'hall', 'tower', 'dome', 'terrace', 'spire', 'manor',
]);
// Generated shells are named after their slot: shell-<civ>-<type>.glb.
const GENERATED_TYPE_MODELS = Object.freeze(
  Object.fromEntries(STRUCTURAL_TYPE_IDS.map((type) => [type, type])),
);

// Lighthouse/observatory silhouettes are the architecture itself; every
// civilization ships a generated shell for both (variant-first resolution).
const LANDMARK_VARIANT_MODELS = Object.freeze({
  lighthouse: 'lighthouse',
  observatory: 'observatory',
  // One giant monument per civilization capital (reserved by the
  // settlement layout on the central plaza ring).
  'capital-landmark': 'capital-landmark',
});

// Annex/bay massing meets the main wall at a junction doorway. The generated
// civilizations ship junction variants of the massing-bearing types (main
// block with the junction door/window carved at the canonical spec spot);
// the annex/bay/penthouse volumes themselves are GLB appendage models
// (`appendage-<civ>-*`) fitted by the kit to the shared interior spec over
// whichever shell is placed. Tech ships junction
// variants of its building-a/d assemblies; sacred dome junction slots use
// the generated stone dome block (the church cannot take junction openings
// and remains the plain-slot shell and fallback).
const JUNCTION_MASSING_KINDS = new Set(['side-annex', 'rear-annex', 'bay-front']);

function junctionModels(types) {
  const models = {};
  for (const type of types) {
    models[`${type}:side-annex:1`] = `${type}-side-annex-r`;
    models[`${type}:side-annex:-1`] = `${type}-side-annex-l`;
    models[`${type}:rear-annex:1`] = `${type}-rear-annex-r`;
    models[`${type}:rear-annex:-1`] = `${type}-rear-annex-l`;
    models[`${type}:bay-front:1`] = `${type}-bay-front-r`;
    models[`${type}:bay-front:-1`] = `${type}-bay-front-l`;
  }
  return Object.freeze(models);
}

function techJunctions(assembly, types) {
  const models = {};
  for (const type of types) {
    models[`${type}:side-annex:1`] = `${assembly}-side-annex-r`;
    models[`${type}:side-annex:-1`] = `${assembly}-side-annex-l`;
    models[`${type}:rear-annex:0`] = `${assembly}-rear-annex`;
    models[`${type}:rear-annex:1`] = `${assembly}-rear-annex`;
    models[`${type}:rear-annex:-1`] = `${assembly}-rear-annex`;
    models[`${type}:bay-front:1`] = `${assembly}-bay-front-r`;
    models[`${type}:bay-front:-1`] = `${assembly}-bay-front-l`;
  }
  return models;
}

const TECH_JUNCTION_MODELS = Object.freeze({
  ...techJunctions('building-a', ['flat', 'terrace', 'dome']),
  ...techJunctions('building-d', ['hall']),
});

const GENERATED_JUNCTION_MODELS = junctionModels(['flat', 'hall', 'dome', 'terrace']);
const SACRED_JUNCTION_MODELS = junctionModels(['flat', 'hall', 'terrace', 'dome']);

const CIVILIZATION_SHELLS = Object.freeze({
  sacred: Object.freeze({
    types: Object.freeze({ ...GENERATED_TYPE_MODELS, dome: 'romanesque-church' }),
    variants: LANDMARK_VARIANT_MODELS,
    junctions: SACRED_JUNCTION_MODELS,
  }),
  demon: Object.freeze({
    types: GENERATED_TYPE_MODELS, variants: LANDMARK_VARIANT_MODELS, junctions: GENERATED_JUNCTION_MODELS,
  }),
  magic: Object.freeze({
    types: GENERATED_TYPE_MODELS, variants: LANDMARK_VARIANT_MODELS, junctions: GENERATED_JUNCTION_MODELS,
  }),
  xianxia: Object.freeze({
    types: GENERATED_TYPE_MODELS, variants: LANDMARK_VARIANT_MODELS, junctions: GENERATED_JUNCTION_MODELS,
  }),
  tech: Object.freeze({
    types: TECH_TYPES,
    variants: Object.freeze({ ...TECH_VARIANT_MODELS, ...LANDMARK_VARIANT_MODELS }),
    junctions: TECH_JUNCTION_MODELS,
  }),
});

/**
 * Junction key for annex/bay massing (`<type>:<kind>:<side>`), or null for
 * massing kinds the kit builds over any shell (penthouse, turret, arcade)
 * and for unmassed buildings. Rear-annex is side-specific for generated
 * civilizations (the spec door position depends on massing.side, so the
 * junction variants ship -r/-l carvings); tech assemblies stay `:0`.
 */
function junctionKey(building) {
  const kind = building.massing?.kind || building.massingKind || null;
  if (!kind || !JUNCTION_MASSING_KINDS.has(kind)) return null;
  const side = building.massing?.side || 1;
  return `${building.type}:${kind}:${side}`;
}

function isShellExcluded(building) {
  if (!building) return true;
  // Annex/bay buildings are shelled only where a junction variant exists
  // for this civilization/type (every civilization/type now has one).
  const key = junctionKey(building);
  if (key) {
    const profile = CIVILIZATION_SHELLS[building.civilization];
    if (!profile?.junctions?.[key]) return true;
  }
  return false;
}

/**
 * Ordered GLB part ids to try for a building (variant override first,
 * then the structural-type slot). Empty when the civilization has no
 * shell set or this building is excluded.
 */
export function shellPartsFor(building) {
  if (!building) return [];
  const profile = CIVILIZATION_SHELLS[building.civilization];
  if (!profile) return [];
  const civ = building.civilization;
  const parts = [];
  const variantModel = building.variant ? profile.variants[building.variant] : null;
  if (variantModel) parts.push(`shell-${civ}-${variantModel}`);
  const key = junctionKey(building);
  if (key) {
    const junctionModel = profile.junctions?.[key];
    // No junction variant for this civilization/type: the annex/bay volume
    // cannot meet the shell wall, so the building stays procedural (a
    // variant override above still wins when one exists).
    if (!junctionModel) return parts;
    const junctionPart = `shell-${civ}-${junctionModel}`;
    if (!parts.includes(junctionPart)) parts.push(junctionPart);
  }
  const typeModel = profile.types[building.type];
  if (typeModel) {
    const typePart = `shell-${civ}-${typeModel}`;
    if (!parts.includes(typePart)) parts.push(typePart);
  }
  return parts;
}

/** First-choice shell part id, or null. Used by the layout door rule. */
export function shellPartFor(building) {
  const parts = shellPartsFor(building);
  return parts.length > 0 ? parts[0] : null;
}

export function civilizationHasShells(civilizationId) {
  return Boolean(CIVILIZATION_SHELLS[civilizationId]);
}

export { CIVILIZATION_SHELLS };
