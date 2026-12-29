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

function unitVector(x, z) {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, z: z / length };
}

function segmentIntersectionPoint(a, b, c, d) {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-9) return null;
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / denominator;
  const u = ((c.x - a.x) * rz - (c.z - a.z) * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + rx * t, z: a.z + rz * t };
}

/**
 * Road junctions need more than butt joints: ribbons ending square at
 * a shared point leave wedge notches on the outside of the meeting,
 * a terminating lane shows a hard seam line where it dies on the
 * through road, and plaza entries notch the rim beside the road.
 * This detector finds every meeting (endpoint clusters, T-junctions
 * where a lane ends on a through road, mid-segment crossings, and
 * plaza-rim entries) and prescribes the standard cure: extend
 * terminating ends past the junction so they bury under the crossing
 * surface, and lay a sampled-earth pad disc over the core so seams
 * and wedges hide beneath one skin. Renderers consume `pads` (discs
 * to mesh) and `endExtensions` (per-end overshoot lengths keyed
 * `${roadIndex}:start|end`). Visual only: walker graphs keep using
 * the unextended blueprint paths.
 */
export function findRoadJunctions(roads, plazas = []) {
  const paths = roads.map(roadPath);
  const halfWidths = roads.map((road) => (road.width || 2) / 2);
  const pads = [];
  const endExtensions = new Map();
  const addExtension = (roadIndex, end, length) => {
    const key = `${roadIndex}:${end}`;
    endExtensions.set(key, Math.max(endExtensions.get(key) || 0, length));
  };
  const addPad = (x, z, radius, kind) => {
    const existing = pads.find((pad) => Math.hypot(pad.x - x, pad.z - z) < 1.0);
    if (existing) {
      existing.radius = Math.max(existing.radius, radius);
      return existing;
    }
    const pad = { x, z, radius, kind: kind || 'road' };
    pads.push(pad);
    return pad;
  };
  const padRadiusFor = (maxHalf) => maxHalf * 1.3 + 0.35;

  const endpoints = [];
  paths.forEach((path, roadIndex) => {
    if (path.length < 2) return;
    const first = path[0];
    const second = path[1];
    const last = path[path.length - 1];
    const previous = path[path.length - 2];
    endpoints.push({
      roadIndex, end: 'start', x: first.x, z: first.z,
      dir: unitVector(first.x - second.x, first.z - second.z),
    });
    endpoints.push({
      roadIndex, end: 'end', x: last.x, z: last.z,
      dir: unitVector(last.x - previous.x, last.z - previous.z),
    });
  });

  // Endpoint clusters: every member overshoots the shared point.
  const clustered = new Set();
  for (const endpoint of endpoints) {
    if (clustered.has(endpoint)) continue;
    const members = endpoints.filter((other) => Math.hypot(other.x - endpoint.x, other.z - endpoint.z) < 0.9);
    if (members.length < 2) continue;
    const maxHalf = Math.max(...members.map((member) => halfWidths[member.roadIndex]));
    const cx = members.reduce((sum, member) => sum + member.x, 0) / members.length;
    const cz = members.reduce((sum, member) => sum + member.z, 0) / members.length;
    for (const member of members) {
      clustered.add(member);
      addExtension(member.roadIndex, member.end, maxHalf + 0.3);
    }
    addPad(cx, cz, padRadiusFor(maxHalf), 'road');
  }

  for (const endpoint of endpoints) {
    if (clustered.has(endpoint)) continue;
    // Plaza-rim entry: bury the end inside the disc, pad the rim seam.
    // Ends deep inside the disc are already buried and left alone.
    let handled = false;
    for (const plaza of plazas) {
      const distance = Math.hypot(endpoint.x - plaza.x, endpoint.z - plaza.z);
      if (distance > plaza.radius * 0.45 && distance < plaza.radius + 1.5) {
        addExtension(endpoint.roadIndex, endpoint.end, Math.max(0, distance - plaza.radius) + 1.4);
        addPad(endpoint.x, endpoint.z, padRadiusFor(halfWidths[endpoint.roadIndex]), 'plaza');
        handled = true;
        break;
      }
    }
    if (handled) continue;
    // T-junction: this end dies on another road's centreline.
    let nearest = null;
    paths.forEach((path, roadIndex) => {
      if (roadIndex === endpoint.roadIndex) return;
      const hit = nearestPointOnPath(path, endpoint.x, endpoint.z);
      if (hit && (!nearest || hit.distance < nearest.distance)) nearest = { ...hit, roadIndex };
    });
    if (nearest && nearest.distance < 0.9) {
      const maxHalf = Math.max(halfWidths[endpoint.roadIndex], halfWidths[nearest.roadIndex]);
      addExtension(endpoint.roadIndex, endpoint.end, halfWidths[nearest.roadIndex] + 0.3);
      addPad(endpoint.x, endpoint.z, padRadiusFor(maxHalf), 'road');
    }
  }

  // Mid-segment crossings get a pad only (both ribbons run through).
  for (let i = 0; i < roads.length; i += 1) {
    for (let j = i + 1; j < roads.length; j += 1) {
      const aPath = paths[i];
      const bPath = paths[j];
      for (let a = 0; a < aPath.length - 1; a += 1) {
        for (let b = 0; b < bPath.length - 1; b += 1) {
          const hit = segmentIntersectionPoint(aPath[a], aPath[a + 1], bPath[b], bPath[b + 1]);
          if (!hit) continue;
          if (pads.some((pad) => Math.hypot(pad.x - hit.x, pad.z - hit.z) < 1.2)) continue;
          addPad(hit.x, hit.z, padRadiusFor(Math.max(halfWidths[i], halfWidths[j])), 'road');
        }
      }
    }
  }

  // A pad buried well inside a plaza disc adds a stray dirt circle
  // on the square (the disc at +0.25 already skins the meeting);
  // rim-entry pads (kind 'plaza') always stay.
  const visiblePads = pads.filter((pad) => {
    if (pad.kind === 'plaza') return true;
    return !plazas.some((plaza) => Math.hypot(pad.x - plaza.x, pad.z - plaza.z) + pad.radius * 0.6 < plaza.radius);
  });

  return { pads: visiblePads, endExtensions };
}

/** Append/prepend overshoot points along a path's end tangents. */
export function extendRoadPath(path, startExtension = 0, endExtension = 0) {
  const points = path.map((point) => ({ x: point.x, z: point.z }));
  if (points.length < 2) return points;
  if (startExtension > 0) {
    const dir = unitVector(points[0].x - points[1].x, points[0].z - points[1].z);
    points.unshift({ x: points[0].x + dir.x * startExtension, z: points[0].z + dir.z * startExtension });
  }
  if (endExtension > 0) {
    const lastIndex = points.length - 1;
    const dir = unitVector(points[lastIndex].x - points[lastIndex - 1].x, points[lastIndex].z - points[lastIndex - 1].z);
    points.push({ x: points[lastIndex].x + dir.x * endExtension, z: points[lastIndex].z + dir.z * endExtension });
  }
  return points;
}
