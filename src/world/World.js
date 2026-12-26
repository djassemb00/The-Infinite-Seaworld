import * as THREE from 'three';
import {
  CHUNK_SIZE,
  CHUNK_SEGMENTS,
  WORLD_LAYERS,
  WORLD_BOUNDS,
  chunkIntersectsWorld,
  chunkKey,
  clampToWorld,
  createTerrainChunk,
  createTerrainMaterial,
  disposeTerrainChunk,
  worldToChunk,
} from './terrain.js';
import { createTerrainTextures, disposeTextureSet } from './textures.js';

function normalizeSegments(segments) {
  if (!Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Terrain segments must be a positive integer');
  }
  return segments;
}

/** Maintains a moving window of deterministic terrain chunks. */
export class World {
  constructor(scene, worldSeed, {
    renderRadius = 3,
    segments = CHUNK_SEGMENTS,
    terrainMap = null,
    terrainBump = null,
    terrainSurfaceMap = null,
    terrainSurfaceBump = null,
  } = {}) {
    this.scene = scene;
    this.worldSeed = worldSeed;
    this.bounds = WORLD_BOUNDS;
    this.renderRadius = Number.isFinite(renderRadius) ? Math.max(1, Math.min(5, Math.round(renderRadius))) : 3;
    this.segments = normalizeSegments(segments);
    this.terrainTextures = createTerrainTextures({
      ...(terrainMap ? { map: terrainMap } : {}),
      ...(terrainBump ? { bumpMap: terrainBump } : {}),
      ...(terrainSurfaceMap ? { surfaceMap: terrainSurfaceMap } : {}),
      ...(terrainSurfaceBump ? { surfaceBumpMap: terrainSurfaceBump } : {}),
    });
    // All chunks at a given quality share one material and shader program.
    // Rebuilding a window must not allocate and compile a new program per chunk.
    this.terrainMaterials = new Map();
    this.disposed = false;
    this.lastPosition = null;
    this.chunks = new Map();
    this.group = new THREE.Group();
    this.group.name = 'streaming-terrain';
    this.scene.add(this.group);
  }

  setRenderRadius(radius) {
    if (Number.isFinite(radius)) this.renderRadius = Math.max(1, Math.min(5, Math.round(radius)));
  }

  setTerrainSegments(segments) {
    normalizeSegments(segments);
    if (segments === this.segments) return;
    this.segments = segments;
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh);
      disposeTerrainChunk(mesh);
    }
    this.chunks.clear();
    if (this.lastPosition) this.update(this.lastPosition, { instant: true });
  }

  getTerrainMaterial(highQuality) {
    const key = Boolean(highQuality);
    if (!this.terrainMaterials.has(key)) {
      this.terrainMaterials.set(key, createTerrainMaterial(this.terrainTextures, key));
    }
    return this.terrainMaterials.get(key);
  }

  /** Use the alternate terrain program once while the loading UI is visible. */
  precompile(renderer, camera) {
    if (this.disposed || !renderer || !camera) return;
    const mesh = createTerrainChunk(
      0,
      0,
      this.worldSeed,
      24,
      this.terrainTextures,
      this.getTerrainMaterial(false),
    );
    // compile()/compileAsync() only initializes a program. Some SwiftShader
    // drivers still stall on its first draw, so render one unculled mesh too.
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    try {
      renderer.render(this.scene, camera);
    } finally {
      this.scene.remove(mesh);
      disposeTerrainChunk(mesh);
    }
  }

  update(position, { instant = false } = {}) {
    if (this.disposed || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
    const bounded = clampToWorld(position.x, position.z);
    this.lastPosition = { x: bounded.x, z: bounded.z };
    const current = worldToChunk(bounded);
    const radius = this.renderRadius;

    for (const [key, mesh] of this.chunks) {
      const { chunkX, chunkZ } = mesh.userData;
      if (
        !chunkIntersectsWorld(chunkX, chunkZ) ||
        Math.abs(chunkX - current.x) > radius ||
        Math.abs(chunkZ - current.z) > radius
      ) {
        this.group.remove(mesh);
        disposeTerrainChunk(mesh);
        this.chunks.delete(key);
      }
    }

    const desired = [];
    for (let z = current.z - radius; z <= current.z + radius; z += 1) {
      for (let x = current.x - radius; x <= current.x + radius; x += 1) {
        if (!chunkIntersectsWorld(x, z)) continue;
        const key = chunkKey(x, z);
        if (!this.chunks.has(key)) {
          desired.push({
            key,
            x,
            z,
            distance: (x - current.x) ** 2 + (z - current.z) ** 2,
          });
        }
      }
    }
    desired.sort((a, b) => a.distance - b.distance);

    // A small budget avoids generating the whole window in one frame while
    // the player is moving. The initial window is filled instantly.
    const budget = instant ? desired.length : 2;
    for (let index = 0; index < Math.min(budget, desired.length); index += 1) {
      const item = desired[index];
      const mesh = createTerrainChunk(
        item.x,
        item.z,
        this.worldSeed,
        this.segments,
        this.terrainTextures,
        this.getTerrainMaterial(this.segments >= CHUNK_SEGMENTS),
      );
      this.group.add(mesh);
      this.chunks.set(item.key, mesh);
    }
  }

  get loadedChunkCount() {
    return this.chunks.size;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh);
      disposeTerrainChunk(mesh);
    }
    this.chunks.clear();
    this.lastPosition = null;
    this.scene.remove(this.group);
    for (const material of this.terrainMaterials.values()) material.dispose();
    this.terrainMaterials.clear();
    disposeTextureSet(this.terrainTextures);
    this.terrainTextures = null;
  }
}

export function layerForHeight(height) {
  if (height < 0) return WORLD_LAYERS.UNDERWATER;
  if (height > 35) return WORLD_LAYERS.SKY;
  return WORLD_LAYERS.SURFACE;
}

export { CHUNK_SIZE };
