// Software-render verification shots (no browser in this sandbox):
// builds the real SettlementField (production builders + GLB kit, baked
// batches + dynamic door pivots) and rasterizes chosen viewpoints with a
// tiny CPU renderer. Triangles are distance-filtered around the focus.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SettlementField } from './src/world/Settlements.js';
import { localToWorld } from './src/world/building-geometry.js';
import {
  getDoorRecordFor,
  getDoorSpec,
  getFurnitureSpecs,
  getPartitionSpec,
  partitionDoorKeyFor,
  setDoorOpen,
  updateDoorPivots,
} from './src/world/building-interior.js';
import { installNodeGLTFImageShim } from './tests/helpers/node-gltf.js';

/* ---------- PNG writer ---------- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(rgb, width, height) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- tiny rasterizer with near-plane clipping ---------- */
const colorCache = new Map();
function materialColor(material) {
  if (!material) return [0.7, 0.7, 0.7];
  if (colorCache.has(material.uuid)) return colorCache.get(material.uuid);
  let rgb;
  const c = material.color;
  const nonWhite = c && (c.r < 0.96 || c.g < 0.96 || c.b < 0.96);
  if (nonWhite) {
    rgb = [c.r, c.g, c.b];
  } else {
    let h = 2166136261;
    for (const ch of material.uuid) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    const hue = ((h >>> 0) % 360) / 360;
    const sat = 0.45;
    const val = 0.62;
    const i = Math.floor(hue * 6);
    const f = hue * 6 - i;
    const p = val * (1 - sat);
    const q = val * (1 - sat * f);
    const t = val * (1 - sat * (1 - f));
    rgb = [[val, t, p], [q, val, p], [p, val, t], [p, q, val], [t, p, val], [val, p, q]][i % 6];
  }
  colorCache.set(material.uuid, rgb);
  return rgb;
}

const NEAR_W = 0.06;
function clipNearPlane(points) {
  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    const cur = points[i];
    const prev = points[(i + points.length - 1) % points.length];
    const curIn = cur.w >= NEAR_W;
    const prevIn = prev.w >= NEAR_W;
    if (curIn !== prevIn) {
      const t = (NEAR_W - prev.w) / (cur.w - prev.w);
      out.push(new THREE.Vector4(
        prev.x + (cur.x - prev.x) * t,
        prev.y + (cur.y - prev.y) * t,
        prev.z + (cur.z - prev.z) * t,
        NEAR_W,
      ));
    }
    if (curIn) out.push(cur);
  }
  return out;
}

function render(root, camera, focus, radius, width, height, background) {
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const vp = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    pixels[i * 3] = background[0]; pixels[i * 3 + 1] = background[1]; pixels[i * 3 + 2] = background[2];
  }
  const depth = new Float32Array(width * height).fill(Infinity);
  const lightDir = new THREE.Vector3(-0.35, 0.85, 0.45).normalize();
  const wa = new THREE.Vector3(); const wb = new THREE.Vector3(); const wc = new THREE.Vector3();
  const radiusSq = radius * radius;

  const rasterize = (p0, p1, p2, shade, baseColor) => {
    const sx = [(p0.x / p0.w * 0.5 + 0.5) * width, (p1.x / p1.w * 0.5 + 0.5) * width, (p2.x / p2.w * 0.5 + 0.5) * width];
    const sy = [(1 - (p0.y / p0.w * 0.5 + 0.5)) * height, (1 - (p1.y / p1.w * 0.5 + 0.5)) * height, (1 - (p2.y / p2.w * 0.5 + 0.5)) * height];
    const sz = [p0.z / p0.w, p1.z / p1.w, p2.z / p2.w];
    const invW = [1 / p0.w, 1 / p1.w, 1 / p2.w];
    const zw = [sz[0] * invW[0], sz[1] * invW[1], sz[2] * invW[2]];
    const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
    if (Math.abs(area) < 1e-9) return;
    const minX = Math.max(0, Math.floor(Math.min(...sx)));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(...sx)));
    const minY = Math.max(0, Math.floor(Math.min(...sy)));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(...sy)));
    const r = Math.min(255, Math.round(baseColor[0] * 255 * shade));
    const g = Math.min(255, Math.round(baseColor[1] * 255 * shade));
    const bb = Math.min(255, Math.round(baseColor[2] * 255 * shade));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const w0 = ((sx[1] - x) * (sy[2] - y) - (sx[2] - x) * (sy[1] - y)) / area;
        const w1 = ((sx[2] - x) * (sy[0] - y) - (sx[0] - x) * (sy[2] - y)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const denom = w0 * invW[0] + w1 * invW[1] + w2 * invW[2];
        const z = (w0 * zw[0] + w1 * zw[1] + w2 * zw[2]) / denom;
        const pixel = y * width + x;
        if (z < depth[pixel]) {
          depth[pixel] = z;
          pixels[pixel * 3] = r; pixels[pixel * 3 + 1] = g; pixels[pixel * 3 + 2] = bb;
        }
      }
    }
  };

  root.traverse((object) => {
    if (!object.isMesh || !object.geometry?.getAttribute('position')) return;
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    const baseColor = materialColor(material);
    const pos = object.geometry.getAttribute('position');
    const index = object.geometry.index;
    const triCount = index ? index.count / 3 : pos.count / 3;
    for (let t = 0; t < triCount; t += 1) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      wa.fromBufferAttribute(pos, i0).applyMatrix4(object.matrixWorld);
      wb.fromBufferAttribute(pos, i1).applyMatrix4(object.matrixWorld);
      wc.fromBufferAttribute(pos, i2).applyMatrix4(object.matrixWorld);
      const cx = (wa.x + wb.x + wc.x) / 3 - focus.x;
      const cy = (wa.y + wb.y + wc.y) / 3 - focus.y;
      const cz = (wa.z + wb.z + wc.z) / 3 - focus.z;
      if (cx * cx + cy * cy + cz * cz > radiusSq) continue;
      // wa/wb/wc are already world-space; project with the view-projection
      // matrix only (applying matrixWorld again would double-transform).
      const clip = [wa, wb, wc].map((w) => {
        const p = new THREE.Vector4(w.x, w.y, w.z, 1);
        p.applyMatrix4(vp);
        return p;
      });
      const poly = clipNearPlane(clip);
      if (poly.length < 3) continue;
      const ux = wb.x - wa.x; const uy = wb.y - wa.y; const uz = wb.z - wa.z;
      const vx = wc.x - wa.x; const vy = wc.y - wa.y; const vz = wc.z - wa.z;
      let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const shade = 0.58 + 0.42 * Math.abs(nx * lightDir.x + ny * lightDir.y + nz * lightDir.z);
      for (let k = 1; k + 1 < poly.length; k += 1) {
        rasterize(poly[0], poly[k], poly[k + 1], shade, baseColor);
      }
    }
  });
  return encodePng(pixels, width, height);
}

/* ---------- build the real field ---------- */
const restore = installNodeGLTFImageShim();
const manifest = JSON.parse(await readFile('public/models/buildings/manifest.json', 'utf8'));
const loader = new GLTFLoader();
const parts = new Map();
for (const part of manifest.parts) {
  const data = await readFile(`public/models/buildings/${part.file}`);
  const gltf = await loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  parts.set(part.id, { ...part, scene: gltf.scene });
}
restore();

const field = new SettlementField(new THREE.Scene(), 'SEA-2026', {}, { assetLibrary: { manifest, parts } });
const buildings = field.blueprint.settlement.buildings;
const blue = [135, 181, 214];
const dark = [42, 44, 48];

function worldPoint(building, localX, relY, localZ) {
  const p = localToWorld(building, localX, localZ);
  return new THREE.Vector3(p.x, building.position.y + relY, p.z);
}
function shot(name, cameraPos, lookAt, focus, radius, background) {
  const camera = new THREE.PerspectiveCamera(60, 1280 / 720, 0.05, 600);
  camera.position.copy(cameraPos);
  camera.lookAt(lookAt);
  const png = render(field.group, camera, focus, radius, 1280, 720, background);
  return writeFile(`screenshots/${name}`, png).then(() => console.log(name, 'done'));
}

await mkdir('screenshots', { recursive: true });

// 1+2) GTA facade closed/open
{
  const building = buildings.find((b) => b.gtaInterior && b.variant === 'house');
  const door = getDoorSpec(building);
  const camPos = worldPoint(building, door.x + 2.4, 1.75, building.depth / 2 + 6.5);
  const look = worldPoint(building, door.x, 1.35, building.depth / 2);
  const focus = worldPoint(building, door.x, 1.2, building.depth / 2);
  setDoorOpen(building.id, false);
  updateDoorPivots(1);
  await shot('03-gta-facade-door-closed.png', camPos, look, focus, 16, blue);
  setDoorOpen(building.id, true);
  updateDoorPivots(1);
  await shot('04-gta-facade-door-open.png', camPos, look, focus, 16, blue);
  console.log('gta facade shots:', building.id);
}
// 3+4) embedded interior facing the door (open, then shut)
{
  // widest courtyard embedded building; camera inside the front gallery,
  // off to the side so the courtyard tree stays out of the sightline
  const building = buildings.find((b) => b.id === 'spawn-village-building-19')
    || buildings.filter((b) => !b.gtaInterior && b.type === 'courtyard')
      .sort((a, b2) => b2.width * b2.depth - a.width * a.depth)[0]
    || buildings.find((b) => !b.gtaInterior);
  const door = getDoorSpec(building);
  // raycast-verified clear viewpoint inside the front gallery (2.2m from door)
  const camPos = worldPoint(building, door.x, 1.5, door.z - 2.18);
  const look = worldPoint(building, door.x, 1.1, door.z);
  const focus = worldPoint(building, door.x, 1.2, door.z);
  setDoorOpen(building.id, true);
  updateDoorPivots(1);
  await shot('01-house-interior-door-open.png', camPos, look, focus, 7, dark);
  setDoorOpen(building.id, false);
  updateDoorPivots(1);
  await shot('02-house-interior-door-closed.png', camPos, look, focus, 7, dark);
  console.log('house interior shots:', building.id, building.type, `${building.width.toFixed(1)}x${building.depth.toFixed(1)}`);
}
// 5) boathouse pseudo room with the hull (frame the boat spec from its side)
{
  const real = buildings.find((b) => b.gtaInterior && b.variant === 'boathouse');
  const pseudo = real.gtaInterior;
  const boat = getFurnitureSpecs(pseudo).find((s) => s.kind === 'boat');
  const bx = boat ? boat.x : 0; const bz = boat ? boat.z : -2;
  const camPos = worldPoint(pseudo, bx + 2.6, 1.65, bz + 2.2);
  const look = worldPoint(pseudo, bx - 0.3, 0.8, bz - 0.8);
  await shot('05-boathouse-boat.png', camPos, look, worldPoint(pseudo, bx, 1, bz), 7, dark);
  console.log('boathouse shot:', real.id, `boat at ${bx.toFixed(1)},${bz.toFixed(1)}`);
}
// 6) villa interior: sofa + armchair near fireplace (GTA pseudo room has the sofa)
{
  const real = buildings.find((b) => b.gtaInterior && b.variant === 'villa'
    && getFurnitureSpecs(b.gtaInterior).some((s) => s.kind === 'sofa'));
  const embedded = buildings.find((b) => !b.gtaInterior && b.variant === 'villa'
    && getFurnitureSpecs(b).some((s) => s.kind === 'sofa'));
  const host = real ? real.gtaInterior : embedded;
  if (host) {
    const sofa = getFurnitureSpecs(host).find((s) => s.kind === 'sofa');
    // raycast-verified clear viewpoint beside the sofa (partition ahead)
    const camPos = worldPoint(host, sofa.x + 2.0, 1.6, sofa.z);
    const look = worldPoint(host, sofa.x, 0.6, sofa.z);
    await shot('06-villa-sofa-armchair.png', camPos, look, worldPoint(host, sofa.x, 1, sofa.z), 6, dark);
    console.log('villa shot:', real ? real.id : embedded.id, `sofa at ${sofa.x.toFixed(2)},${sofa.z.toFixed(2)}`);
  } else console.log('06 skipped: no villa with sofa');
}
// 7+8) GTA villa partition door (open, then shut)
{
  const real = buildings.find((b) => b.gtaInterior && b.variant === 'villa');
  const pseudo = real.gtaInterior;
  const partition = getPartitionSpec(pseudo);
  const pkey = partitionDoorKeyFor(pseudo);
  const camPos = worldPoint(pseudo, partition.openingX + 0.7, 1.45, partition.z + 1.5);
  const look = worldPoint(pseudo, partition.openingX - 0.1, 1.05, partition.z);
  const focus = worldPoint(pseudo, partition.openingX, 1.2, partition.z);
  setDoorOpen(pkey, true);
  updateDoorPivots(1);
  await shot('07-partition-door-open.png', camPos, look, focus, 7, dark);
  setDoorOpen(pkey, false);
  updateDoorPivots(1);
  await shot('08-partition-door-closed.png', camPos, look, focus, 7, dark);
  console.log('partition door shots:', real.id, 'key', pkey, 'openingX', partition.openingX.toFixed(2), 'z', partition.z.toFixed(2));
}
field.dispose();
console.log('ALL SHOTS DONE');
