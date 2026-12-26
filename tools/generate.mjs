#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  isAzgaarCellsGeoJSON,
  normalizeAzgaarGeoJSON,
  normalizeAzgaarMap,
  normalizeCityJson,
  normalizeDungeonJson,
  normalizeGeoJSON,
  isProbableTrainStlArchive,
  normalizeProbableTrainStlArchive,
} from '../src/generators/adapters.js';
import { parseStlFile } from './stl-archive.mjs';

const SCHEMA = 'sea-world-blueprint';
const SCHEMA_VERSION = 1;

function usage() {
  return `Usage:
  node tools/generate.mjs <geojson|azgaar|city|dungeon|stl> <input-file> [--out <output.json>]

Examples:
  node tools/generate.mjs city city.json --out build/blueprints/city.json
  node tools/generate.mjs dungeon dungeon.json
  node tools/generate.mjs geojson region.geojson --out build/blueprints/region.json
  node tools/generate.mjs azgaar region.map --out build/blueprints/azgaar-region.json
  node tools/generate.mjs stl city.stl --out build/blueprints/city-stl.json
  node tools/generate.mjs stl probable-train.zip --out build/blueprints/probable-train.json`;
}

function parseArguments(argv) {
  const [kind, input, ...rest] = argv;
  if (!kind || !input || !['geojson', 'azgaar', 'city', 'dungeon', 'stl'].includes(kind)) {
    throw new Error(usage());
  }
  let output = null;
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--out' && rest[index + 1]) {
      output = rest[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${rest[index]}\n${usage()}`);
    }
  }
  return { kind, input, output };
}

function hasAzgaarMapHeader(text) {
  return text.slice(0, 10).includes('|');
}

function decodeAzgaarText(bytes) {
  let text = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes).toString('utf8')
    : bytes.toString('utf8');
  if (!hasAzgaarMapHeader(text)) {
    // FMG also accepts base64 input. It may contain either UTF-8 map text or
    // URI-encoded map text; a plain map can contain literal '%' in its SVG.
    const decoded = Buffer.from(text, 'base64').toString('utf8');
    if (hasAzgaarMapHeader(decoded)) {
      text = decoded;
    } else {
      try {
        const uriDecoded = decodeURIComponent(decoded);
        if (hasAzgaarMapHeader(uriDecoded)) text = uriDecoded;
      } catch {
        // Leave the original input for a useful malformed-map error below.
      }
    }
  }
  return text;
}

export async function generate(kind, inputPath, outputPath = null) {
  const absoluteInput = resolve(inputPath);
  const bytes = await readFile(absoluteInput);
  let normalized;

  if (kind === 'stl') {
    const parsed = parseStlFile(bytes);
    normalized = isProbableTrainStlArchive(parsed)
      ? normalizeProbableTrainStlArchive(parsed)
      : parsed;
  } else if (kind === 'azgaar') {
    normalized = normalizeAzgaarMap(decodeAzgaarText(bytes));
  } else {
    const input = JSON.parse(bytes.toString('utf8'));
    if (kind === 'geojson') {
      normalized = isAzgaarCellsGeoJSON(input)
        ? normalizeAzgaarGeoJSON(input)
        : normalizeGeoJSON(input);
    }
    if (kind === 'city') normalized = normalizeCityJson(input);
    if (kind === 'dungeon') normalized = normalizeDungeonJson(input);
  }

  const document = {
    schema: SCHEMA,
    schemaVersion: SCHEMA_VERSION,
    source: { kind, file: basename(absoluteInput) },
    data: normalized,
  };
  const serialized = `${JSON.stringify(document, null, 2)}\n`;

  if (outputPath) {
    const absoluteOutput = resolve(outputPath);
    await mkdir(dirname(absoluteOutput), { recursive: true });
    await writeFile(absoluteOutput, serialized, 'utf8');
  }
  return { document, serialized, outputPath: outputPath ? resolve(outputPath) : null };
}

async function main() {
  try {
    const { kind, input, output } = parseArguments(process.argv.slice(2));
    const result = await generate(kind, input, output);
    if (!output) process.stdout.write(result.serialized);
    else process.stdout.write(`Wrote ${result.outputPath}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

const isDirectExecution = process.argv[1]
  && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) await main();
