// Authoring-time converter for the workshop/factory machine GLBs and
// the interior light fixtures (chandelier, industrial pendant).
//
// The machines are real Poly Haven models (CC0) staged from the
// zuujis-cc0/polyhaven-models-tools-and-equipment GitHub mirror:
//   git clone --depth 1 --filter=blob:none --sparse \
//     https://github.com/zuujis-cc0/polyhaven-models-tools-and-equipment.git /tmp/tools-repo
//   cd /tmp/tools-repo && git sparse-checkout set drill_press_01 spinning_wheel_01
//
// The conversion mirrors tools/build-realistic-building-assets.mjs exactly
// (copy -> resize 512 -> weld -> simplify -> center below) so the new parts
// share the same canonical bounds/pivot conventions. It only writes the two
// GLB files and prints their manifest rows; manifest.json and CREDITS.md are
// updated separately so the checked-in kit never churns accidentally.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync as requireReadFileSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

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

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const outputDirectory = resolve(repositoryRoot, 'public/models/buildings');
const sourceRoot = resolve(process.env.BUILDING_TOOLS_SOURCE_ROOT || '/tmp/tools-repo');
const lightingSourceRoot = resolve(process.env.BUILDING_LIGHTING_SOURCE_ROOT || '/tmp/lighting-repo');
const transformPackage = process.env.GLTF_TRANSFORM_PACKAGE || '@gltf-transform/cli@4.5.1';
const workDirectory = await mkdtemp(resolve(tmpdir(), 'seaworld-machine-assets-'));

const specs = [
  {
    id: 'drill-press',
    asset: 'drill_press_01',
    gltf: 'drill_press_01/1k/drill_press_01_1k.gltf',
    sourceFiles: [
      'drill_press_01/1k/drill_press_01.bin',
      'drill_press_01/1k/drill_press_01_1k.gltf',
      'drill_press_01/1k/textures/drill_press_01_arm_1k.jpg',
      'drill_press_01/1k/textures/drill_press_01_diff_1k.jpg',
      'drill_press_01/1k/textures/drill_press_01_nor_gl_1k.jpg',
    ],
    page: 'https://polyhaven.com/a/drill_press_01',
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-tools-and-equipment',
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
  {
    id: 'spinning-wheel',
    asset: 'spinning_wheel_01',
    gltf: 'spinning_wheel_01/1k/spinning_wheel_01_1k.gltf',
    sourceFiles: [
      'spinning_wheel_01/1k/spinning_wheel_01.bin',
      'spinning_wheel_01/1k/spinning_wheel_01_1k.gltf',
      'spinning_wheel_01/1k/textures/spinning_wheel_01_arm_1k.jpg',
      'spinning_wheel_01/1k/textures/spinning_wheel_01_diff_1k.jpg',
      'spinning_wheel_01/1k/textures/spinning_wheel_01_nor_gl_1k.jpg',
    ],
    page: 'https://polyhaven.com/a/spinning_wheel_01',
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-tools-and-equipment',
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
  {
    id: 'chandelier',
    asset: 'lantern_chandelier_01',
    sourceRoot: lightingSourceRoot,
    gltf: 'lantern_chandelier_01/1k/lantern_chandelier_01_1k.gltf',
    sourceFiles: [
      'lantern_chandelier_01/1k/lantern_chandelier_01.bin',
      'lantern_chandelier_01/1k/lantern_chandelier_01_1k.gltf',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_arm_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_diff_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_glass_alpha_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_glass_arm_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_glass_diff_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_glass_nor_gl_1k.jpg',
      'lantern_chandelier_01/1k/textures/lantern_chandelier_01_nor_gl_1k.jpg',
    ],
    page: 'https://polyhaven.com/a/lantern_chandelier_01',
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-lighting',
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
  {
    id: 'industrial-lamp',
    asset: 'hanging_industrial_lamp',
    sourceRoot: lightingSourceRoot,
    gltf: 'hanging_industrial_lamp/1k/hanging_industrial_lamp_1k.gltf',
    sourceFiles: [
      'hanging_industrial_lamp/1k/hanging_industrial_lamp.bin',
      'hanging_industrial_lamp/1k/hanging_industrial_lamp_1k.gltf',
      'hanging_industrial_lamp/1k/textures/hanging_industrial_lamp_arm_1k.jpg',
      'hanging_industrial_lamp/1k/textures/hanging_industrial_lamp_diff_1k.jpg',
      'hanging_industrial_lamp/1k/textures/hanging_industrial_lamp_emissive_1k.jpg',
      'hanging_industrial_lamp/1k/textures/hanging_industrial_lamp_glass_nor_gl_1k.jpg',
      'hanging_industrial_lamp/1k/textures/hanging_industrial_lamp_nor_gl_1k.jpg',
    ],
    page: 'https://polyhaven.com/a/hanging_industrial_lamp',
    mirror: 'https://github.com/zuujis-cc0/polyhaven-models-lighting',
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    // gltf-transform progress goes to its stdout; keep our stdout pure JSON.
    stdio: ['ignore', 'pipe', 'inherit'],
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

async function writeGlb(file, { json, bin }) {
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

async function makeMachinePart(spec) {
  const input = resolve(spec.sourceRoot || sourceRoot, spec.gltf);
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
  const sourceHashes = {};
  for (const file of spec.sourceFiles) {
    sourceHashes[file] = await sha256(resolve(spec.sourceRoot || sourceRoot, file));
  }
  return {
    id: spec.id,
    file: `${spec.id}.glb`,
    kind: spec.id,
    canonical: {
      width: Number(size[0].toFixed(4)),
      height: Number(size[1].toFixed(4)),
      depth: Number(size[2].toFixed(4)),
      anchor: 'center-bottom',
      pivot: [center[0], bounds.minimum[1], center[2]].map(rounded),
    },
    bounds: {
      min: bounds.minimum.map(rounded),
      max: bounds.maximum.map(rounded),
    },
    nominal: { width: 1, height: 1, depth: 1 },
    source: {
      asset: spec.asset,
      page: spec.page,
      mirror: spec.mirror,
      license: 'CC0-1.0',
    },
    sourceSha256: sourceHashes,
  };
}

try {
  const rows = [];
  for (const spec of specs) rows.push(await makeMachinePart(spec));
  console.log(JSON.stringify(rows, null, 2));
} finally {
  await rm(workDirectory, { recursive: true, force: true });
}
