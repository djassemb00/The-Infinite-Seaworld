import * as THREE from 'three';
import { valueNoise2D, noiseSeed } from './noise.js';
import { seededRandom } from './random.js';
import { sampleHeight } from './terrain.js';

/**
 * Wind simulation: a deterministic, slowly veering base flow with
 * travelling gust noise, stronger with altitude. sampleWind is pure
 * (x, y, z, time, seed) so the sand drift, ocean waves, HUD readout
 * and the visible streamer streaks all agree on the same air.
 */

const seedCache = new Map();

function seedInt(seed) {
  const key = String(seed ?? 'wind');
  if (!seedCache.has(key)) seedCache.set(key, noiseSeed(key));
  return seedCache.get(key);
}

/** Prevailing direction (radians, x = sin, z = cos), veering over time. */
export function baseWindAngle(time, seed = 'wind', season01 = 0) {
  const t = Number.isFinite(time) ? time : 0;
  const base = (seedInt(seed) / 4294967295) * Math.PI * 2;
  // Seasons swing the prevailing flow (±~34°): veering one way in
  // summer, backing the other in winter. Neutral at spring equinox.
  const s01 = Number.isFinite(season01) ? season01 : 0;
  return base
    + Math.sin(t * 0.011 + base) * 0.55
    + Math.sin(t * 0.0031 + base * 1.7) * 0.35
    + Math.sin(s01 * Math.PI * 2) * 0.6;
}

/**
 * Wind vector at a point: { x, z, speed, angle, gust } in m/s.
 * Gusts travel with the flow (noise sampled in a frame sliding along
 * the prevailing direction); speed grows with altitude above the sea
 * and is shelved by the gust noise, never negative.
 */
export function sampleWind(x, y, z, time, seed = 'wind', season01 = 0) {
  const t = Number.isFinite(time) ? time : 0;
  // Non-finite inputs degrade to a calm origin sample instead of
  // poisoning downstream uniforms (ocean waves, HUD) with NaN.
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  const pz = Number.isFinite(z) ? z : 0;
  const angle = baseWindAngle(t, seed, season01);
  const dirX = Math.sin(angle);
  const dirZ = Math.cos(angle);
  const slide = t * 0.045;
  const gust = valueNoise2D(
    px * 0.006 - dirX * slide,
    pz * 0.006 - dirZ * slide,
    seedInt(`${seed}:gust`),
  );
  const altitude = 1 + Math.min(1.4, Math.max(0, py) / 500);
  // Seasonal storminess: winters run ~18% stronger, summers calmer.
  const s01 = Number.isFinite(season01) ? season01 : 0;
  const seasonalSpeed = 1 - 0.18 * Math.sin(s01 * Math.PI * 2);
  const speed = Math.max(0, (3.2 + gust * 6.8) * altitude * seasonalSpeed);
  return { x: dirX * speed, z: dirZ * speed, speed, angle, gust };
}

/**
 * Shared shader uniforms for wind-driven vertex motion (tree sway in
 * Environment.js). One object referenced by every material so a single
 * updateWindUniforms call animates the whole world in sync.
 */
export const windUniforms = {
  uWindTime: { value: 0 },
  uWindDir3: { value: new THREE.Vector3(0.865, 0, -0.501) },
  uWindStrength: { value: 0.5 },
};

export function updateWindUniforms(time, wind) {
  windUniforms.uWindTime.value = Number.isFinite(time) ? time : 0;
  const speed = Number.isFinite(wind?.speed) ? Math.max(0, wind.speed) : 0;
  if (speed > 0.01 && Number.isFinite(wind.x) && Number.isFinite(wind.z)) {
    windUniforms.uWindDir3.value.set(wind.x / speed, 0, wind.z / speed);
  }
  windUniforms.uWindStrength.value = THREE.MathUtils.clamp(speed / 9, 0.2, 1.6);
}

/**
 * Significant wave height (m) for a wind speed, from the classic
 * fully-developed-sea scaling Hs ≈ 0.021·U², clamped to a sailable
 * range. Drives the ocean amplitude (Ocean.setSeaState), storm fog
 * and the HUD sea label.
 */
export function significantWaveHeight(speed) {
  const u = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  return Math.min(4.2, Math.max(0.06, 0.021 * u * u));
}

/** Roughness 0..1 for fog/exposure mood scaling. */
export function seaRoughness(speed) {
  return Math.min(1, significantWaveHeight(speed) / 4.2);
}

export function seaStateLabel(speed) {
  const hs = significantWaveHeight(speed);
  if (hs < 0.3) return 'هادئ';
  if (hs < 1.0) return 'متموج';
  if (hs < 2.2) return 'عالٍ';
  if (hs < 3.5) return 'عاصف';
  return 'عنيف';
}

const COMPASS_NAMES = [
  'شمالية', 'شمالية شرقية', 'شرقية', 'جنوبية شرقية',
  'جنوبية', 'جنوبية غربية', 'غربية', 'شمالية غربية',
];

/** Arabic 8-point compass name for the direction the wind blows toward. */
export function compassName(vx, vz) {
  if (!Number.isFinite(vx) || !Number.isFinite(vz) || (vx === 0 && vz === 0)) return '—';
  const angle = Math.atan2(vx, vz);
  const index = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return COMPASS_NAMES[index];
}

const STREAK_COUNT = 130;
const STREAM_BOX = 44;

/**
 * Visible airflow: short line streaks advected through the wind field
 * around the focus point, respawning upwind and clamped above the
 * terrain. Streak tails point back along the local wind vector.
 */
export class WindStream {
  constructor(scene, worldSeed = 'SEA-2026') {
    this.worldSeed = String(worldSeed);
    this.seed = `${this.worldSeed}:wind`;
    this.rand = seededRandom(this.seed);
    this.group = new THREE.Group();
    this.group.name = 'wind-stream';
    scene?.add(this.group);
    this.positions = new Float32Array(STREAK_COUNT * 6);
    this.particles = [];
    for (let i = 0; i < STREAK_COUNT; i++) {
      const particle = { x: 0, y: -9999, z: 0, age: 0, life: 1, factor: 1, phase: 0 };
      this.particles.push(particle);
      this._respawn(particle, { x: 0, y: 0, z: 0 }, 0);
      particle.age = this.rand() * particle.life;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.LineBasicMaterial({
      color: 0xe8f2f7,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });
    this.lines = new THREE.LineSegments(geometry, this.material);
    this.lines.frustumCulled = false;
    this.lines.name = 'wind-streaks';
    this.group.add(this.lines);
    this.elapsed = 0;
  }

  _respawn(particle, focus, time) {
    const wind = sampleWind(focus.x, focus.y, focus.z, time, this.seed);
    const length = Math.max(1, wind.speed);
    const dirX = wind.x / length;
    const dirZ = wind.z / length;
    const back = STREAM_BOX * (0.2 + this.rand() * 0.3);
    const side = (this.rand() - 0.5) * STREAM_BOX;
    particle.x = focus.x - dirX * back - dirZ * side;
    particle.z = focus.z - dirZ * back + dirX * side;
    const ground = sampleHeight(particle.x, particle.z, this.worldSeed);
    let y = focus.y + (this.rand() - 0.5) * 11;
    if (Number.isFinite(ground)) y = Math.max(y, ground + 0.45);
    particle.y = y;
    particle.age = 0;
    particle.life = 3 + this.rand() * 4;
    particle.factor = 0.75 + this.rand() * 0.5;
    particle.phase = this.rand() * Math.PI * 2;
  }

  update(dt, focus, time) {
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    const t = Number.isFinite(time) ? time : 0;
    this.elapsed += step;
    const fx = focus?.x || 0;
    const fy = focus?.y || 0;
    const fz = focus?.z || 0;
    const focusWind = sampleWind(fx, fy, fz, t, this.seed);
    this.material.opacity = 0.14 + Math.min(1, focusWind.speed / 14) * 0.22;
    const positions = this.positions;
    for (let i = 0; i < STREAK_COUNT; i++) {
      const particle = this.particles[i];
      particle.age += step;
      const dx = particle.x - fx;
      const dz = particle.z - fz;
      if (particle.age > particle.life || dx * dx + dz * dz > STREAM_BOX * STREAM_BOX) {
        this._respawn(particle, { x: fx, y: fy, z: fz }, t);
      }
      const wind = sampleWind(particle.x, particle.y, particle.z, t, this.seed);
      particle.x += wind.x * particle.factor * step;
      particle.z += wind.z * particle.factor * step;
      particle.y += Math.sin(t * 2 + particle.phase) * 0.35 * step;
      const speed = Math.max(0.01, wind.speed);
      const len = THREE.MathUtils.clamp(speed * 0.22, 0.7, 3.2);
      const head = i * 6;
      positions[head] = particle.x;
      positions[head + 1] = particle.y;
      positions[head + 2] = particle.z;
      positions[head + 3] = particle.x - (wind.x / speed) * len;
      positions[head + 4] = particle.y;
      positions[head + 5] = particle.z - (wind.z / speed) * len;
    }
    this.lines.geometry.getAttribute('position').needsUpdate = true;
  }

  dispose() {
    this.group.traverse((object) => {
      if (object.isLineSegments) {
        object.geometry?.dispose();
        object.material?.dispose();
      }
    });
    this.group.removeFromParent();
  }
}
