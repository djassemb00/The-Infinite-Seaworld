// Authoring-time converter for the extra furniture/vehicle GLB parts:
// dining chair, armchair, sofa, gothic cabinet, tool chest, lifebuoy and
// the boathouse boat (the ship_pinnace hull with rigging/sails dropped).
//
// Sources are real Poly Haven models (CC0) staged from the zuujis-cc0
// GitHub mirrors:
//   git clone --depth 1 --filter=blob:none --sparse \
//     https://github.com/zuujis-cc0/polyhaven-models-furniture.git /tmp/furniture-repo
//   cd /tmp/furniture-repo && git sparse-checkout set \
//     dining_chair_02 ArmChair_01 sofa_02 GothicCabinet_01
//   git clone --depth 1 --filter=blob:none --sparse \
//     https://github.com/zuujis-cc0/polyhaven-models-vehicles-and-transport.git /tmp/vehicles-repo
//   cd /tmp/vehicles-repo && git sparse-checkout set ship_pinnace lifebuoy
// (metal_tool_chest comes from the tools mirror staged for
// tools/build-machine-assets.mjs.)
//
// The conversion mirrors tools/build-machine-assets.mjs exactly
// (copy -> [drop nodes -> prune] -> resize 512 -> weld -> simplify ->
// center below) so the new parts share the canonical bounds/pivot
// conventions. It only writes the GLB files and prints their manifest
// rows; manifest.json and CREDITS.md are updated separately.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync as requireReadFileSync, readdirSync, statSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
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
const sourceRoots = {
  furniture: resolve(process.env.BUILDING_FURNITURE_SOURCE_ROOT || '/tmp/furniture-repo'),
  vehicles: resolve(process.env.BUILDING_VEHICLES_SOURCE_ROOT || '/tmp/vehicles-repo'),
  tools: resolve(process.env.BUILDING_TOOLS_SOURCE_ROOT || '/tmp/tools-repo'),
};
const transformPackage = process.env.GLTF_TRANSFORM_PACKAGE || '@gltf-transform/cli@4.5.1';
const workDirectory = await mkdtemp(resolve(tmpdir(), 'seaworld-extra-assets-'));

const FURNITURE_MIRROR = 'https://github.com/zuujis-cc0/polyhaven-models-furniture';
const VEHICLES_MIRROR = 'https://github.com/zuujis-cc0/polyhaven-models-vehicles-and-transport';
const TOOLS_MIRROR = 'https://github.com/zuujis-cc0/polyhaven-models-tools-and-equipment';

const specs = [
  {
    id: 'chair',
    asset: 'dining_chair_02',
    root: 'furniture',
    gltf: 'dining_chair_02/1k/dining_chair_02_1k.gltf',
    page: 'https://polyhaven.com/a/dining_chair_02',
    mirror: FURNITURE_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
  {
    id: 'armchair',
    asset: 'ArmChair_01',
    root: 'furniture',
    gltf: 'ArmChair_01/1k/ArmChair_01_1k.gltf',
    page: 'https://polyhaven.com/a/armchair_01',
    mirror: FURNITURE_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.4,
    simplifyError: 0.004,
  },
  {
    id: 'sofa',
    asset: 'sofa_02',
    root: 'furniture',
    gltf: 'sofa_02/1k/sofa_02_1k.gltf',
    page: 'https://polyhaven.com/a/sofa_02',
    mirror: FURNITURE_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.4,
    simplifyError: 0.004,
  },
  {
    id: 'cabinet',
    asset: 'GothicCabinet_01',
    root: 'furniture',
    gltf: 'GothicCabinet_01/1k/GothicCabinet_01_1k.gltf',
    page: 'https://polyhaven.com/a/gothic_cabinet_01',
    mirror: FURNITURE_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.2,
    simplifyError: 0.004,
  },
  {
    id: 'tool-chest',
    asset: 'metal_tool_chest',
    root: 'tools',
    gltf: 'metal_tool_chest/1k/metal_tool_chest_1k.gltf',
    page: 'https://polyhaven.com/a/metal_tool_chest',
    mirror: TOOLS_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.25,
    simplifyError: 0.004,
  },
  {
    id: 'lifebuoy',
    asset: 'lifebuoy',
    root: 'vehicles',
    gltf: 'lifebuoy/1k/lifebuoy_1k.gltf',
    page: 'https://polyhaven.com/a/lifebuoy',
    mirror: VEHICLES_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.2,
    simplifyError: 0.004,
  },
  {
    id: 'boat',
    asset: 'ship_pinnace',
    root: 'vehicles',
    gltf: 'ship_pinnace/1k/ship_pinnace_1k.gltf',
    page: 'https://polyhaven.com/a/ship_pinnace',
    mirror: VEHICLES_MIRROR,
    rotationY: 0,
    simplifyRatio: 0.12,
    simplifyError: 0.02,
    // The full pinnace carries masts, rigging and sails (32 m tall);
    // the boathouse stores the bare hull on blocks.
    dropNodes: ['ship_pinnace_rigging', 'ship_pinnace_sails'],
  },
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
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

function listFiles(root, directory) {
  const out = [];
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const relativePath = `${directory}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(root, relativePath));
    else if (entry.isFile()) out.push(relativePath);
  }
  return out.sort();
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

async function dropSceneNodes(file, names) {
  const pack = readGlb(file);
  const { json } = pack;
  const scene = json.scenes?.[json.scene || 0];
  if (!scene) throw new Error(`Cannot drop nodes without a scene: ${file}`);
  const before = scene.nodes.length;
  scene.nodes = scene.nodes.filter((index) => !names.includes(json.nodes[index]?.name));
  if (scene.nodes.length === before) throw new Error(`dropNodes matched nothing in ${file}: ${names.join(', ')}`);
  await writeGlb(file, pack);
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

async function makeExtraPart(spec) {
  const root = sourceRoots[spec.root];
  const input = resolve(root, spec.gltf);
  await readFile(input);
  const copy = resolve(workDirectory, `${spec.id}-copy.glb`);
  const dropped = resolve(workDirectory, `${spec.id}-dropped.glb`);
  const resized = resolve(workDirectory, `${spec.id}-resized.glb`);
  const welded = resolve(workDirectory, `${spec.id}-welded.glb`);
  const simplified = resolve(workDirectory, `${spec.id}-simplified.glb`);
  const centered = resolve(workDirectory, `${spec.id}-centered.glb`);
  const output = resolve(workDirectory, `${spec.id}.glb`);
  transform(['copy', input, copy]);
  let stage = copy;
  if (spec.dropNodes?.length) {
    await dropSceneNodes(copy, spec.dropNodes);
    transform(['prune', copy, dropped]);
    stage = dropped;
  }
  transform(['resize', stage, resized, '--width', '512', '--height', '512']);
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
  const assetDirectory = spec.gltf.split('/').slice(0, -2).join('/');
  const sourceHashes = {};
  for (const file of listFiles(root, `${assetDirectory}/1k`)) {
    sourceHashes[file] = await sha256(resolve(root, file));
  }
  if (!statSync(resolve(outputDirectory, `${spec.id}.glb`)).isFile()) throw new Error(`Missing output for ${spec.id}`);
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
  for (const spec of specs) rows.push(await makeExtraPart(spec));
  console.log(JSON.stringify(rows, null, 2));
} finally {
  await rm(workDirectory, { recursive: true, force: true });
}
