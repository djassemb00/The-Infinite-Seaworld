import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = join(process.cwd(), 'tools', 'generate.mjs');

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('CLI writes a versioned normalized city document', () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-cli-'));
  try {
    const input = join(directory, 'city.json');
    const output = join(directory, 'nested', 'city-blueprint.json');
    writeFileSync(input, JSON.stringify({ buildings: [{ id: 'house', x: 1, y: 2, z: 3, width: 4, depth: 5, height: 6 }] }));
    const result = run(['city', input, '--out', output]);
    assert.equal(result.status, 0, result.stderr);
    const document = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(document.schema, 'sea-world-blueprint');
    assert.equal(document.schemaVersion, 1);
    assert.equal(document.data.buildings[0].id, 'house');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI detects Azgaar cells GeoJSON exports', () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-cli-'));
  try {
    const input = join(directory, 'cells.geojson');
    writeFileSync(input, JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 1, height: 42, biome: 2, type: 'island' },
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      }],
    }));
    const result = run(['geojson', input]);
    assert.equal(result.status, 0, result.stderr);
    const document = JSON.parse(result.stdout);
    assert.equal(document.data.kind, 'azgaar-geojson');
    assert.equal(document.data.cells[0].height, 42);
    assert.equal(document.data.heightUnit, 'fmg-friendly');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI reads binary STL input as bytes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-cli-'));
  try {
    const input = join(directory, 'city.stl');
    const bytes = Buffer.alloc(84 + 50);
    bytes.writeUInt32LE(1, 80);
    [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => {
      bytes.writeFloatLE(value, 84 + index * 4);
    });
    writeFileSync(input, bytes);
    const result = run(['stl', input]);
    assert.equal(result.status, 0, result.stderr);
    const document = JSON.parse(result.stdout);
    assert.equal(document.data.kind, 'binary-stl');
    assert.equal(document.data.triangles.length, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI rejects invalid input without writing a success result', () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-cli-'));
  try {
    const input = join(directory, 'bad.json');
    writeFileSync(input, '{not json');
    const result = run(['city', input]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JSON|Expected|error/i);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
