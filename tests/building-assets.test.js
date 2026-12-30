import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { SettlementField } from '../src/world/Settlements.js';
import { getDoorSpec, isBuildingBlocked } from '../src/world/building-interior.js';
import { localToWorld } from '../src/world/building-geometry.js';
import { installNodeGLTFImageShim } from './helpers/node-gltf.js';

async function loadLocalLibrary() {
  const restoreImages = installNodeGLTFImageShim();
  try {
    const manifest = JSON.parse(await readFile('public/models/buildings/manifest.json', 'utf8'));
    const parts = new Map();
    const loader = new GLTFLoader();
    for (const part of manifest.parts) {
      const data = await readFile(`public/models/buildings/${part.file}`);
      const gltf = await loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
      parts.set(part.id, { ...part, scene: gltf.scene });
    }
    return { manifest, parts };
  } finally {
    restoreImages();
  }
}

function disposeLibrary(library) {
  const geometries = new Set();
  const materials = new Set();
  for (const { scene } of library.parts.values()) {
    scene.traverse((object) => {
      if (!object.isMesh) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material) materials.add(material);
      }
    });
  }
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
  library.parts.clear();
}

test('local GLB building parts are finite and can be baked into a kit', async (context) => {
  const library = await loadLocalLibrary();
  const kit = new BuildingPartKit(library);
  const group = new THREE.Group();
  context.after(() => {
    kit.dispose();
    disposeLibrary(library);
  });
  assert.equal(library.parts.size, 375); // 200 detail parts + 139 civilization shells (1 church + 7 tech + 38 generated incl. 5 sacred-dome junction + 75 junction variants + 10 lighthouse/observatory + 10 tech junction assemblies) + 36 appendages (35 per-civilization annex/bay/penthouse GLBs + door-stairs)
  assert.equal(kit.asset(group, 'door', { position: [1, 2, 3], scale: [0.8, 1.1, 1] }), true);
  assert.equal(kit.asset(group, 'drill-press', { position: [0, 0, 0], size: [0.56, 1.4, 0.92] }), true);
  assert.equal(kit.asset(group, 'spinning-wheel', { position: [0, 0, 0], size: [0.56, 1.11, 1.18] }), true);
  assert.equal(kit.asset(group, 'chandelier', { position: [0, 0, 0], size: [0.76, 1.15, 0.75] }), true);
  assert.equal(kit.asset(group, 'industrial-lamp', { position: [0, 0, 0], size: [0.43, 1.05, 0.43] }), true);
  assert.equal(kit.asset(group, 'chair', { position: [0, 0, 0], size: [0.42, 0.95, 0.5] }), true);
  assert.equal(kit.asset(group, 'armchair', { position: [0, 0, 0], size: [0.82, 0.98, 0.76] }), true);
  assert.equal(kit.asset(group, 'sofa', { position: [0, 0, 0], size: [1.7, 0.72, 0.8] }), true);
  assert.equal(kit.asset(group, 'cabinet', { position: [0, 0, 0], size: [0.72, 1.6, 0.44] }), true);
  assert.equal(kit.asset(group, 'tool-chest', { position: [0, 0, 0], size: [0.62, 0.65, 0.4] }), true);
  assert.equal(kit.asset(group, 'lifebuoy', { position: [0, 0, 0], size: [0.55, 0.59, 0.12] }), true);
  assert.equal(kit.asset(group, 'boat', { position: [0, 0, 0], size: [1.0, 0.38, 3.2] }), true);
  assert.ok(group.children.length > 0);
  for (const mesh of group.children) {
    const positions = mesh.geometry.getAttribute('position');
    assert.ok(positions);
    for (let index = 0; index < positions.count; index += 1) {
      assert.ok(Number.isFinite(positions.getX(index)));
      assert.ok(Number.isFinite(positions.getY(index)));
      assert.ok(Number.isFinite(positions.getZ(index)));
    }
  }
  const count = group.children.length;
  assert.equal(kit.asset(group, 'not-a-part'), false);
  assert.equal(group.children.length, count, 'missing assets must use the procedural fallback');
});

test('metre-based GLB sizing uses measured bounds and anchors', async (context) => {
  const library = await loadLocalLibrary();
  const kit = new BuildingPartKit(library);
  const groups = [];
  context.after(() => {
    for (const group of groups) {
      group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
    }
    kit.dispose();
    disposeLibrary(library);
  });
  for (const part of library.manifest.parts) {
    const boundsSize = part.bounds.max.map((value, index) => value - part.bounds.min[index]);
    for (const [index, key] of ['width', 'height', 'depth'].entries()) {
      assert.ok(Math.abs(part.canonical[key] - boundsSize[index]) < 0.001, `${part.id} ${key} metadata`);
    }
    const group = new THREE.Group();
    groups.push(group);
    assert.equal(kit.asset(group, part.id, { size: [1.7, 2.3, 3.1] }), true, part.id);
    group.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.x - 1.7) < 0.002, `${part.id} width`);
    assert.ok(Math.abs(size.y - 2.3) < 0.002, `${part.id} height`);
    assert.ok(Math.abs(size.z - 3.1) < 0.002, `${part.id} depth`);
  }
  const anchored = new THREE.Group();
  groups.push(anchored);
  assert.equal(kit.asset(anchored, 'bed', { position: [4, 5, 6], size: [0.8, 1.1, 1.9] }), true);
  anchored.updateMatrixWorld(true);
  const bedBounds = new THREE.Box3().setFromObject(anchored);
  assert.ok(Math.abs(bedBounds.min.y - 5) < 0.002, 'furniture keeps its bottom anchor');
  assert.ok(Math.abs((bedBounds.min.x + bedBounds.max.x) / 2 - 4) < 0.002);
  assert.ok(Math.abs((bedBounds.min.z + bedBounds.max.z) / 2 - 6) < 0.002);
  const invalid = new THREE.Group();
  groups.push(invalid);
  assert.equal(kit.asset(invalid, 'bed', { size: [1, Number.NaN, 1] }), false);
  assert.equal(invalid.children.length, 0, 'invalid optional sizing must use the fallback');
});

test('settlement GLB details preserve the enterable doorway and collision', async (context) => {
  const library = await loadLocalLibrary();
  const field = new SettlementField(new THREE.Scene(), 'SEA-2026', {}, { assetLibrary: library });
  context.after(() => {
    field.dispose();
    disposeLibrary(library);
  });
  let assetMeshes = 0;
  let roofAssets = 0;
  let shellMeshes = 0;
  let interiorAssetBatches = 0;
  field.group.traverse((object) => {
    if (!object.isMesh) return;
    if (object.name.includes('-asset-')) assetMeshes += 1;
    const parts = object.userData.assetParts || (object.userData.assetPart ? [object.userData.assetPart] : []);
    if (object.userData.interior && parts.length > 0) {
      interiorAssetBatches += 1;
      assert.equal(object.userData.buildingIds.length, 1);
      if (parts.length === 1) assert.equal(object.userData.assetPart, parts[0]);
    }
    const positions = object.geometry.getAttribute('position');
    assert.ok(positions, `${object.name} needs baked positions`);
    for (const value of positions.array) assert.ok(Number.isFinite(value), `${object.name} has finite vertices`);
    if (parts.some((part) => part.startsWith('shell-'))) shellMeshes += 1;
    if (!parts.includes('roof-tile')) return;
    roofAssets += 1;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      assert.equal(material?.userData?.buildingSurface, 'roof', `${object.name} must use the current building roof palette`);
    }
  });
  assert.ok(assetMeshes > 0, 'the settlement must contain baked GLB detail meshes');
  assert.ok(interiorAssetBatches > 0, 'interior GLB batches retain asset and building metadata');
  // Procedural roofs must still use the GLB tile kit; shell
  // civilizations (sacred dome, tech) add GLB shell meshes on top.
  assert.ok(roofAssets > 0 || shellMeshes > 0, 'facades use GLB tile roofs or civilization shells');
  const building = field.blueprint.settlement.buildings.find((item) => item.variant === 'house');
  const door = getDoorSpec(building);
  const inside = localToWorld(building, door.x, door.z - 0.4);
  assert.equal(isBuildingBlocked(building, inside.x, inside.z, building.position.y + 1.65), false);
  const wall = localToWorld(building, building.width / 2, 0);
  assert.equal(isBuildingBlocked(building, wall.x, wall.z, building.position.y + 1.65), true);
});
