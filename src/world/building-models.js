/**
 * Civilization building shells: real GLB models that replace the
 * procedural massing. Sources are the CC0 KayKit packs (see each
 * manifest part's `source` field and public/models/buildings/licenses/):
 * Medieval Hexagon Pack faction sets for demon (red), sacred (blue)
 * and magic (green), City Builder Bits plus Space Base Bits for tech.
 * The sacred dome slot instead uses the photographic BabylonJS
 * Romanesque Church (CC0, exterior-closed with added masonry), and
 * the tech slots use buildings assembled from the Poly Haven
 * modular_urban_apartments_facade kit (CC0; see manifest sources):
 * the two high-detail realistic shell sets. Remaining slots are
 * KayKit.
 *
 * The xianxia civilization intentionally has no shells: no freely
 * licensed east-Asian building pack exists on GitHub (searched
 * KayKit/Kenney/Quaternius/BabylonJS mirrors and code search), and its
 * procedural sweep/pagoda-roof architecture already reads correctly.
 * It keeps the generated facades until a suitable CC0/CC-BY set appears.
 *
 * Selection is by structural type first (the tier cycles already gate
 * which types a settlement may raise), with authored-variant overrides
 * for the obvious civic roles (shop → market hall, workshop → forge…).
 * The returned list is a fallback chain: variant override first, then
 * the type slot, so lazy parts degrade gracefully to the type shell.
 */

const HEXAGON_TYPES = Object.freeze({
  flat: 'home_a',
  courtyard: 'home_b',
  hall: 'tavern',
  tower: 'tower_a',
  spire: 'tower_b',
  terrace: 'barracks',
  manor: 'castle',
});

const HEXAGON_VARIANT_MODELS = Object.freeze({
  shop: 'market',
  workshop: 'blacksmith',
  bathhouse: 'watermill',
  boathouse: 'watermill',
  granary: 'lumbermill',
  factory: 'mine',
  castle: 'castle',
});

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

const CIVILIZATION_SHELLS = Object.freeze({
  demon: Object.freeze({ types: Object.freeze({ ...HEXAGON_TYPES, dome: 'blacksmith' }), variants: HEXAGON_VARIANT_MODELS }),
  sacred: Object.freeze({ types: Object.freeze({ ...HEXAGON_TYPES, dome: 'romanesque-church' }), variants: HEXAGON_VARIANT_MODELS }),
  magic: Object.freeze({ types: Object.freeze({ ...HEXAGON_TYPES, dome: 'church' }), variants: HEXAGON_VARIANT_MODELS }),
  tech: Object.freeze({ types: TECH_TYPES, variants: TECH_VARIANT_MODELS }),
  // xianxia: no shell entry — procedural pagoda/sweep architecture.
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
