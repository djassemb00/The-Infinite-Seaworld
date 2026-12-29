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

const CIVILIZATION_SHELLS = Object.freeze({
  sacred: Object.freeze({
    types: Object.freeze({ ...GENERATED_TYPE_MODELS, dome: 'romanesque-church' }),
    variants: Object.freeze({}),
  }),
  demon: Object.freeze({ types: GENERATED_TYPE_MODELS, variants: Object.freeze({}) }),
  magic: Object.freeze({ types: GENERATED_TYPE_MODELS, variants: Object.freeze({}) }),
  xianxia: Object.freeze({ types: GENERATED_TYPE_MODELS, variants: Object.freeze({}) }),
  tech: Object.freeze({ types: TECH_TYPES, variants: TECH_VARIANT_MODELS }),
});

/** Variants whose silhouette is the architecture itself (embedded interiors). */
const SHELL_EXCLUDED_VARIANTS = new Set(['lighthouse', 'observatory']);

/**
 * Massing kinds that grow enterable volumes beyond the main footprint
 * (annex wings, bay alcoves, penthouses). A footprint shell cannot
 * cover them, so those buildings keep the procedural massing that the
 * interior specs were derived from. Decorative turrets/arcades are
 * fine to skip under a shell.
 */
const SHELL_EXCLUDED_MASSING = new Set(['side-annex', 'rear-annex', 'bay-front', 'penthouse']);

function isShellExcluded(building) {
  if (!building) return true;
  if (SHELL_EXCLUDED_VARIANTS.has(building.variant)) return true;
  const massingKind = building.massing?.kind || building.massingKind || null;
  if (massingKind && SHELL_EXCLUDED_MASSING.has(massingKind)) return true;
  return false;
}

/**
 * Ordered GLB part ids to try for a building (variant override first,
 * then the structural-type slot). Empty when the civilization has no
 * shell set or this building is excluded.
 */
export function shellPartsFor(building) {
  if (!building || isShellExcluded(building)) return [];
  const profile = CIVILIZATION_SHELLS[building.civilization];
  if (!profile) return [];
  const civ = building.civilization;
  const parts = [];
  const variantModel = building.variant ? profile.variants[building.variant] : null;
  if (variantModel) parts.push(`shell-${civ}-${variantModel}`);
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
