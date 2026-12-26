import { hash32 } from './random.js';

function hash2(x, y, seed) {
  let value = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return (value ^ (value >>> 16)) >>> 0;
}

function smoothstep(value) {
  return value * value * (3 - 2 * value);
}

function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

/** Deterministic 2D value noise in the range [0, 1]. */
export function valueNoise2D(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothstep(x - x0);
  const ty = smoothstep(y - y0);

  const a = hash2(x0, y0, seed) / 4294967295;
  const b = hash2(x0 + 1, y0, seed) / 4294967295;
  const c = hash2(x0, y0 + 1, seed) / 4294967295;
  const d = hash2(x0 + 1, y0 + 1, seed) / 4294967295;

  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

/** Fractal Brownian motion, normalized approximately to [0, 1]. */
export function fbm2D(x, y, seed, octaves = 4) {
  let amplitude = 0.5;
  let frequency = 1;
  let sum = 0;
  let normalization = 0;

  for (let octave = 0; octave < octaves; octave += 1) {
    sum += valueNoise2D(x * frequency, y * frequency, seed + octave * 1013) * amplitude;
    normalization += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }

  return sum / normalization;
}

export function smoothstepRange(edge0, edge1, value) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function noiseSeed(worldSeed) {
  return hash32(worldSeed, 'seaworld-noise-v1') || 1;
}
