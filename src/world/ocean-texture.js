import * as THREE from 'three';

const NORMAL_SIZE = 256;
const NORMAL_SEED = 0x6a09e667;

function hash2(x, y, seed) {
  let value = (seed ^ Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

function smooth(value) {
  return value * value * (3 - 2 * value);
}

function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

function wrap(value, period) {
  return ((value % period) + period) % period;
}

function periodicNoise(x, y, period, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const left = wrap(x0, period);
  const right = wrap(x0 + 1, period);
  const back = wrap(y0, period);
  const front = wrap(y0 + 1, period);
  return lerp(
    lerp(hash2(left, back, seed), hash2(right, back, seed), tx),
    lerp(hash2(left, front, seed), hash2(right, front, seed), tx),
    ty,
  );
}

function fbm(u, v, period, seed, octaves) {
  let sum = 0;
  let amplitude = 0.5;
  let normalization = 0;
  let currentPeriod = period;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += periodicNoise(u * currentPeriod, v * currentPeriod, currentPeriod, seed + octave * 1013) * amplitude;
    normalization += amplitude;
    amplitude *= 0.5;
    currentPeriod *= 2;
  }
  return sum / normalization;
}

/**
 * Create a tileable tangent-space normal map for fine ripples. Alpha stores
 * smooth noise used to break up the shoreline foam.
 */
export function createOceanNormalTexture(size = NORMAL_SIZE) {
  if (!Number.isInteger(size) || size < 16) {
    throw new RangeError('Ocean normal texture size must be an integer of at least 16');
  }
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const broad = fbm(u, v, 4, NORMAL_SEED, 4);
      const middle = fbm(u, v, 16, NORMAL_SEED + 7919, 3);
      const fine = fbm(u, v, 64, NORMAL_SEED + 15413, 2);
      const directional = Math.sin((u * 3 + v * 2) * Math.PI * 2) * 0.10
        + Math.sin((u * -2 + v * 5) * Math.PI * 2) * 0.06;
      heights[y * size + x] = broad * 0.45 + middle * 0.35 + fine * 0.20 + directional;
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const left = heights[y * size + wrap(x - 1, size)];
      const right = heights[y * size + wrap(x + 1, size)];
      const back = heights[wrap(y - 1, size) * size + x];
      const front = heights[wrap(y + 1, size) * size + x];
      const dx = (right - left) * 0.5;
      const dy = (front - back) * 0.5;
      let nx = -dx * 14;
      let ny = -dy * 14;
      let nz = 1;
      const inverseLength = 1 / Math.hypot(nx, ny, nz);
      nx *= inverseLength;
      ny *= inverseLength;
      nz *= inverseLength;
      const offset = index * 4;
      data[offset] = Math.round((nx * 0.5 + 0.5) * 255);
      data[offset + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[offset + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[offset + 3] = Math.round(
        Math.max(0, Math.min(1, 0.5 + (heights[index] - 0.5) * 1.8)) * 255,
      );
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'ocean-normal-detail';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}
