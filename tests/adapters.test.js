import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAzgaarCellsGeoJSON,
  normalizeAzgaarGeoJSON,
  normalizeCityJson,
  normalizeDungeonJson,
  normalizeGeoJSON,
  parseAsciiStl,
} from '../src/generators/adapters.js';

test('GeoJSON adapter preserves features and computes bounds', () => {
  const result = normalizeGeoJSON({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { name: 'island' },
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 20], [0, 0]]] },
    }],
  });
  assert.equal(result.features.length, 1);
  assert.equal(result.features[0].properties.name, 'island');
  assert.deepEqual(result.bounds, { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 0, maxZ: 20 });
});

test('Azgaar cells GeoJSON preserves friendly heights and geographic rings', () => {
  const input = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { id: 7, height: 45, biome: 3, type: 'island', population: 12, neighbors: [8] },
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 20], [0, 0]]] },
    }, {
      type: 'Feature',
      properties: { id: 8, height: 10, biome: 0, type: 'ocean' },
      geometry: { type: 'Polygon', coordinates: [[[20, 0], [30, 0], [30, 20], [20, 0]]] },
    }, {
      type: 'Feature',
      properties: { id: 9, type: 'volcano', name: 'Peak' },
      geometry: { type: 'Point', coordinates: [5, 6] },
    }],
  };
  assert.equal(isAzgaarCellsGeoJSON(input), true);
  const result = normalizeAzgaarGeoJSON(input);
  assert.equal(result.kind, 'azgaar-geojson');
  assert.equal(result.coordinateSystem, 'geographic-lon-lat');
  assert.equal(result.heightUnit, 'fmg-friendly');
  assert.equal(result.cells.length, 2);
  assert.equal(result.cells[0].height, 45);
  assert.equal(result.cells[0].featureType, 'island');
  assert.deepEqual(result.cells[0].neighbors, [8]);
  assert.deepEqual(result.cells[0].rings[0][1], { x: 10, y: 0, z: 0 });
  assert.equal(result.markers[0].name, 'Peak');
  assert.deepEqual(result.markers[0].position, { x: 5, y: 0, z: 6 });
  assert.equal(isAzgaarCellsGeoJSON({ type: 'FeatureCollection', features: [] }), false);
});

test('city adapter normalizes building footprints and roads', () => {
  const result = normalizeCityJson({
    buildings: [{ id: 'house', position: { x: 4, y: 2, z: 8 }, width: 5, depth: 6, height: 7 }],
    roads: [{ from: { x: 0, z: 0 }, to: { x: 4, z: 8 } }],
  });
  assert.equal(result.buildings.length, 1);
  assert.deepEqual(result.buildings[0].position, { x: 4, y: 2, z: 8 });
  assert.equal(result.roads.length, 1);
  assert.deepEqual(result.warnings, []);
});

test('city adapter preserves organic roof and frontage metadata', () => {
  const result = normalizeCityJson({
    buildings: [{
      id: 'court', type: 'courtyard', variant: 'inn', sizeClass: 'large', floors: 2,
      width: 5, depth: 4, height: 6, roofStyle: 'hip',
      roofHeight: 0.45, frontagePlazaId: 'central-rahba',
    }],
  });
  assert.equal(result.buildings[0].type, 'courtyard');
  assert.equal(result.buildings[0].roofHeight, 0.45);
  assert.equal(result.buildings[0].frontagePlazaId, 'central-rahba');
  assert.equal(result.buildings[0].variant, 'inn');
  assert.equal(result.buildings[0].sizeClass, 'large');
  assert.equal(result.buildings[0].floors, 2);
  assert.equal(result.buildings[0].roofStyle, 'hip');
});

test('dungeon adapter accepts string grids and room records', () => {
  const result = normalizeDungeonJson({
    grid: ['#####', '#...#', '#####'],
    rooms: [{ x: 1, y: 1, width: 3, height: 1 }],
  });
  assert.equal(result.size, 5);
  assert.deepEqual(result.cells[1], [0, 1, 1, 1, 0]);
  assert.equal(result.rooms[0].z, 1);
  assert.equal(result.rooms[0].w, 3);
});

test('ASCII STL adapter groups vertices into triangles', () => {
  const result = parseAsciiStl(`
    solid triangle
    facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 1 0 0
      vertex 0 1 0
    endloop
    endfacet
    endsolid triangle
  `);
  assert.equal(result.triangles.length, 1);
  assert.equal(result.triangles[0].length, 3);
  assert.deepEqual(result.bounds, { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 0 });
  assert.throws(() => parseAsciiStl('solid broken\nvertex 0 0 0\nendsolid'), /Invalid/);
});
