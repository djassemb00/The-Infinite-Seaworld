import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const BUILDING_ASSET_BASE_PATH = '/models/buildings';

function createAssetLibrary(manifest, parts) {
  return {
    manifest,
    parts,
    dispose() {
      const geometries = new Set();
      const materials = new Set();
      const textures = new Set();
      for (const { scene } of parts.values()) {
        scene.traverse((object) => {
          if (!object.isMesh) return;
          geometries.add(object.geometry);
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (!material) continue;
            materials.add(material);
            for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
          }
        });
      }
      for (const texture of textures) texture.dispose();
      for (const material of materials) material.dispose();
      for (const geometry of geometries) geometry.dispose();
      parts.clear();
    },
  };
}

function decodeBase64(value) {
  if (typeof globalThis.atob !== 'function') throw new Error('Base64 asset data requires atob');
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function assetBuffer(data) {
  if (typeof data === 'string') return decodeBase64(data);
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  throw new TypeError('Embedded building assets must be an ArrayBuffer, typed array, or base64 string');
}

function embeddedFile(files, part) {
  if (files instanceof Map) return files.get(part.id) ?? files.get(part.file);
  return files?.[part.id] ?? files?.[part.file];
}

/**
 * Parse an already embedded kit. This is used by the standalone showcase,
 * where fetch/file:// access is deliberately unavailable. Individual broken
 * parts remain non-fatal so the procedural kit can take over.
 */
export async function parseBuildingAssetLibrary({
  manifest,
  files,
  loader = new GLTFLoader(),
} = {}) {
  if (!manifest || !Array.isArray(manifest.parts) || !files) {
    throw new TypeError('Invalid embedded building asset data');
  }
  const parts = new Map();
  await Promise.all(manifest.parts.map(async (part) => {
    if (!part || typeof part.id !== 'string' || typeof part.file !== 'string') return;
    try {
      const data = embeddedFile(files, part);
      if (data == null) throw new Error(`No embedded data for ${part.id}`);
      const gltf = await loader.parseAsync(assetBuffer(data), '');
      if (!gltf?.scene) throw new Error(`No scene for ${part.id}`);
      parts.set(part.id, { ...part, scene: gltf.scene });
    } catch (error) {
      console.warn(`Embedded building part ${part.id} could not be loaded; using procedural fallback.`, error);
    }
  }));
  return createAssetLibrary(manifest, parts);
}

/**
 * Load the optional local GLB kit. A missing manifest or an individual broken
 * part is non-fatal: callers keep their procedural building-kit fallback.
 */
export async function loadBuildingAssetLibrary({
  basePath = BUILDING_ASSET_BASE_PATH,
  loader = new GLTFLoader(),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') return null;
  const root = basePath.replace(/\/$/, '');
  const response = await fetchImpl(`${root}/manifest.json`);
  if (!response.ok) throw new Error(`Building asset manifest returned ${response.status}`);
  const manifest = await response.json();
  if (!manifest || !Array.isArray(manifest.parts)) throw new TypeError('Invalid building asset manifest');

  const parts = new Map();
  const loadOne = async (parts, part) => {
    if (!part || typeof part.id !== 'string' || typeof part.file !== 'string') return;
    try {
      const gltf = await loader.loadAsync(`${root}/${part.file}`);
      parts.set(part.id, { ...part, scene: gltf.scene });
    } catch (error) {
      // A single optional detail must never prevent the world from starting.
      console.warn(`Building part ${part.id} could not be loaded; using procedural fallback.`, error);
    }
  };
  const eager = manifest.parts.filter((part) => part && !part.lazy);
  const lazy = manifest.parts.filter((part) => part && part.lazy);
  await Promise.all(eager.map((part) => loadOne(parts, part)));

  const library = createAssetLibrary(manifest, parts);
  // Bulk decor parts (lazy) stream in after the world can start. Each
  // arrival merges into the shared parts map; kit.asset falls back to
  // procedural builds until a part lands, and callers can await
  // backgroundDone to refresh dynamic layers with the real models.
  library.backgroundDone = Promise.all(lazy.map((part) => loadOne(parts, part))).then(() => undefined);
  return library;
}
