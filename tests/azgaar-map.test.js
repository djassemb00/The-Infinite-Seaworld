import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { normalizeAzgaarMap } from '../src/generators/adapters.js';

function makeMap(overrides = {}) {
  const records = Array(57).fill('');
  records[0] = '1.154.0|File can be loaded in azgaar.github.io/Fantasy-Map-Generator|2026-12-18|seed-1|100|80|123';
  records[1] = JSON.stringify({ seed: 'seed-1', graph: { width: 100, height: 80 } });
  records[6] = JSON.stringify({
    spacing: 10,
    cellsX: 2,
    cellsY: 2,
    boundary: [[0, 0], [100, 0], [100, 80], [0, 80]],
    points: [[10, 10], [20, 20], [30, 30], [40, 40]],
    features: [0],
  });
  records[7] = '0,20,50,80';
  records[8] = '10,20,30,40';
  records[9] = '1,1,2,2';
  records[10] = '0,1,-1,1';
  records[11] = '20,21,22,23';
  records[12] = JSON.stringify([
    0,
    { i: 1, type: 'ocean', land: false, border: true },
    { i: 2, type: 'island', land: true, border: false, vertices: [1, 2] },
  ]);
  records[15] = JSON.stringify([
    0,
    { i: 1, cell: 1, x: 10, y: 10, name: 'Port', type: 'Naval', population: 5, capital: 1, port: 1 },
    { removed: true },
  ]);
  records[32] = JSON.stringify([{ i: 1, name: 'River', source: 1, mouth: 2, cells: [1, 2] }]);
  records[35] = JSON.stringify([{ i: 1, type: 'volcano', icon: 'peak', x: 20, y: 20, cell: 2 }]);
  records[36] = JSON.stringify({ 1: { 2: 1 } });
  records[37] = JSON.stringify([{ i: 1, group: 'roads', name: 'Road', points: [[10, 10, 1], [20, 20, 2]] }]);
  records[38] = JSON.stringify([{ i: 1, name: 'Wall', type: 'Wall', cells: [1, 2] }]);
  for (const [index, value] of Object.entries(overrides)) records[Number(index)] = value;
  return records.join('\r\n');
}

test('Azgaar map reader normalizes heightfield and POI records', () => {
  const result = normalizeAzgaarMap(makeMap());
  assert.equal(result.kind, 'azgaar-map');
  assert.equal(result.seed, 'seed-1');
  assert.equal(result.sourceVersion, '1.154.0');
  assert.equal(result.coordinateSystem, 'azgaar-map-plane');
  assert.equal(result.heightUnit, 'fmg-grid');
  assert.deepEqual(result.grid.heights, [0, 20, 50, 80]);
  assert.deepEqual(result.grid.featureIds, [1, 1, 2, 2]);
  assert.equal(result.grid.features.length, 1);
  assert.deepEqual(result.grid.prec, [10, 20, 30, 40]);
  assert.deepEqual(result.grid.t, [0, 1, -1, 1]);
  assert.deepEqual(result.grid.temp, [20, 21, 22, 23]);
  assert.deepEqual(result.cellRoutes, { 1: { 2: 1 } });
  assert.equal(result.zones[0].name, 'Wall');
  assert.deepEqual(result.grid.points[0], { x: 10, y: 10 });
  assert.equal(result.features.length, 2);
  assert.equal(result.burgs.length, 1);
  assert.equal(result.burgs[0].name, 'Port');
  assert.deepEqual(result.burgs[0].position, { x: 10, y: 10 });
  assert.equal(result.markers[0].name, null);
  assert.deepEqual(result.routes[0].points[1], { x: 20, y: 20, cell: 2 });
});

test('legacy settings records ignore trailing fields after the JSON object', () => {
  const settings = JSON.stringify({ seed: 'legacy-seed', graph: { width: 100, height: 80 }, name: 'bracket } in string' });
  const result = normalizeAzgaarMap(makeMap({
    1: `km|1|square|m|2|°C|${settings}|Chanland|1|cyberpunk`,
  }));
  assert.equal(result.seed, 'legacy-seed');
  assert.equal(result.settings.name, 'bracket } in string');
});

test('embedded SVG CRLF line endings do not shift map records', () => {
  const result = normalizeAzgaarMap(makeMap({
    5: '<svg id="map">\r\n  <path d="M0 0L1 1" />\r\n</svg>',
  }));
  assert.equal(result.grid.points.length, 4);
  assert.equal(result.burgs.length, 1);
  assert.equal(result.routes.length, 1);
});

test('Azgaar map reader rejects inconsistent or malformed records', () => {
  assert.throws(() => normalizeAzgaarMap(makeMap({ 7: '0,20' })), /do not match/);
  assert.throws(() => normalizeAzgaarMap(makeMap({ 8: '10,20' })), /precipitation.*match/);
  assert.throws(() => normalizeAzgaarMap(makeMap({ 36: '{bad json' })), /cell routes.*JSON/);
  assert.throws(() => normalizeAzgaarMap('not a map'), /too few records/);
  assert.throws(() => normalizeAzgaarMap(makeMap({ 6: '{bad json' })), /grid.*JSON/);
});

test('Azgaar CLI accepts plain, gzip, and base64 map bytes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-azgaar-cli-'));
  const cli = join(process.cwd(), 'tools', 'generate.mjs');
  try {
    const text = makeMap({ 5: '<svg id="map" width="100%">\n  <path d="M0 0L1 1" />\n</svg>' });
    for (const [name, bytes] of [
      ['region.map', Buffer.from(text)],
      ['region.map.gz', gzipSync(Buffer.from(text))],
      ['region-base64.map', Buffer.from(text, 'utf8').toString('base64')],
      ['region-uri-base64.map', Buffer.from(encodeURIComponent(text), 'utf8').toString('base64')],
    ]) {
      const input = join(directory, name);
      writeFileSync(input, bytes);
      const result = spawnSync(process.execPath, [cli, 'azgaar', input], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      const document = JSON.parse(result.stdout);
      assert.equal(document.data.kind, 'azgaar-map');
      assert.equal(document.data.seed, 'seed-1');
      assert.equal(document.data.grid.heights.length, 4);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
