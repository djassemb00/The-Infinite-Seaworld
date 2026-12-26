import { inflateRawSync } from 'node:zlib';
import { parseStl } from '../src/generators/adapters.js';

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_HEADER = 0x06054b50;

function asBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('ZIP/STL input must be a Buffer, ArrayBuffer, or byte array');
}

function assertRange(buffer, offset, length, label) {
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0
    || offset + length > buffer.length) {
    throw new Error(`Invalid ZIP: ${label} is outside the file`);
  }
}

function findEndRecord(buffer) {
  if (buffer.length < 22) throw new Error('Invalid ZIP: end record is missing');
  const earliest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= earliest; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== END_HEADER) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) return offset;
  }
  throw new Error('Invalid ZIP: end record is missing');
}

function readCentralEntries(buffer) {
  const end = findEndRecord(buffer);
  if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0) {
    throw new Error('Invalid ZIP: multi-disk archives are not supported');
  }
  const entryCount = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralOffset = buffer.readUInt32LE(end + 16);
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error('Invalid ZIP: ZIP64 archives are not supported');
  }
  assertRange(buffer, centralOffset, centralSize, 'central directory');

  const entries = [];
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    assertRange(buffer, cursor, 46, `central entry ${index}`);
    if (buffer.readUInt32LE(cursor) !== CENTRAL_HEADER) {
      throw new Error(`Invalid ZIP: bad central entry ${index}`);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const entryLength = 46 + nameLength + extraLength + commentLength;
    assertRange(buffer, cursor, entryLength, `central entry ${index}`);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
    cursor += entryLength;
  }
  return entries;
}

function extractEntry(buffer, entry) {
  if (entry.flags & 1) throw new Error(`Invalid ZIP: encrypted entry ${entry.name}`);
  assertRange(buffer, entry.localOffset, 30, `local header for ${entry.name}`);
  if (buffer.readUInt32LE(entry.localOffset) !== LOCAL_HEADER) {
    throw new Error(`Invalid ZIP: bad local header for ${entry.name}`);
  }
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const dataOffset = entry.localOffset + 30 + nameLength + extraLength;
  assertRange(buffer, dataOffset, entry.compressedSize, `data for ${entry.name}`);
  const compressed = buffer.subarray(dataOffset, dataOffset + entry.compressedSize);

  let data;
  if (entry.method === 0) data = compressed;
  else if (entry.method === 8) data = inflateRawSync(compressed);
  else throw new Error(`Invalid ZIP: unsupported compression method ${entry.method}`);
  if (data.length !== entry.uncompressedSize) {
    throw new Error(`Invalid ZIP: size mismatch for ${entry.name}`);
  }
  return data;
}

/** Read STL members in place; no archive member is extracted to disk. */
export function parseStlArchive(input) {
  const buffer = asBuffer(input);
  const entries = readCentralEntries(buffer);
  const stlEntries = entries.filter((entry) => entry.name.toLowerCase().endsWith('.stl'));
  if (stlEntries.length === 0) throw new Error('ZIP contains no STL files');
  const files = stlEntries.map((entry) => ({
    name: entry.name,
    ...parseStl(extractEntry(buffer, entry)),
  }));
  return { kind: 'stl-archive', files };
}

export function parseStlFile(input) {
  const buffer = asBuffer(input);
  if (buffer.length >= 4) {
    const signature = buffer.readUInt32LE(0);
    if (signature === LOCAL_HEADER || signature === END_HEADER) return parseStlArchive(buffer);
  }
  return parseStl(buffer);
}
