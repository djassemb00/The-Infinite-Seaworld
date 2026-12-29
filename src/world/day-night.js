import * as THREE from 'three';
import { seasonAt, seasonalDaylightAmplitude } from './seasons.js';

/**
 * Pure day/night cycle math shared by the renderer loop.
 *
 * Phase convention: 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 =
 * midnight. Sun elevation follows sin(phase * 2π); azimuth sweeps east
 * to west through south. The moon rides the same path offset by its
 * synodic phase (new → full → new over ~29.53 days): moonlight is the
 * real moon direction scaled by illumination, shadows never switch off
 * abruptly. When a new moon crosses near the sun node (draconic phase
 * near 0) the geometry produces a genuine midday eclipse: the sun dims,
 * the sky darkens toward night and windows glow. All outputs are
 * written into a caller-owned target so the per-frame path allocates
 * nothing after the first sample.
 */

const TAU = Math.PI * 2;

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Quantize a shadow-camera target to a coarse world grid. Recentering
 * the 150 m shadow frustum only every few metres (instead of every
 * frame) stops shadow swimming while the player walks — the frustum
 * is far larger than the quantization cell. Returns [qx, qz].
 */
export function snapShadowTarget(x, z, cell = 3) {
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : 0;
  const size = Number.isFinite(cell) && cell > 0 ? cell : 3;
  // `|| 0` also normalizes -0 (from negative inputs) to plain 0.
  return [Math.round(px / size) * size || 0, Math.round(pz / size) * size || 0];
}

const SKY_DAY = new THREE.Color(0xa9c9d4);
const SKY_DUSK = new THREE.Color(0xdd9a68);
const SKY_NIGHT = new THREE.Color(0x0a1424);
const SUN_DAY = new THREE.Color(0xfff3e0);
const SUN_DUSK = new THREE.Color(0xff8f3f);
const MOON_COLOR = new THREE.Color(0x9db8dd);
const HEMI_SKY_DAY = new THREE.Color(0xeaf3f7);
const HEMI_SKY_NIGHT = new THREE.Color(0x33455e);
const HEMI_GROUND_DAY = new THREE.Color(0x8a7f70);
const HEMI_GROUND_NIGHT = new THREE.Color(0x1c1a16);

export const SYNODIC_DAYS = 29.530589;
export const DRACONIC_DAYS = 27.21222;

// Normal of the sun's path plane (midpoint of the (0.82,0,0.42)
// horizontal direction and the zenith): moon latitude offsets live here.
const MOON_PATH_NORMAL = new THREE.Vector3(-0.42, 0, 0.82).normalize();

function wrap01(value) {
  return ((value % 1) + 1) % 1;
}

/** Moon phase 0..1 at an absolute day count (0 = new, 0.5 = full). */
export function moonPhaseAtDay(totalDays) {
  const days = Number.isFinite(totalDays) ? totalDays : 0;
  return wrap01(days / SYNODIC_DAYS + 0.35);
}

/** Draconic phase 0..1: near 0/1 the moon crosses the sun's path. */
export function draconicPhaseAtDay(totalDays) {
  const days = Number.isFinite(totalDays) ? totalDays : 0;
  return wrap01(days / DRACONIC_DAYS + 0.12);
}

/**
 * Sample the cycle at `phase` (any real number, wraps) into `target`.
 * `moonPhase01` defaults to full (0.5) and `draconicPhase01` to 0 so
 * legacy callers keep the original full-moon-at-midnight behaviour.
 */
export function sampleDayNight(phase, target = {}, moonPhase01 = 0.5, draconicPhase01 = 0, season01 = 0) {
  const p = ((phase % 1) + 1) % 1;
  const theta = p * TAU;
  // Seasons stretch/shrink the sun's arc: summer days run long and
  // high, winter days short and low (neutral 1.0 at spring equinox).
  const daylightAmplitude = seasonalDaylightAmplitude(season01);
  const elev = Math.sin(theta) * daylightAmplitude;
  target.season01 = wrap01(season01);
  target.daylightAmplitude = daylightAmplitude;
  const sunDir = target.sunDir || (target.sunDir = new THREE.Vector3());
  // True sun direction at every phase (below the horizon at night);
  // sun-disc rendering tracks this, lights track sun or moon.
  const sunVec = target.sunVec || (target.sunVec = new THREE.Vector3());
  sunVec.set(Math.cos(theta) * 0.82, elev, 0.42).normalize();
  const moonPhase = Number.isFinite(moonPhase01) ? wrap01(moonPhase01) : 0.5;
  const draconicPhase = Number.isFinite(draconicPhase01) ? wrap01(draconicPhase01) : 0;
  const moonVec = target.moonVec || (target.moonVec = new THREE.Vector3());
  const moonTheta = theta + Math.PI + (moonPhase - 0.5) * TAU;
  moonVec.set(Math.cos(moonTheta) * 0.82, Math.sin(moonTheta), 0.42).normalize();
  // Nodal tilt: offset perpendicular to the sun's path plane (not world
  // Y, which would be radial near culmination), so the moon wanders
  // ±~6° off the sun over the draconic month and new moons only
  // eclipse near the nodes.
  moonVec.addScaledVector(MOON_PATH_NORMAL, Math.sin(draconicPhase * TAU) * 0.1);
  moonVec.normalize();
  const moonIllumination = (1 - Math.cos(moonPhase * TAU)) / 2;
  const separationDot = sunVec.dot(moonVec);
  const eclipse = elev > -0.04
    ? smoothstep(0.9969, 0.99978, separationDot)
    : 0;
  const dayFactor = smoothstep(-0.06, 0.28, elev);
  const nightFactor = 1 - smoothstep(-0.22, -0.02, elev);
  // Golden band while the sun is within ~±0.16 elevation of the horizon.
  const duskFactor = clamp01(1 - Math.abs(elev - 0.04) / 0.16);

  if (elev >= 0) {
    sunDir.copy(sunVec);
  } else if (moonVec.y > -0.05) {
    sunDir.copy(moonVec);
  } else {
    // Moon below the horizon too: faint mirrored fallback so the
    // directional light never dies completely (starlight floor).
    sunDir.set(-Math.cos(theta) * 0.7, -elev * 0.9 + 0.25, -0.4).normalize();
  }

  const sunColor = target.sunColor || (target.sunColor = new THREE.Color());
  sunColor.copy(SUN_DAY).lerp(SUN_DUSK, duskFactor * 0.8);
  if (elev < 0) sunColor.lerp(MOON_COLOR, clamp01(-elev * 2));

  const skyColor = target.skyColor || (target.skyColor = new THREE.Color());
  skyColor.copy(SKY_NIGHT).lerp(SKY_DAY, dayFactor).lerp(SKY_DUSK, duskFactor * 0.5 * dayFactor + duskFactor * 0.25 * (1 - dayFactor) * clamp01(elev + 0.1));

  const hemiSky = target.hemiSkyColor || (target.hemiSkyColor = new THREE.Color());
  hemiSky.copy(HEMI_SKY_NIGHT).lerp(HEMI_SKY_DAY, dayFactor);
  const hemiGround = target.hemiGroundColor || (target.hemiGroundColor = new THREE.Color());
  hemiGround.copy(HEMI_GROUND_NIGHT).lerp(HEMI_GROUND_DAY, dayFactor);
  // Warm horizon bounce for the fill light: the dusk sky throws orange
  // light back up into shadowed faces at sunrise/sunset.
  const bounceColor = target.bounceColor || (target.bounceColor = new THREE.Color());
  bounceColor.copy(hemiGround).lerp(SUN_DUSK, duskFactor * 0.45);

  // Eclipse dims the day sky toward night before intensities apply.
  if (eclipse > 0.001) {
    skyColor.lerp(SKY_NIGHT, eclipse * 0.82);
    hemiSky.multiplyScalar(1 - eclipse * 0.5);
    hemiGround.multiplyScalar(1 - eclipse * 0.5);
  }
  const dayIntensity = 2.7 * smoothstep(-0.04, 0.35, elev) * (1 - 0.94 * eclipse);
  const moonIntensity = 0.14 * (0.25 + 0.75 * moonIllumination) * nightFactor
    * smoothstep(-0.08, 0.3, moonVec.y);
  target.sunIntensity = Math.max(dayIntensity, moonIntensity);
  target.hemiIntensity = lerp(0.22, 1.25, dayFactor) * (1 - eclipse * 0.5);
  target.fillIntensity = lerp(0.06, 0.45, dayFactor) * (1 - eclipse * 0.4);
  target.fogScale = lerp(1.35, 0.9, dayFactor);
  target.exposure = lerp(0.9, 1.12, dayFactor) * (1 - eclipse * 0.22);
  target.windowGlow = clamp01(nightFactor + eclipse * (1 - nightFactor) * 0.85);
  target.dayFactor = dayFactor;
  target.nightFactor = nightFactor;
  target.duskFactor = duskFactor;
  target.elevation = elev;
  target.moonElevation = moonVec.y;
  target.moonPhase = moonPhase;
  target.moonIllumination = moonIllumination;
  target.eclipse = eclipse;
  target.phase = p;
  return target;
}

/**
 * Stateful cycle clock: advance by real seconds or by fraction (key N).
 * Tracks absolute days so the moon phase stays continuous across
 * sessions (persist `totalDays` in saves).
 */
export class DayNightCycle {
  constructor({ dayLengthSeconds = 3600, phase = 0.3, totalDays = null } = {}) {
    this.dayLengthSeconds = Math.max(30, dayLengthSeconds);
    this.totalDays = Number.isFinite(totalDays) && totalDays >= 0
      ? totalDays
      : wrap01(phase);
    this.phase = wrap01(this.totalDays);
    this.state = sampleDayNight(this.phase, {});
    this._resample();
  }

  _resample() {
    this.phase = wrap01(this.totalDays);
    return sampleDayNight(
      this.phase,
      this.state,
      moonPhaseAtDay(this.totalDays),
      draconicPhaseAtDay(this.totalDays),
      seasonAt(this.totalDays).season01,
    );
  }

  update(deltaSeconds) {
    if (Number.isFinite(deltaSeconds) && deltaSeconds > 0) {
      this.totalDays += deltaSeconds / this.dayLengthSeconds;
    }
    return this._resample();
  }

  advance(fraction = 1 / 16) {
    if (Number.isFinite(fraction)) this.totalDays += fraction;
    if (this.totalDays < 0) this.totalDays = 0;
    return this._resample();
  }

  /** Restore a saved phase (any real number wraps into the cycle). */
  setPhase(phase) {
    if (Number.isFinite(phase)) {
      this.totalDays = Math.floor(this.totalDays) + wrap01(phase);
    }
    return this._resample();
  }

  /** Restore an absolute day count (keeps the moon phase continuous). */
  setAbsoluteDays(totalDays) {
    if (Number.isFinite(totalDays) && totalDays >= 0) {
      this.totalDays = totalDays;
    }
    return this._resample();
  }
}
