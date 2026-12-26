import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBinaryStl, parseStl } from '../src/generators/adapters.js';
import { parseStlArchive, parseStlFile } from '../tools/stl-archive.mjs';
import { generate } from '../tools/generate.mjs';

function binaryTriangle() {
  const buffer = Buffer.alloc(84 + 50);
  buffer.writeUInt32LE(1, 80);
  const values = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0];
  values.forEach((value, index) => buffer.writeFloatLE(value, 84 + index * 4));
  return buffer;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const method = entry.method || 0;
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name);
    localOffset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

test('binary STL parser reads little-endian vertices and bounds', () => {
  const bytes = binaryTriangle();
  const result = parseBinaryStl(bytes);
  assert.equal(result.kind, 'binary-stl');
  assert.equal(result.triangles.length, 1);
  assert.deepEqual(result.triangles[0][0], { x: 0, y: 0, z: 0 });
  assert.deepEqual(result.triangles[0][1], { x: 1, y: 0, z: 0 });
  assert.deepEqual(result.triangles[0][2], { x: 0, y: 1, z: 0 });
  assert.deepEqual(result.bounds, { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 0 });
  assert.equal(parseStl(bytes).kind, 'binary-stl');
  assert.throws(() => parseBinaryStl(bytes.subarray(0, 80)), /header/);
});

test('ZIP adapter reads stored and deflated STL members without extraction', () => {
  const archive = storedZip([
    { name: 'model/README.txt', data: Buffer.from('city model'), method: 0 },
    { name: 'model/buildings.stl', data: binaryTriangle(), method: 8 },
  ]);
  const result = parseStlArchive(archive);
  assert.equal(result.kind, 'stl-archive');
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].name, 'model/buildings.stl');
  assert.equal(result.files[0].kind, 'binary-stl');
  assert.equal(result.files[0].triangles.length, 1);
  assert.equal(parseStlFile(archive).files[0].name, 'model/buildings.stl');
  assert.throws(() => parseStlArchive(storedZip([{ name: 'README.txt', data: Buffer.from('none') }])), /no STL/);
});

test('CLI labels inspected Probable Train STL roles without transforming geometry', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'seaworld-probabletrain-'));
  try {
    const input = join(directory, 'model.zip');
    writeFileSync(input, storedZip([
      { name: 'model/README.txt', data: Buffer.from('source notes') },
      { name: 'model/domain.stl', data: binaryTriangle(), method: 8 },
      { name: 'model/buildings.stl', data: binaryTriangle(), method: 0 },
    ]));
    const { document } = await generate('stl', input);
    assert.equal(document.data.kind, 'probabletrain-stl-archive');
    assert.equal(document.data.coordinateSystem, 'source-stl-coordinates');
    assert.equal(document.data.heightUnit, 'source-stl-units');
    assert.equal(document.data.roles.domain, 'model/domain.stl');
    assert.equal(document.data.roles.buildings, 'model/buildings.stl');
    assert.deepEqual(document.data.files.map((file) => file.role), ['domain', 'buildings']);
    assert.deepEqual(document.data.files[0].triangles[0][1], { x: 1, y: 0, z: 0 });
    assert.match(document.data.note, /Boolean assembly/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
