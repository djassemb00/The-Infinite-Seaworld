import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CIVILIZATION_SHELLS,
  civilizationHasShells,
  shellPartFor,
  shellPartsFor,
} from '../src/world/building-models.js';
import { BuildingPartKit } from '../src/world/building-kit.js';
import { parseBuildingAssetLibrary } from '../src/world/building-assets.js';
import { createOrganicSettlementLayout } from '../src/world/settlement-layout.js';
import { SettlementField } from '../src/world/Settlements.js';
import { IslandCatalog } from '../src/world/IslandCatalog.js';
import { InhabitedIslandRegistry } from '../src/world/InhabitedIslands.js';
import { InhabitedSettlementField } from '../src/world/InhabitedSettlementField.js';
import { hash32, seededRandom } from '../src/world/random.js';
import { installNodeGLTFImageShim } from './helpers/node-gltf.js';

const MODELS_DIR = fileURLToPath(new URL('../public/models/buildings/', import.meta.url));
const manifest = JSON.parse(readFileSync(`${MODELS_DIR}manifest.json`, 'utf8'));
const STRUCTURAL_TYPES = ['flat', 'courtyard', 'hall', 'tower', 'dome', 'terrace', 'spire', 'manor'];

test('every civilization carries GLB shells on all structural types', () => {
  for (const civ of ['sacred', 'tech', 'demon', 'magic', 'xianxia']) {
    assert.ok(civilizationHasShells(civ), `${civ} has a shell set`);
  }
  // Sacred wears the photographic church on dome slots; its other
  // types and every demon/magic/xianxia slot use the generated
  // photo-textured shells (shell-<civ>-<type>).
  assert.equal(shellPartFor({ civilization: 'sacred', type: 'dome' }), 'shell-sacred-romanesque-church');
  for (const civ of ['sacred', 'demon', 'magic', 'xianxia']) {
    for (const type of STRUCTURAL_TYPES) {
      const expected = civ === 'sacred' && type === 'dome'
        ? 'shell-sacred-romanesque-church'
        : `shell-${civ}-${type}`;
      assert.equal(shellPartFor({ civilization: civ, type }), expected, `${civ} ${type} slot filled`);
    }
  }
  for (const type of STRUCTURAL_TYPES) {
    assert.ok(shellPartFor({ civilization: 'tech', type }), `tech ${type} slot filled`);
  }
  assert.equal(shellPartFor({ civilization: 'tech', type: 'dome' }), 'shell-tech-building-a');
  // Lighthouse/observatory variants wear generated landmark shells everywhere.
  for (const civ of ['sacred', 'tech', 'demon', 'magic', 'xianxia']) {
    assert.equal(shellPartFor({ civilization: civ, type: 'tower', variant: 'lighthouse' }),
      `shell-${civ}-lighthouse`, `${civ} lighthouse shell`);
    assert.equal(shellPartFor({ civilization: civ, type: 'spire', variant: 'observatory' }),
      `shell-${civ}-observatory`, `${civ} observatory shell`);
  }
  // Capital landmarks: one giant monument per civilization.
  for (const civ of ['sacred', 'tech', 'demon', 'magic', 'xianxia']) {
    assert.equal(shellPartFor({ civilization: civ, type: 'tower', variant: 'capital-landmark' }),
      `shell-${civ}-capital-landmark`, `${civ} capital landmark shell`);
  }
  assert.equal(shellPartFor({ civilization: null, type: 'flat' }), null);
});

test('variant overrides lead the fallback chain; embedded architectures stay procedural', () => {
  assert.deepEqual(
    shellPartsFor({ civilization: 'demon', type: 'flat', variant: 'shop' }),
    ['shell-demon-flat'],
  );
  assert.deepEqual(
    shellPartsFor({ civilization: 'xianxia', type: 'spire', variant: 'shop' }),
    ['shell-xianxia-spire'],
  );
  assert.deepEqual(
    shellPartsFor({ civilization: 'tech', type: 'flat', variant: 'workshop' }),
    ['shell-tech-garage', 'shell-tech-building-a'],
  );
  // Lighthouse/observatory silhouettes wear generated landmark shells.
  assert.deepEqual(shellPartsFor({ civilization: 'demon', type: 'tower', variant: 'lighthouse' }),
    ['shell-demon-lighthouse', 'shell-demon-tower']);
  assert.deepEqual(shellPartsFor({ civilization: 'magic', type: 'tower', variant: 'observatory' }),
    ['shell-magic-observatory', 'shell-magic-tower']);
  assert.deepEqual(shellPartsFor({ civilization: 'tech', type: 'tower', variant: 'lighthouse' }),
    ['shell-tech-lighthouse', 'shell-tech-building-e']);
  // Annex/bay massing resolves to junction variants (kit builds the volume).
  assert.deepEqual(shellPartsFor({ civilization: 'sacred', type: 'flat', massing: { kind: 'rear-annex' } }),
    ['shell-sacred-flat-rear-annex-r', 'shell-sacred-flat']);
  assert.deepEqual(shellPartsFor({ civilization: 'demon', type: 'hall', massing: { kind: 'side-annex', side: -1 } }),
    ['shell-demon-hall-side-annex-l', 'shell-demon-hall']);
  assert.deepEqual(shellPartsFor({ civilization: 'magic', type: 'terrace', massing: { kind: 'bay-front', side: 1 } }),
    ['shell-magic-terrace-bay-front-r', 'shell-magic-terrace']);
  // Tech assemblies ship junction variants of building-a/d. Sacred dome
  // junction slots wear the generated stone dome block (the church cannot
  // take junction openings and stays the plain-slot shell/fallback).
  assert.deepEqual(shellPartsFor({ civilization: 'tech', type: 'flat', massing: { kind: 'side-annex', side: 1 } }),
    ['shell-tech-building-a-side-annex-r', 'shell-tech-building-a']);
  assert.deepEqual(shellPartsFor({ civilization: 'tech', type: 'hall', massing: { kind: 'bay-front', side: -1 } }),
    ['shell-tech-building-d-bay-front-l', 'shell-tech-building-d']);
  assert.deepEqual(shellPartsFor({ civilization: 'sacred', type: 'dome', massing: { kind: 'rear-annex' } }),
    ['shell-sacred-dome-rear-annex-r', 'shell-sacred-romanesque-church']);
  // Penthouse/turret massing resolves to the plain type shell (the
  // penthouse appendage GLB or nothing is placed over it by the kit).
  assert.deepEqual(shellPartsFor({ civilization: 'sacred', type: 'flat', massing: { kind: 'penthouse' } }), ['shell-sacred-flat']);
  assert.deepEqual(shellPartsFor({ civilization: 'sacred', type: 'flat', massing: { kind: 'turret' } }), ['shell-sacred-flat']);
  assert.ok(shellPartsFor({ civilization: 'sacred', type: 'dome', massing: { kind: 'turret' } }).length > 0);
});

test('every registry shell exists in the manifest as a CC0 GLB on disk', () => {
  const byId = new Map(manifest.parts.map((part) => [part.id, part]));
  const referenced = new Set();
  for (const profile of Object.values(CIVILIZATION_SHELLS)) {
    for (const model of [...Object.values(profile.types), ...Object.values(profile.variants)]) {
      for (const civ of Object.keys(CIVILIZATION_SHELLS)) {
        const id = `shell-${civ}-${model}`;
        if (byId.has(id)) referenced.add(id);
      }
    }
  }
  // Every civilization type slot must resolve in the manifest.
  for (const civ of ['sacred', 'tech', 'demon', 'magic', 'xianxia']) {
    for (const type of STRUCTURAL_TYPES) {
      const id = shellPartFor({ civilization: civ, type });
      assert.ok(byId.has(id), `${id} in manifest`);
      referenced.add(id);
    }
  }
  for (const [civ, profile] of Object.entries(CIVILIZATION_SHELLS)) {
    for (const model of Object.values(profile.junctions || {})) {
      const id = `shell-${civ}-${model}`;
      assert.ok(byId.has(id), `${id} in manifest`);
      referenced.add(id);
    }
  }
  for (const id of referenced) {
    const part = byId.get(id);
    assert.equal(part.kind, 'shell', `${id} kind`);
    assert.equal(part.source?.license, 'CC0-1.0', `${id} CC0 licensed`);
    assert.ok(part.canonical?.pivot?.length === 3, `${id} carries a door pivot`);
    const file = `${MODELS_DIR}${part.file}`;
    assert.ok(existsSync(file), `${part.file} exists`);
    const bytes = readFileSync(file);
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF', `${part.file} is a GLB`);
    assert.equal(bytes.readUInt32LE(4), 2, `${part.file} is glTF 2.0`);
  }
});

test('shell-dressing layouts center every door on the model pivot', () => {
  const makeLayout = (id, options) => createOrganicSettlementLayout(
    'SEA-2026', id, { x: 0, z: 0 }, 'island',
    seededRandom(hash32('SEA-2026', id)),
    { targetBuildings: 36, heightSampler: () => 5, ...options },
  );
  {
    const layout = makeLayout('shell-door-tech', { civilization: 'tech', settlementType: 'city', settlementTier: 'large-city' });
    const flats = layout.buildings.filter((b) => b.type === 'flat' || b.type === 'tower' || b.type === 'terrace');
    assert.ok(flats.length > 0, 'tech layout has plain types');
    for (const building of flats) {
      assert.equal(building.doorOffset, 0, `tech ${building.id} door centered for its shell`);
    }
  }
  for (const civ of ['sacred', 'demon', 'magic', 'xianxia']) {
    const layout = makeLayout(`shell-door-${civ}`, { civilization: civ, settlementType: 'city', settlementTier: 'large-city' });
    assert.ok(layout.buildings.length > 0, `${civ} layout has buildings`);
    for (const building of layout.buildings) {
      assert.equal(building.doorOffset, 0, `${civ} ${building.id} door centered for its shell`);
    }
  }
  const plain = makeLayout('shell-door-plain', {});
  assert.ok(
    plain.buildings.some((b) => (b.doorOffset || 0) !== 0),
    'unlisted civilizations keep rolled door offsets',
  );
});

test('kit.shell walks the fallback chain and swaps axes on quarter-turn yaw', () => {
  const scene = new THREE.Group();
  const chunk = new THREE.Mesh(
    new THREE.BoxGeometry(2, 3, 1),
    new THREE.MeshBasicMaterial(),
  );
  chunk.name = 'chunk';
  scene.add(chunk);
  const library = {
    parts: new Map([['shell-fake', {
      scene,
      yaw: Math.PI / 2,
      canonical: { anchor: 'center-bottom', pivot: [0, -1.5, 0] },
    }]]),
    manifest: { parts: [] },
  };
  const kit = new BuildingPartKit(library);
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial();
  const building = {
    id: 'fake-1', width: 4, depth: 2, height: 3, roofHeight: 1,
    position: { x: 0, y: 0, z: 0 }, doorOffset: 0, variant: 'house', type: 'flat',
  };
  const placed = kit.shell(group, building, ['shell-missing', 'shell-fake'], {
    trim: material, foundation: material,
  });
  assert.equal(placed, true);
  assert.equal(kit.partCounts.shell, 1);
  assert.ok(group.children.some((child) => child.name.startsWith('fake-1-shell-')), 'shell mesh named');
  assert.equal(kit.shell(new THREE.Group(), building, ['shell-missing'], { trim: material }), false);
});

// GLTFLoader reaches for self/document when building texture images;
// reuse the shared Node shim (geometry-only) and add a minimal canvas
// so painted sign materials can cache their (never-uploaded) textures.
function fakeCanvas() {
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '',
    fillRect() {}, strokeRect() {}, fillText() {},
  };
  return { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' };
}

test('spawn village renders real GLB shells when the library carries them', async (context) => {
  const uninstall = installNodeGLTFImageShim();
  context.after(uninstall);
  globalThis.document.createElement = (tag) => {
    if (tag === 'canvas') return fakeCanvas();
    throw new Error(`Unexpected createElement(${tag}) in Node shim`);
  };

  const wanted = [
    'shell-tech-building-a', 'shell-tech-building-d', 'shell-tech-building-e',
    'shell-tech-building-f', 'shell-tech-building-h', 'shell-sacred-romanesque-church',
    'shell-demon-flat', 'shell-xianxia-spire',
    'shell-demon-flat-side-annex-r', 'shell-sacred-lighthouse',
    'appendage-demon-annex-side-gable', 'appendage-demon-annex-side-flat', 'door-stairs',
    'appendage-demon-turret', 'appendage-demon-arcade', 'foundation',
  ];
  const subManifest = {
    ...manifest,
    parts: manifest.parts.filter((part) => wanted.includes(part.id)),
  };
  const files = new Map(wanted.map((id) => [id, readFileSync(`${MODELS_DIR}${id}.glb`)]));
  const library = await parseBuildingAssetLibrary({ manifest: subManifest, files });
  assert.equal(library.parts.size, wanted.length, 'all subset shells parsed');

  const scene = new THREE.Scene();
  const field = new SettlementField(scene, 'SEA-2026', {}, { assetLibrary: library });
  context.after(() => { field.dispose(); library.dispose(); });
  // Force a tech building through the production builder so placement is
  // deterministic regardless of the slice's district mix.
  const srcB = field.blueprint.settlement.buildings[0];
  const tech = {
    ...srcB, id: 'shell-test-tech', civilization: 'tech', type: 'flat', variant: 'house',
    massing: null, massingKind: null,
    position: { x: srcB.position.x + 40, y: srcB.position.y, z: srcB.position.z + 40 },
  };
  const countShellMeshes = () => {
    let count = 0;
    scene.traverse((object) => { if (object.name?.includes('-shell-')) count += 1; });
    return count;
  };
  const countMassingMeshes = () => {
    let count = 0;
    scene.traverse((object) => { if (object.name?.includes('-massing-')) count += 1; });
    return count;
  };
  const countAppendageMeshes = () => {
    let count = 0;
    scene.traverse((object) => { if ((object.userData.assetPart || '').startsWith('appendage-')) count += 1; });
    return count;
  };
  field.buildBuilding(tech, field.getBuildingMaterials(tech));
  let shellMeshes = countShellMeshes();
  let foundations = 0;
  scene.traverse((object) => {
    // GLB foundation slabs flatten into `${id}-foundation-*` meshes tagged
    // assetPart 'foundation' (the removed plain box was a single
    // `${id}-foundation` mesh).
    if (object.name?.endsWith('-foundation') || object.userData.assetPart === 'foundation') foundations += 1;
  });
  assert.ok(shellMeshes > 0, 'forced tech building wears its GLB shell');
  // The generated shells go through the same production path.
  const demon = {
    ...tech, id: 'shell-test-demon', civilization: 'demon', type: 'flat', variant: 'house',
    position: { x: srcB.position.x - 40, y: srcB.position.y, z: srcB.position.z - 40 },
  };
  field.buildBuilding(demon, field.getBuildingMaterials(demon));
  assert.ok(countShellMeshes() > shellMeshes, 'forced demon building wears its generated GLB shell');
  const xianxia = {
    ...tech, id: 'shell-test-xianxia', civilization: 'xianxia', type: 'spire', variant: 'tower',
    position: { x: srcB.position.x - 40, y: srcB.position.y, z: srcB.position.z + 40 },
  };
  const beforeXianxia = countShellMeshes();
  field.buildBuilding(xianxia, field.getBuildingMaterials(xianxia));
  assert.ok(countShellMeshes() > beforeXianxia, 'forced xianxia spire wears its pagoda shell');
  // Junction variant + kit-built annex volume over it.
  const annexDemon = {
    ...demon, id: 'shell-test-annex', type: 'flat', variant: 'house',
    massing: { kind: 'side-annex', side: 1, extension: 1.8 },
    position: { x: srcB.position.x + 40, y: srcB.position.y, z: srcB.position.z - 40 },
  };
  const beforeAnnex = countShellMeshes();
  const beforeAnnexMassing = countMassingMeshes();
  const beforeAnnexAppendages = countAppendageMeshes();
  field.buildBuilding(annexDemon, field.getBuildingMaterials(annexDemon));
  assert.ok(countShellMeshes() > beforeAnnex, 'annex demon building wears its junction shell');
  assert.equal(countMassingMeshes(), beforeAnnexMassing, 'no procedural massing boxes are built over the junction shell');
  assert.ok(countAppendageMeshes() > beforeAnnexAppendages, 'GLB annex appendage volume placed over the junction shell');
  // Turret + arcade dressing: over a shell the GLB appendages are placed
  // (no procedural massing rebuild).
  const turretDemon = {
    ...demon, id: 'shell-test-turret', type: 'flat', variant: 'house',
    massing: { kind: 'turret', corners: [-1, 1] },
    position: { x: srcB.position.x + 80, y: srcB.position.y, z: srcB.position.z + 80 },
  };
  const beforeTurretMassing = countMassingMeshes();
  const beforeTurretAppendages = countAppendageMeshes();
  field.buildBuilding(turretDemon, field.getBuildingMaterials(turretDemon));
  assert.equal(countMassingMeshes(), beforeTurretMassing, 'no procedural turret rebuild over the shell');
  assert.ok(countAppendageMeshes() > beforeTurretAppendages, 'GLB turret appendages placed over the shell');
  const arcadeDemon = {
    ...demon, id: 'shell-test-arcade', type: 'flat', variant: 'house',
    massing: { kind: 'arcade', side: 1 },
    position: { x: srcB.position.x - 80, y: srcB.position.y, z: srcB.position.z - 80 },
  };
  const beforeArcadeMassing = countMassingMeshes();
  const beforeArcadeAppendages = countAppendageMeshes();
  field.buildBuilding(arcadeDemon, field.getBuildingMaterials(arcadeDemon));
  assert.equal(countMassingMeshes(), beforeArcadeMassing, 'no procedural arcade rebuild over the shell');
  assert.ok(countAppendageMeshes() > beforeArcadeAppendages, 'GLB arcade appendage placed over the shell');
  const sacredLighthouse = {
    ...tech, id: 'shell-test-lighthouse', civilization: 'sacred', type: 'tower', variant: 'lighthouse',
    massing: null, massingKind: null,
    position: { x: srcB.position.x - 40, y: srcB.position.y, z: srcB.position.z + 40 },
  };
  const beforeLighthouse = countShellMeshes();
  field.buildBuilding(sacredLighthouse, field.getBuildingMaterials(sacredLighthouse));
  assert.ok(countShellMeshes() > beforeLighthouse, 'sacred lighthouse wears its generated landmark shell');
  assert.ok(foundations >= field.blueprint.settlement.buildings.length, 'foundations intact under shells');

  // Without the library the same building renders procedurally (fallback).
  const plainScene = new THREE.Scene();
  const plainField = new SettlementField(plainScene, 'SEA-2026', {}, {});
  context.after(() => plainField.dispose());
  const plainTech = { ...tech, id: 'shell-test-plain' };
  plainField.buildBuilding(plainTech, plainField.getBuildingMaterials(plainTech));
  let plainShells = 0;
  plainScene.traverse((object) => { if (object.name?.includes('-shell-')) plainShells += 1; });
  assert.equal(plainShells, 0, 'no shells without the asset library');
});

test('streamed settlements wear civilization shells merged into their batches', async (context) => {
  const uninstall = installNodeGLTFImageShim();
  context.after(uninstall);
  globalThis.document.createElement = (tag) => {
    if (tag === 'canvas') return fakeCanvas();
    throw new Error(`Unexpected createElement(${tag}) in Node shim`);
  };

  const wanted = [
    'shell-tech-building-a', 'shell-tech-building-d', 'shell-tech-building-e',
    'shell-tech-building-f', 'shell-tech-building-h',
  ];
  const subManifest = {
    ...manifest,
    parts: manifest.parts.filter((part) => wanted.includes(part.id)),
  };
  const files = new Map(wanted.map((id) => [id, readFileSync(`${MODELS_DIR}${id}.glb`)]));
  const library = await parseBuildingAssetLibrary({ manifest: subManifest, files });
  context.after(() => library.dispose());

  const catalog = new IslandCatalog('SEA-2026', { includeFlying: false });
  const registry = new InhabitedIslandRegistry('SEA-2026', catalog);
  const demonVillage = registry.descriptors.find(
    (d) => d.settlementType === 'village' && d.civilization === 'demon',
  );
  const techCapital = registry.descriptors.find(
    (d) => d.tier === 'capital' && d.civilization === 'tech',
  );
  assert.ok(demonVillage && techCapital, 'fixture settlements exist');

  const scene = new THREE.Scene();
  const field = new InhabitedSettlementField(scene, 'SEA-2026', {
    registry,
    catalog,
    position: demonVillage,
    renderRadius: 100,
    maxLoaded: 1,
    assetLibrary: library,
  });
  context.after(() => { field.dispose(); registry.dispose(); catalog.dispose(); });

  const materialNamesOf = (group) => {
    const names = new Set();
    group.traverse((object) => { if (object.isMesh) names.add(object.material?.name); });
    return names;
  };
  const villageItem = field.items.get(demonVillage.id);
  assert.ok(villageItem, 'demon village streamed in');
  let villageMeshes = 0;
  villageItem.group.traverse((object) => { if (object.isMesh) villageMeshes += 1; });
  assert.ok(villageMeshes > 0, 'demon village batches carry procedural meshes');

  field.update(1, techCapital, { instant: true });
  const cityItem = field.items.get(techCapital.id);
  assert.ok(cityItem, 'tech capital streamed in');
  const cityMaterials = materialNamesOf(cityItem.group);
  assert.ok(
    cityMaterials.has('modular_urban_apartments_facade_plaster')
      || cityMaterials.has('modular_urban_apartments_facade_objects'),
    'tech capital wears Poly Haven kit shells',
  );
});
