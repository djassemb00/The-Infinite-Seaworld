export const INTERIOR_DETAIL_DISTANCE = 24;

function validPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.z);
}

/**
 * Apply visual quality and distance LOD without changing blueprint collision.
 * Interior batches carry the ids of the building that owns them. Exterior
 * batches may span a whole settlement and therefore remain visible whenever
 * their bounds are in the camera frustum.
 */
const LOD_CACHE_MOVE_EPSILON = 1.5;

export function updateBuildingDetailVisibility(group, buildings, position, highQuality = true) {
  if (!group || !Array.isArray(buildings)) return;
  const hasViewPosition = validPosition(position);
  // Visibility only changes when the viewer crosses a building's detail
  // radius or quality flips; replaying the whole mesh traverse (and its
  // Map allocation) every frame is the hot path in settlement updates.
  // Groups are rebuilt rather than mutated, so per-group caching is safe.
  const cache = group.userData?.__detailVisibilityCache;
  if (hasViewPosition && cache?.computed
    && cache.highQuality === Boolean(highQuality)
    && Math.hypot(position.x - cache.x, position.z - cache.z) <= LOD_CACHE_MOVE_EPSILON) {
    return;
  }
  const byId = new Map(buildings.map((building) => [building.id, building]));
  group.traverse((object) => {
    if (!object.isMesh) return;
    const qualityVisible = object.userData.kitDetail !== 'high' || Boolean(highQuality);
    let interiorVisible = true;
    if (hasViewPosition && object.userData.interior) {
      const buildingIds = object.userData.buildingIds || [];
      interiorVisible = buildingIds.some((id) => {
        const building = byId.get(id);
        if (!building?.position) return false;
        if (Math.hypot(
          position.x - building.position.x,
          position.z - building.position.z,
        ) <= INTERIOR_DETAIL_DISTANCE) return true;
        // GTA-style separate rooms anchor far from the facade; the player
        // standing inside the room is near the anchor, not the facade.
        const anchor = building.gtaInterior?.position;
        return Boolean(anchor) && Math.hypot(
          position.x - anchor.x,
          position.z - anchor.z,
        ) <= INTERIOR_DETAIL_DISTANCE;
      });
    }
    object.visible = qualityVisible && interiorVisible;
  });
  if (group.userData) {
    group.userData.__detailVisibilityCache = hasViewPosition
      ? { x: position.x, z: position.z, highQuality: Boolean(highQuality), computed: true }
      : { highQuality: Boolean(highQuality), computed: false };
  }
}
