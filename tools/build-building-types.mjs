import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { DETAIL_ASSET_URLS } from '../src/world/textures.js';

const result = await build({
  entryPoints: ['src/building-types-3d.js'],
  bundle: true,
  write: false,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  logLevel: 'silent',
});
const bundle = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const template = await readFile('tools/building-types-template.html', 'utf8');
if (!template.includes('/*__BUILDING_KIT_BUNDLE__*/')) {
  throw new Error('Building kit bundle placeholder is missing from the template');
}
if (!template.includes('/*__BUILDING_ASSET_DATA__*/')) {
  throw new Error('Embedded building asset placeholder is missing from the template');
}
if (!template.includes('/*__BUILDING_TEXTURE_DATA__*/')) {
  throw new Error('Embedded building texture placeholder is missing from the template');
}

const manifest = JSON.parse(await readFile('public/models/buildings/manifest.json', 'utf8'));
// Lazy bulk decor parts (150+) stream in at runtime; the offline showcase
// embeds only the always-loaded building kit parts.
manifest.parts = manifest.parts.filter((part) => !part.lazy);
const files = {};
for (const part of manifest.parts) {
  const data = await readFile(`public/models/buildings/${part.file}`);
  if (data.toString('ascii', 0, 4) !== 'glTF') throw new Error(`${part.file} is not a GLB`);
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8'));
  for (const resource of [...(json.buffers || []), ...(json.images || [])]) {
    if (resource.uri && !resource.uri.startsWith('data:')) {
      throw new Error(`${part.file} references external resource ${resource.uri}; embed it before building the offline showcase`);
    }
  }
  files[part.id] = data.toString('base64');
}
const textureData = {};
for (const [key, url] of Object.entries(DETAIL_ASSET_URLS)) {
  if (!url.startsWith('/textures/buildings/')) continue;
  const data = await readFile(`public${url}`);
  textureData[key] = `data:image/jpeg;base64,${data.toString('base64')}`;
}
// Keep the JSON inert inside script elements, including asset metadata that
// might contain markup-like text. The bundle itself is escaped separately.
const assetData = JSON.stringify({ manifest, files }).replace(/</g, '\\u003c');
const textureJson = JSON.stringify(textureData).replace(/</g, '\\u003c');
const html = template
  .replace('/*__BUILDING_ASSET_DATA__*/', () => assetData)
  .replace('/*__BUILDING_TEXTURE_DATA__*/', () => textureJson)
  .replace('/*__BUILDING_KIT_BUNDLE__*/', () => bundle);
await writeFile('public/building-types.html', html);
const viewerCount = (template.match(/class="building-panel"/g) || []).length;
console.log(`Standalone 3D showcase with ${viewerCount} independent viewers and ${manifest.parts.length} embedded GLBs written to public/building-types.html (${html.length} characters)`);
