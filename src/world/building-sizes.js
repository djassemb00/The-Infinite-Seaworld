import { hashUnit } from './random.js';

/**
 * Size classes belong to the procedural layout, not to the save schema. The
 * blueprint keeps its existing version and old/imported buildings default to
 * medium when they do not carry this optional metadata.
 */
export const BUILDING_SIZE_CLASSES = Object.freeze({
  small: Object.freeze({ label: 'صغير', footprint: 0.96, roof: 1 }),
  medium: Object.freeze({ label: 'متوسط', footprint: 1, roof: 1 }),
  large: Object.freeze({ label: 'كبير', footprint: 1.42, roof: 1.16 }),
  landmark: Object.freeze({ label: 'معلم', footprint: 1.75, roof: 1.3 }),
});

const SIZE_IDS = new Set(Object.keys(BUILDING_SIZE_CLASSES));

/**
 * Select from a stable candidate key without consuming the layout RNG. The
 * candidate key includes its road/plaza and attempt, so rejected candidates do
 * not accidentally reuse the size of a different building with the same id.
 */
export function sizeClassFor(key, type = 'flat') {
  const roll = hashUnit('building-size-v2', key, type);
  if (roll < 0.06) return 'landmark';
  if (roll < 0.28) return 'large';
  if (roll < 0.45) return 'small';
  return 'medium';
}

export function normalizeSizeClass(value) {
  return SIZE_IDS.has(value) ? value : 'medium';
}

export function isLargeBuilding(building) {
  const sizeClass = normalizeSizeClass(building?.sizeClass);
  return sizeClass === 'large' || sizeClass === 'landmark';
}

/**
 * Scale a base footprint before placement validates roads, plazas, land and
 * neighbouring buildings. Only towers gain extra storeys; this keeps the
 * existing floor count for low-rise houses and courtyards; wider shells may
 * still receive a partition without adding an inaccessible upper room.
 */
export function applyBuildingSize(dimensions, sizeClass = 'medium', type = 'flat') {
  const normalized = normalizeSizeClass(sizeClass);
  const size = BUILDING_SIZE_CLASSES[normalized];
  const towerFloorBonus = type === 'tower'
    ? (normalized === 'landmark' ? 2 : normalized === 'large' ? 1 : 0)
    : 0;
  return {
    ...dimensions,
    width: dimensions.width * size.footprint,
    depth: dimensions.depth * size.footprint,
    roofHeight: (dimensions.roofHeight || 0.45) * size.roof,
    domeRadius: (dimensions.domeRadius || 0) * size.footprint,
    floors: Math.max(1, (dimensions.floors || 1) + towerFloorBonus),
  };
}
