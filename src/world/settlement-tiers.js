/**
 * Settlement tiers: the rank of a place decides which building types
 * belong there. A hamlet is cottages and the odd courtyard house; a
 * capital rises in spires, terraces, halls, and manors. Tiers derive
 * from the settlement's visual building count (itself from island
 * carrying capacity), with bands placed in the natural gaps of the
 * SEA-2026 census: villages split at 6/12 buildings (the >=13 band
 * is exactly the medium-island villages), cities at 60/74 (the
 * counts cluster at 40-57, 66-73, and the 80 cap). The capital tier
 * is assigned by the registry: the largest city of each civilization.
 */
export const SETTLEMENT_TIERS = Object.freeze([
  'small-village',
  'medium-village',
  'large-village',
  'small-city',
  'medium-city',
  'large-city',
  'capital',
]);

export const TIER_LABELS = Object.freeze({
  'small-village': 'قرية صغيرة',
  'medium-village': 'قرية متوسطة',
  'large-village': 'قرية كبيرة',
  'small-city': 'مدينة صغيرة',
  'medium-city': 'مدينة متوسطة',
  'large-city': 'مدينة كبيرة',
  capital: 'عاصمة',
});

export function settlementTierFor({ settlementType = 'village', buildingCount = 0 } = {}) {
  const count = Number.isFinite(buildingCount) ? buildingCount : 0;
  if (settlementType === 'city') {
    if (count <= 60) return 'small-city';
    if (count <= 74) return 'medium-city';
    return 'large-city';
  }
  if (count <= 6) return 'small-village';
  if (count <= 12) return 'medium-village';
  return 'large-village';
}

/**
 * Structural type cycles per tier (repeats are weights). Humble
 * tiers stay low and simple; each step up unlocks a new silhouette:
 * halls join at medium villages, manors and watchtowers at large
 * villages, terraces in cities, spires in grand cities, and the
 * capital mixes everything monumental. The structure-preserved
 * spawn village keeps the legacy cycle regardless of tier.
 */
export const TIER_TYPE_CYCLES = Object.freeze({
  'small-village': Object.freeze([
    'flat', 'flat', 'courtyard', 'flat', 'flat',
  ]),
  'medium-village': Object.freeze([
    'flat', 'courtyard', 'flat', 'hall', 'flat', 'courtyard', 'dome', 'flat',
  ]),
  'large-village': Object.freeze([
    'flat', 'courtyard', 'hall', 'flat', 'tower',
    'manor', 'flat', 'dome', 'courtyard', 'hall',
  ]),
  'small-city': Object.freeze([
    'flat', 'terrace', 'courtyard', 'hall', 'terrace',
    'dome', 'tower', 'manor', 'flat', 'terrace', 'hall',
  ]),
  'medium-city': Object.freeze([
    'terrace', 'flat', 'hall', 'spire', 'terrace', 'courtyard',
    'terrace', 'tower', 'manor', 'dome', 'hall', 'terrace',
  ]),
  'large-city': Object.freeze([
    'terrace', 'spire', 'terrace', 'hall', 'manor', 'terrace', 'tower',
    'dome', 'terrace', 'spire', 'courtyard', 'hall', 'terrace', 'manor',
  ]),
  capital: Object.freeze([
    'spire', 'manor', 'terrace', 'hall', 'dome', 'terrace', 'spire', 'manor',
    'tower', 'terrace', 'courtyard', 'hall', 'spire', 'manor', 'terrace', 'dome',
  ]),
});
