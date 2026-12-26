import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// GLTFExporter uses FileReader for its binary Blob. Node has Blob but not
// FileReader, so provide the small adapter the roof-tile export needs (the
// same shim tools/build-building-assets.mjs uses for the fallback pack).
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

// This is an optional asset-authoring tool, not part of the browser runtime.
// The generated GLBs are checked in so the game does not need glTF Transform,
// ImageMagick, network access, or the staged source files at runtime.
const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const outputDirectory = resolve(repositoryRoot, 'public/models/buildings');
const textureDirectory = resolve(repositoryRoot, 'public/textures/buildings');
const sourceRoot = resolve(process.env.BUILDING_SOURCE_ROOT || '/tmp/building-selected-src');
// Architectural CC0 parts are staged separately (sparse clone of the
// zuujis-cc0 architecture mirror); only the folders used below are needed.
const archSourceRoot = resolve(process.env.BUILDING_ARCH_SOURCE_ROOT || '/tmp/arch-repo');
// The domestic window models are staged separately (sparse checkout of the
// vr-simulation-assets mirror that credits vinish.dev, CC BY 4.0).
const vinishSourceRoot = resolve(process.env.BUILDING_VINISH_SOURCE_ROOT || '/tmp/vrsim');
// The roof-tile panel is harvested from the BabylonJS village inn (single
// fused mesh, CC BY 4.0); only its largest planar roof slope is kept.
const babylonSourceRoot = resolve(process.env.BUILDING_BABYLON_SOURCE_ROOT || '/tmp/babylon-assets');
// Landmark assemblies: the Veracruz lighthouse lantern is a Kenney Castle
// Kit assembly staged from the hans1177/jaewoon-games mirror; the observatory
// dome and the factory chimney are CC0 base meshes from M3-org/base-meshes.
const jaewoonSourceRoot = resolve(
  process.env.BUILDING_JAEWOON_SOURCE_ROOT || '/tmp/jaewoon/roblox-games/mare-essentia/assets/town',
);
const m3SourceRoot = resolve(process.env.BUILDING_M3_SOURCE_ROOT || '/tmp/m3org');
// The observatory telescope is a Google Poly model (CC BY 3.0) staged from
// the tedgoddard/google_poly mirror (flat GLBs named by asset UUID).
const transformPackage = process.env.GLTF_TRANSFORM_PACKAGE || '@gltf-transform/cli@4.5.1';
const workDirectory = await mkdtemp(resolve(tmpdir(), 'seaworld-building-assets-'));

const externalParts = [
  {
    id: 'bed',
    asset: 'vintage_day_bed',
    gltf: 'vintage_day_bed/1k/vintage_day_bed_1k.gltf',
    rotationY: Math.PI / 2,
    simplifyRatio: 0.55,
    simplifyError: 0.002,
  },
  {
    id: 'table',
    asset: 'wooden_table_02',
    gltf: 'wooden_table_02/1k/wooden_table_02_1k.gltf',
    rotationY: 0,
    simplifyRatio: 1,
  },
  {
    id: 'shelf',
    asset: 'painted_wooden_shelves',
    gltf: 'painted_wooden_shelves/1k/painted_wooden_shelves_1k.gltf',
    rotationY: 0,
    simplifyRatio: 0.75,
    simplifyError: 0.0015,
  },
  {
    id: 'bench',
    asset: 'painted_wooden_bench',
    gltf: 'painted_wooden_bench/1k/painted_wooden_bench_1k.gltf',
    rotationY: 0,
    simplifyRatio: 0.75,
    simplifyError: 0.0015,
  },
];

// Real architectural parts replace the procedural door/window units where a
// suitable model exists. PolyHaven has no domestic window or roof-tile
// model, so the rollershutter window serves only the industrial variants
// and the domestic windows/roof panel come from the CC BY sources below.
// The castle door scene is split: its stone frame is the arched surround on
// every facade, and one leaf (fitted to the 1x2 m hinge slot) is the door
// panel.
const architecturalParts = [
  {
    id: 'door',
    asset: 'large_castle_door',
    gltf: 'large_castle_door/1k/large_castle_door_1k.gltf',
    sourceRoot: archSourceRoot,
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-architecture',
    keepNodes: ['large_castle_door_left'],
    simplifyRatio: 0.6,
    simplifyError: 0.002,
    fit: { width: 1.0, height: 2.0 },
    anchor: 'hinge-bottom-left',
    note: 'Left leaf only, fitted to the 1x2 m hinge slot; the panel is placed open by the kit.',
  },
  {
    id: 'door-arch',
    asset: 'large_castle_door',
    gltf: 'large_castle_door/1k/large_castle_door_1k.gltf',
    sourceRoot: archSourceRoot,
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-architecture',
    keepNodes: ['large_castle_door_frame'],
    simplifyRatio: 0.7,
    simplifyError: 0.002,
    anchor: 'center-bottom',
    note: 'Stone frame only, used as the arched doorway surround on every facade.',
  },
  {
    id: 'window-industrial',
    asset: 'rollershutter_window_01',
    gltf: 'rollershutter_window_01/1k/rollershutter_window_01_1k.gltf',
    sourceRoot: archSourceRoot,
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-architecture',
    keepNodes: ['rollershutter_window_01'],
    simplifyRatio: 0.7,
    simplifyError: 0.002,
    anchor: 'center',
    note: 'Plain (non-graffiti) shutter node; used for factory and workshop facades only.',
  },
];

// Domestic windows come from the vinish.dev Casement Window (CC BY 4.0),
// mirrored by claudia-sdl/vr-simulation-assets. The plain unit keeps its
// casements closed; the shuttered unit opens both casements 35 degrees
// outward so the glazed sashes stand ajar like Mediterranean shutters.
// Material names are retagged so the runtime palette can retint the painted
// frame to the city trim and the glass to the shared window glass.
const vinishParts = [
  {
    id: 'window',
    gltf: 'casement-window.glb',
    simplifyRatio: 0.85,
    simplifyError: 0.001,
    openCasements: false,
    anchor: 'center',
    note: 'Casement Window by vinish.dev (CC BY 4.0); Paint_Sage retagged to the painted-window palette role.',
  },
  {
    id: 'window-shutter',
    gltf: 'casement-window.glb',
    simplifyRatio: 0.85,
    simplifyError: 0.001,
    openCasements: true,
    anchor: 'center',
    note: 'Same vinish.dev Casement Window with both casements opened 35 degrees outward: the glazed sashes stand ajar and read as open shutters from street angles, without leaving a bare opening.',
  },
];

// Roof tile: the largest planar roof slope harvested from the BabylonJS
// village inn (Kammertonus, CC BY 4.0). The inn is one fused mesh textured
// from a flat-colour swatch atlas; triangles whose UVs land in the orange
// roof swatches form the candidate set, and the best planar, slope-tilted
// connected panel is flattened into the unit tile sheet the kit scales
// across gable slopes. The material is retagged asset-roof so the current
// roof palette (with its tile photograph) applies at runtime.
const roofTileSpec = {
  id: 'roof-tile',
  gltf: 'meshes/villagePack/inn/inn.glb',
  anchor: 'center',
  // Measured from the inn atlas: the main roof swatch sits at u 0.76-0.98,
  // v 0.02-0.23 (glTF v origin is the image top); a second slope swatch
  // occupies u 0.51-0.98, v 0.64-0.89. UV u wraps (raw range reaches 2.62),
  // so classification uses u mod 1.
  uvRects: [
    [0.755, 0.985, 0.015, 0.240],
    [0.500, 0.985, 0.630, 0.895],
  ],
  note: 'Largest planar roof slope harvested from the BabylonJS village inn (Kammertonus, CC BY 4.0), flattened to a unit tile sheet.',
};

// Landmark assemblies (CC0): the lighthouse lantern room is harvested from
// the Veracruz lighthouse (Kenney Castle Kit parts reassembled by Jaewoon
// Games) by keeping only its gallery/columns/fixture/roof nodes; the
// observatory dome and the factory chimney are M3-org base meshes. The dome
// and chimney sources are Z-up and millimetre-scale, so their nodes are
// rotated to Y-up and scaled to metre size; the dome also gets its
// telescope slit cut along +Z. Materials are retagged to runtime palette
// roles (asset-dome / asset-stone) where the kit has a matching role.
// The Veracruz lantern is re-proportioned before harvesting: thicker
// columns and a narrower, steeper roof cap, with the roof surface retagged
// to the runtime roof palette (its source colormap paints the cone blue,
// which read as a garden gazebo on the tower shaft).
const lanternColumnScales = Object.fromEntries(
  Array.from({ length: 6 }, (_, index) => [`lantern_room_column_${index}`, [1.0, 0.76, 1.0]]),
);
const landmarkParts = [
  {
    id: 'lighthouse-lantern',
    gltf: 'veracruz_bld_lighthouse.glb',
    sourceRoot: jaewoonSourceRoot,
    keepNodes: [
      'projecting_lantern_gallery',
      'lantern_room_column_0',
      'lantern_room_column_1',
      'lantern_room_column_2',
      'lantern_room_column_3',
      'lantern_room_column_4',
      'lantern_room_column_5',
      'central_lantern_fixture',
      'terracotta_tinted_roof',
    ],
    nodeScales: {
      ...lanternColumnScales,
      central_lantern_fixture: [1.6, 0.47, 1.6],
      terracotta_tinted_roof: [1.38, 0.88, 1.38],
    },
    retagNodes: {
      projecting_lantern_gallery: 'asset-stone',
      central_lantern_fixture: 'asset-glass',
      terracotta_tinted_roof: 'asset-roof',
    },
    anchor: 'center-bottom',
    asset: 'Veracruz lighthouse lantern assembly',
    author: 'Kenney (original); Jaewoon Games (assembly)',
    page: 'https://kenney.nl/assets/castle-kit',
    mirror: 'https://github.com/hans1177/jaewoon-games',
    note: 'Lantern-room nodes only (projecting gallery, six columns, central fixture, terracotta roof), harvested from the CC0 Veracruz lighthouse assembly with thicker columns and a narrower, steeper roof cap; the roof surface is retagged to the runtime roof palette. The procedural primitive lantern stack remains the runtime fallback.',
  },
  {
    id: 'observatory-dome',
    gltf: 'models/dome/dome.glb',
    sourceRoot: m3SourceRoot,
    nodeName: 'dome',
    rotateX: -Math.PI / 2,
    scale: 400,
    slit: true,
    retag: { basic: 'asset-dome-metal' },
    anchor: 'center-bottom',
    asset: 'Dome',
    author: 'Tim Steer / The Base Mesh; glTF conversion by M3-org',
    page: 'https://github.com/M3-org/base-meshes',
    mirror: 'https://github.com/M3-org/base-meshes',
    note: 'CC0 hemispherical dome rotated from Z-up to Y-up and scaled to a 2 m unit; a telescope slit (half-angle 0.30 rad about +Z) is cut through the shell so the kit telescope tube can protrude. The surface is retagged to the runtime pale-dome role (limewash plaster) so the dome reads as a white observatory shell rather than a ceramic bathhouse dome.',
  },
  {
    id: 'factory-chimney',
    gltf: 'models/roll_top_chimney/roll_top_chimney.glb',
    sourceRoot: m3SourceRoot,
    nodeName: 'roll_top_chimney',
    rotateX: -Math.PI / 2,
    scale: 100,
    retag: { basic: 'asset-stone' },
    anchor: 'center-bottom',
    asset: 'Roll-top chimney',
    author: 'Tim Steer / The Base Mesh; glTF conversion by M3-org',
    page: 'https://github.com/M3-org/base-meshes',
    mirror: 'https://github.com/M3-org/base-meshes',
    note: 'CC0 round roll-top chimney rotated from Z-up to Y-up and scaled to metre size; used for factory and workshop roofs.',
  },
];

const textureMaps = [
  {
    repo: 'ambientcg-materials-roofing-tiles',
    asset: 'RoofingTiles006',
    source: 'RoofingTiles006/1K-JPG/RoofingTiles006_1K-JPG_Color.jpg',
    output: 'roof_color.jpg',
    manifest: '/tmp/roofing-manifest.tsv',
    color: true,
    brightness: 110,
    saturation: 45,
  },
  {
    repo: 'ambientcg-materials-roofing-tiles',
    asset: 'RoofingTiles006',
    source: 'RoofingTiles006/1K-JPG/RoofingTiles006_1K-JPG_NormalGL.jpg',
    output: 'roof_normal.jpg',
    manifest: '/tmp/roofing-manifest.tsv',
  },
  {
    repo: 'ambientcg-materials-roofing-tiles',
    asset: 'RoofingTiles006',
    source: 'RoofingTiles006/1K-JPG/RoofingTiles006_1K-JPG_Roughness.jpg',
    output: 'roof_rough.jpg',
    manifest: '/tmp/roofing-manifest.tsv',
  },
  {
    repo: 'ambientcg-materials-painted-plaster',
    asset: 'PaintedPlaster001',
    source: 'PaintedPlaster001/1K-JPG/PaintedPlaster001_1K-JPG_Color.jpg',
    output: 'plaster_color.jpg',
    manifest: '/tmp/painted-plaster-manifest.tsv',
    color: true,
    grayscale: true,
    multiply: 1.55,
  },
  {
    repo: 'ambientcg-materials-painted-plaster',
    asset: 'PaintedPlaster001',
    source: 'PaintedPlaster001/1K-JPG/PaintedPlaster001_1K-JPG_NormalGL.jpg',
    output: 'plaster_normal.jpg',
    manifest: '/tmp/painted-plaster-manifest.tsv',
  },
  {
    repo: 'ambientcg-materials-painted-plaster',
    asset: 'PaintedPlaster001',
    source: 'PaintedPlaster001/1K-JPG/PaintedPlaster001_1K-JPG_Roughness.jpg',
    output: 'plaster_rough.jpg',
    manifest: '/tmp/painted-plaster-manifest.tsv',
  },
  {
    repo: 'polyhaven-textures-stone-4',
    asset: 'stone_block_wall',
    source: 'stone_block_wall/1k/stone_block_wall_diff_1k.jpg',
    output: 'masonry_color.jpg',
    manifest: '/tmp/stone-manifest.tsv',
    color: true,
    saturation: 70,
  },
  {
    repo: 'polyhaven-textures-stone-4',
    asset: 'stone_floor',
    source: 'stone_floor/1k/stone_floor_diff_1k.jpg',
    output: 'stone_color.jpg',
    manifest: '/tmp/stone-manifest.tsv',
    color: true,
    saturation: 75,
  },
  {
    repo: 'polyhaven-textures-wood',
    asset: 'dark_wooden_planks',
    source: 'dark_wooden_planks/1k/dark_wooden_planks_diff_1k.jpg',
    output: 'wood_color.jpg',
    manifest: '/tmp/wood-manifest.tsv',
    color: true,
    saturation: 80,
  },
  {
    repo: 'polyhaven-textures-wood',
    asset: 'dark_wooden_planks',
    source: 'dark_wooden_planks/1k/dark_wooden_planks_nor_gl_1k.jpg',
    output: 'wood_normal.jpg',
    manifest: '/tmp/wood-manifest.tsv',
  },
  {
    repo: 'polyhaven-textures-wood',
    asset: 'dark_wooden_planks',
    source: 'dark_wooden_planks/1k/dark_wooden_planks_rough_1k.jpg',
    output: 'wood_rough.jpg',
    manifest: '/tmp/wood-manifest.tsv',
  },
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

function transform(args) {
  run('npx', ['--yes', transformPackage, ...args]);
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function manifestRows(file) {
  if (!file) return new Map();
  const rows = new Map();
  const text = await readFile(file, 'utf8');
  for (const line of text.trim().split('\n').slice(1)) {
    const [path, bytes, sha256] = line.split('\t');
    rows.set(path, { path, bytes: Number(bytes), sha256 });
  }
  return rows;
}

function readGlb(file) {
  const data = requireReadFileSync(file);
  if (data.toString('ascii', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2) {
    throw new Error(`Not a glTF 2.0 binary: ${file}`);
  }
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < data.length) {
    const length = data.readUInt32LE(offset);
    const type = data.readUInt32LE(offset + 4);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    if (type === 0x004e4942) bin = chunk;
    offset += 8 + length;
  }
  if (!json) throw new Error(`GLB JSON chunk is missing: ${file}`);
  return { json, bin: bin || Buffer.alloc(0) };
}

// Kept separate from the async filesystem API so readGlb remains a small,
// synchronous helper used by the GLB chunk writer below.
import { readFileSync as requireReadFileSync } from 'node:fs';

function writeGlb(file, { json, bin }) {
  const jsonData = Buffer.from(`${JSON.stringify(json)}\n`, 'utf8');
  const jsonPadding = (4 - (jsonData.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonData, Buffer.alloc(jsonPadding, 0x20)]);
  const binPadding = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPadding)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return writeFile(file, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]));
}

function localMatrix(node) {
  if (node.matrix) return new THREE.Matrix4().fromArray(node.matrix);
  const position = new THREE.Vector3(...(node.translation || [0, 0, 0]));
  const quaternion = new THREE.Quaternion(...(node.rotation || [0, 0, 0, 1]));
  const scale = new THREE.Vector3(...(node.scale || [1, 1, 1]));
  return new THREE.Matrix4().compose(position, quaternion, scale);
}

function boundsOfGlb(file) {
  const { json } = readGlb(file);
  const minimum = new THREE.Vector3(Infinity, Infinity, Infinity);
  const maximum = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const scene = json.scenes?.[json.scene || 0];
  if (!scene) throw new Error(`GLB scene is missing: ${file}`);
  const visit = (index, parent) => {
    const node = json.nodes[index];
    const world = parent.clone().multiply(localMatrix(node));
    if (node.mesh !== undefined) {
      for (const primitive of json.meshes[node.mesh].primitives || []) {
        const accessor = json.accessors[primitive.attributes.POSITION];
        if (!accessor?.min || !accessor?.max) continue;
        for (const x of [accessor.min[0], accessor.max[0]]) {
          for (const y of [accessor.min[1], accessor.max[1]]) {
            for (const z of [accessor.min[2], accessor.max[2]]) {
              const point = new THREE.Vector3(x, y, z).applyMatrix4(world);
              minimum.min(point);
              maximum.max(point);
            }
          }
        }
      }
    }
    for (const child of node.children || []) visit(child, world);
  };
  for (const index of scene.nodes || []) visit(index, new THREE.Matrix4());
  if (!Number.isFinite(minimum.x) || !Number.isFinite(maximum.x)) {
    throw new Error(`Could not determine POSITION bounds: ${file}`);
  }
  return { minimum: minimum.toArray(), maximum: maximum.toArray() };
}

async function rotateScene(file, rotationY) {
  if (!rotationY) return;
  const pack = readGlb(file);
  const { json } = pack;
  const scene = json.scenes?.[json.scene || 0];
  if (!scene) throw new Error(`Cannot rotate a GLB without a scene: ${file}`);
  const half = rotationY / 2;
  const wrapper = {
    name: 'canonical-bottom-center',
    rotation: [0, Math.sin(half), 0, Math.cos(half)],
    children: scene.nodes || [],
  };
  json.nodes.push(wrapper);
  scene.nodes = [json.nodes.length - 1];
  await writeGlb(file, pack);
}

async function isolateSceneNodes(file, keepNames) {
  const pack = readGlb(file);
  const { json } = pack;
  const scene = json.scenes?.[json.scene || 0];
  if (!scene) throw new Error(`Cannot isolate nodes without a scene: ${file}`);
  const kept = (scene.nodes || []).filter((index) => keepNames.includes(json.nodes[index]?.name));
  if (!kept.length) throw new Error(`None of ${keepNames.join(', ')} found at the scene root of ${file}`);
  scene.nodes = kept;
  await writeGlb(file, pack);
}

async function wrapFit(file, rootInverse, fit) {
  // Fit in the kept node's local space: the wrapper cancels the node's own
  // world transform (the scanned leaf sits ajar by a few degrees) so the
  // exported geometry is axis-aligned in its slot. Corner-box bounds then
  // match the tight measured bounds the runtime kit normalizes by.
  const pack = readGlb(file);
  const { json } = pack;
  const scene = json.scenes?.[json.scene || 0];
  const minimum = new THREE.Vector3(Infinity, Infinity, Infinity);
  const maximum = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  // Bounds in the root node's local space: the root's own transform is
  // excluded (the wrapper cancels it), descendants keep theirs.
  const visit = (index, parent, isRoot = false) => {
    const node = json.nodes[index];
    const world = parent.clone().multiply(localMatrix(node));
    const basis = isRoot ? parent : world;
    if (node.mesh !== undefined) {
      for (const primitive of json.meshes[node.mesh].primitives || []) {
        const accessor = json.accessors[primitive.attributes.POSITION];
        if (!accessor?.min || !accessor?.max) continue;
        for (const x of [accessor.min[0], accessor.max[0]]) {
          for (const y of [accessor.min[1], accessor.max[1]]) {
            for (const z of [accessor.min[2], accessor.max[2]]) {
              const point = new THREE.Vector3(x, y, z).applyMatrix4(basis);
              minimum.min(point);
              maximum.max(point);
            }
          }
        }
      }
    }
    for (const child of node.children || []) visit(child, world);
  };
  for (const index of scene?.nodes || []) visit(index, new THREE.Matrix4(), true);
  if (!Number.isFinite(minimum.x)) throw new Error(`Could not measure local bounds: ${file}`);
  const size = maximum.clone().sub(minimum);
  const scaleX = fit.width / size.x;
  const scaleY = fit.height / size.y;
  const matrix = new THREE.Matrix4()
    .makeTranslation(
      -scaleX * minimum.x,
      -scaleY * minimum.y,
      -(minimum.z + maximum.z) / 2,
    )
    .multiply(new THREE.Matrix4().makeScale(scaleX, scaleY, 1))
    .multiply(rootInverse);
  if (!scene) throw new Error(`Cannot wrap a GLB without a scene: ${file}`);
  json.nodes.push({
    name: 'canonical-fit',
    matrix: matrix.toArray(),
    children: scene.nodes || [],
  });
  scene.nodes = [json.nodes.length - 1];
  await writeGlb(file, pack);
}

async function makeArchitecturalPart(spec) {
  const input = resolve(spec.sourceRoot || sourceRoot, spec.gltf);
  await readFile(input); // Fail before changing the checked-in kit if staging is incomplete.
  const copy = resolve(workDirectory, `${spec.id}-copy.glb`);
  const resized = resolve(workDirectory, `${spec.id}-resized.glb`);
  const welded = resolve(workDirectory, `${spec.id}-welded.glb`);
  const simplified = resolve(workDirectory, `${spec.id}-simplified.glb`);
  const isolated = resolve(workDirectory, `${spec.id}-isolated.glb`);
  const pruned = resolve(workDirectory, `${spec.id}-pruned.glb`);
  const output = resolve(workDirectory, `${spec.id}.glb`);
  transform(['copy', input, copy]);
  transform(['resize', copy, resized, '--width', '512', '--height', '512']);
  transform(['weld', resized, welded]);
  if (spec.simplifyRatio < 1) {
    transform([
      'simplify', welded, simplified,
      '--ratio', String(spec.simplifyRatio),
      '--error', String(spec.simplifyError ?? 0.001),
    ]);
  } else {
    await copyFile(welded, simplified);
  }
  await copyFile(simplified, isolated);
  await isolateSceneNodes(isolated, spec.keepNodes);
  transform(['prune', isolated, pruned]);
  await copyFile(pruned, output);
  if (spec.fit) {
    const { json } = readGlb(output);
    const rootIndex = json.scenes?.[json.scene || 0]?.nodes?.[0];
    if (rootIndex === undefined) throw new Error(`No scene root to fit: ${spec.id}`);
    const rootInverse = localMatrix(json.nodes[rootIndex]).clone().invert();
    await wrapFit(output, rootInverse, spec.fit);
  }
  const bounds = boundsOfGlb(output);
  const size = bounds.maximum.map((value, index) => value - bounds.minimum[index]);
  const center = bounds.minimum.map((value, index) => (value + bounds.maximum[index]) / 2);
  const rounded = (value) => Number(value.toFixed(6));
  const pivot = spec.anchor === 'hinge-bottom-left'
    ? [0, 0, 0]
    : spec.anchor === 'center'
      ? center.map(rounded)
      : [center[0], bounds.minimum[1], center[2]].map(rounded);
  await copyFile(output, resolve(outputDirectory, `${spec.id}.glb`));
  return {
    bounds: {
      min: bounds.minimum.map(rounded),
      max: bounds.maximum.map(rounded),
    },
    canonical: {
      width: Number(size[0].toFixed(4)),
      height: Number(size[1].toFixed(4)),
      depth: Number(size[2].toFixed(4)),
      anchor: spec.anchor,
      pivot,
    },
  };
}

function canonicalResult(file, anchor, pivotOverride = null) {
  const bounds = boundsOfGlb(file);
  const size = bounds.maximum.map((value, index) => value - bounds.minimum[index]);
  const center = bounds.minimum.map((value, index) => (value + bounds.maximum[index]) / 2);
  const rounded = (value) => Number(value.toFixed(6));
  const pivot = pivotOverride
    ? pivotOverride.map(rounded)
    : anchor === 'center'
      ? center.map(rounded)
      : [center[0], bounds.minimum[1], center[2]].map(rounded);
  return {
    bounds: {
      min: bounds.minimum.map(rounded),
      max: bounds.maximum.map(rounded),
    },
    canonical: {
      width: Number(size[0].toFixed(4)),
      height: Number(size[1].toFixed(4)),
      depth: Number(size[2].toFixed(4)),
      anchor,
      pivot,
    },
  };
}

async function makeVinishPart(spec) {
  const input = resolve(vinishSourceRoot, spec.gltf);
  await readFile(input); // Fail before changing the checked-in kit if staging is incomplete.
  const copy = resolve(workDirectory, `${spec.id}-copy.glb`);
  const resized = resolve(workDirectory, `${spec.id}-resized.glb`);
  const welded = resolve(workDirectory, `${spec.id}-welded.glb`);
  const simplified = resolve(workDirectory, `${spec.id}-simplified.glb`);
  const output = resolve(workDirectory, `${spec.id}.glb`);
  transform(['copy', input, copy]);
  // Retag materials for the runtime palette and, for the shuttered unit,
  // open both casements outward before optimizing.
  const pack = readGlb(copy);
  const materialRoles = {
    Paint_Sage: 'asset-window-painted',
    Glass: 'asset-glass',
  };
  for (const material of pack.json.materials || []) {
    if (materialRoles[material.name]) material.name = materialRoles[material.name];
  }
  if (spec.openCasements) {
    const fold = (35 * Math.PI) / 180;
    for (const node of pack.json.nodes || []) {
      if (node.name === 'Casement_L' || node.name === 'Casement_R') {
        const theta = node.name === 'Casement_L' ? -fold : fold;
        node.rotation = [0, Math.sin(theta / 2), 0, Math.cos(theta / 2)];
        node.translation = [
          node.translation?.[0] || 0,
          node.translation?.[1] || 0,
          (node.translation?.[2] || 0) + 0.07,
        ];
      }
    }
  }
  await writeGlb(copy, pack);
  transform(['resize', copy, resized, '--width', '512', '--height', '512']);
  transform(['weld', resized, welded]);
  if (spec.simplifyRatio < 1) {
    transform([
      'simplify', welded, simplified,
      '--ratio', String(spec.simplifyRatio),
      '--error', String(spec.simplifyError ?? 0.001),
    ]);
  } else {
    await copyFile(welded, simplified);
  }
  transform(['prune', simplified, output]);
  // The shuttered unit's pivot must be the FRAME centre, not the whole-model
  // bounds centre: the folded leaves protrude forward (+Z) and would drag
  // the bounds centre (and with it the frame) back inside the wall, burying
  // the leaves in the plaster and leaving a blank see-through opening.
  let pivotOverride = null;
  if (spec.openCasements) {
    const { json } = readGlb(output);
    const frameNode = (json.nodes || []).find((node) => node.name === 'Window_Frame');
    if (!frameNode || frameNode.mesh === undefined) {
      throw new Error('Window_Frame node not found in the shuttered casement output');
    }
    const frameMatrix = localMatrix(frameNode);
    const minimum = new THREE.Vector3(Infinity, Infinity, Infinity);
    const maximum = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const primitive of json.meshes[frameNode.mesh].primitives || []) {
      const accessor = json.accessors[primitive.attributes.POSITION];
      if (!accessor?.min || !accessor?.max) continue;
      for (const x of [accessor.min[0], accessor.max[0]]) {
        for (const y of [accessor.min[1], accessor.max[1]]) {
          for (const z of [accessor.min[2], accessor.max[2]]) {
            const point = new THREE.Vector3(x, y, z).applyMatrix4(frameMatrix);
            minimum.min(point);
            maximum.max(point);
          }
        }
      }
    }
    if (!Number.isFinite(minimum.x)) throw new Error('Could not measure the casement frame pivot');
    pivotOverride = minimum.clone().add(maximum).multiplyScalar(0.5).toArray();
  }
  const result = canonicalResult(output, spec.anchor, pivotOverride);
  await copyFile(output, resolve(outputDirectory, `${spec.id}.glb`));
  return result;
}

async function makeRoofTilePart(spec) {
  const input = resolve(babylonSourceRoot, spec.gltf);
  await readFile(input); // Fail loudly if staging is incomplete.
  // Decode the fused inn mesh directly from the GLB binary (no texture
  // loading needed, and no browser Image API in Node).
  const { json, bin } = readGlb(input);
  const componentStride = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const componentArray = {
    5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
    5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
  };
  const typeComponents = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const readAccessor = (accessorIndex) => {
    const accessor = json.accessors[accessorIndex];
    const view = json.bufferViews[accessor.bufferView];
    const ArrayType = componentArray[accessor.componentType];
    const components = typeComponents[accessor.type];
    const start = (view.byteOffset || 0) + (accessor.byteOffset || 0);
    const stride = view.byteStride || componentStride[accessor.componentType] * components;
    const tight = stride === componentStride[accessor.componentType] * components;
    if (tight) {
      const bytes = bin.subarray(start, start + accessor.count * components * componentStride[accessor.componentType]);
      return new ArrayType(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    const out = new ArrayType(accessor.count * components);
    for (let i = 0; i < accessor.count; i += 1) {
      const offset = start + i * stride;
      for (let c = 0; c < components; c += 1) {
        out[i * components + c] = accessor.componentType === 5126
          ? bin.readFloatLE(offset + c * 4)
          : bin.readUIntLE(offset + c * componentStride[accessor.componentType], componentStride[accessor.componentType]);
      }
    }
    return out;
  };
  const scene = json.scenes?.[json.scene || 0];
  let meshIndex = -1;
  let worldMatrix = new THREE.Matrix4();
  const visitNode = (nodeIndex, parentMatrix) => {
    if (meshIndex >= 0) return;
    const node = json.nodes[nodeIndex];
    const world = parentMatrix.clone().multiply(localMatrix(node));
    if (node.mesh !== undefined) {
      meshIndex = node.mesh;
      worldMatrix = world;
      return;
    }
    for (const child of node.children || []) visitNode(child, world);
  };
  for (const nodeIndex of scene?.nodes || []) visitNode(nodeIndex, new THREE.Matrix4());
  if (meshIndex < 0) throw new Error(`No mesh found in ${input}`);
  const primitive = json.meshes[meshIndex].primitives[0];
  const posArr = readAccessor(primitive.attributes.POSITION);
  const uvArr = readAccessor(primitive.attributes.TEXCOORD_0);
  const idxArr = readAccessor(primitive.indices);
  if (!posArr || !uvArr || !idxArr) throw new Error(`The inn mesh lacks position/uv/index data: ${input}`);
  const worldPoints = [];
  for (let i = 0; i < posArr.length; i += 3) {
    worldPoints.push(new THREE.Vector3(posArr[i], posArr[i + 1], posArr[i + 2]).applyMatrix4(worldMatrix));
  }
  const inRoofSwatch = (u, v) => spec.uvRects.some(
    ([u0, u1, v0, v1]) => u > u0 + 0.01 && u < u1 - 0.01 && v > v0 + 0.01 && v < v1 - 0.01,
  );
  const pointAt = (i) => worldPoints[i].clone();
  // Candidate triangles are those sampled from the orange roof swatches.
  const triangles = [];
  for (let face = 0; face < idxArr.length; face += 3) {
    const corners = [idxArr[face], idxArr[face + 1], idxArr[face + 2]];
    const cuRaw = (uvArr[corners[0] * 2] + uvArr[corners[1] * 2] + uvArr[corners[2] * 2]) / 3;
    const cu = ((cuRaw % 1) + 1) % 1;
    const cv = (uvArr[corners[0] * 2 + 1] + uvArr[corners[1] * 2 + 1] + uvArr[corners[2] * 2 + 1]) / 3;
    if (inRoofSwatch(cu, cv)) triangles.push(corners);
  }
  if (!triangles.length) throw new Error('No roof-swatch triangles found in the inn mesh');
  // Connected components over quantized vertex positions.
  const keyOf = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)},${Math.round(p.z * 1000)}`;
  const byVertex = new Map();
  triangles.forEach((corners, tri) => {
    for (const corner of corners) {
      const key = keyOf(pointAt(corner));
      if (!byVertex.has(key)) byVertex.set(key, []);
      byVertex.get(key).push(tri);
    }
  });
  const visited = new Array(triangles.length).fill(false);
  const components = [];
  for (let seed = 0; seed < triangles.length; seed += 1) {
    if (visited[seed]) continue;
    const stack = [seed];
    const members = [];
    visited[seed] = true;
    while (stack.length) {
      const tri = stack.pop();
      members.push(tri);
      for (const corner of triangles[tri]) {
        for (const neighbour of byVertex.get(keyOf(pointAt(corner))) || []) {
          if (!visited[neighbour]) {
            visited[neighbour] = true;
            stack.push(neighbour);
          }
        }
      }
    }
    components.push(members);
  }
  // Score components: prefer large, planar, slope-tilted panels.
  const evaluate = (members) => {
    const points = [];
    const seen = new Set();
    let area = 0;
    for (const tri of members) {
      const [a, b, c] = triangles[tri].map(pointAt);
      area += new THREE.Triangle(a, b, c).getArea();
      for (const p of [a, b, c]) {
        const key = keyOf(p);
        if (!seen.has(key)) {
          seen.add(key);
          points.push(p);
        }
      }
    }
    const centroid = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / points.length);
    // Panel normal from the largest triangle (faces of one slope share it up
    // to sign); thickness is the spread of vertices along that normal.
    let normal = new THREE.Vector3(0, 1, 0);
    let largestArea = -1;
    for (const tri of members) {
      const [a, b, c] = triangles[tri].map(pointAt);
      const faceArea = new THREE.Triangle(a, b, c).getArea();
      if (faceArea > largestArea) {
        largestArea = faceArea;
        normal = new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3()).normalize();
      }
    }
    if (normal.y < 0) normal.multiplyScalar(-1);
    const offsets = points.map((p) => p.clone().sub(centroid).dot(normal));
    const thickness = Math.max(...offsets) - Math.min(...offsets);
    return { members, points, centroid, normal, area, thickness };
  };
  const scored = components
    .filter((members) => members.length >= 2)
    .map(evaluate)
    .filter((panel) => panel.normal.y > 0.25 && panel.normal.y < 0.92 && panel.thickness < 0.35)
    .sort((a, b) => b.area - a.area);
  if (!scored.length) throw new Error('No planar sloped roof panel found in the inn mesh');
  const panel = scored[0];
  // Flatten the panel onto its dominant plane: in-plane axes become x/z, the
  // (small) normal offset becomes a compressed y so the sheet keeps a real
  // thickness in every axis. UVs are remapped to the full unit sheet.
  const axisU = new THREE.Vector3(1, 0, 0);
  if (Math.abs(panel.normal.dot(axisU)) > 0.9) axisU.set(0, 0, 1);
  const uAxis = axisU.clone().sub(panel.normal.clone().multiplyScalar(axisU.dot(panel.normal))).normalize();
  const vAxis = new THREE.Vector3().crossVectors(panel.normal, uAxis).normalize();
  const rawOffsets = panel.points.map((p) => p.clone().sub(panel.centroid).dot(panel.normal));
  const minOffset = Math.min(...rawOffsets);
  const offsetRange = Math.max(...rawOffsets) - minOffset;
  // Compress the panel relief into a real sheet thickness: at least ~40 mm
  // so the tile edge reads like the procedural slab it replaces.
  const reliefScale = offsetRange > 1e-6 ? Math.min(2, 0.045 / offsetRange) : 0;
  const projected = panel.points.map((p, i) => {
    const d = p.clone().sub(panel.centroid);
    return {
      x: d.dot(uAxis),
      z: d.dot(vAxis),
      y: 0.02 + (rawOffsets[i] - minOffset) * reliefScale,
      source: p,
    };
  });
  const pointIndex = new Map(projected.map((entry, i) => [keyOf(entry.source), i]));
  const minX = Math.min(...projected.map((entry) => entry.x));
  const maxX = Math.max(...projected.map((entry) => entry.x));
  const minZ = Math.min(...projected.map((entry) => entry.z));
  const maxZ = Math.max(...projected.map((entry) => entry.z));
  const extentX = Math.max(maxX - minX, 1e-6);
  const extentZ = Math.max(maxZ - minZ, 1e-6);
  const positionsOut = [];
  const uvsOut = [];
  for (const entry of projected) {
    // Normalize the footprint to the 1x1 m unit sheet the runtime expects:
    // gableRoof scales this part by [width + 0.30, 1, slope] directly, so a
    // metre-exact harvested panel would inflate every gable roof by its own
    // size (the procedural twin is exactly 1x0.049x1 m for the same reason).
    positionsOut.push(
      (entry.x - (minX + maxX) / 2) / extentX,
      entry.y,
      (entry.z - (minZ + maxZ) / 2) / extentZ,
    );
    uvsOut.push((entry.x - minX) / extentX, (entry.z - minZ) / extentZ);
  }
  const indicesOut = [];
  for (const tri of panel.members) {
    const mapped = triangles[tri]
      .map((corner) => pointIndex.get(keyOf(pointAt(corner))))
      .filter((value) => value !== undefined);
    if (mapped.length === 3) indicesOut.push(...mapped);
  }
  const tileGeometry = new THREE.BufferGeometry();
  tileGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positionsOut, 3));
  tileGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvsOut, 2));
  tileGeometry.setIndex(indicesOut);
  tileGeometry.computeVertexNormals();
  const tileMaterial = new THREE.MeshStandardMaterial({
    name: 'asset-roof',
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const tileMesh = new THREE.Mesh(tileGeometry, tileMaterial);
  tileMesh.name = 'roof-tile-panel';
  const exporter = new GLTFExporter();
  const exported = await exporter.parseAsync(tileMesh, { binary: true });
  const output = resolve(workDirectory, 'roof-tile.glb');
  await writeFile(output, Buffer.from(exported));
  const result = canonicalResult(output, spec.anchor);
  await copyFile(output, resolve(outputDirectory, 'roof-tile.glb'));
  return result;
}

async function makeLandmarkPart(spec) {
  const input = resolve(spec.sourceRoot, spec.gltf);
  await readFile(input); // Fail loudly if staging is incomplete.
  const copy = resolve(workDirectory, `${spec.id}-copy.glb`);
  const pruned = resolve(workDirectory, `${spec.id}-pruned.glb`);
  const output = resolve(workDirectory, `${spec.id}.glb`);
  transform(['copy', input, copy]);
  const pack = readGlb(copy);
  if (spec.retag) {
    for (const material of pack.json.materials || []) {
      if (spec.retag[material.name]) {
        material.name = spec.retag[material.name];
        if (spec.id === 'observatory-dome') material.doubleSided = true;
      }
    }
  }
  if (spec.nodeScales) {
    for (const node of pack.json.nodes || []) {
      const nodeScale = spec.nodeScales[node.name];
      if (nodeScale) node.scale = [...nodeScale];
    }
  }
  if (spec.retagNodes) {
    for (const node of pack.json.nodes || []) {
      const role = spec.retagNodes[node.name];
      if (!role || node.mesh === undefined) continue;
      for (const primitive of pack.json.meshes[node.mesh].primitives || []) {
        const material = (pack.json.materials || [])[primitive.material];
        if (material) material.name = role;
      }
    }
  }
  if (spec.normalizeScale) {
    // Recentre + rescale a flat, identity-transformed model (see the
    // telescope spec): every root node gets the same scale/rotation and a
    // translation that puts the measured bounds centre at the origin.
    const bounds = boundsOfGlb(copy);
    const center = bounds.minimum.map((value, index) => (value + bounds.maximum[index]) / 2);
    const theta = spec.rotateY || 0;
    const shifted = new THREE.Vector3(...center)
      .multiplyScalar(spec.normalizeScale)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), theta);
    const halfTurn = theta / 2;
    const baseMatrix = new THREE.Matrix4().makeTranslation(-shifted.x, -shifted.y, -shifted.z)
      .multiply(new THREE.Matrix4().makeRotationY(theta))
      .multiply(new THREE.Matrix4().makeScale(spec.normalizeScale, spec.normalizeScale, spec.normalizeScale));
    for (const node of pack.json.nodes || []) {
      const pitch = spec.pitch && (spec.pitch.prefixes || []).some((prefix) => (node.name || '').startsWith(prefix))
        ? spec.pitch
        : null;
      if (pitch) {
        // Final transform = normalize ∘ pitch-about-pivot, baked as a
        // glTF matrix (the plain TRS fields cannot express the pivot).
        const pivot = new THREE.Vector3(...pitch.pivot);
        const pitchMatrix = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
          .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...pitch.axis).normalize(), pitch.angle))
          .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
        const finalMatrix = baseMatrix.clone().multiply(pitchMatrix);
        delete node.rotation;
        delete node.scale;
        delete node.translation;
        node.matrix = finalMatrix.toArray();
      } else {
        node.rotation = [0, Math.sin(halfTurn), 0, Math.cos(halfTurn)];
        const s = spec.normalizeScale;
        node.scale = [s, s, s];
        node.translation = [-shifted.x, -shifted.y, -shifted.z];
      }
    }
  }
  if (spec.nodeName) {
    const half = (spec.rotateX || 0) / 2;
    for (const node of pack.json.nodes || []) {
      if (node.name === spec.nodeName) {
        node.rotation = [Math.sin(half), 0, 0, Math.cos(half)];
        const s = spec.scale || 1;
        node.scale = [s, s, s];
      }
    }
  }
  await writeGlb(copy, pack);
  if (spec.keepNodes) await isolateSceneNodes(copy, spec.keepNodes);
  transform(['prune', copy, pruned]);
  await copyFile(pruned, output);
  if (spec.slit) {
    // Cut the telescope slit: drop triangles whose centroid azimuth about
    // +Z is within 0.30 rad of the +Z axis, bake world transforms, export.
    const buffer = await readFile(output);
    const gltf = await new GLTFLoader().parseAsync(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
      '',
    );
    gltf.scene.updateMatrixWorld(true);
    let mesh = null;
    gltf.scene.traverse((object) => { if (!mesh && object.isMesh) mesh = object; });
    if (!mesh) throw new Error(`No mesh found in ${output}`);
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const positions = geometry.getAttribute('position');
    const index = geometry.index;
    const kept = [];
    for (let face = 0; face < index.count; face += 3) {
      const corners = [index.getX(face), index.getX(face + 1), index.getX(face + 2)];
      const cx = (positions.getX(corners[0]) + positions.getX(corners[1]) + positions.getX(corners[2])) / 3;
      const cz = (positions.getZ(corners[0]) + positions.getZ(corners[1]) + positions.getZ(corners[2])) / 3;
      if (Math.abs(Math.atan2(cx, cz)) < 0.30) continue;
      kept.push(...corners);
    }
    geometry.setIndex(kept);
    if (mesh.material) mesh.material.side = THREE.DoubleSide;
    const slitMesh = new THREE.Mesh(geometry, mesh.material);
    slitMesh.name = mesh.name;
    const exporter = new GLTFExporter();
    const exported = await exporter.parseAsync(slitMesh, { binary: true });
    await writeFile(output, Buffer.from(exported));
  }
  const result = canonicalResult(output, spec.anchor || 'center-bottom');
  await copyFile(output, resolve(outputDirectory, `${spec.id}.glb`));
  return result;
}

async function makeExternalPart(spec) {
  const input = resolve(sourceRoot, spec.gltf);
  await readFile(input); // Fail before changing the checked-in kit if staging is incomplete.
  const copy = resolve(workDirectory, `${spec.id}-copy.glb`);
  const resized = resolve(workDirectory, `${spec.id}-resized.glb`);
  const welded = resolve(workDirectory, `${spec.id}-welded.glb`);
  const simplified = resolve(workDirectory, `${spec.id}-simplified.glb`);
  const centered = resolve(workDirectory, `${spec.id}-centered.glb`);
  const output = resolve(workDirectory, `${spec.id}.glb`);
  transform(['copy', input, copy]);
  transform(['resize', copy, resized, '--width', '512', '--height', '512']);
  transform(['weld', resized, welded]);
  if (spec.simplifyRatio < 1) {
    transform([
      'simplify', welded, simplified,
      '--ratio', String(spec.simplifyRatio),
      '--error', String(spec.simplifyError ?? 0.001),
    ]);
  } else {
    await copyFile(welded, simplified);
  }
  transform(['center', simplified, centered, '--pivot', 'below']);
  await copyFile(centered, output);
  await rotateScene(output, spec.rotationY);
  const bounds = boundsOfGlb(output);
  const size = bounds.maximum.map((value, index) => value - bounds.minimum[index]);
  const center = bounds.minimum.map((value, index) => (value + bounds.maximum[index]) / 2);
  const rounded = (value) => Number(value.toFixed(6));
  await copyFile(output, resolve(outputDirectory, `${spec.id}.glb`));
  return {
    bounds: {
      min: bounds.minimum.map(rounded),
      max: bounds.maximum.map(rounded),
    },
    canonical: {
      width: Number(size[0].toFixed(4)),
      height: Number(size[1].toFixed(4)),
      depth: Number(size[2].toFixed(4)),
      anchor: 'center-bottom',
      pivot: [center[0], bounds.minimum[1], center[2]].map(rounded),
    },
  };
}

async function makeTextureMap(spec) {
  const input = resolve(sourceRoot, spec.source);
  await readFile(input);
  const output = resolve(textureDirectory, spec.output);
  await mkdir(dirname(output), { recursive: true });
  // ImageMagick is deliberately used only at authoring time. Normal maps stay
  // in their original color space; only the colour map is tagged as sRGB by
  // the browser texture loader.
  const args = [input];
  if (spec.grayscale) args.push('-colorspace', 'Gray');
  args.push('-resize', '512x512');
  if (spec.brightness || spec.saturation) {
    args.push('-modulate', `${spec.brightness ?? 100},${spec.saturation ?? 100},100`);
  }
  if (spec.multiply) args.push('-evaluate', 'multiply', String(spec.multiply));
  args.push('-strip', '-quality', '85', output);
  run('convert', args);
  return output;
}

function sourceRecord(rows, path) {
  const row = rows.get(path);
  if (!row) throw new Error(`Source manifest has no row for ${path}`);
  return row;
}

async function writeCredits(externalResults, rowsBySpec, textureRows) {
  const lines = [
    '# Building model and texture credits',
    '',
    'External models and texture maps are **CC0 1.0 Universal** unless a',
    'section below says otherwise. The CC0 mirrors are maintained by',
    'zuujis-cc0; the original asset pages are listed for traceability. CC0',
    'does not require attribution. Two parts are CC BY 4.0 and credited in',
    'their own section.',
    '',
    'The browser kit uses optimized copies, not the original multi-megabyte',
    'files. Each model was converted to GLB, its images were embedded and',
    'resized to at most 512×512, vertices were welded, selected meshes were',
    'simplified, and the scene was centered at the bottom. The bed was rotated',
    '90 degrees so its long axis matches the interior furniture slot.',
    '',
    'License: https://creativecommons.org/publicdomain/zero/1.0/',
    '',
    '## Models',
    '',
  ];
  for (const spec of [...externalParts, ...architecturalParts]) {
    const result = externalResults.get(spec.id);
    lines.push(
      `### ${spec.id} — ${spec.asset}`,
      '',
      `- Asset: https://polyhaven.com/a/${spec.asset}`,
      `- Mirror: ${spec.mirror || 'https://github.com/zuujis-cc0/polyhaven-models-furniture'}`,
      `- License: CC0 1.0`,
      `- Canonical bounds (metres): ${JSON.stringify(result.canonical)}`,
      `- Normalization: glTF Transform 4.5.1; embedded 512px JPEG maps; weld${spec.simplifyRatio < 1 ? `; simplify ratio ${spec.simplifyRatio}, error ${spec.simplifyError}` : ''}${spec.keepNodes ? `; scene isolated to node(s) ${spec.keepNodes.join(', ')}${spec.fit ? `; fitted to ${spec.fit.width}x${spec.fit.height} m ${spec.anchor} slot` : ''}` : '; bottom-center pivot'}${spec.rotationY ? '; Y rotation 90°' : ''}.`,
      ...(spec.note ? [`- Note: ${spec.note}`] : []),
      '- Original source files (SHA-256):',
    );
    const prefix = `${spec.asset}/1k/`;
    for (const [path, row] of rowsBySpec.get(spec.id) || []) {
      if (!path.startsWith(prefix)) continue;
      lines.push(`  - \`${path}\` — \`${row.sha256}\``);
    }
    lines.push('');
  }
  lines.push('## Surface maps', '');
  for (const spec of textureMaps) {
    const row = sourceRecord(textureRows.get(spec.repo) || new Map(), spec.source);
    lines.push(
      `- **${spec.output}** — ${spec.asset} (${spec.color ? 'colour' : spec.output.includes('normal') ? 'OpenGL normal' : 'roughness'}), CC0 1.0.`,
      `  Source: https://${spec.repo.startsWith('polyhaven-') ? 'polyhaven.com/a' : 'ambientcg.com/a'}/${spec.asset}`,
      `  Mirror: https://github.com/zuujis-cc0/${spec.repo}`,
      `  Original \`${spec.source}\` SHA-256: \`${row.sha256}\`; resized to 512×512 and re-encoded as JPEG.`,
    );
  }
  lines.push(
    '',
  );
  // CC BY 4.0 parts: the vinish.dev casement windows and the BabylonJS inn
  // roof panel. Attribution is required; source hashes are recorded. The
  // CC0 landmark assemblies are listed here too (with their own license
  // line) because their mirrors are GitHub repositories, not PolyHaven.
  lines.push(
    '',
    '## Models (CC BY and CC0 landmark assemblies)',
    '',
    'CC BY 4.0 license: https://creativecommons.org/licenses/by/4.0/',
    'CC BY 3.0 license: https://creativecommons.org/licenses/by/3.0/',
    'CC0 license: https://creativecommons.org/publicdomain/zero/1.0/',
    '',
  );
  const byLicense = [
    {
      heading: 'window / window-shutter — Casement Window by vinish.dev',
      author: 'vinish.dev',
      license: 'CC BY 4.0',
      page: 'https://vinish.dev/free-3d-models/windows',
      mirror: 'https://github.com/claudia-sdl/vr-simulation-assets',
      file: resolve(vinishSourceRoot, 'casement-window.glb'),
      note: 'CC BY 4.0. The shuttered unit opens both casements outward (35 degrees) so the glazed sashes stand ajar; Paint_Sage and Glass materials are retagged to the runtime palette roles.',
    },
    {
      heading: 'roof-tile — village inn roof panel by Kammertonus',
      author: 'Kammertonus (BabylonJS Assets)',
      license: 'CC BY 4.0',
      page: 'https://github.com/BabylonJS/Assets/tree/master/meshes/villagePack/inn',
      mirror: 'https://github.com/BabylonJS/Assets',
      file: resolve(babylonSourceRoot, roofTileSpec.gltf),
      note: 'CC BY 4.0. The largest planar roof slope of the fused inn mesh, flattened to a unit tile sheet; material retagged to the runtime roof palette.',
    },
    ...landmarkParts.map((spec) => ({
      heading: `${spec.id} — ${spec.asset}`,
      author: spec.author,
      license: spec.license === 'CC-BY-3.0' ? 'CC BY 3.0' : 'CC0 1.0',
      page: spec.page,
      mirror: spec.mirror,
      file: resolve(spec.sourceRoot, spec.gltf),
      note: spec.note,
    })),
  ];
  for (const entry of byLicense) {
    const sourceBytes = await readFile(entry.file);
    const sha256 = createHash('sha256').update(sourceBytes).digest('hex');
    lines.push(
      `### ${entry.heading}`,
      '',
      `- Author: ${entry.author}`,
      `- License: ${entry.license || 'CC BY 4.0'}`,
      `- Source page: ${entry.page}`,
      `- Mirror: ${entry.mirror}`,
      `- Note: ${entry.note}`,
      `- Original source file SHA-256: \`${sha256}\``,
      '',
    );
  }
  lines.push(
    'Existing plaster, masonry, and stone normal/roughness maps retain their',
    'separate credits in `../../textures/buildings/CREDITS.md`. Procedural',
    'fallback maps remain available when an optional image is absent.',
    '',
  );
  await writeFile(resolve(outputDirectory, 'CREDITS.md'), lines.join('\n'));
}

try {
  await mkdir(outputDirectory, { recursive: true });
  await mkdir(textureDirectory, { recursive: true });

  // Generate a complete original pack in a temporary directory first. It is
  // retained under procedural/ as a transparent fallback and authoring record.
  const proceduralTemp = resolve(workDirectory, 'procedural');
  run(process.execPath, ['tools/build-building-assets.mjs'], {
    env: { ...process.env, BUILDING_ASSET_OUTPUT_DIR: proceduralTemp },
  });
  const proceduralOutput = resolve(outputDirectory, 'procedural');
  await mkdir(proceduralOutput, { recursive: true });
  const proceduralManifest = JSON.parse(await readFile(resolve(proceduralTemp, 'manifest.json'), 'utf8'));
  for (const part of proceduralManifest.parts) {
    await copyFile(resolve(proceduralTemp, part.file), resolve(proceduralOutput, part.file));
  }
  await writeFile(
    resolve(proceduralOutput, 'manifest.json'),
    `${JSON.stringify(proceduralManifest, null, 2)}\n`,
  );

  // Every part now has a real-model main file: CC0 furniture and castle
  // doors, the vinish.dev casement (plain and shutter-folded), and the
  // harvested Babylon inn roof panel. The procedural twins stay under
  // procedural/ as transparent runtime fallbacks.
  const externalResults = new Map();
  for (const spec of externalParts) externalResults.set(spec.id, await makeExternalPart(spec));
  for (const spec of architecturalParts) externalResults.set(spec.id, await makeArchitecturalPart(spec));
  for (const spec of vinishParts) externalResults.set(spec.id, await makeVinishPart(spec));
  externalResults.set(roofTileSpec.id, await makeRoofTilePart(roofTileSpec));
  for (const spec of landmarkParts) externalResults.set(spec.id, await makeLandmarkPart(spec));
  for (const spec of textureMaps) await makeTextureMap(spec);

  const furnitureRows = await manifestRows('/tmp/furniture-manifest.tsv');
  const architectureRows = await manifestRows('/tmp/architecture-manifest.tsv');
  const rowsBySpec = new Map([
    ...externalParts.map((spec) => [spec.id, furnitureRows]),
    ...architecturalParts.map((spec) => [spec.id, architectureRows]),
  ]);
  const textureRows = new Map();
  for (const repo of new Set(textureMaps.map((spec) => spec.repo))) {
    const spec = textureMaps.find((item) => item.repo === repo);
    textureRows.set(repo, await manifestRows(spec.manifest));
  }
  const parts = proceduralManifest.parts.map((part) => {
    const result = externalResults.get(part.id);
    if (!result) return { ...part, fallbackFile: `procedural/${part.file}` };
    const spec = [...externalParts, ...architecturalParts].find((item) => item.id === part.id);
    if (spec) {
      return {
        ...part,
        file: `${part.id}.glb`,
        canonical: result.canonical,
        bounds: result.bounds,
        fallbackFile: `procedural/${part.file}`,
        source: {
          asset: spec.asset,
          page: `https://polyhaven.com/a/${spec.asset}`,
          mirror: spec.mirror || 'https://github.com/zuujis-cc0/polyhaven-models-furniture',
          license: 'CC0-1.0',
        },
      };
    }
    if (part.id === 'window' || part.id === 'window-shutter') {
      return {
        ...part,
        file: `${part.id}.glb`,
        canonical: result.canonical,
        bounds: result.bounds,
        fallbackFile: `procedural/${part.file}`,
        source: {
          asset: 'Casement Window',
          author: 'vinish.dev',
          page: 'https://vinish.dev/free-3d-models/windows',
          mirror: 'https://github.com/claudia-sdl/vr-simulation-assets',
          license: 'CC-BY-4.0',
        },
      };
    }
    return {
      ...part,
      file: `${part.id}.glb`,
      canonical: result.canonical,
      bounds: result.bounds,
      fallbackFile: `procedural/${part.file}`,
      source: {
        asset: 'village inn (roof panel)',
        author: 'Kammertonus',
        page: 'https://github.com/BabylonJS/Assets/tree/master/meshes/villagePack/inn',
        mirror: 'https://github.com/BabylonJS/Assets',
        license: 'CC-BY-4.0',
      },
    };
  });
  // The industrial window has no procedural twin in the fallback pack; its
  // runtime fallback is the plain procedural window unit.
  const industrial = externalResults.get('window-industrial');
  if (industrial) {
    const spec = architecturalParts.find((item) => item.id === 'window-industrial');
    parts.push({
      id: 'window-industrial',
      file: 'window-industrial.glb',
      kind: 'window-industrial',
      canonical: industrial.canonical,
      bounds: industrial.bounds,
      nominal: { width: 1, height: 1, depth: 1 },
      source: {
        asset: spec.asset,
        page: `https://polyhaven.com/a/${spec.asset}`,
        mirror: spec.mirror,
        license: 'CC0-1.0',
      },
    });
  }
  // CC0 landmark assemblies (lighthouse lantern, observatory dome, factory
  // chimney) have no procedural GLB twin; the runtime procedural builders in
  // building-variants.js remain their fallbacks, exactly like window-industrial.
  for (const spec of landmarkParts) {
    const result = externalResults.get(spec.id);
    if (!result) continue;
    parts.push({
      id: spec.id,
      file: `${spec.id}.glb`,
      kind: spec.id,
      canonical: result.canonical,
      bounds: result.bounds,
      nominal: { width: 1, height: 1, depth: 1 },
      source: {
        asset: spec.asset,
        author: spec.author,
        page: spec.page,
        mirror: spec.mirror,
        license: spec.license || 'CC0-1.0',
      },
    });
  }
  const manifest = {
    schemaVersion: 2,
    generator: 'tools/build-realistic-building-assets.mjs',
    description: 'Realistic CC0 furniture and castle/industrial parts plus CC BY 4.0 vinish.dev casement windows and a harvested BabylonJS inn roof panel, CC0 landmark assemblies (lighthouse lantern, observatory dome, factory chimney), with procedural fallbacks.',
    parts,
  };
  await writeFile(resolve(outputDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeCredits(externalResults, rowsBySpec, textureRows);
  console.log(`Built realistic building kit with ${parts.length} parts in ${outputDirectory}`);
} finally {
  await rm(workDirectory, { recursive: true, force: true });
}
