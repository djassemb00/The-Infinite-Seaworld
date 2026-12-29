import * as THREE from 'three';

/**
 * Seasonal simulation: the year (365 game days) drives day length,
 * temperature, vegetation colour, snowfall probability and the
 * prevailing-wind swing. Everything derives from the absolute day
 * count, so seasons stay continuous across saved sessions (the
 * save already persists `dayTotal` for the moon).
 *
 * season01 = 0 at spring equinox (the world's day 0, neutral
 * daylight), 0.25 summer solstice, 0.5 autumn equinox, 0.75 winter.
 */

const TAU = Math.PI * 2;
export const YEAR_DAYS = 365;
export const SEASON_NAMES = ['ربيع', 'صيف', 'خريف', 'شتاء'];

const wrap01 = (v) => {
  const n = Number.isFinite(v) ? v : 0;
  return ((n % 1) + 1) % 1;
};
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Daylight amplitude factor: >1 long summer days, <1 short winter days. */
export function seasonalDaylightAmplitude(season01) {
  return 1 + 0.28 * Math.sin(wrap01(season01) * TAU);
}

/** Seasonal state at an absolute day count. */
export function seasonAt(totalDays) {
  const days = Math.max(0, finite(totalDays));
  const season01 = wrap01(days / YEAR_DAYS);
  const index = Math.floor(season01 * 4) % 4;
  return {
    season01,
    index,
    name: SEASON_NAMES[index],
    daylightAmplitude: seasonalDaylightAmplitude(season01),
  };
}

/**
 * Air temperature (°C): lagged seasonal curve + daily swing (peak
 * mid-afternoon) − altitude lapse (6.5 °C/km) + cloud moderation
 * (cooler days, warmer nights under cover).
 */
export function sampleTemperature({
  totalDays = 0,
  phase = 0.25,
  altitude = 0,
  cloudCover = 0,
  elevation = 0,
} = {}) {
  const season = seasonAt(totalDays);
  let temp = 17 + 10 * Math.sin(season.season01 * TAU - 0.5);
  temp += 5 * Math.sin((wrap01(phase) - 0.10) * TAU);
  temp -= Math.max(0, finite(altitude)) * 0.0065;
  const dayAmt = smoothstep(-0.06, 0.28, finite(elevation));
  temp += clamp01(finite(cloudCover)) * (1.5 - 3.5 * dayAmt);
  return finite(temp, 15);
}

/** Altitude (m) where the temperature crosses 0 °C (snow line). */
export function snowLineFor(temperatureC) {
  const t = finite(temperatureC, 20);
  return Math.min(3000, Math.max(-80, t / 0.0065));
}

/** 0..1 how much snow blankets the ground at this temperature. */
export function snowAmountFor(temperatureC) {
  return smoothstep(3, -1, finite(temperatureC, 20));
}

/** Precipitation type at a temperature: snow near/below freezing. */
export function precipitationMode(temperatureC) {
  return finite(temperatureC, 20) <= 1.2 ? 'snow' : 'rain';
}

// Vegetation colour multipliers per season (centred mid-season):
// spring fresh, summer deep, autumn amber, winter pale.
const SEASON_TINTS = [
  new THREE.Color(0.95, 1.08, 0.70),
  new THREE.Color(0.72, 1.00, 0.58),
  new THREE.Color(1.18, 0.72, 0.38),
  new THREE.Color(0.84, 0.92, 0.88),
];

/** Cyclic vegetation tint for a season phase (writes into target). */
export function vegetationTintAt(season01, target = new THREE.Color()) {
  const s = wrap01(season01) * 4;
  const i = Math.floor(s) % 4;
  const f = s - Math.floor(s);
  const a = SEASON_TINTS[i];
  const b = SEASON_TINTS[(i + 1) % 4];
  target.setRGB(
    a.r + (b.r - a.r) * f,
    a.g + (b.g - a.g) * f,
    a.b + (b.b - a.b) * f,
  );
  return target;
}
