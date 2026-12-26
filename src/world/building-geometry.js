export function localToWorld(building, localX, localZ) {
  const cosine = Math.cos(building.rotation || 0);
  const sine = Math.sin(building.rotation || 0);
  return {
    x: building.position.x + localX * cosine + localZ * sine,
    z: building.position.z - localX * sine + localZ * cosine,
  };
}

export function buildingCorners(building, padding = 0) {
  const halfWidth = building.width / 2 + padding;
  const halfDepth = building.depth / 2 + padding;
  return [
    localToWorld(building, -halfWidth, -halfDepth),
    localToWorld(building, halfWidth, -halfDepth),
    localToWorld(building, halfWidth, halfDepth),
    localToWorld(building, -halfWidth, halfDepth),
  ];
}

export function buildingContains(building, x, z, margin = 0) {
  const dx = x - building.position.x;
  const dz = z - building.position.z;
  const cosine = Math.cos(building.rotation || 0);
  const sine = Math.sin(building.rotation || 0);
  const localX = dx * cosine - dz * sine;
  const localZ = dx * sine + dz * cosine;
  return Math.abs(localX) <= building.width / 2 + margin
    && Math.abs(localZ) <= building.depth / 2 + margin;
}

/** Exact distance from a point to an oriented rectangular footprint. */
export function distanceToBuilding(building, x, z) {
  const dx = x - building.position.x;
  const dz = z - building.position.z;
  const cosine = Math.cos(building.rotation || 0);
  const sine = Math.sin(building.rotation || 0);
  const localX = dx * cosine - dz * sine;
  const localZ = dx * sine + dz * cosine;
  const outsideX = Math.max(0, Math.abs(localX) - building.width / 2);
  const outsideZ = Math.max(0, Math.abs(localZ) - building.depth / 2);
  return Math.hypot(outsideX, outsideZ);
}

function catmullRom(p0, p1, p2, p3, t, axis) {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  // A restrained Hermite tangent keeps the lane organic without the large
  // overshoots of a uniform Catmull-Rom spline at sharp junctions.
  const tension = 0.35;
  const m1 = (p2[axis] - p0[axis]) * tension;
  const m2 = (p3[axis] - p1[axis]) * tension;
  return h00 * p1[axis] + h10 * m1 + h01 * p2[axis] + h11 * m2;
}

/** Smooth a polyline without changing its endpoints. */
export function smoothPath(points, subdivisions = 8) {
  if (!Array.isArray(points) || points.length < 2) return points?.map((point) => ({ ...point })) ?? [];
  if (points.length === 2) return points.map((point) => ({ x: point.x, z: point.z }));
  const result = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(points.length - 1, index + 2)];
    for (let step = 0; step < subdivisions; step += 1) {
      const t = step / subdivisions;
      result.push({
        x: catmullRom(p0, p1, p2, p3, t, 'x'),
        z: catmullRom(p0, p1, p2, p3, t, 'z'),
      });
    }
  }
  result.push({ x: points.at(-1).x, z: points.at(-1).z });
  return result;
}

export function roadPath(road) {
  const points = road.points?.length >= 2 ? road.points : [road.from, road.to];
  return smoothPath(points);
}

export function pathLength(points) {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    length += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  }
  return length;
}

export function pointAtDistance(points, distance) {
  if (points.length === 0) return { x: 0, z: 0, dx: 0, dz: 1 };
  if (points.length === 1) return { ...points[0], dx: 0, dz: 1 };
  const target = Math.max(0, Math.min(pathLength(points), distance));
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    const dx = point.x - previous.x;
    const dz = point.z - previous.z;
    const length = Math.hypot(dx, dz);
    if (traversed + length >= target || index === points.length - 1) {
      const t = length > 0 ? (target - traversed) / length : 0;
      return {
        x: previous.x + dx * t,
        z: previous.z + dz * t,
        dx: length > 0 ? dx / length : 0,
        dz: length > 0 ? dz / length : 1,
      };
    }
    traversed += length;
  }
  return { ...points.at(-1), dx: 0, dz: 1 };
}

export function nearestPointOnPath(points, x, z) {
  let nearest = null;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared > 0
      ? Math.max(0, Math.min(1, ((x - start.x) * dx + (z - start.z) * dz) / lengthSquared))
      : 0;
    const point = { x: start.x + dx * t, z: start.z + dz * t };
    const distance = Math.hypot(x - point.x, z - point.z);
    if (!nearest || distance < nearest.distance) nearest = { ...point, distance, dx, dz };
  }
  return nearest;
}

/**
 * Separating-axis test for two rotated rectangular footprints. Padding is
 * applied on every side, so a positive value leaves a walkable gap between
 * buildings instead of merely separating their centers.
 */
export function buildingFootprintsOverlap(a, b, padding = 0) {
  const polygons = [buildingCorners(a, padding), buildingCorners(b, padding)];
  for (const polygon of polygons) {
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index];
      const end = polygon[(index + 1) % polygon.length];
      const axisX = -(end.z - start.z);
      const axisZ = end.x - start.x;
      if (axisX === 0 && axisZ === 0) continue;
      const project = (points) => {
        const values = points.map((point) => point.x * axisX + point.z * axisZ);
        return [Math.min(...values), Math.max(...values)];
      };
      const [aMin, aMax] = project(polygons[0]);
      const [bMin, bMax] = project(polygons[1]);
      if (aMax < bMin || bMax < aMin) return false;
    }
  }
  return true;
}
