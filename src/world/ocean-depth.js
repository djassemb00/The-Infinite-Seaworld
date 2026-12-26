import * as THREE from 'three';
import { sampleHeight } from './terrain.js';

export const OCEAN_DEPTH_SIZE = 192;
export const OCEAN_DEPTH_RANGE = 768;
const DEPTH_UPDATE_DISTANCE = 32;
const HEIGHT_MIN = -50;
const HEIGHT_MAX = 50;

/**
 * A small world-space height field around the player. It is refreshed only
 * after meaningful movement, keeping shoreline waves deterministic without
 * sampling the entire terrain on every frame.
 */
export class OceanDepth {
  constructor(worldSeed = 'SEA-2026', size = OCEAN_DEPTH_SIZE, range = OCEAN_DEPTH_RANGE) {
    if (!Number.isInteger(size) || size < 16) {
      throw new RangeError('Ocean depth texture size must be an integer of at least 16');
    }
    if (!Number.isFinite(range) || range <= 0) {
      throw new RangeError('Ocean depth range must be positive');
    }
    this.worldSeed = String(worldSeed);
    this.size = size;
    this.range = range;
    this.center = new THREE.Vector2(Number.NaN, Number.NaN);
    this.enabled = false;
    this.data = new Uint8Array(size * size * 4);
    this.texture = new THREE.DataTexture(this.data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.name = 'ocean-terrain-height';
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.needsUpdate = true;
  }

  update(position) {
    const ordinaryAltitude = Number.isFinite(position.y) && Math.abs(position.y) <= 100;
    this.enabled = ordinaryAltitude
      && Number.isFinite(position.x) && Number.isFinite(position.z);
    if (!this.enabled) {
      this.center.set(Number.NaN, Number.NaN);
      return false;
    }

    const dx = position.x - this.center.x;
    const dz = position.z - this.center.y;
    if (Number.isFinite(this.center.x) && dx * dx + dz * dz < DEPTH_UPDATE_DISTANCE ** 2) {
      return true;
    }

    const half = this.range / 2;
    const last = this.size - 1;
    for (let y = 0; y < this.size; y += 1) {
      const worldZ = position.z - half + (y / last) * this.range;
      for (let x = 0; x < this.size; x += 1) {
        const worldX = position.x - half + (x / last) * this.range;
        const height = sampleHeight(worldX, worldZ, this.worldSeed);
        const encoded = Math.round(
          Math.max(0, Math.min(1, (height - HEIGHT_MIN) / (HEIGHT_MAX - HEIGHT_MIN))) * 255,
        );
        const offset = (y * this.size + x) * 4;
        this.data[offset] = encoded;
        this.data[offset + 1] = 0;
        this.data[offset + 2] = 0;
        this.data[offset + 3] = 255;
      }
    }
    this.center.set(position.x, position.z);
    this.texture.needsUpdate = true;
    return true;
  }

  dispose() {
    this.texture.dispose();
  }
}
