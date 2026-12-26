import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTerrainDetailData,
  createTerrainTextures,
  createSurfaceDetailData,
  packSurfaceDetailData,
  createTextureSet,
  createBuildingTextureLibrary,
  disposeBuildingTextureLibrary,
  disposeTextureSet,
  loadDetailTextures,
} from '../src/world/textures.js';

test('procedural detail textures are deterministic and disposable', () => {
  const first = createTextureSet('rock', 32);
  const second = createTextureSet('rock', 32);
  try {
    assert.deepEqual(first.map.image.data, second.map.image.data);
    assert.deepEqual(first.bumpMap.image.data, second.bumpMap.image.data);
    assert.equal(first.map.wrapS, second.map.wrapS);
    assert.ok(first.map.anisotropy > 1);
  } finally {
    disposeTextureSet(first);
    disposeTextureSet(second);
  }
});

test('building texture library is deterministic and covers every surface kind', () => {
  const first = createBuildingTextureLibrary(32);
  const second = createBuildingTextureLibrary(32);
  try {
    const kinds = ['plaster', 'masonry', 'stone', 'roof', 'dome', 'wood', 'glass'];
    assert.deepEqual(Object.keys(first), kinds);
    for (const kind of kinds) {
      assert.deepEqual(first[kind].map.image.data, second[kind].map.image.data, kind);
      assert.deepEqual(first[kind].bumpMap.image.data, second[kind].bumpMap.image.data, kind);
      assert.equal(first[kind].map.wrapS, second[kind].map.wrapS);
      assert.equal(first[kind].map.colorSpace, 'srgb', `${kind} colour map`);
      assert.equal(first[kind].bumpMap.colorSpace, '', `${kind} bump map stays linear`);
    }
    assert.notDeepEqual(first.plaster.map.image.data, first.masonry.map.image.data);
    assert.notDeepEqual(first.wood.map.image.data, first.glass.map.image.data);
  } finally {
    disposeBuildingTextureLibrary(first);
    disposeBuildingTextureLibrary(second);
  }
});

test('building image overrides use PBR maps and retain other fallbacks', () => {
  const source = createTextureSet('rock', 16);
  const library = createBuildingTextureLibrary(16, {
    buildingPlasterNormal: source.bumpMap,
    buildingPlasterRough: source.bumpMap,
  });
  try {
    assert.equal(library.plaster.map.name, 'plaster-detail-color', 'island walls keep their light procedural colour');
    assert.equal(library.plaster.normalMap, source.bumpMap);
    assert.equal(library.plaster.roughnessMap, source.bumpMap);
    assert.equal(library.roof.map.name, 'roof-detail-color', 'island clay roofs keep their procedural tile map');
    assert.equal(library.stone.map.name, 'stone-detail-color');
    assert.equal(library.masonry.map.name, 'masonry-detail-color');
  } finally {
    disposeBuildingTextureLibrary(library);
  }
});

test('cloned building overrides have independent disposal ownership', () => {
  const source = createTextureSet('rock', 16);
  const first = createBuildingTextureLibrary(16, {
    buildingPlasterNormal: source.bumpMap,
  }, { cloneOverrides: true });
  const second = createBuildingTextureLibrary(16, {
    buildingPlasterNormal: source.bumpMap,
  }, { cloneOverrides: true });
  let sourceDisposed = 0;
  let firstDisposed = 0;
  let secondDisposed = 0;
  source.bumpMap.addEventListener('dispose', () => { sourceDisposed += 1; });
  first.plaster.normalMap.addEventListener('dispose', () => { firstDisposed += 1; });
  second.plaster.normalMap.addEventListener('dispose', () => { secondDisposed += 1; });
  try {
    assert.notEqual(first.plaster.normalMap, source.bumpMap);
    assert.notEqual(first.plaster.normalMap, second.plaster.normalMap);
    disposeBuildingTextureLibrary(first);
    assert.equal(firstDisposed, 1);
    assert.equal(secondDisposed, 0, 'one field must not dispose another field’s clone');
    assert.equal(sourceDisposed, 0, 'the caller retains the original override');
    disposeBuildingTextureLibrary(second);
    assert.equal(secondDisposed, 1);
    assert.equal(sourceDisposed, 0);
  } finally {
    disposeBuildingTextureLibrary(first);
    disposeBuildingTextureLibrary(second);
    disposeTextureSet(source);
  }
});

test('roof-tile colour overrides retain linear PBR fallbacks', () => {
  const source = createTextureSet('rock', 16);
  source.map.colorSpace = 'srgb';
  const library = createBuildingTextureLibrary(16, {
    buildingRoofTileColor: source.map,
    buildingRoofTileNormal: source.bumpMap,
  }, { cloneOverrides: true });
  try {
    assert.equal(library.roofTile.map.colorSpace, 'srgb');
    assert.ok(library.roofTile.normalMap);
    assert.ok(library.roofTile.bumpMap, 'the procedural relief fallback remains available');
    assert.equal(library.roof.map.name, 'roof-detail-color');
  } finally {
    disposeBuildingTextureLibrary(library);
    disposeTextureSet(source);
  }
});

test('sand and grass detail maps are distinct and deterministic', () => {
  const sand = createSurfaceDetailData('sand', 32);
  const grass = createSurfaceDetailData('grass', 32);
  const repeated = createSurfaceDetailData('grass', 32);
  assert.deepEqual(sand.colorData, createSurfaceDetailData('sand', 32).colorData);
  assert.deepEqual(grass.colorData, repeated.colorData);
  assert.notDeepEqual(sand.colorData, grass.colorData);
  assert.equal(sand.bumpData.length, 32 * 32 * 4);
  assert.equal(grass.bumpData.length, 32 * 32 * 4);
});

test('packed terrain detail keeps sand, grass, and generic channels separate', () => {
  const size = 32;
  const generic = createTerrainDetailData(size);
  const sand = createSurfaceDetailData('sand', size);
  const grass = createSurfaceDetailData('grass', size);
  const packed = packSurfaceDetailData(generic, sand, grass, size, size);
  for (let index = 0; index < size * size; index += 1) {
    const offset = index * 4;
    assert.equal(packed.colorData[offset], sand.colorData[offset]);
    assert.equal(packed.colorData[offset + 1], grass.colorData[offset + 1]);
    assert.equal(packed.colorData[offset + 2], generic.colorData[offset + 2]);
    assert.equal(packed.bumpData[offset], sand.bumpData[offset]);
    assert.equal(packed.bumpData[offset + 1], grass.bumpData[offset + 1]);
    assert.equal(packed.bumpData[offset + 2], generic.bumpData[offset + 2]);
    assert.equal(packed.colorData[offset + 3], 255);
  }
});

test('terrain color, surface, and bump image overrides remain distinct', () => {
  const overrides = createTextureSet('rock', 16);
  const surfaceOverrides = createTextureSet('reef', 16);
  const textures = createTerrainTextures({
    map: overrides.map,
    bumpMap: overrides.bumpMap,
    surfaceMap: surfaceOverrides.map,
    surfaceBumpMap: surfaceOverrides.bumpMap,
  });
  try {
    assert.equal(textures.map, overrides.map);
    assert.equal(textures.bumpMap, overrides.bumpMap);
    assert.equal(textures.surfaceMap, surfaceOverrides.map);
    assert.equal(textures.surfaceBumpMap, surfaceOverrides.bumpMap);
    assert.equal(textures.map.colorSpace, 'srgb');
    assert.equal(textures.surfaceMap.colorSpace, 'srgb');
    assert.equal(textures.bumpMap.colorSpace, '');
    assert.equal(textures.surfaceBumpMap.colorSpace, '');
    assert.notEqual(textures.map, textures.bumpMap);
    assert.notEqual(textures.surfaceMap, textures.surfaceBumpMap);
  } finally {
    disposeTextureSet(textures);
  }
});

test('local detail images have the intended high-resolution dimensions', () => {
  const expected = new Map([
    ['terrain-detail.png', 1024],
    ['terrain-bump.png', 1024],
    ['sand-detail.png', 1024],
    ['sand-bump.png', 1024],
    ['grass-detail.png', 1024],
    ['grass-bump.png', 1024],
    ['surface-detail.png', 1024],
    ['surface-bump.png', 1024],
    ['vegetation-detail.png', 512],
    ['vegetation-bump.png', 512],
    ['rock-detail.png', 512],
    ['reef-detail.png', 512],
  ]);
  for (const [file, size] of expected) {
    const data = readFileSync(new URL(`../public/textures/${file}`, import.meta.url));
    assert.equal(data.toString('ascii', 1, 4), 'PNG');
    assert.equal(data.readUInt32BE(16), size, `${file} width`);
    assert.equal(data.readUInt32BE(20), size, `${file} height`);
  }
});

test('detail image loader falls back cleanly outside a browser', async () => {
  assert.deepEqual(await loadDetailTextures(), {});
});
