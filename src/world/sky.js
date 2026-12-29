import * as THREE from 'three';

/**
 * Sky simulation: a slow deterministic weather system (cloud cover and
 * rain driven by time + wind), a procedural sky dome shader (gradient,
 * sun glow, FBM clouds), drifting 3D cloud puffs, and wind-slanted rain.
 * The same tileable value-noise field backs the dome clouds, the puffs'
 * coverage and the terrain cloud shadows, so they agree visually.
 */

const TAU = Math.PI * 2;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- weather

/**
 * Cloud cover and rain intensity at a moment. Cover wanders on slow
 * ~25 min / ~7 min cycles and is pushed up by strong wind (storm
 * fronts ride in on gusts); rain only falls once the deck closes over.
 * Pure and deterministic in (timeSec, windSpeed).
 */
export function sampleSkyWeather(timeSec, windSpeed) {
  const t = finite(timeSec);
  const spd = Math.max(0, finite(windSpeed));
  let cover = 0.36
    + 0.26 * Math.sin(t * TAU / 1500 + 1.7)
    + 0.16 * Math.sin(t * TAU / 430 + 0.4)
    + 0.10 * Math.sin(t * TAU / 137 + 2.9);
  cover += clamp01((spd - 6) / 14) * 0.34;
  cover = clamp01(cover);
  const rainIntensity = smoothstep(0.62, 0.9, cover) * clamp01(0.4 + spd / 16);
  return { cloudCover: cover, rainIntensity };
}

// ------------------------------------------------------- noise field (JS)

const TILE = 128;

function hashLattice(ix, iy) {
  let n = (ix * 374761393 + iy * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise at (x, y) in lattice units; wraps every TILE. */
export function cloudNoiseAt(x, y) {
  const px = finite(x);
  const py = finite(y);
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (v) => ((v % TILE) + TILE) % TILE;
  const x0 = wrap(ix);
  const x1 = wrap(ix + 1);
  const y0 = wrap(iy);
  const y1 = wrap(iy + 1);
  const top = hashLattice(x0, y0) + (hashLattice(x1, y0) - hashLattice(x0, y0)) * sx;
  const bot = hashLattice(x0, y1) + (hashLattice(x1, y1) - hashLattice(x0, y1)) * sx;
  return top + (bot - top) * sy;
}

/** 4-octave FBM of the tileable lattice, normalized to ~0..1. */
export function cloudDensityAt(x, y) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += cloudNoiseAt(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.13;
  }
  return clamp01(sum / norm);
}

/** DataTexture of the density field for terrain cloud shadows. */
export function createCloudNoiseTexture(size = TILE) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = cloudDensityAt((x / size) * TILE, (y / size) * TILE);
      const i = (y * size + x) * 4;
      data[i] = Math.round(d * 255);
      data[i + 1] = data[i];
      data[i + 2] = data[i];
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------ dome shader

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SKY_FRAG = /* glsl */`
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform float uCloudCover;
  uniform vec2 uCloudOffset;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.55;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      sum += vnoise(p) * amp;
      p = rot * p * 2.03;
      amp *= 0.55;
    }
    return sum;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // Base gradient: horizon haze to zenith, ground haze below.
    vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.58));
    col = mix(col, uHorizon * 0.82, smoothstep(0.0, -0.25, h));

    // Sun glow: tight disc halo + wide warm wash, muted by cloud cover.
    float sunAmt = max(dot(dir, uSunDir), 0.0);
    float glowMute = 1.0 - uCloudCover * 0.65;
    col += uSunColor * (pow(sunAmt, 420.0) * 2.6 + pow(sunAmt, 28.0) * 0.5 + pow(sunAmt, 4.0) * 0.16) * glowMute;

    // Sunset band: warm colour hugging the horizon near the sun azimuth.
    vec2 dirAz = normalize(dir.xz + vec2(1e-5));
    vec2 sunAz = normalize(uSunDir.xz + vec2(1e-5));
    float az = pow(max(dot(dirAz, sunAz), 0.0), 3.0);
    float band = (1.0 - smoothstep(0.0, 0.35, abs(h - 0.02)));
    col += uSunColor * az * band * 0.28 * glowMute;

    // Clouds on a projected plane, advected by wind offset.
    if (h > -0.03) {
      vec2 cuv = dir.xz / (h + 0.22) * 0.45 + uCloudOffset;
      float n = fbm(cuv);
      float edge0 = 1.0 - uCloudCover;
      float cov = smoothstep(edge0 - 0.10, edge0 + 0.30, n);
      float horizonFade = smoothstep(-0.01, 0.13, h);
      // Lit tops, shaded bellies; bright silver lining near the edge.
      vec3 cloudCol = mix(uCloudShade, uCloudLit, clamp(n * 1.35 - uCloudCover * 0.25, 0.0, 1.0));
      float lining = clamp(1.0 - abs(n - edge0) / 0.22, 0.0, 1.0);
      cloudCol += uSunColor * lining * 0.18 * glowMute;
      col = mix(col, cloudCol, cov * horizonFade);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSkyDomeMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uZenith: { value: new THREE.Color(0x2a5d96) },
      uHorizon: { value: new THREE.Color(0xa9c9d4) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffe9b0) },
      uCloudLit: { value: new THREE.Color(0xf4f7fa) },
      uCloudShade: { value: new THREE.Color(0x8fa3b5) },
      uCloudCover: { value: 0.35 },
      uCloudOffset: { value: new THREE.Vector2() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    fog: false,
  });
}

// ---------------------------------------------------------------- textures

function puffTexture() {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    let seed = 424243;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 26; i++) {
      const x = 40 + rand() * 176;
      const y = 44 + rand() * 42;
      const r = 16 + rand() * 34;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.20)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Flat-ish belly: fade the bottom so puffs read as cloud decks.
    const fade = ctx.createLinearGradient(0, 70, 0, 128);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = fade;
    ctx.fillRect(0, 70, 256, 58);
    ctx.globalCompositeOperation = 'source-over';
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }
  // Headless fallback: soft radial blob.
  const w = 128;
  const hgt = 64;
  const data = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x / w - 0.5) * 2;
      const dy = (y / hgt - 0.5) * 2;
      const d = Math.max(0, 1 - (dx * dx + dy * dy * 2.2));
      const i = (y * w + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(200 * d * d);
    }
  }
  const tex = new THREE.DataTexture(data, w, hgt, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function rainStreakTexture() {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 32);
    g.addColorStop(0, 'rgba(200,220,240,0)');
    g.addColorStop(0.4, 'rgba(200,220,240,0.85)');
    g.addColorStop(1, 'rgba(200,220,240,0)');
    ctx.fillStyle = g;
    ctx.fillRect(3, 0, 2, 32);
    return new THREE.CanvasTexture(canvas);
  }
  const w = 8;
  const hgt = 32;
  const data = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    const a = Math.sin((y / hgt) * Math.PI) * 220;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = 200;
      data[i + 1] = 220;
      data[i + 2] = 240;
      data[i + 3] = x >= 3 && x <= 4 ? Math.round(a) : 0;
    }
  }
  const tex = new THREE.DataTexture(data, w, hgt, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function snowflakeTexture() {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.5, 'rgba(245,250,255,0.55)');
    g.addColorStop(1, 'rgba(245,250,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(canvas);
  }
  const w = 16;
  const data = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x / w - 0.5;
      const dy = y / w - 0.5;
      const d = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2);
      const i = (y * w + x) * 4;
      data[i] = 255;
      data[i + 1] = 252;
      data[i + 2] = 255;
      data[i + 3] = Math.round(240 * d);
    }
  }
  const tex = new THREE.DataTexture(data, w, w, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------ cloud puffs

export class CloudPuffs {
  constructor({ count = 44, radius = 2100, seed = 13579 } = {}) {
    this.radius = Math.max(200, finite(radius, 2100));
    this.group = new THREE.Group();
    const tex = puffTexture();
    this.material = new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.8, depthWrite: false, fog: false,
    });
    let seedState = (finite(seed, 13579) | 0) || 13579;
    const rand = () => {
      seedState = (seedState * 1664525 + 1013904223) >>> 0;
      return seedState / 4294967296;
    };
    this.sprites = [];
    for (let i = 0; i < count; i++) {
      const sprite = new THREE.Sprite(this.material);
      const ang = rand() * TAU;
      const dist = this.radius * (0.35 + rand() * 0.65);
      const off = {
        x: Math.cos(ang) * dist,
        z: Math.sin(ang) * dist,
        y: 260 + rand() * 240,
      };
      const w = 170 + rand() * 220;
      sprite.scale.set(w, w * (0.32 + rand() * 0.14), 1);
      sprite.userData.offset = off;
      this.sprites.push(sprite);
      this.group.add(sprite);
    }
    this.contactOpacity = 0.8;
  }

  /** Drift with the wind around the focus point; tint/opacity from weather. */
  update(dt, focus, windX, windZ, opacity, tint) {
    const step = Math.min(0.1, Math.max(0, finite(dt)));
    const fx = finite(focus?.x);
    const fz = finite(focus?.z);
    const fy = finite(focus?.y);
    const wx = finite(windX);
    const wz = finite(windZ);
    const R = this.radius;
    for (const sprite of this.sprites) {
      const off = sprite.userData.offset;
      off.x += wx * step * 0.85;
      off.z += wz * step * 0.85;
      if (off.x > R) off.x -= 2 * R;
      if (off.x < -R) off.x += 2 * R;
      if (off.z > R) off.z -= 2 * R;
      if (off.z < -R) off.z += 2 * R;
      sprite.position.set(fx + off.x, fy + off.y, fz + off.z);
    }
    this.material.opacity = clamp01(finite(opacity, 0)) * 0.9;
    if (tint && this.material.color) this.material.color.copy(tint);
    this.group.visible = this.material.opacity > 0.02;
  }

  dispose() {
    this.material.map?.dispose?.();
    this.material.dispose();
    this.group.clear();
  }
}

// -------------------------------------------------------------------- rain

export class Rain {
  constructor({ count = 1300, radius = 42, height = 44, seed = 24680 } = {}) {
    this.count = Math.max(100, count | 0 || 1300);
    this.radius = Math.max(8, finite(radius, 42));
    this.height = Math.max(10, finite(height, 44));
    let seedState = (finite(seed, 24680) | 0) || 24680;
    const rand = () => {
      seedState = (seedState * 1664525 + 1013904223) >>> 0;
      return seedState / 4294967296;
    };
    this.positions = new Float32Array(this.count * 3);
    this.fallSpeed = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const ang = rand() * TAU;
      const dist = this.radius * Math.sqrt(rand());
      this.positions[i * 3] = Math.cos(ang) * dist;
      this.positions[i * 3 + 1] = (rand() - 0.5) * this.height;
      this.positions[i * 3 + 2] = Math.sin(ang) * dist;
      this.fallSpeed[i] = 15 + rand() * 7;
    }
    this.mode = 'rain';
    this.fallFactor = 1;
    this.snowTime = 0;
    this.rainTex = rainStreakTexture();
    this.snowTex = null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.PointsMaterial({
      map: this.rainTex, size: 1.35, transparent: true, opacity: 0,
      depthWrite: false, color: 0xcfe0f2, sizeAttenuation: true,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  /** Switch precipitation flavour: fast slanted rain or slow drifting snow. */
  setPrecipitation(mode) {
    const next = mode === 'snow' ? 'snow' : 'rain';
    if (next === this.mode) return;
    this.mode = next;
    if (next === 'snow') {
      if (!this.snowTex) this.snowTex = snowflakeTexture();
      this.material.map = this.snowTex;
      this.material.size = 2.3;
      this.fallFactor = 0.16;
    } else {
      this.material.map = this.rainTex;
      this.material.size = 1.35;
      this.fallFactor = 1;
    }
    this.material.needsUpdate = true;
  }

  /**
   * Advance the shower around the focus (camera). Drops fall and slant
   * with the wind, recycling top-to-bottom inside a local cylinder, so
   * the field is endless. intensity 0..1 drives opacity/visibility.
   */
  update(dt, focus, windX, windZ, intensity) {
    const step = Math.min(0.1, Math.max(0, finite(dt)));
    const k = clamp01(finite(intensity));
    this.material.opacity = k * 0.5;
    this.points.visible = k > 0.02;
    if (!this.points.visible) return;
    const wx = finite(windX) * 0.85 * step;
    const wz = finite(windZ) * 0.85 * step;
    this.snowTime += step;
    const snowy = this.mode === 'snow';
    const halfH = this.height / 2;
    const pos = this.positions;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      pos[j] += wx;
      pos[j + 2] += wz;
      if (snowy) {
        pos[j] += Math.sin(this.snowTime * 1.7 + i * 1.37) * step * 1.5;
        pos[j + 2] += Math.cos(this.snowTime * 1.25 + i * 2.11) * step * 1.2;
      }
      pos[j + 1] -= this.fallSpeed[i] * this.fallFactor * step;
      if (pos[j + 1] < -halfH) pos[j + 1] += this.height;
      // Wrap horizontally so slant never evacuates the cylinder.
      if (pos[j] > this.radius) pos[j] -= 2 * this.radius;
      if (pos[j] < -this.radius) pos[j] += 2 * this.radius;
      if (pos[j + 2] > this.radius) pos[j + 2] -= 2 * this.radius;
      if (pos[j + 2] < -this.radius) pos[j + 2] += 2 * this.radius;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.position.set(finite(focus?.x), finite(focus?.y), finite(focus?.z));
  }

  dispose() {
    this.rainTex?.dispose?.();
    this.snowTex?.dispose?.();
    this.points.geometry?.dispose?.();
    this.material.dispose();
  }
}
