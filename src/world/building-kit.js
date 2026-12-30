import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { hash32, hashUnit } from './random.js';
import { addBuildingVariantDetails } from './building-variants.js';
import { addExteriorDoorDress, courtyardDimensions, getAnnexSpec, getAnnexWallRects, getBalconySpec, getBaySpec, getChimneySpec, getDoorSpec, getDoorStepSpec, getPenthouseSpec, getWindowSpecs, INTERIOR_FLOOR_HEIGHT } from './building-interior.js';
import { localToWorld } from './building-geometry.js';

export const BUILDING_KIT_VERSION = 20;

function rounded(value) {
  return Number(Number(value).toFixed(4));
}

function key(prefix, values) {
  return `${prefix}:${values.map(rounded).join(',')}`;
}

export function scaleGeometryUVs(geometry, uScale, vScale = uScale) {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, uv.getX(index) * uScale, uv.getY(index) * vScale);
  }
  uv.needsUpdate = true;
}

export function scaleBoxUVs(geometry, metersPerTile = 2) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let index = 0; index < position.count; index += 1) {
    const nx = Math.abs(normal.getX(index));
    const ny = Math.abs(normal.getY(index));
    const nz = Math.abs(normal.getZ(index));
    let u;
    let v;
    if (nx >= ny && nx >= nz) {
      u = position.getZ(index) / metersPerTile;
      v = position.getY(index) / metersPerTile;
    } else if (ny >= nx && ny >= nz) {
      u = position.getX(index) / metersPerTile;
      v = position.getZ(index) / metersPerTile;
    } else {
      u = position.getX(index) / metersPerTile;
      v = position.getY(index) / metersPerTile;
    }
    uv.setXY(index, u, v);
  }
  uv.needsUpdate = true;
}

/**
 * Project roof UVs along each slope rather than stretching one image over the
 * whole roof. The photographic tile map therefore keeps a consistent physical
 * size on hip, gable and streamed roof geometry.
 */
export function scaleRoofUVs(geometry, metersPerTile = 1.25) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  if (!position || !normal || !uv) return;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const nx = normal.getX(index);
    const ny = normal.getY(index);
    const nz = normal.getZ(index);
    let u;
    let v;
    if (Math.abs(ny) > 0.92 && Math.abs(nx) < 0.25 && Math.abs(nz) < 0.25) {
      u = x / metersPerTile;
      v = z / metersPerTile;
    } else if (Math.abs(nx) > Math.abs(nz)) {
      u = z / metersPerTile;
      v = (-x * nx + y * ny) / metersPerTile;
    } else {
      u = x / metersPerTile;
      v = (-z * nz + y * ny) / metersPerTile;
    }
    uv.setXY(index, u, v);
  }
  uv.needsUpdate = true;
}

function makeHipGeometry(width, depth, height) {
  const corners = [
    [-width / 2, 0, -depth / 2],
    [width / 2, 0, -depth / 2],
    [width / 2, 0, depth / 2],
    [-width / 2, 0, depth / 2],
  ];
  let ridgeA;
  let ridgeB;
  if (width >= depth) {
    const ridgeHalf = Math.max(0, (width - depth) / 2);
    ridgeA = [-ridgeHalf, height, 0];
    ridgeB = [ridgeHalf, height, 0];
  } else {
    const ridgeHalf = Math.max(0, (depth - width) / 2);
    ridgeA = [0, height, -ridgeHalf];
    ridgeB = [0, height, ridgeHalf];
  }

  const positions = [];
  const uvs = [];
  const pushTriangle = (a, b, c) => {
    const ab = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const ac = new THREE.Vector3(...c).sub(new THREE.Vector3(...a));
    if (ab.cross(ac).lengthSq() < 0.000001) return;
    for (const point of [a, b, c]) {
      positions.push(...point);
      uvs.push((point[0] + width / 2) / 2, (point[2] + depth / 2) / 2 + point[1] * 0.35);
    }
  };
  const pushQuad = (a, b, c, d) => {
    pushTriangle(a, b, c);
    pushTriangle(a, c, d);
  };
  if (width >= depth) {
    pushQuad(corners[0], ridgeA, ridgeB, corners[1]);
    pushQuad(corners[3], corners[2], ridgeB, ridgeA);
    pushTriangle(corners[0], corners[3], ridgeA);
    pushTriangle(corners[1], ridgeB, corners[2]);
  } else {
    pushQuad(corners[0], corners[3], ridgeB, ridgeA);
    pushQuad(corners[1], ridgeA, ridgeB, corners[2]);
    pushTriangle(corners[0], ridgeA, corners[1]);
    pushTriangle(corners[3], corners[2], ridgeB);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  scaleRoofUVs(geometry);
  geometry.computeBoundingSphere();
  return geometry;
}

function makeGableEndGeometry(width, depth, height) {
  const positions = [];
  const uvs = [];
  for (const side of [-1, 1]) {
    const x = side * width / 2;
    const back = [x, 0, -depth / 2];
    const front = [x, 0, depth / 2];
    const ridge = [x, height, 0];
    const triangle = side > 0 ? [front, back, ridge] : [back, front, ridge];
    for (const point of triangle) {
      positions.push(...point);
      uvs.push((point[2] + depth / 2) / 2, point[1] / 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A small, deterministic kit of reusable building parts. Geometries are cached
 * by their dimensions and shared between buildings; SettlementField merges the
 * parts by material without disposing the shared source geometries.
 */
function makeSpireGeometry(width, depth, height) {
  const geometry = new THREE.ConeGeometry(0.5, 1, 10, 1);
  geometry.scale(width, height, depth);
  geometry.translate(0, height / 2, 0);
  scaleRoofUVs(geometry);
  return geometry;
}

// Exported for the streaming renderer, which must use the same roof silhouettes
// as the spawn renderer while keeping its vertices in settlement-local space.
export { makeHipGeometry, makeGableEndGeometry, makeSpireGeometry };

export function resolveBuildingAssetMaterial(source, materials = {}) {
  const role = source?.name;
  const wall = materials.wall || materials.walls?.[0] || materials.plinth || materials.foundation;
  const roof = materials.roof || materials.roofVariants?.tile || materials.door;
  const resolved = {
    'asset-wood': materials.trunk || materials.door || source,
    'asset-wood-dark': materials.door || materials.trunk || source,
    'asset-stone': materials.plinth || materials.foundation || source,
    'asset-plaster': wall || source,
    // Appendage volumes wear the next wall tone, like the kit massing did.
    'asset-wall-secondary': materials.wallSecondary || wall || source,
    'asset-glass': materials.window || materials.glass || source,
    'asset-fabric': materials.fabric || materials.shutter || source,
    'asset-fabric-light': materials.ceiling || materials.fabric || source,
    'asset-roof': roof,
    'asset-roof-dark': materials.roofVariants?.tile || roof,
    'asset-shutter': materials.shutter || source,
    'asset-shutter-painted': materials.shutterPainted || materials.shutter || source,
    'asset-window-painted': materials.trim || materials.plinth || materials.foundation || source,
    'asset-dome': materials.dome || roof,
    // Pale limewash plaster (double-sided, like the walls) rather than the
    // dark bare metal: a metal dome shades near-black without an env map,
    // and a front-side trim would leave the shell see-through at the slit.
    'asset-dome-metal': materials.walls?.[0] || materials.wall || materials.trim || materials.dome || roof,
  };
  return resolved[role] || source;
}

/**
 * A mirrored instance (negative scale determinant, used to flip appendage
 * GLBs to the opposite side) bakes reversed triangle winding into the
 * geometry; flip it back so front faces stay outward after baking.
 */
function flipGeometryWinding(geometry) {
  const index = geometry.index;
  if (index) {
    const array = index.array;
    for (let i = 0; i + 2 < array.length; i += 3) {
      const tmp = array[i + 1];
      array[i + 1] = array[i + 2];
      array[i + 2] = tmp;
    }
    index.needsUpdate = true;
    return;
  }
  const position = geometry.attributes.position;
  if (!position) return;
  for (const attribute of Object.values(geometry.attributes)) {
    const { array, itemSize } = attribute;
    for (let i = 0; i + 2 < position.count; i += 3) {
      for (let k = 0; k < itemSize; k += 1) {
        const a = (i + 1) * itemSize + k;
        const b = (i + 2) * itemSize + k;
        const tmp = array[a];
        array[a] = array[b];
        array[b] = tmp;
      }
    }
    attribute.needsUpdate = true;
  }
}

const sourceBoundsCache = new WeakMap();

function finiteArray(values, length = 3) {
  return Array.isArray(values) && values.length === length
    && values.every((value) => Number.isFinite(value));
}

/**
 * Measure the loaded scene rather than trusting a nominal unit box. Handles,
 * shutters, and roof relief are real geometry and must be included when a
 * caller asks for a size in metres. The cache is per loaded source part.
 */
function getSourceBounds(source) {
  if (sourceBoundsCache.has(source)) return sourceBoundsCache.get(source);
  let bounds = null;
  try {
    source.scene.updateMatrixWorld(true);
    // Precise vertex bounds, not rotated bounding-box corners: scanned parts
    // sit at small angles in their source scenes, and corner-union bounds
    // would mis-scale them by a few percent in depth. Box3.setFromObject's
    // precise path goes through Mesh.getVertexPosition, which can inflate
    // bounds for some converted parts (stale accessor bounds / morph path),
    // so scan the position attribute directly instead.
    const box = new THREE.Box3();
    const vector = new THREE.Vector3();
    source.scene.traverse((object) => {
      if (!object.isMesh) return;
      const position = object.geometry?.attributes?.position;
      if (!position) return;
      for (let i = 0; i < position.count; i++) {
        vector.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
        box.expandByPoint(vector);
      }
    });
    if (!box.isEmpty()) bounds = box;
  } catch {
    // A malformed optional part falls back to its procedural replacement.
  }
  if (!bounds && finiteArray(source.bounds?.min) && finiteArray(source.bounds?.max)) {
    bounds = new THREE.Box3(
      new THREE.Vector3(...source.bounds.min),
      new THREE.Vector3(...source.bounds.max),
    );
  }
  if (bounds) sourceBoundsCache.set(source, bounds);
  return bounds;
}

function getSourcePivot(source, bounds, canonical = source.canonical) {
  if (finiteArray(canonical?.pivot)) return new THREE.Vector3(...canonical.pivot);
  const center = bounds.min.clone().add(bounds.max).multiplyScalar(0.5);
  if (canonical?.anchor === 'center') return center;
  if (canonical?.anchor === 'hinge-bottom-left') {
    // The authored door hinge is at local x=0/z=0; trim may extend slightly
    // beyond that pivot, so use the bounds only for its vertical coordinate.
    return new THREE.Vector3(0, bounds.min.y, 0);
  }
  // Furniture and roof kits use a bottom-centre anchor by default.
  return new THREE.Vector3(center.x, bounds.min.y, center.z);
}

export class BuildingPartKit {
  constructor(assetLibrary = null, materialResolver = resolveBuildingAssetMaterial) {
    this.assetLibrary = assetLibrary;
    this.materialResolver = materialResolver;
    this.detailMaterials = null;
    this.geometryCache = new Map();
    this.partCounts = Object.create(null);
  }

  /** Add a loaded GLB part as baked, building-local mesh geometry. */
  asset(group, partId, {
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = [1, 1, 1],
    size = null,
    name = partId,
    detail = 'base',
    part = 'detail',
    materials = null,
  } = {}) {
    const source = this.assetLibrary?.parts?.get(partId);
    if (!source?.scene) return false;
    // `size` is expressed in metres. Measure the actual GLB bounds, including
    // architectural trim, and normalize around the declared anchor. This lets
    // the same furniture slot drive both a real-world GLB and its procedural
    // fallback without changing collision rectangles.
    const requestedSize = size == null ? null : Array.from(size);
    if (requestedSize && (!finiteArray(requestedSize) || requestedSize.some((value) => value <= 0))) return false;
    let bounds = null;
    let pivot = null;
    let instanceScale = scale;
    if (requestedSize) {
      const canonical = source.canonical || this.assetLibrary?.manifest?.parts?.find((part) => part.id === partId)?.canonical;
      bounds = getSourceBounds(source);
      if (!bounds) return false;
      const dimensions = bounds.getSize(new THREE.Vector3());
      if (![dimensions.x, dimensions.y, dimensions.z].every((value) => Number.isFinite(value) && value > 0.0001)) return false;
      // A negative scale component mirrors the part (appendages flipped
      // to the opposite side); magnitude still comes from the size request.
      instanceScale = requestedSize.map((value, index) => (value / [dimensions.x, dimensions.y, dimensions.z][index]) * (scale[index] < 0 ? -1 : 1));
      pivot = getSourcePivot(source, bounds, canonical);
    }
    const instance = new THREE.Group();
    instance.add(source.scene.clone(true));
    instance.position.set(...position);
    instance.rotation.set(...rotation);
    instance.scale.set(...instanceScale);
    instance.updateMatrixWorld(true);
    const mirrored = instance.matrixWorld.determinant() < 0;
    let pivotOffset = null;
    if (pivot) {
      const pivotWorld = pivot.clone().applyMatrix4(instance.matrixWorld);
      const originWorld = new THREE.Vector3().applyMatrix4(instance.matrixWorld);
      pivotOffset = pivotWorld.sub(originWorld);
    }
    const sourceMeshes = [];
    instance.traverse((object) => { if (object.isMesh) sourceMeshes.push(object); });
    let added = 0;
    for (const sourceMesh of sourceMeshes) {
      const geometry = sourceMesh.geometry.clone();
      if (partId === 'roof-tile') {
        // GLB UVs are authored on a unit tile sheet. Scale them by the actual
        // roof dimensions instead of stretching the photograph with the mesh.
        const uv = geometry.getAttribute('uv');
        if (uv) {
          const uScale = Math.abs(instanceScale[0]) / 1.25;
          const vScale = Math.abs(instanceScale[2]) / 1.25;
          for (let index = 0; index < uv.count; index += 1) {
            uv.setXY(index, uv.getX(index) * uScale, uv.getY(index) * vScale);
          }
          uv.needsUpdate = true;
        }
      }
      geometry.applyMatrix4(sourceMesh.matrixWorld);
      if (mirrored) flipGeometryWinding(geometry);
      if (pivotOffset) geometry.translate(-pivotOffset.x, -pivotOffset.y, -pivotOffset.z);
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      const resolve = (material) => this.materialResolver?.(material, materials || this.detailMaterials || {}) || material;
      const material = Array.isArray(sourceMesh.material)
        ? sourceMesh.material.map(resolve)
        : resolve(sourceMesh.material);
      const highDetail = /_high(?:[-_]|$)/i.test(sourceMesh.name);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${name}-${sourceMesh.name || added}`;
      mesh.userData.kitPart = part;
      mesh.userData.kitDetail = highDetail ? 'high' : detail;
      mesh.userData.assetPart = partId;
      mesh.userData.sharedGeometry = false;
      group.add(mesh);
      this.partCounts[part] = (this.partCounts[part] || 0) + 1;
      added += 1;
    }
    return added > 0;
  }

  geometry(cacheKey, factory) {
    if (!this.geometryCache.has(cacheKey)) this.geometryCache.set(cacheKey, factory());
    return this.geometryCache.get(cacheKey);
  }

  mesh(group, geometry, material, position, name, detail = 'base', part = 'detail', rotation = [0, 0, 0], scale = null) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    if (scale) mesh.scale.set(...scale);
    mesh.userData.kitPart = part;
    mesh.userData.kitDetail = detail;
    mesh.userData.sharedGeometry = true;
    group.add(mesh);
    this.partCounts[part] = (this.partCounts[part] || 0) + 1;
    return mesh;
  }

  box(group, material, dimensions, position, name, detail = 'base', part = 'box', rotation = [0, 0, 0]) {
    const [width, height, depth] = dimensions;
    const geometry = this.geometry(key('box', dimensions), () => {
      const box = new THREE.BoxGeometry(width, height, depth);
      scaleBoxUVs(box);
      return box;
    });
    return this.mesh(group, geometry, material, position, name, detail, part, rotation);
  }

  /** Soft-edged architectural trim, never a structural wall or collider. */
  trimBox(group, material, dimensions, position, name, detail = 'high', part = 'window-trim', rotation = [0, 0, 0]) {
    const [width, height, depth] = dimensions;
    const radius = Math.max(0.004, Math.min(0.035, width / 5, height / 5, depth / 5));
    const geometry = this.geometry(key('trim-box', [width, height, depth, radius]), () => {
      const box = new RoundedBoxGeometry(width, height, depth, 1, radius);
      scaleBoxUVs(box);
      return box;
    });
    return this.mesh(group, geometry, material, position, name, detail, part, rotation);
  }

  cylinder(group, material, radii, height, segments, position, name, detail = 'base', part = 'cylinder', rotation = [0, 0, 0]) {
    const [radiusTop, radiusBottom = radiusTop] = radii;
    const geometry = this.geometry(key('cylinder', [radiusTop, radiusBottom, height, segments]), () => {
      const cylinder = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
      scaleGeometryUVs(cylinder, Math.max(1, Math.PI * Math.max(radiusTop, radiusBottom)), Math.max(1, height));
      return cylinder;
    });
    return this.mesh(group, geometry, material, position, name, detail, part, rotation);
  }

  sphere(group, material, radius, position, name, detail = 'base', part = 'dome', scale = [1, 0.8, 1]) {
    const geometry = this.geometry(key('sphere', [radius, 24, 12]), () => {
      const sphere = new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      scaleGeometryUVs(sphere, 4, 2);
      return sphere;
    });
    return this.mesh(group, geometry, material, position, name, detail, part, [0, 0, 0], scale);
  }

  torus(group, material, radius, tube, position, name, detail = 'base', part = 'trim', rotation = [0, 0, 0]) {
    const geometry = this.geometry(key('torus', [radius, tube, 6, 16]), () => new THREE.TorusGeometry(radius, tube, 6, 16));
    return this.mesh(group, geometry, material, position, name, detail, part, rotation);
  }

  /**
   * One-mesh arched doorway surround (two jambs + arched head as an extruded
   * ring) used when the door-arch GLB is unavailable. It sits proud of the
   * facade around the unchanged rectangular opening, replacing three loose
   * door-trim boxes with a single cached mesh.
   */
  archedSurround(group, material, width, height, position, name, detail = 'base', part = 'door-trim') {
    const depth = 0.16;
    const geometry = this.geometry(key('arched-surround', [width, height, depth]), () => {
      const radius = width / 2;
      const spring = Math.max(0.1, height - radius);
      const innerWidth = Math.max(0.05, width - 0.3);
      const innerRadius = innerWidth / 2;
      const innerSpring = height - 0.15 - innerRadius;
      const shape = new THREE.Shape();
      shape.moveTo(-radius, 0);
      shape.lineTo(radius, 0);
      shape.lineTo(radius, spring);
      shape.absarc(0, spring, radius, 0, Math.PI, false);
      shape.lineTo(-radius, 0);
      const hole = new THREE.Path();
      hole.moveTo(-innerRadius, 0);
      hole.lineTo(innerRadius, 0);
      hole.lineTo(innerRadius, innerSpring);
      hole.absarc(0, innerSpring, innerRadius, 0, Math.PI, false);
      hole.lineTo(-innerRadius, 0);
      shape.holes.push(hole);
      const extruded = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
      // Extrude UVs are in shape metres; halve them like the wall rectangles
      // so the plaster texture scale matches the surrounding facade.
      const uv = extruded.getAttribute('uv');
      if (uv) {
        for (let index = 0; index < uv.count; index += 1) uv.setXY(index, uv.getX(index) / 2, uv.getY(index) / 2);
        uv.needsUpdate = true;
      }
      return extruded;
    });
    return this.mesh(group, geometry, material, position, name, detail, part);
  }

  hipRoof(group, building, material) {
    const width = building.width + 0.36;
    const depth = building.depth + 0.36;
    const height = Math.max(0.65, building.roofHeight || 0.9);
    const geometry = this.geometry(key('hip-roof', [width, depth, height]), () => makeHipGeometry(width, depth, height));
    return this.mesh(
      group,
      geometry,
      material,
      [0, building.height + 0.08, 0],
      `${building.id}-hip-roof`,
      'base',
      'roof',
    );
  }

  gableRoof(group, building, material, wallMaterial, materials = null) {
    const width = building.width + 0.36;
    const depth = building.depth + 0.36;
    const height = Math.max(0.65, building.roofHeight || 0.9);
    const angle = Math.atan2(height, depth / 2);
    const slope = Math.hypot(height, depth / 2);
    const baseY = building.height + 0.08;
    for (const side of [-1, 1]) {
      const placed = this.asset(group, 'roof-tile', {
        position: [0, baseY + height / 2, side * depth / 4],
        rotation: [side * angle, 0, 0],
        scale: [width + 0.30, 1, slope],
        name: `${building.id}-gable-roof-asset`,
        detail: 'base',
        part: 'roof',
        materials: materials || this.detailMaterials,
      });
      if (!placed) {
        this.box(
          group,
          material,
          [width + 0.12, 0.12, slope],
          [0, baseY + height / 2, side * depth / 4],
          `${building.id}-gable-slab`,
          'base',
          'roof',
          [side * angle, 0, 0],
        );
      }
    }
    const geometry = this.geometry(key('gable-ends', [width, depth, height]), () => makeGableEndGeometry(width, depth, height));
    return this.mesh(
      group,
      geometry,
      wallMaterial,
      [0, baseY, 0],
      `${building.id}-gable-ends`,
      'base',
      'wall',
    );
  }

  spireRoof(group, building, material) {
    const width = building.width + 0.36;
    const depth = building.depth + 0.36;
    const height = Math.max(0.8, building.roofHeight || 1.2);
    const geometry = this.geometry(key('spire-roof', [width, depth, height]), () => makeSpireGeometry(width, depth, height));
    return this.mesh(group, geometry, material, [0, building.height + 0.08, 0], `${building.id}-spire-roof`, 'base', 'roof');
  }

  pagodaRoof(group, building, material) {
    const total = Math.max(0.9, building.roofHeight || 1.1);
    const tiers = [[1, 0.52], [0.72, 0.3], [0.46, 0.18]];
    let y = building.height + 0.08;
    let last = null;
    for (let i = 0; i < tiers.length; i += 1) {
      const [tierScale, heightFrac] = tiers[i];
      const w = (building.width + 0.36) * tierScale;
      const d = (building.depth + 0.36) * tierScale;
      const h = Math.max(0.3, total * heightFrac);
      const geometry = this.geometry(key('pagoda-tier', [w, d, h]), () => makeHipGeometry(w, d, h));
      last = this.mesh(group, geometry, material, [0, y, 0], `${building.id}-pagoda-roof-${i}`, 'base', 'roof');
      y += h * 0.8;
    }
    return last;
  }

  spireCap(group, building, material, trimMaterial = null) {
    const { width, depth, roofHeight } = building;
    const base = new THREE.CylinderGeometry(0.01, 1.06, roofHeight, 4, 1);
    base.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(base, material);
    mesh.scale.set(width * 0.5, 1, depth * 0.5);
    mesh.position.set(0, building.height + roofHeight / 2, 0);
    mesh.name = `${building.id}-spire-cap`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (trimMaterial) {
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), trimMaterial);
      finial.position.set(0, building.height + roofHeight + 0.08, 0);
      finial.name = `${building.id}-spire-finial`;
      finial.castShadow = true;
      group.add(finial);
    }
    return mesh;
  }

  sweepRoof(group, building, material, trimMaterial) {
    const width = building.width + 0.36;
    const depth = building.depth + 0.36;
    const baseY = building.height + 0.08;
    const result = this.hipRoof(group, building, material);
    const tipMat = trimMaterial || material;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.cylinder(group, tipMat, [0.03, 0.16], 0.8, 8,
          [sx * (width / 2 - 0.02), baseY + 0.3, sz * (depth / 2 - 0.02)],
          `${building.id}-sweep-tip-${sx}-${sz}`, 'base', 'roof', [sz * 0.85, 0, -sx * 0.85]);
      }
    }
    return result;
  }

  jaggedRoof(group, building, material) {
    const width = building.width + 0.36;
    const depth = building.depth + 0.36;
    const baseH = Math.max(0.35, (building.roofHeight || 0.9) * 0.45);
    const geometry = this.geometry(key('jagged-base', [width, depth, baseH]), () => makeHipGeometry(width, depth, baseH));
    this.mesh(group, geometry, material, [0, building.height + 0.08, 0], `${building.id}-jagged-base`, 'base', 'roof');
    const id = building.id;
    const spikes = 3 + (hash32(id, 'civ-jagged-v1') % 3);
    for (let i = 0; i < spikes; i += 1) {
      const r = (n) => hashUnit(id, 'civ-jagged-v1', i, n);
      const hgt = 0.9 + r(0) * 1.6;
      this.cylinder(group, material, [0.02, 0.2 + r(1) * 0.22], hgt, 7,
        [(r(2) - 0.5) * building.width * 0.62, building.height + baseH * 0.7 + hgt / 2, (r(3) - 0.5) * building.depth * 0.62],
        `${id}-jagged-spike-${i}`, 'base', 'roof', [(r(4) - 0.5) * 0.35, 0, (r(5) - 0.5) * 0.35]);
    }
  }

  onionRoof(group, building, material, trimMaterial) {
    const radius = Math.min(building.width, building.depth) * 0.34;
    const H = building.height;
    this.cylinder(group, material, [radius, radius], 0.45, 24,
      [0, H + 0.3, 0], `${building.id}-onion-drum`, 'base', 'roof');
    this.sphere(group, material, radius, [0, H + 0.52, 0], `${building.id}-onion-dome`, 'base', 'roof', [1, 1.3, 1]);
    return this.cylinder(group, trimMaterial || material, [0.03, radius * 0.38], radius * 1.15, 12,
      [0, H + 0.52 + radius * 1.3 + radius * 0.5, 0], `${building.id}-onion-tip`, 'base', 'roof');
  }

  addWindowSpec(group, building, materials, spec, siblings = null) {
    const id = building.id;
    const trim = materials.trim || materials.plinth || materials.foundation || materials.wall;
    const isFront = spec.side === 'front' || spec.side === 'back';
    const rotationY = isFront
      ? (spec.side === 'back' ? Math.PI : 0)
      : (spec.side === 'right' ? Math.PI / 2 : -Math.PI / 2);
    // Facade-local axes keep the unit centred in the actual wall opening.
    const axes = {
      front: { along: [1, 0, 0], normal: [0, 0, 1] },
      back: { along: [-1, 0, 0], normal: [0, 0, -1] },
      right: { along: [0, 0, -1], normal: [1, 0, 0] },
      left: { along: [0, 0, 1], normal: [-1, 0, 0] },
    }[spec.side];
    const along = new THREE.Vector3(...axes.along);
    const normal = new THREE.Vector3(...axes.normal);
    const origin = new THREE.Vector3(spec.x, 0, spec.z);

    // One authored GLB unit (glass, frame, mullions, sill, lintel) replaces
    // the nine loose trim boxes this used to emit per window. Its inner
    // opening is 0.88 m of its 1.16 m measured bounds, so scale by
    // opening/0.88; depth stays at the authored 0.22 m. The unit pivot sits
    // 0.02 m proud of the wall centreline: frame and glass stay recessed
    // behind the exterior face, only the sill projects.
    const unitScale = 1.16 / 0.88;
    const position = origin.clone().addScaledVector(normal, 0.02).setY(spec.centerY).toArray();
    // Residential variants carry the shuttered GLB unit: open ledged shutters
    // are baked into that one asset, so this still costs nothing extra at
    // runtime. Shutters need facade room beyond the window edges (about
    // 0.55x the opening width per side); near a corner or the door the plain
    // unit is used instead. Any missing GLB falls through to the plain unit,
    // then to the three-part procedural fallback below.
    const shutteredPart = this.assetLibrary?.manifest?.parts?.find((part) => part.id === 'window-shutter');
    const shutterWidth = shutteredPart?.canonical?.width;
    const shutterHeight = shutteredPart?.canonical?.height;
    // The shuttered unit is the real casement model with its leaves folded
    // open, so it is sized by height (keeping the authored aspect) rather
    // than stretched to the opening width: the folded leaves flank the
    // frame well beyond it. Shutters are only used when the outer leaf edge
    // clears the corner, the arched door surround, and neighbouring windows
    // on the same facade band; otherwise the plain unit takes the opening.
    const shutterPlacedWidth = Number.isFinite(shutterWidth)
      && Number.isFinite(shutterHeight) && shutterHeight > 0.0001
      ? spec.height * unitScale * (shutterWidth / shutterHeight)
      : spec.alongWidth * unitScale * (shutterWidth / 1.16);
    const shutterOuter = shutterPlacedWidth / 2;
    const wallHalf = isFront ? building.width / 2 : building.depth / 2;
    const alongCoord = isFront ? spec.x : spec.z;
    let facadeClear = wallHalf - Math.abs(alongCoord) >= shutterOuter + 0.02;
    if (facadeClear && spec.side === 'front') {
      const door = getDoorSpec(building);
      if (spec.minY < INTERIOR_FLOOR_HEIGHT + door.height) {
        facadeClear = Math.abs(alongCoord - door.x) >= shutterOuter + door.width / 2 + 0.15;
      }
    }
    if (facadeClear && siblings) {
      for (const other of siblings) {
        if (other === spec || other.side !== spec.side) continue;
        if (other.maxY <= spec.minY || other.minY >= spec.maxY) continue;
        const otherAlong = isFront ? other.x : other.z;
        if (Math.abs(alongCoord - otherAlong) < shutterOuter + 0.66 * other.alongWidth) {
          facadeClear = false;
          break;
        }
      }
    }
    const wantShutters = ['house', 'villa', 'inn'].includes(building.variant)
      && Number.isFinite(shutterWidth) && shutterWidth > 1.16 && facadeClear;
    // Industrial variants use the real rollershutter window unit in the same
    // slot and footprint convention as the plain unit; any missing GLB falls
    // through to the shuttered/plain units and finally the box fallback.
    const industrialPart = this.assetLibrary?.manifest?.parts?.find((part) => part.id === 'window-industrial');
    if ((building.variant === 'factory' || building.variant === 'workshop') && industrialPart) {
      const placedIndustrial = this.asset(group, 'window-industrial', {
        position,
        rotation: [0, rotationY, 0],
        size: [spec.alongWidth * unitScale, spec.height * unitScale, industrialPart.canonical?.depth || 0.3],
        name: `${id}-${spec.side}-window-industrial-asset`,
        detail: 'base',
        part: 'window',
      });
      if (placedIndustrial) return;
    }
    if (wantShutters) {
      const shutterDepth = shutteredPart.canonical.depth;
      const placedShuttered = this.asset(group, 'window-shutter', {
        position,
        rotation: [0, rotationY, 0],
        size: [shutterPlacedWidth, spec.height * unitScale, shutterDepth],
        name: `${id}-${spec.side}-window-shutter-asset`,
        detail: 'base',
        part: 'window',
      });
      if (placedShuttered) return;
    }
    const windowPart = this.assetLibrary?.manifest?.parts?.find((part) => part.id === 'window');
    const placed = this.asset(group, 'window', {
      position,
      rotation: [0, rotationY, 0],
      size: [spec.alongWidth * unitScale, spec.height * unitScale, windowPart?.canonical?.depth || 0.22],
      name: `${id}-${spec.side}-window-asset`,
      detail: 'base',
      part: 'window',
    });
    if (placed) return;

    // Procedural fallback (no GLB library): recessed glass plus sill/lintel
    // only — three parts instead of nine, with the same opening alignment.
    const facadeBox = (material, dimensions, alongOffset, y, normalOffset, name, part = 'window-trim') => {
      const position = origin.clone()
        .addScaledVector(along, alongOffset)
        .addScaledVector(normal, normalOffset);
      position.y = y;
      return this.trimBox(group, material, dimensions, position.toArray(), `${id}-${spec.side}-${name}`, 'high', part, [0, rotationY, 0]);
    };
    facadeBox(
      materials.window,
      [Math.max(0.12, spec.alongWidth - 0.10), Math.max(0.12, spec.height - 0.08), 0.035],
      0, spec.centerY, -0.045, 'window', 'window',
    );
    facadeBox(
      trim, [spec.alongWidth + 0.16, 0.055, 0.16],
      0, spec.minY - 0.045, 0.055, 'window-sill',
    );
    facadeBox(
      trim, [spec.alongWidth + 0.14, 0.06, 0.11],
      0, spec.maxY + 0.045, 0.035, 'window-lintel',
    );
  }

  addDetails(group, building, materials) {
    const previousMaterials = this.detailMaterials;
    this.detailMaterials = materials;
    try {
      this._addDetails(group, building, materials);
    } finally {
      // Do not leak one building's palette into the next building's roof GLB.
      this.detailMaterials = previousMaterials;
    }
  }

  /**
   * Ground-level dressing shared by procedural facades and GLB shells:
   * even-riser entrance steps bridging the threshold down to the
   * terrain the toes land on (profiled along the door ray).
   */
  /** Door-step spec profiled along the door ray, or null (see above). */
  _doorStepSpec(building, materials) {
    if (!materials.lotHeightSampler || !building.position || building.variant === 'lighthouse') return null;
    const doorSpec = getDoorSpec(building);
    // Terrain profile along the door's facing ray (building-local
    // heights): even risers are sized to the ground at the wall
    // and at the toes, not one sample 2.5m ahead.
    const groundAtLocal = (localZ) => {
      const world = localToWorld(building, doorSpec.x, localZ);
      const y = materials.lotHeightSampler(world.x, world.z);
      return Number.isFinite(y) ? y - building.position.y : NaN;
    };
    return getDoorStepSpec(building, groundAtLocal);
  }

  addGroundDetails(group, building, materials) {
    const id = building.id;
    const trim = materials.trim || materials.plinth || materials.foundation;
    // Entrance steps: on a downhill frontage the threshold (building
    // base = highest corner) floats above the road; stone treads
    // bridge from the door down to the terrain the toes land on.
    // Procedural path only — shells dress the threshold with the
    // `door-stairs` GLB (see _addShellSteps).
    const stepSpec = this._doorStepSpec(building, materials);
    if (stepSpec) {
      const stepMat = materials.foundation || trim;
      for (let i = 0; i < stepSpec.steps.length; i += 1) {
        const step = stepSpec.steps[i];
        this.box(group, stepMat, [step.w, step.h, step.d], [step.x, step.y, step.z],
          `${id}-door-step-${i}`, 'base', 'door-steps');
      }
    }
  }

  /**
   * Entrance steps over a GLB shell: the shared `door-stairs` model
   * (stone treads with trim nosings and stringers) stretched onto the
   * door-step spec bounding box. Falls back to the procedural tread
   * boxes when the part has not loaded, keeping the threshold grounded.
   */
  _addShellSteps(group, building, materials) {
    const stepSpec = this._doorStepSpec(building, materials);
    if (!stepSpec || !stepSpec.steps.length) return;
    const steps = stepSpec.steps;
    const x = steps[0].x;
    const w = steps[0].w;
    let zMin = Infinity;
    let zMax = -Infinity;
    let topY = -Infinity;
    let bottomY = Infinity;
    for (const step of steps) {
      zMin = Math.min(zMin, step.z - step.d / 2);
      zMax = Math.max(zMax, step.z + step.d / 2);
      topY = Math.max(topY, step.topY);
      bottomY = Math.min(bottomY, step.y - step.h / 2);
    }
    const source = this.assetLibrary?.parts?.get('door-stairs');
    const placed = source?.scene && this.asset(group, 'door-stairs', {
      // The canonical flight's origin sits inside its bounds (stringers
      // dip below the toe), so lift by the below-origin fraction.
      position: [x, bottomY - (source.bounds?.min?.[1] || 0) * ((topY - bottomY) / (source.canonical?.height || 1)), (zMin + zMax) / 2],
      size: [w, topY - bottomY, zMax - zMin],
      name: `${building.id}-door-stairs`,
      detail: 'base',
      part: 'door-stairs',
      materials,
    });
    if (placed) return;
    const stepMat = materials.foundation || materials.trim || materials.plinth;
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      this.box(group, stepMat, [step.w, step.h, step.d], [step.x, step.y, step.z],
        `${building.id}-door-step-${i}`, 'base', 'door-steps');
    }
  }

  /**
   * Massing volumes over a GLB shell as real appendage models: the
   * per-civilization `appendage-*` GLBs (open junction side, real
   * window openings) stretched onto the shared interior spec
   * footprint/height, so the volume the player sees is the room the
   * interior pass builds. Cap form inverts the main roof treatment
   * (gable appendage on flat/dome mains, flat appendage on pitched
   * ones), mirroring the procedural capFor rule. Turret and arcade
   * volumes are the matching decorative GLB appendages (no interior
   * spec). When an appendage part has not loaded, the procedural
   * volume is the graceful fallback.
   *
   * Canonical appendage wall boxes (generator): annex-side 2.0x3.0x4.0
   * (x extension, y wall height, z span), annex-rear 4.0x3.0x2.0,
   * bay 2.2x2.6x1.0, penthouse 2.4x2.0x2.2. The size request scales by
   * bounds/wall so caps and plinth overhangs keep their proportions.
   */
  _addShellAppendages(group, building, materials) {
    const massing = building.massing;
    if (!massing || massing.kind === 'none') return;
    const civ = building.civilization;
    const roofStyle = materials.roofStyle || building.roofStyle || 'flat';
    const cap = (roofStyle === 'flat' || roofStyle === 'dome') ? 'gable' : 'flat';
    const place = (partId, canonWall, target, position, mirrorX) => {
      const source = this.assetLibrary?.parts?.get(partId);
      const boundsSize = source?.canonical;
      if (!source?.scene || !boundsSize) return false;
      return this.asset(group, partId, {
        position,
        rotation: [0, 0, 0],
        scale: [mirrorX ? -1 : 1, 1, 1],
        size: [
          target[0] * boundsSize.width / canonWall[0],
          target[1] * boundsSize.height / canonWall[1],
          target[2] * boundsSize.depth / canonWall[2],
        ],
        name: `${building.id}-appendage`,
        detail: 'base',
        part: 'appendage',
        materials,
      });
    };
    let placed = false;
    if (civ && (massing.kind === 'side-annex' || massing.kind === 'rear-annex')) {
      const spec = getAnnexSpec(building);
      if (spec) {
        placed = massing.kind === 'side-annex'
          ? place(`appendage-${civ}-annex-side-${cap}`, [2.0, 3.0, 4.0], [spec.w, spec.h, spec.d], [spec.cx, 0, spec.cz], spec.side < 0)
          : place(`appendage-${civ}-annex-rear-${cap}`, [4.0, 3.0, 2.0], [spec.w, spec.h, spec.d], [spec.cx, 0, spec.cz], spec.side < 0);
      }
    } else if (civ && massing.kind === 'bay-front') {
      // Placement follows the shared bay formulas (identical in the spec
      // and the kit fallback) even when the enterable-bay spec bails out
      // (door-axis clash, GTA facades keep a solid street bay), so the
      // GLB volume always replaces the solid procedural bay over a shell.
      const side = massing.side || 1;
      const bayW = Math.min(Math.max(building.width * 0.36, 1.6), 2.7);
      const bayD = massing.extension || 0.85;
      const bayH = Math.min(Math.max(building.height * 0.58, 2.2), Math.max(2.2, building.height - 0.5));
      placed = place(`appendage-${civ}-bay-${cap}`, [2.2, 2.6, 1.0],
        [bayW, bayH, bayD],
        [side * (building.width / 2 - bayW / 2 - 0.3), 0, building.depth / 2 + bayD / 2 - 0.06],
        side < 0);
    } else if (civ && massing.kind === 'penthouse') {
      // Placement follows the shared penthouse formulas (spec.pw/pd/ph/
      // cx/cz/floorY) even when the enterable-room spec itself bails out
      // (short flight run), so the GLB volume always replaces the solid
      // procedural penthouse box over a shell.
      const pw = building.width * 0.44;
      const pd = building.depth * 0.42;
      const ph = Math.min(Math.max(building.height * 0.3, 1.7), 2.4);
      const floorY = roofStyle === 'flat' ? building.height - 0.06 : building.height + 0.18;
      placed = place(`appendage-${civ}-penthouse`, [2.4, 2.0, 2.2],
        [pw, ph, pd], [building.width * 0.1, floorY, -building.depth * 0.14], false);
    } else if (civ && massing.kind === 'turret') {
      // Canonical turret: shaft diameter 1.3, drum top y=4.15, apex 5.0.
      // Placement mirrors the procedural turret formulas: shaft from
      // y=-0.3, drum top at H+1.1, shaft radius clamped from the plan.
      const tr = Math.min(Math.max(Math.min(building.width, building.depth) * 0.105, 0.5), 0.8);
      for (const corner of massing.corners || []) {
        const one = place(`appendage-${civ}-turret`, [1.3, 4.15, 1.3],
          [2 * tr, building.height + 1.4, 2 * tr],
          [corner * (building.width / 2 - tr * 0.38), -0.3, building.depth / 2 - tr * 0.38], false);
        placed = placed || one;
      }
    } else if (civ && massing.kind === 'arcade') {
      // Canonical arcade: roof length 4.0, column tops y=2.45 at z=+0.33.
      // Columns land 0.78m proud of the front wall (procedural rhythm):
      // depth scale 1.15 puts the column line at D/2 + 0.78.
      const topY = Math.min(building.height - 0.35, 2.55);
      const source = this.assetLibrary?.parts?.get(`appendage-${civ}-arcade`);
      if (source?.scene && source.canonical) {
        const depthScale = 1.15;
        placed = this.asset(group, `appendage-${civ}-arcade`, {
          position: [0, 0, building.depth / 2 + 0.78 - 0.33 * depthScale],
          rotation: [0, 0, 0],
          size: [
            building.width * 0.9 * source.canonical.width / 4.0,
            topY * source.canonical.height / 2.45,
            source.canonical.depth * depthScale,
          ],
          name: `${building.id}-appendage`,
          detail: 'base',
          part: 'appendage',
          materials,
        });
      }
    }
    if (!placed) this._addMassing(group, building, materials);
  }

  /**
   * Place a civilization GLB shell (whole-building model) scaled to the
   * footprint: the manifest pivot lands the model's doorway on the
   * building origin, so the collision/interior door (centered by the
   * layout for shell civilizations) meets the model's own opening.
   * Falls back through the part chain; returns false when no listed
   * part is loaded, leaving the caller on the procedural path. Ground
   * details (entrance steps) still dress the model's threshold.
   */
  shell(group, building, partIds, materials) {
    const ids = Array.isArray(partIds) ? partIds : [partIds];
    for (const partId of ids) {
      if (!partId) continue;
      const source = this.assetLibrary?.parts?.get(partId);
      if (!source?.scene) continue;
      const yaw = Number.isFinite(source.yaw) ? source.yaw : 0;
      // A quarter-turn yaw swaps the model's width/depth axes: the size
      // request is expressed in source axes, so swap the targets too.
      const quarterTurn = Math.abs(Math.round(yaw / (Math.PI / 2))) % 2 === 1;
      const footprintScale = 1.14;
      const targetHeight = building.height + Math.max(0.65, building.roofHeight || 0.9);
      const size = quarterTurn
        ? [building.depth * footprintScale, targetHeight, building.width * footprintScale]
        : [building.width * footprintScale, targetHeight, building.depth * footprintScale];
      const placed = this.asset(group, partId, {
        position: [0, 0, 0],
        rotation: [0, yaw, 0],
        size,
        name: `${building.id}-shell`,
        detail: 'base',
        part: 'shell',
        materials,
      });
      if (!placed) continue;
      group.userData.buildingKitVersion = BUILDING_KIT_VERSION;
      group.userData.buildingKitModular = true;
      const previousMaterials = this.detailMaterials;
      this.detailMaterials = materials;
      try {
        // Annex/bay/penthouse volumes grow beyond the shell footprint as
        // GLB appendage models fitted to the shared interior spec
        // (junction-variant shells carve the doorway where they meet the
        // main wall; turret/arcade wear their GLB appendages too), and
        // the threshold wears the door-stairs GLB instead of step boxes.
        this._addShellAppendages(group, building, materials);
        this._addShellSteps(group, building, materials);
      } finally {
        this.detailMaterials = previousMaterials;
      }
      return true;
    }
    return false;
  }

  _addDetails(group, building, materials) {
    group.userData.buildingKitVersion = BUILDING_KIT_VERSION;
    group.userData.buildingKitModular = true;
    const id = building.id;
    const variant = hash32(id, 'building-kit-v1', building.wallTone || 0);
    const isCourtyard = building.type === 'courtyard' || building.type === 'manor';
    const doorX = isCourtyard ? 0 : (building.doorOffset || 0);
    const frontZ = building.depth / 2 + 0.11;
    const trim = materials.trim || materials.plinth || materials.foundation;
    const plinthMaterial = materials.plinth || trim;
    const roofStyle = materials.roofStyle || building.roofStyle || 'flat';

    // Civilization ornaments: the signature crown each civilization
    // wears on its skyline. Pure visual dressing above the roof line;
    // footprints, interiors and collision never see these.
    const civ = building.civilization;
    if (civ && building.type !== 'courtyard' && building.type !== 'manor') {
      const W = building.width;
      const D = building.depth;
      const H = building.height;
      const roofH = Math.max(0.65, building.roofHeight || 0.9);
      const glassMat = materials.windowLit || materials.window || trim;
      const glowMat = materials.light || glassMat;
      const metalMat = materials.metal || trim;
      if (civ === 'magic' && (roofStyle === 'spire' || roofStyle === 'pagoda' || roofStyle === 'jagged')) {
        for (let i = 0; i < 3; i += 1) {
          const sx = i === 1 ? 0 : (i === 0 ? -1 : 1);
          const hgt = 0.55 + hashUnit(id, 'civ-crystal', i) * 0.5;
          this.cylinder(group, glassMat, [0.02, 0.13], hgt, 6,
            [sx * W * 0.34, H + roofH * 0.35 + hgt / 2, D * 0.3],
            `${id}-civ-crystal-${i}`, 'base', 'civ-ornament', [0.28, 0, -sx * 0.35]);
        }
      } else if (civ === 'xianxia' && (roofStyle === 'sweep' || roofStyle === 'pagoda')) {
        for (const sx of [-1, 1]) {
          this.cylinder(group, trim, [0.03], 0.34, 6,
            [sx * (W / 2 - 0.15), H + 0.02, D / 2 + 0.3], `${id}-civ-lantern-rod-${sx}`, 'base', 'civ-ornament');
          this.sphere(group, glowMat, 0.17, [sx * (W / 2 - 0.15), H - 0.28, D / 2 + 0.3],
            `${id}-civ-lantern-${sx}`, 'base', 'civ-ornament', [1, 0.85, 1]);
        }
      } else if (civ === 'tech' && (roofStyle === 'slab' || roofStyle === 'flat')) {
        this.cylinder(group, metalMat, [0.035], 1.7, 8,
          [-W / 2 + 0.5, H + 0.95, -D / 2 + 0.5], `${id}-civ-antenna`, 'base', 'civ-ornament');
        this.sphere(group, glowMat, 0.1, [-W / 2 + 0.5, H + 1.85, -D / 2 + 0.5],
          `${id}-civ-antenna-tip`, 'base', 'civ-ornament', [1, 1, 1]);
        this.box(group, glassMat, [W * 0.72, 0.07, 0.06], [0, H + 0.46, D / 2 + 0.12],
          `${id}-civ-glowstrip`, 'base', 'civ-ornament');
      } else if (civ === 'demon' && (roofStyle === 'jagged' || roofStyle === 'spire')) {
        for (const sx of [-1, 1]) {
          this.cylinder(group, trim, [0.02, 0.15], 1.15, 7,
            [sx * W * 0.3, H + roofH * 0.5 + 0.4, D * 0.28],
            `${id}-civ-horn-${sx}`, 'base', 'civ-ornament', [0.45, 0, -sx * 0.55]);
        }
      } else if (civ === 'sacred' && (roofStyle === 'onion' || roofStyle === 'dome' || roofStyle === 'spire')) {
        const radius = Math.min(W, D) * 0.34;
        const finialY = roofStyle === 'spire' ? H + 0.08 + roofH + 0.1
          : roofStyle === 'onion' ? H + 0.52 + radius * 1.3 + radius * 1.05
          : H + 0.4 + radius * 0.85;
        this.sphere(group, trim, 0.15, [0, finialY + 0.12, 0], `${id}-civ-finial`, 'base', 'civ-ornament', [1, 1, 1]);
        this.cylinder(group, trim, [0.02, 0.09], 0.5, 8, [0, finialY + 0.42, 0], `${id}-civ-finial-tip`, 'base', 'civ-ornament');
      }
    }

    this.addGroundDetails(group, building, materials);

    if (!isCourtyard && building.variant !== 'lighthouse' && building.height > 2.5) {
      const drainMaterial = materials.metal || materials.trunk || trim;
      if (drainMaterial) {
        // Gutters on both eaves and downpipes at opposite corners turn the
        // roof edge into working drainage instead of a decorative stripe.
        for (const side of [-1, 1]) {
          this.cylinder(
            group,
            drainMaterial,
            [0.034],
            building.width + 0.08,
            10,
            [0, building.height + 0.03, side * (building.depth / 2 + 0.13)],
            `${id}-gutter`,
            'high',
            'drainpipe',
            [0, 0, Math.PI / 2],
          );
        }
        this.cylinder(
          group,
          drainMaterial,
          [0.026],
          building.height - 0.18,
          12,
          [building.width / 2 + 0.075, building.height / 2, -building.depth / 2 + 0.12],
          `${id}-drainpipe`,
          'high',
          'drainpipe',
        );
        this.cylinder(
          group,
          drainMaterial,
          [0.026],
          building.height - 0.18,
          12,
          [-building.width / 2 - 0.075, building.height / 2, building.depth / 2 - 0.12],
          `${id}-front-drainpipe`,
          'high',
          'drainpipe',
        );
      }
      // Chimney aligned to the ground-floor fireplace (getChimneySpec):
      // the stack rises through the rear slope (or flat slab) directly
      // above the hearth. Pitched roofs without a hearth keep the older
      // decorative stack on selected silhouettes.
      const chimneySpec = getChimneySpec(building);
      const decorativeChimney = (roofStyle === 'gable' || roofStyle === 'hip')
        && !['workshop', 'factory'].includes(building.variant) && variant % 3 === 0;
      if (chimneySpec || decorativeChimney) {
        const chimneyMaterial = trim || plinthMaterial || drainMaterial;
        const chimneyX = chimneySpec ? chimneySpec.x : (roofStyle === 'gable' ? building.width * 0.24 : 0);
        const chimneyZ = chimneySpec ? chimneySpec.z : 0;
        const roofTop = building.height + (building.roofHeight || 0.9);
        const pitched = roofStyle === 'gable' || roofStyle === 'hip';
        const baseY = chimneySpec
          ? (pitched ? building.height + (building.roofHeight || 0.9) * 0.45 : building.height)
          : roofTop;
        const stackH = chimneySpec ? 1.5 : 0.78;
        const stackCY = chimneySpec ? baseY + 0.4 : roofTop + 0.26;
        if (chimneyMaterial) {
          this.trimBox(
            group,
            chimneyMaterial,
            [0.32, stackH, 0.32],
            [chimneyX, stackCY, chimneyZ],
            `${id}-chimney`,
            'high',
            'chimney',
          );
          this.trimBox(
            group,
            chimneyMaterial,
            [0.42, 0.08, 0.42],
            [chimneyX, stackCY + stackH / 2 + 0.04, chimneyZ],
            `${id}-chimney-cap`,
            'high',
            'chimney',
          );
        }
      }
    }

    const windowSpecs = getWindowSpecs(building);
    for (const spec of windowSpecs) {
      // Balcony doors are real openings inside (see getBalconySpec); the
      // facade dressing is the closed door panel below on GTA facades.
      if (!spec.balconyDoor) this.addWindowSpec(group, building, materials, spec, windowSpecs);
    }

    const balconySpec = getBalconySpec(building);
    if (balconySpec && building.variant !== 'villa') {
      const balconyY = balconySpec.y;
      const balconyWidth = balconySpec.width;
      const balconyZ = building.depth / 2 + balconySpec.depth / 2;
      const railMaterial = materials.metal || materials.shutter || trim;
      this.trimBox(group, trim, [balconyWidth, 0.10, balconySpec.depth], [balconySpec.x, balconyY, balconyZ], `${id}-balcony`, 'high', 'balcony');
      for (const x of [-balconyWidth / 2, 0, balconyWidth / 2]) {
        this.cylinder(group, railMaterial, [0.022], 0.62, 8, [balconySpec.x + x, balconyY + 0.33, balconyZ + balconySpec.depth / 2 - 0.06], `${id}-balcony-post`, 'high', 'balcony');
      }
      this.cylinder(group, railMaterial, [0.024], balconyWidth, 8, [balconySpec.x, balconyY + 0.62, balconyZ + balconySpec.depth / 2 - 0.06], `${id}-balcony-rail`, 'high', 'balcony', [0, 0, Math.PI / 2]);
      if (building.gtaInterior) {
        // Solid GTA facade: a closed balcony door panel over the wall.
        this.trimBox(group, materials.door || materials.window, [0.55, 1.4, 0.06], [balconySpec.x, balconyY + 0.72, frontZ - 0.02], `${id}-balcony-door`, 'high', 'window');
      }
    }

    if (building.style === 'island' && building.type !== 'courtyard'
      && !['villa', 'shop', 'lighthouse'].includes(building.variant)
      && materials.roofStyle === 'flat' && building.wallTone === 0) {
      const verandaMaterial = materials.roofVariants?.tile || materials.door;
      const door = getDoorSpec(building);
      const canopyY = Math.min(building.height - 0.08, Math.max(2.55, INTERIOR_FLOOR_HEIGHT + door.height + 0.22));
      const postHeight = Math.max(0.5, canopyY - 0.08);
      for (const side of [-1, 1]) {
        this.box(group, materials.trunk, [0.08, postHeight, 0.08], [doorX + side * 0.65, postHeight / 2, frontZ + 0.48], `${id}-veranda-post`, 'high', 'veranda');
      }
      this.trimBox(group, verandaMaterial, [1.55, 0.07, 0.65], [doorX, canopyY, frontZ + 0.25], `${id}-veranda-roof`, 'high', 'veranda');
    }

    if (building.roofAccess && building.type !== 'dome' && building.variant !== 'lighthouse' && materials.roofStyle === 'flat'
      && building.massing?.kind !== 'penthouse') {
      const x = isCourtyard ? building.width * 0.28 : building.width * 0.22;
      const z = -building.depth * 0.22;
      this.trimBox(group, materials.walls[0], [1.1, 0.9, 1.1], [x, building.height + 0.65, z], `${id}-roof-access`, 'base', 'roof-access');
      this.trimBox(group, materials.door, [0.36, 0.62, 0.05], [x, building.height + 0.56, z + 0.56], `${id}-roof-access-door`, 'high', 'door');
    }

    if (isCourtyard) {
      const { openingWidth, openingDepth } = courtyardDimensions(building);
      const pergolaY = building.height + 0.62;
      for (const side of [-1, 1]) {
        this.box(group, materials.trunk, [0.10, 0.10, openingDepth + 0.4], [side * openingWidth / 2, pergolaY, 0], `${id}-pergola-beam`, 'high', 'pergola');
      }
    }

    if (building.type === 'dome' && building.variant !== 'observatory') {
      const radius = building.domeRadius || Math.min(building.width, building.depth) * 0.3;
      const top = building.height + 0.4 + radius * 0.8;
      this.torus(group, trim, radius * 0.92, 0.055, [0, building.height + 0.43, 0], `${id}-dome-ring`, 'base', 'dome-trim', [Math.PI / 2, 0, 0]);
      this.cylinder(group, trim, [radius * 0.07], 0.34, 8, [0, top + 0.17, 0], `${id}-dome-finial`, 'high', 'dome-trim');
      this.sphere(group, trim, radius * 0.12, [0, top + 0.40, 0], `${id}-dome-finial-ball`, 'high', 'dome-trim', [1, 1, 1]);
    }

    this._addMassing(group, building, materials);
    this.addVariantDetails(group, building, materials);
    if (building.gtaInterior) addExteriorDoorDress(this, group, building, materials);
  }

  /**
   * Build the massing enhancement assigned by assignBuildingMassing: annex
   * wings that turn the rectangle into an L/T footprint, corner turrets, a
   * front bay, a set-back roof penthouse or a front arcade. Annex caps
   * invert the main roof treatment (pitched cap on flat-roofed buildings,
   * flat slab on pitched ones) so one building mixes roof forms. Extents
   * come from the neighbour clearances measured at layout time, and parts
   * are 'base' detail so the silhouette holds at streamed distances.
   */
  _addMassing(group, building, materials) {
    const massing = building.massing;
    if (!massing || massing.kind === 'none') return;
    const id = building.id;
    const W = building.width;
    const D = building.depth;
    const H = building.height;
    const roofStyle = materials.roofStyle || building.roofStyle || 'flat';
    const wallMat = materials.wall || materials.walls?.[0] || materials.plinth || materials.foundation;
    // Annex/bay/turret/penthouse sub-volumes wear the next wall tone so
    // added massing reads as a second layer over the main volume.
    const secondaryMat = materials.wallSecondary || wallMat;
    const trimMat = materials.trim || materials.plinth || materials.foundation;
    const roofMat = materials.roof || materials.roofVariants?.tile || materials.door;
    const windowMat = materials.window;
    const doorMat = materials.door || windowMat;
    if (!wallMat) return;
    const named = (suffix) => `${id}-massing-${suffix}`;
    const box = (material, dims, pos, suffix, rotation = [0, 0, 0]) => (
      this.box(group, material, dims, pos, named(suffix), 'base', 'massing', rotation)
    );
    const cyl = (material, radii, heightValue, segments, pos, suffix, rotation = [0, 0, 0]) => (
      this.cylinder(group, material, radii, heightValue, segments, pos, named(suffix), 'base', 'massing', rotation)
    );
    const addWindow = (dims, pos) => {
      if (windowMat) this.box(group, windowMat, dims, pos, named('window'), 'base', 'massing-window');
    };
    const gabledCap = (cx, cz, w, d, baseY, ridge) => {
      const span = ridge === 'z' ? w : d;
      const run = ridge === 'z' ? d : w;
      const roofH = Math.min(0.95, Math.max(0.45, span * 0.34));
      const prism = this.geometry(key('massing-prism', [span, run, roofH, ridge]), () => {
        const shape = new THREE.Shape();
        shape.moveTo(-span / 2, 0);
        shape.lineTo(span / 2, 0);
        shape.lineTo(0, roofH);
        shape.closePath();
        const geometry = new THREE.ExtrudeGeometry(shape, { depth: run, bevelEnabled: false });
        geometry.translate(0, 0, -run / 2);
        if (ridge === 'x') geometry.rotateY(Math.PI / 2);
        scaleGeometryUVs(geometry, 0.5);
        return geometry;
      });
      this.mesh(group, prism, wallMat, [cx, baseY, cz], named('gable'), 'base', 'massing');
      const overhang = 0.22;
      const slopeLen = Math.hypot(span / 2 + overhang, roofH + 0.06);
      const angle = Math.atan2(roofH + 0.06, span / 2 + overhang);
      const midY = baseY + roofH / 2;
      if (ridge === 'z') {
        for (const s of [-1, 1]) {
          box(roofMat, [slopeLen, 0.055, run + 0.32],
            [cx + s * (span / 2 + overhang) / 2, midY, cz], 'gable-panel', [0, 0, -s * angle]);
        }
      } else {
        for (const s of [-1, 1]) {
          box(roofMat, [run + 0.32, 0.055, slopeLen],
            [cx, midY, cz + s * (span / 2 + overhang) / 2], 'gable-panel', [s * angle, 0, 0]);
        }
      }
    };
    const flatCap = (cx, cz, w, d, baseY) => {
      box(roofMat, [w + 0.24, 0.12, d + 0.24], [cx, baseY + 0.06, cz], 'cap-slab');
      box(trimMat, [w + 0.1, 0.08, d + 0.1], [cx, baseY + 0.15, cz], 'cap-lip');
    };
    const capFor = (cx, cz, w, d, baseY) => {
      if (roofStyle === 'flat' || roofStyle === 'dome') {
        gabledCap(cx, cz, w, d, baseY, d >= w ? 'z' : 'x');
      } else {
        flatCap(cx, cz, w, d, baseY);
      }
    };
    const wingWalls = (cx, cz, w, d, h) => {
      box(secondaryMat, [w, h + 0.4, d], [cx, (h - 0.4) / 2, cz], 'wing');
      box(trimMat, [w + 0.1, 0.34, d + 0.1], [cx, 0.02, cz], 'wing-plinth');
    };

    if (massing.kind === 'side-annex' || massing.kind === 'rear-annex') {
      // Annex wings are real rooms: shell walls with window openings
      // (shared with the interior/collision specs), a doorway carved in
      // the main wall at the junction, and glass set into every opening.
      // The interior pass adds the annex floor, ceiling and furniture, so
      // the wing is enterable from the main room through the junction.
      const spec = getAnnexSpec(building);
      if (!spec) return;
      for (const wall of getAnnexWallRects(building)) {
        box(secondaryMat, [wall.w, wall.maxY - wall.minY, wall.d],
          [wall.x, (wall.minY + wall.maxY) / 2, wall.z], 'wing-wall');
      }
      box(trimMat, [spec.w + 0.1, 0.34, spec.d + 0.1], [spec.cx, 0.02, spec.cz], 'wing-plinth');
      capFor(spec.cx, spec.cz, spec.w, spec.d, spec.h);
      for (const win of spec.windows) {
        addWindow([win.w, win.maxY - win.minY, win.d], [win.x, (win.minY + win.maxY) / 2, win.z]);
      }
      const junctionWin = spec.junction.windowRect;
      if (junctionWin && !spec.junction.windowAdopted) {
        addWindow([junctionWin.w, junctionWin.maxY - junctionWin.minY, junctionWin.d],
          [junctionWin.x, (junctionWin.minY + junctionWin.maxY) / 2, junctionWin.z]);
      }
      return;
    }

    if (massing.kind === 'bay-front') {
      const baySpec = getBaySpec(building);
      if (baySpec) {
        // Enterable bay alcove: shell walls + glass from the shared spec
        // (the interior pass floors it and adds the window seat); the
        // wide opening in the main front wall connects it to the room.
        for (const wall of baySpec.walls) {
          box(secondaryMat, [wall.w, wall.maxY - wall.minY, wall.d],
            [wall.x, (wall.minY + wall.maxY) / 2, wall.z], 'bay-wall');
        }
        box(trimMat, [baySpec.bayW + 0.1, 0.34, baySpec.bayD + 0.1],
          [baySpec.cx, 0.02, D / 2 - 0.06 + (baySpec.bayD + 0.1) / 2], 'bay-plinth');
        capFor(baySpec.cx, baySpec.cz, baySpec.bayW, baySpec.bayD, baySpec.bayH);
        for (const win of baySpec.windows) {
          addWindow([win.w, win.maxY - win.minY, win.d], [win.x, (win.minY + win.maxY) / 2, win.z]);
        }
        return;
      }
      const side = massing.side || 1;
      const bayW = Math.min(Math.max(W * 0.36, 1.6), 2.7);
      const bayD = massing.extension || 0.85;
      const bayH = Math.min(Math.max(H * 0.58, 2.2), Math.max(2.2, H - 0.5));
      const cx = side * (W / 2 - bayW / 2 - 0.3);
      const cz = D / 2 + bayD / 2 - 0.06;
      wingWalls(cx, cz, bayW, bayD, bayH);
      capFor(cx, cz, bayW, bayD, bayH);
      addWindow([bayW * 0.6, 0.8, 0.06], [cx, bayH * 0.55, cz + bayD / 2 + 0.035]);
      addWindow([0.06, 0.8, 0.5], [cx + side * (bayW / 2 + 0.035), bayH * 0.55, cz]);
      return;
    }

    if (massing.kind === 'turret') {
      const tr = Math.min(Math.max(Math.min(W, D) * 0.105, 0.5), 0.8);
      for (const side of massing.corners || []) {
        const cx = side * (W / 2 - tr * 0.38);
        const cz = D / 2 - tr * 0.38;
        cyl(secondaryMat, [tr, tr * 1.08], H + 0.5, 14, [cx, (H + 0.5) / 2 - 0.3, cz], 'turret');
        cyl(secondaryMat, [tr * 0.8, tr * 0.86], 1.1, 14, [cx, H + 0.55, cz], 'turret-top');
        cyl(roofMat, [0.04, tr * 1.02], tr * 1.25, 12, [cx, H + 1.1 + tr * 0.625, cz], 'turret-cap');
        addWindow([0.18, 0.5, 0.05], [cx, H + 0.55, cz + tr * 0.8 + 0.02]);
      }
      return;
    }

    if (massing.kind === 'penthouse') {
      const pw = W * 0.44;
      const pd = D * 0.42;
      const ph = Math.min(Math.max(H * 0.3, 1.7), 2.4);
      const cx = W * 0.1;
      const cz = -D * 0.14;
      const baseY = roofStyle === 'flat' ? H - 0.06 : H + 0.18;
      const topY = baseY + ph;
      const penthouseSpec = getPenthouseSpec(building);
      if (penthouseSpec) {
        // Enterable penthouse: shell walls + glass from the shared spec;
        // the interior pass adds the flight, floor and ceiling hatch.
        for (const wall of penthouseSpec.walls) {
          box(secondaryMat, [wall.w, wall.maxY - wall.minY, wall.d],
            [wall.x, (wall.minY + wall.maxY) / 2, wall.z], 'penthouse-wall');
        }
        box(trimMat, [pw + 0.24, 0.1, pd + 0.24], [cx, topY + 0.05, cz], 'penthouse-roof');
        for (const win of penthouseSpec.windows) {
          addWindow([win.w, win.maxY - win.minY, win.d], [win.x, (win.minY + win.maxY) / 2, win.z]);
        }
        return;
      }
      box(secondaryMat, [pw, topY - baseY + 0.4, pd], [cx, (topY + baseY - 0.4) / 2, cz], 'penthouse');
      box(trimMat, [pw + 0.24, 0.1, pd + 0.24], [cx, topY + 0.05, cz], 'penthouse-roof');
      if (doorMat) {
        this.box(group, doorMat, [0.5, ph * 0.62, 0.06],
          [cx - pw * 0.22, baseY + 0.12 + ph * 0.31, cz + pd / 2 + 0.035],
          named('penthouse-door'), 'base', 'massing');
      }
      addWindow([0.55, 0.6, 0.06], [cx + pw * 0.24, baseY + ph * 0.58, cz + pd / 2 + 0.035]);
      return;
    }

    if (massing.kind === 'arcade') {
      const topY = Math.min(H - 0.35, 2.55);
      const count = Math.min(Math.max(Math.round(W / 1.5), 3), 6);
      for (let i = 0; i < count; i += 1) {
        const x = count === 1 ? 0 : -W * 0.38 + W * 0.76 * (i / (count - 1));
        cyl(trimMat, [0.09], topY, 10, [x, topY / 2, D / 2 + 0.78], 'arcade-column');
      }
      box(trimMat, [W * 0.86, 0.16, 0.2], [0, topY + 0.08, D / 2 + 0.78], 'arcade-beam');
      box(roofMat, [W * 0.9, 0.07, 1.0], [0, topY + 0.2, D / 2 + 0.45], 'arcade-roof', [-0.05, 0, 0]);
      return;
    }
  }

  addVariantDetails(group, building, materials) {
    return addBuildingVariantDetails(this, group, building, materials);
  }

  get stats() {
    return {
      version: BUILDING_KIT_VERSION,
      geometries: this.geometryCache.size,
      parts: { ...this.partCounts },
    };
  }

  dispose() {
    for (const geometry of this.geometryCache.values()) geometry.dispose();
    this.geometryCache.clear();
    this.partCounts = Object.create(null);
  }
}
