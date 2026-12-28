import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBuildingMaterialPalette,
  registerGlowMaterial,
  resolveBuildingPalette,
  unregisterGlowMaterial,
  updateBuildingGlow,
} from '../src/world/building-materials.js';

// Shared-instance stubs: hierarchy selection must return palette entries
// themselves (no clones), so identity assertions pin the wiring.
function stubMaterials() {
  const entry = (name) => ({ name });
  const plaster = [entry('plaster0'), entry('plaster1'), entry('plaster2')];
  const masonry = [entry('masonry0'), entry('masonry1'), entry('masonry2')];
  const stone = entry('stone');
  return {
    wallVariants: { plaster, masonry },
    walls: plaster,
    roofVariants: {
      flat: entry('flat'), flatAlt: entry('flatAlt'),
      tile: entry('tile'), tileAlt: entry('tileAlt'), stone: entry('stoneRoof'),
    },
    domeVariants: { ceramic: entry('ceramic'), stone: entry('stoneDome') },
    foundation: entry('foundation'),
    plinth: entry('plinth'),
    stone,
    trimStone: stone,
    trim: entry('trim'),
    door: entry('door'),
    window: entry('window'),
    shutter: entry('shutter'),
    shutterPainted: entry('shutterPainted'),
    dome: entry('ceramic'),
    roof: entry('flat'),
  };
}

function building(overrides = {}) {
  return {
    id: 'mat-test-house',
    type: 'rect',
    variant: 'house',
    style: 'island',
    roofStyle: 'flat',
    wallTone: 1,
    position: { x: 0, y: 0, z: 0 },
    ...overrides,
  };
}

test('hierarchical palette: island plaster house keeps plaster levels', () => {
  const materials = stubMaterials();
  const palette = resolveBuildingPalette(materials, building(), { biome: 'forest', slope: 0.1 });
  assert.equal(palette.wallKind, 'plaster');
  assert.equal(palette.wall, materials.wallVariants.plaster[1], 'wallTone picks the plaster tone');
  assert.equal(palette.wallSecondary, materials.wallVariants.plaster[2], 'secondary is the next tone');
  assert.equal(palette.trim, materials.trim, 'pale plaster trim on plaster buildings');
  assert.equal(palette.plinth, materials.plinth, 'plastered plinth course on flat sites');
  assert.equal(palette.foundation, materials.foundation);
  assert.ok(
    palette.roof === materials.roofVariants.flat || palette.roof === materials.roofVariants.flatAlt,
    'flat roofs use a flat tone',
  );
  assert.equal(palette.dome, materials.domeVariants.ceramic);
});

test('hierarchical palette: steep island sites switch to the masonry/stone levels', () => {
  const materials = stubMaterials();
  const palette = resolveBuildingPalette(materials, building(), { biome: 'forest', slope: 0.6 });
  assert.equal(palette.wallKind, 'masonry', 'slope > 0.45 forces masonry even on islands');
  assert.equal(palette.wall, materials.wallVariants.masonry[1]);
  assert.equal(palette.wallSecondary, materials.wallVariants.masonry[2]);
  assert.equal(palette.trim, materials.stone, 'dressed-stone trim on masonry');
  assert.equal(palette.plinth, materials.stone, 'stone plinth course on masonry');
  assert.equal(palette.roof, materials.roofVariants.stone, 'stone roof slabs on masonry flats');
});

test('hierarchical palette: mountain biome selects the stone dome; dryland slope threshold applies', () => {
  const materials = stubMaterials();
  const mountain = resolveBuildingPalette(
    materials,
    building({ type: 'dome', roofStyle: 'dome', style: 'city' }),
    { biome: 'mountain', slope: 0.2 },
  );
  assert.equal(mountain.dome, materials.domeVariants.stone);
  assert.equal(mountain.roof, materials.domeVariants.stone, 'dome roofs use the dome material');

  const drySteep = resolveBuildingPalette(materials, building(), { biome: 'dryland', slope: 0.25 });
  assert.equal(drySteep.wallKind, 'masonry', 'dryland slope > 0.20 forces masonry');
  const dryGentle = resolveBuildingPalette(materials, building(), { biome: 'dryland', slope: 0.1 });
  assert.equal(dryGentle.wallKind, 'plaster');
});

test('hierarchical palette: non-island towers and gables follow their levels', () => {
  const materials = stubMaterials();
  const tower = resolveBuildingPalette(
    materials,
    building({ type: 'tower', style: 'city', wallTone: 0 }),
    { slope: 0 },
  );
  assert.equal(tower.wallKind, 'masonry', 'towers are masonry outside islands');
  assert.equal(tower.trim, materials.stone);

  const gable = resolveBuildingPalette(
    materials,
    building({ roofStyle: 'gable', wallTone: 2 }),
    { slope: 0 },
  );
  assert.ok(
    gable.roof === materials.roofVariants.tile || gable.roof === materials.roofVariants.tileAlt,
    'pitched roofs use a clay tile tone',
  );
  assert.equal(gable.wallSecondary, materials.wallVariants.plaster[0], 'secondary wraps to the first tone');
});

test('hierarchical palette: missing wallTone rolls a deterministic hashed tone', () => {
  const materials = stubMaterials();
  const b = building({ id: 'mat-hash-house' });
  delete b.wallTone;
  const first = resolveBuildingPalette(materials, b, { slope: 0 });
  const second = resolveBuildingPalette(materials, b, { slope: 0 });
  assert.equal(first.wall, second.wall, 'same building resolves to the same tone');
  assert.ok(materials.wallVariants.plaster.includes(first.wall));
});

test('material palette exposes alternate roof casts and the stone trim alias', () => {
  const palette = createBuildingMaterialPalette(null);
  assert.ok(palette.roofVariants.flatAlt, 'flat alternate cast exists');
  assert.ok(palette.roofVariants.tileAlt, 'tile alternate cast exists');
  assert.equal(palette.trimStone, palette.stone, 'trimStone aliases the dressed stone');
  const resolved = resolveBuildingPalette(palette, building(), { slope: 0 });
  assert.ok(resolved.wall && resolved.roof && resolved.trim, 'real palette resolves fully');
  assert.notEqual(resolved.wallSecondary, undefined);
});

test('glow sprite materials follow the night factor until unregistered', () => {
  const material = { opacity: 0 };
  registerGlowMaterial(material);
  updateBuildingGlow(1);
  assert.ok(Math.abs(material.opacity - 0.8) < 1e-9, 'full night glow');
  updateBuildingGlow(0.25);
  assert.ok(Math.abs(material.opacity - 0.2) < 1e-9, 'quarter glow');
  updateBuildingGlow(0);
  assert.equal(material.opacity, 0, 'daylight hides halos');
  unregisterGlowMaterial(material);
  updateBuildingGlow(1);
  assert.equal(material.opacity, 0, 'unregistered materials are left alone (disposed fields)');

  // Registered glow materials coexist with window emissive driving.
  const palette = createBuildingMaterialPalette(stubMaterials());
  updateBuildingGlow(1);
  assert.ok(palette.windowLit.emissiveIntensity > 1, 'windows still glow at night');
});
