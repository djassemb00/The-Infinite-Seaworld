import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// GLTFExporter uses FileReader for its binary Blob. Node has Blob but not
// FileReader, so provide the small async adapter needed by the exporter.
if (!globalThis.FileReader) {
  globalThis.FileReader = class NodeFileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = buffer;
        this.onloadend?.();
      });
    }

    readAsDataURL(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buffer).toString('base64')}`;
        this.onloadend?.();
      });
    }
  };
}

// The realistic-asset pipeline generates a separate procedural fallback pack.
// Keep the original default for standalone use, while allowing that pipeline
// to assemble the final kit without overwriting its external models.
const outputDirectory = process.env.BUILDING_ASSET_OUTPUT_DIR
  ? pathToFileURL(`${resolve(process.env.BUILDING_ASSET_OUTPUT_DIR)}/`)
  : new URL('../public/models/buildings/', import.meta.url);
await mkdir(outputDirectory, { recursive: true });

const material = (name, color, options = {}) => new THREE.MeshStandardMaterial({
  name,
  color,
  roughness: 0.82,
  metalness: 0,
  ...options,
});
const materials = {
  wood: material('asset-wood', 0x6b4930, { roughness: 0.76 }),
  woodDark: material('asset-wood-dark', 0x3f2b20, { roughness: 0.82 }),
  stone: material('asset-stone', 0xc49a78, { roughness: 0.96 }),
  plaster: material('asset-plaster', 0xe7d7ba, { roughness: 0.94 }),
  glass: material('asset-glass', 0x75aeb5, { roughness: 0.18, metalness: 0.08, transparent: true, opacity: 0.72 }),
  metal: material('asset-metal', 0xb58a4a, { roughness: 0.32, metalness: 0.72 }),
  fabric: material('asset-fabric', 0x8f4f43, { roughness: 0.98 }),
  fabricLight: material('asset-fabric-light', 0xd8c6a5, { roughness: 0.98 }),
  roof: material('asset-roof', 0xb9674c, { roughness: 0.88 }),
  roofDark: material('asset-roof-dark', 0x834737, { roughness: 0.92 }),
  shutter: material('asset-shutter', 0x3f8f8a, { roughness: 0.8 }),
  shutterPainted: material('asset-shutter-painted', 0x5e8577, { roughness: 0.82 }),
};

function mesh(parent, geometry, materialValue, name, position = [0, 0, 0], rotation = [0, 0, 0]) {
  const object = new THREE.Mesh(geometry, materialValue);
  object.name = name;
  object.position.set(...position);
  object.rotation.set(...rotation);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

function box(parent, dimensions, materialValue, name, position, rotation = [0, 0, 0], radius = 0.025) {
  const [width, height, depth] = dimensions;
  const safeRadius = Math.max(0.001, Math.min(radius, width / 2 - 0.001, height / 2 - 0.001, depth / 2 - 0.001));
  // Small architectural parts stay lightweight boxes. Only soft/rounded
  // hero surfaces use a single-segment bevel; this keeps the kit detailed
  // without multiplying millions of vertices across a settlement.
  const geometry = safeRadius >= 0.045
    ? new RoundedBoxGeometry(width, height, depth, 1, safeRadius)
    : new THREE.BoxGeometry(width, height, depth);
  return mesh(parent, geometry, materialValue, name, position, rotation);
}

function cylinder(parent, radii, height, materialValue, name, position, rotation = [0, 0, 0], segments = 16, openEnded = false) {
  const [top, bottom = top] = radii;
  return mesh(parent, new THREE.CylinderGeometry(top, bottom, height, segments, 1, openEnded), materialValue, name, position, rotation);
}

function torus(parent, radius, tube, materialValue, name, position, rotation = [0, 0, 0]) {
  return mesh(parent, new THREE.TorusGeometry(radius, tube, 8, 20), materialValue, name, position, rotation);
}

function makeDoor() {
  const root = new THREE.Group();
  root.name = 'door';
  // Canonical panel: hinge at local (0,0,0), panel extends +X and +Y.
  box(root, [1, 2, 0.08], materials.woodDark, 'door-panel', [0.5, 1, 0], [0, 0, 0], 0.035);
  for (let index = 0; index < 5; index += 1) {
    box(root, [0.17, 1.82, 0.035], materials.wood, `door-plank-${index}`, [0.1 + index * 0.2, 1, 0.055], [0, 0, 0], 0.012);
  }
  for (const [index, y] of [0.58, 1.42].entries()) {
    box(root, [0.64, 0.58, 0.035], materials.woodDark, `door-inset-${index}`, [0.5, y, 0.083], [0, 0, 0], 0.025);
    box(root, [0.52, 0.46, 0.025], materials.wood, `door-inset-face-${index}`, [0.5, y, 0.105], [0, 0, 0], 0.018);
  }
  box(root, [0.86, 0.07, 0.04], materials.woodDark, 'door-brace-low', [0.5, 0.18, 0.11], [0, 0, 0], 0.012);
  box(root, [0.86, 0.07, 0.04], materials.woodDark, 'door-brace-high', [0.5, 1.82, 0.11], [0, 0, 0], 0.012);
  torus(root, 0.072, 0.016, materials.metal, 'door-handle_high', [0.82, 1.0, 0.15]);
  cylinder(root, [0.025], 0.12, materials.metal, 'door-handle-stem_high', [0.82, 1.0, 0.105], [Math.PI / 2, 0, 0], 12);
  for (const y of [0.28, 1.72]) {
    cylinder(root, [0.035], 0.18, materials.metal, 'door-hinge_high', [0.025, y, 0.025], [0, 0, 0], 12);
  }
  return root;
}

function makeWindow({ shutters = false } = {}) {
  const root = new THREE.Group();
  root.name = 'window';
  // One recessed window unit replaces the nine loose runtime trim boxes it
  // used to need. The frame's inner opening is 0.88 m square; the kit scales
  // the whole unit by opening/0.88, so the sill/lintel overhang stays
  // proportional. Bounds are 1.16 x 1.16 x 0.22 m with the glass behind the
  // frame front and only the sill projecting past the facade.
  box(root, [0.88, 0.88, 0.03], materials.glass, 'window-glass', [0, 0, -0.04], [0, 0, 0], 0.008);
  for (const side of [-1, 1]) {
    box(root, [0.07, 1.02, 0.10], materials.stone, 'window-frame-vertical', [side * 0.475, 0, -0.01], [0, 0, 0], 0.018);
    box(root, [1.02, 0.07, 0.10], materials.stone, 'window-frame-horizontal', [0, side * 0.475, -0.01], [0, 0, 0], 0.018);
  }
  box(root, [0.03, 0.88, 0.03], materials.woodDark, 'window-mullion-vertical_high', [0, 0, 0.005], [0, 0, 0], 0.006);
  box(root, [0.88, 0.03, 0.03], materials.woodDark, 'window-mullion-horizontal_high', [0, 0, 0.005], [0, 0, 0], 0.006);
  box(root, [1.16, 0.07, 0.22], materials.stone, 'window-sill', [0, -0.545, 0.03], [0, 0, 0], 0.018);
  box(root, [1.12, 0.07, 0.12], materials.stone, 'window-lintel', [0, 0.545, -0.01], [0, 0, 0], 0.018);
  if (shutters) {
    // Open ledged shutters lie flat on the facade beside the same unit, so a
    // shuttered window is still one authored GLB (merged by material at
    // runtime) instead of extra runtime boxes. Bounds grow from 1.16 m to
    // 2.12 m wide; the kit scales by the 0.88 m core opening either way.
    for (const side of [-1, 1]) {
      box(root, [0.46, 1.04, 0.035], materials.shutterPainted, 'window-shutter-panel', [side * 0.83, 0, 0.12], [0, 0, 0], 0.012);
      for (const y of [-0.36, 0.36]) {
        box(root, [0.4, 0.07, 0.018], materials.shutterPainted, 'window-shutter-batten_high', [side * 0.83, y, 0.147], [0, 0, 0], 0.006);
      }
    }
  }
  return root;
}

function makeWindowShutter() {
  const root = makeWindow({ shutters: true });
  root.name = 'window-shutter';
  return root;
}

function makeDoorArch() {
  const root = new THREE.Group();
  root.name = 'door-arch';
  // One extruded stone surround (two jambs + arched head as a single ring)
  // replaces the three loose door-trim boxes. The rectangular wall opening
  // behind it is unchanged, so collision and enterability are untouched;
  // only the visible portal gains the Mediterranean arch. Canonical size is
  // 1.30 m wide (1.0 m opening + 0.15 m jambs) by 2.15 m high with the arch
  // springing at 1.5 m, anchored bottom-centre at the floor.
  const outerWidth = 1.3;
  const innerWidth = 1.0;
  const springY = 1.5;
  const shape = new THREE.Shape();
  shape.moveTo(-outerWidth / 2, 0);
  shape.lineTo(outerWidth / 2, 0);
  shape.lineTo(outerWidth / 2, springY);
  shape.absarc(0, springY, outerWidth / 2, 0, Math.PI, false);
  shape.lineTo(-outerWidth / 2, 0);
  const hole = new THREE.Path();
  hole.moveTo(-innerWidth / 2, 0);
  hole.lineTo(innerWidth / 2, 0);
  hole.lineTo(innerWidth / 2, springY);
  hole.absarc(0, springY, innerWidth / 2, 0, Math.PI, false);
  hole.lineTo(-innerWidth / 2, 0);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.16, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: 20,
  });
  mesh(root, geometry, materials.stone, 'door-arch-ring', [0, 0, 0]);
  return root;
}

function makeRoofTile() {
  const root = new THREE.Group();
  root.name = 'roof-tile';
  // A low, continuous tile sheet with restrained relief. The old full-round
  // cylinders read as cartoon tubes when scaled to a whole roof; the PBR normal
  // map now supplies the tile curvature without that silhouette.
  box(root, [1, 0.018, 1], materials.roofDark, 'roof-tile-bed', [0, -0.012, 0], [0, 0, 0], 0.001);
  const geometry = new THREE.PlaneGeometry(1, 1, 16, 8);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const z = position.getZ(index);
    const column = ((x + 0.5) * 16) % 1;
    const row = ((z + 0.5) * 8) % 1;
    const relief = 0.010 * Math.cos(column * Math.PI * 2) + 0.006 * (1 - row);
    position.setY(index, 0.012 + relief);
  }
  geometry.computeVertexNormals();
  mesh(root, geometry, materials.roof, 'roof-tile-sheet');
  return root;
}

function makeBed() {
  const root = new THREE.Group();
  root.name = 'bed';
  box(root, [1, 0.18, 2], materials.woodDark, 'bed-frame', [0, 0.18, 0], [0, 0, 0], 0.035);
  box(root, [0.92, 0.22, 1.85], materials.fabricLight, 'bed-mattress', [0, 0.38, 0], [0, 0, 0], 0.07);
  box(root, [1, 0.82, 0.12], materials.wood, 'bed-headboard', [0, 0.52, -0.94], [0, 0, 0], 0.035);
  box(root, [0.66, 0.13, 0.36], materials.fabricLight, 'bed-pillow_high', [0, 0.56, -0.66], [0, 0, 0], 0.06);
  box(root, [0.92, 0.09, 1.0], materials.fabric, 'bed-blanket', [0, 0.53, 0.36], [0, 0, 0], 0.035);
  for (const x of [-0.42, 0.42]) for (const z of [-0.82, 0.82]) {
    box(root, [0.10, 0.18, 0.10], materials.woodDark, 'bed-leg', [x, 0.09, z], [0, 0, 0], 0.015);
  }
  return root;
}

function makeTable() {
  const root = new THREE.Group();
  root.name = 'table';
  box(root, [1, 0.10, 1], materials.wood, 'table-top', [0, 0.95, 0], [0, 0, 0], 0.025);
  for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) {
    box(root, [0.09, 0.90, 0.09], materials.woodDark, 'table-leg', [x, 0.45, z], [0, 0, 0], 0.015);
  }
  box(root, [0.84, 0.07, 0.07], materials.woodDark, 'table-brace', [0, 0.28, -0.42], [0, 0, 0], 0.012);
  box(root, [0.84, 0.07, 0.07], materials.woodDark, 'table-brace', [0, 0.28, 0.42], [0, 0, 0], 0.012);
  return root;
}

function makeShelf() {
  const root = new THREE.Group();
  root.name = 'shelf';
  box(root, [1, 1, 0.08], materials.woodDark, 'shelf-back', [0, 0.5, -0.46], [0, 0, 0], 0.015);
  for (const side of [-1, 1]) box(root, [0.08, 1, 1], materials.wood, 'shelf-side', [side * 0.46, 0.5, 0], [0, 0, 0], 0.015);
  for (const y of [0.18, 0.50, 0.82]) {
    box(root, [0.88, 0.06, 0.90], materials.wood, 'shelf-board', [0, y, 0], [0, 0, 0], 0.012);
    for (let index = 0; index < 4; index += 1) {
      box(root, [0.10, 0.20 + (index % 2) * 0.05, 0.16], index % 2 ? materials.fabric : materials.plaster, 'shelf-book_high', [-0.30 + index * 0.18, y + 0.14, 0.18], [0, 0, 0], 0.008);
    }
  }
  return root;
}

function makeBench() {
  const root = new THREE.Group();
  root.name = 'bench';
  box(root, [1, 0.12, 1], materials.wood, 'bench-seat', [0, 0.64, 0], [0, 0, 0], 0.025);
  box(root, [1, 0.36, 0.09], materials.wood, 'bench-back', [0, 0.82, -0.43], [0, 0, 0], 0.02);
  for (const x of [-0.40, 0.40]) for (const z of [-0.34, 0.34]) {
    box(root, [0.10, 0.62, 0.10], materials.woodDark, 'bench-leg', [x, 0.31, z], [0, 0, 0], 0.015);
  }
  return root;
}

const factories = {
  door: makeDoor,
  window: makeWindow,
  'window-shutter': makeWindowShutter,
  'door-arch': makeDoorArch,
  'roof-tile': makeRoofTile,
  bed: makeBed,
  table: makeTable,
  shelf: makeShelf,
  bench: makeBench,
};
const manifest = {
  schemaVersion: 1,
  generator: 'tools/build-building-assets.mjs',
  description: 'Original detailed modular building parts for The Infinite Seaworld; procedural fallback remains available.',
  parts: [],
};

for (const [id, factory] of Object.entries(factories)) {
  const root = factory();
  const scene = new THREE.Scene();
  scene.name = `building-part-${id}`;
  scene.add(root);
  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(scene);
  if (bounds.isEmpty()) throw new Error(`Could not measure ${id}`);
  const dimensions = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const anchor = id === 'door' ? 'hinge-bottom-left' : id === 'window' || id === 'window-shutter' ? 'center' : 'center-bottom';
  const pivot = id === 'door'
    ? [0, 0, 0]
    : anchor === 'center'
      ? center.toArray()
      : [center.x, bounds.min.y, center.z];
  const nominal = id === 'door'
    ? { width: 1, height: 2, depth: 0.16 }
    : id === 'bed'
      ? { width: 1, height: 1, depth: 2 }
      : { width: 1, height: 1, depth: 1 };
  const exporter = new GLTFExporter();
  const arrayBuffer = await exporter.parseAsync(scene, { binary: true, onlyVisible: true, trs: true });
  const filename = `${id}.glb`;
  await writeFile(new URL(filename, outputDirectory), Buffer.from(arrayBuffer));
  const rounded = (value) => Number(value.toFixed(6));
  manifest.parts.push({
    id,
    file: filename,
    kind: id === 'roof-tile' ? 'roof' : id,
    // `canonical` describes the exported geometry, including small trim and
    // relief. `nominal` retains the architectural slot used by explicit
    // placement code; size-based baking always uses the measured bounds.
    canonical: {
      width: Number(dimensions.x.toFixed(4)),
      height: Number(dimensions.y.toFixed(4)),
      depth: Number(dimensions.z.toFixed(4)),
      anchor,
      pivot: pivot.map(rounded),
    },
    bounds: {
      min: bounds.min.toArray().map(rounded),
      max: bounds.max.toArray().map(rounded),
    },
    nominal,
  });
  console.log(`built ${filename} (${arrayBuffer.byteLength} bytes)`);
}
await writeFile(new URL('manifest.json', outputDirectory), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Built ${manifest.parts.length} original building-part GLB assets.`);
