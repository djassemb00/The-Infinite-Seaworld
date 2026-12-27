import * as THREE from 'three';

/**
 * Pure day/night cycle math shared by the renderer loop.
 *
 * Phase convention: 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 =
 * midnight. Sun elevation follows sin(phase * 2π); azimuth sweeps east
 * to west through south. Below the horizon the directional light becomes
 * faint moonlight from the mirrored direction, so shadows never switch
 * off abruptly. All outputs are written into a caller-owned target so
 * the per-frame path allocates nothing after the first sample.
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

/** Sample the cycle at `phase` (any real number, wraps) into `target`. */
export function sampleDayNight(phase, target = {}) {
  const p = ((phase % 1) + 1) % 1;
  const theta = p * TAU;
  const elev = Math.sin(theta);
  const sunDir = target.sunDir || (target.sunDir = new THREE.Vector3());
  // True sun direction at every phase (below the horizon at night);
  // sun-disc rendering tracks this, lights track the mirrored moon.
  const sunVec = target.sunVec || (target.sunVec = new THREE.Vector3());
  sunVec.set(Math.cos(theta) * 0.82, elev, 0.42).normalize();
  const dayFactor = smoothstep(-0.06, 0.28, elev);
  const nightFactor = 1 - smoothstep(-0.22, -0.02, elev);
  // Golden band while the sun is within ~±0.16 elevation of the horizon.
  const duskFactor = clamp01(1 - Math.abs(elev - 0.04) / 0.16);

  if (elev >= 0) {
    sunDir.copy(sunVec);
  } else {
    // Mirrored moon path: rises as the sun sets, high at midnight.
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

  target.sunIntensity = Math.max(2.7 * smoothstep(-0.04, 0.35, elev), 0.14 * nightFactor);
  target.hemiIntensity = lerp(0.22, 1.25, dayFactor);
  target.fillIntensity = lerp(0.06, 0.45, dayFactor);
  target.fogScale = lerp(1.35, 0.9, dayFactor);
  target.exposure = lerp(0.9, 1.12, dayFactor);
  target.windowGlow = nightFactor;
  target.dayFactor = dayFactor;
  target.nightFactor = nightFactor;
  target.duskFactor = duskFactor;
  target.elevation = elev;
  target.phase = p;
  return target;
}

/** Stateful cycle clock: advance by real seconds or by fraction (key N). */
export class DayNightCycle {
  constructor({ dayLengthSeconds = 480, phase = 0.3 } = {}) {
    this.dayLengthSeconds = Math.max(30, dayLengthSeconds);
    this.phase = ((phase % 1) + 1) % 1;
    this.state = sampleDayNight(this.phase, {});
  }

  update(deltaSeconds) {
    if (Number.isFinite(deltaSeconds) && deltaSeconds > 0) {
      this.phase = (this.phase + deltaSeconds / this.dayLengthSeconds) % 1;
    }
    return sampleDayNight(this.phase, this.state);
  }

  advance(fraction = 1 / 16) {
    this.phase = (this.phase + fraction) % 1;
    return sampleDayNight(this.phase, this.state);
  }

  /** Restore a saved phase (any real number wraps into the cycle). */
  setPhase(phase) {
    if (Number.isFinite(phase)) {
      this.phase = ((phase % 1) + 1) % 1;
    }
    return sampleDayNight(this.phase, this.state);
  }
}
