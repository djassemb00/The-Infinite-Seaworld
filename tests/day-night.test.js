import test from 'node:test';
import assert from 'node:assert/strict';
import * as dayNightModule from '../src/world/day-night.js';
import { DayNightCycle, sampleDayNight } from '../src/world/day-night.js';
import { YEAR_DAYS, seasonalDaylightAmplitude } from '../src/world/seasons.js';

test('day/night: noon is fully lit with the original sun strength', () => {
  const noon = sampleDayNight(0.25, {});
  assert.equal(noon.dayFactor, 1);
  assert.equal(noon.nightFactor, 0);
  assert.equal(noon.sunIntensity, 2.7);
  assert.ok(noon.sunDir.y > 0.85, 'sun high at noon');
  assert.equal(noon.skyColor.getHexString(), 'a9c9d4', 'noon sky matches the classic clear colour');
  assert.equal(noon.hemiIntensity, 1.25);
  assert.equal(noon.windowGlow, 0);
});

test('day/night: midnight is full night with faint moonlight from above', () => {
  const midnight = sampleDayNight(0.75, {});
  assert.equal(midnight.dayFactor, 0);
  assert.equal(midnight.nightFactor, 1);
  assert.ok(midnight.sunIntensity > 0 && midnight.sunIntensity < 0.3, 'moonlight is faint but present');
  assert.ok(midnight.sunDir.y > 0.8, 'moon high at midnight');
  assert.equal(midnight.windowGlow, 1);
  assert.ok(midnight.hemiIntensity < 0.4, 'ambient drops at night');
  assert.ok(midnight.fogScale > 1, 'night fog thickens');
});

test('day/night: sunrise and sunset pass through a dusk band', () => {
  for (const phase of [0, 0.5]) {
    const s = sampleDayNight(phase, {});
    assert.ok(s.duskFactor > 0.7, `phase ${phase} is in the golden band`);
    assert.ok(s.sunDir.y >= 0, 'sun at the horizon');
  }
  const morning = sampleDayNight(0.05, {});
  assert.ok(morning.elevation > 0 && morning.dayFactor > 0.08, 'morning brightens after sunrise');
  const evening = sampleDayNight(0.45, {});
  assert.ok(evening.elevation > 0 && evening.dayFactor > 0.08, 'evening still lit before sunset');
});

test('day/night: factors are monotonic across the afternoon and night spans', () => {
  let prevDay = Infinity;
  for (let p = 0.3; p <= 0.7; p += 0.05) {
    const s = sampleDayNight(p, {});
    assert.ok(s.dayFactor <= prevDay + 1e-9, 'day factor never rises after 0.3');
    prevDay = s.dayFactor;
  }
  let prevNight = -Infinity;
  for (let p = 0.55; p <= 0.95; p += 0.05) {
    const s = sampleDayNight(p, {});
    assert.ok(s.nightFactor >= prevNight - 1e-9, 'night factor never falls through the night');
    prevNight = s.nightFactor;
  }
});

test('day/night: a default day lasts one hour', () => {
  const cycle = new DayNightCycle({ phase: 0.3 });
  assert.equal(cycle.dayLengthSeconds, 3600, 'one hour per day by default');
  const before = cycle.totalDays;
  cycle.update(3600);
  assert.ok(Math.abs(cycle.totalDays - before - 1) < 1e-9, '3600s advances exactly one day');
  assert.ok(Math.abs(cycle.phase - 0.3) < 1e-9, 'phase wraps back to the start');
});

test('day/night: cycle clock advances by seconds and by fraction, wrapping cleanly', () => {
  const cycle = new DayNightCycle({ dayLengthSeconds: 480, phase: 0.3 });
  // Elevation carries the seasonal daylight amplitude (near 1 at day 0.3).
  const expectedElev = Math.sin(0.3 * Math.PI * 2) * seasonalDaylightAmplitude(0.3 / YEAR_DAYS);
  assert.ok(Math.abs(cycle.state.elevation - expectedElev) < 1e-9);
  assert.ok(Math.abs(cycle.state.season01 - 0.3 / YEAR_DAYS) < 1e-9, 'season derives from total days');
  cycle.update(120);
  assert.ok(Math.abs(cycle.phase - 0.55) < 1e-9, '120s of 480s advances a quarter phase');
  cycle.advance(1 / 16);
  assert.ok(Math.abs(cycle.phase - 0.6125) < 1e-9);
  cycle.update(480 * 2);
  assert.ok(Math.abs(cycle.phase - 0.6125) < 1e-6, 'full cycles wrap');
  const wrapped = sampleDayNight(1.25, {});
  assert.equal(wrapped.dayFactor, 1, 'phase > 1 wraps to noon');
  const negative = sampleDayNight(-0.25, {});
  assert.equal(negative.nightFactor, 1, 'negative phase wraps to midnight');
});

test('day/night: sunVec stays the true sun while sunDir becomes the moon at night', () => {
  const noon = sampleDayNight(0.25, {});
  assert.ok(Math.abs(noon.sunVec.y - noon.sunDir.y) < 1e-9, 'by day both directions agree');
  const midnight = sampleDayNight(0.75, {});
  assert.ok(midnight.sunVec.y < -0.8, 'true sun is below the horizon at midnight');
  assert.ok(midnight.sunDir.y > 0.8, 'light direction is the high moon instead');
  const cycle = new DayNightCycle({ phase: 0.25 });
  cycle.setPhase(0.75);
  assert.equal(cycle.state.nightFactor, 1, 'setPhase resamples immediately');
  cycle.setPhase(1.25);
  assert.equal(cycle.state.dayFactor, 1, 'setPhase wraps');
});

test('day/night: sampling reuses the caller target without allocation drift', () => {
  const target = {};
  const first = sampleDayNight(0.25, target);
  const dir = first.sunDir;
  const second = sampleDayNight(0.75, target);
  assert.equal(second, target, 'same target object returned');
  assert.equal(second.sunDir, dir, 'direction vector reused');
  assert.ok(second.sunDir.y > first.sunDir.y - 1, 'values updated in place');
});

test('day/night: moon illumination follows the synodic phase', () => {
  const at = (moonPhase) => sampleDayNight(0.75, {}, moonPhase, 0);
  assert.ok(at(0).moonIllumination < 0.01, 'new moon is dark');
  assert.ok(Math.abs(at(0.25).moonIllumination - 0.5) < 1e-9, 'first quarter is half lit');
  assert.ok(at(0.5).moonIllumination > 0.99, 'full moon is fully lit');
  assert.ok(Math.abs(at(0.75).moonIllumination - 0.5) < 1e-9, 'last quarter is half lit');
  // A dark new-moon night is much darker than a full-moon night.
  assert.ok(at(0).sunIntensity < at(0.5).sunIntensity * 0.5, 'new-moon midnight is darker');
  assert.ok(at(0.5).moonVec.y > 0.85, 'full moon culminates at midnight');
  assert.ok(sampleDayNight(0.25, {}, 0.5, 0).moonVec.y < -0.8, 'full moon is down at noon');
});

test('day/night: a new moon at the node eclipses the noon sun', () => {
  const eclipse = sampleDayNight(0.25, {}, 0, 0);
  assert.ok(eclipse.eclipse > 0.9, `total eclipse at noon (got ${eclipse.eclipse})`);
  assert.ok(eclipse.sunIntensity < 0.35, 'sunlight collapses during totality');
  assert.ok(eclipse.windowGlow > 0.6, 'windows glow during the eclipse');
  assert.ok(eclipse.skyColor.getHex().toString(16).length > 0);
  assert.ok(eclipse.nightFactor < 0.2, 'eclipse is a daytime event, not phase night');

  // Same new moon far from the node: the moon passes ~6° off the sun.
  const miss = sampleDayNight(0.25, {}, 0, 0.25);
  assert.ok(miss.eclipse < 0.2, `off-node new moon misses (got ${miss.eclipse})`);
  assert.ok(miss.sunIntensity > 2.2, 'full daylight when the eclipse misses');

  // A full moon can never eclipse the sun.
  assert.equal(sampleDayNight(0.25, {}, 0.5, 0).eclipse, 0);
});

test('day/night: absolute day count drives moon phase continuously', () => {
  const cycle = new DayNightCycle({ dayLengthSeconds: 480, phase: 0.3 });
  const startMoon = cycle.state.moonPhase;
  cycle.update(480 * 29.530589);
  assert.ok(Math.abs(cycle.phase - 0.830589) < 1e-6, 'phase wraps over the elapsed days');
  assert.ok(Math.abs(cycle.state.moonPhase - startMoon) < 0.01, 'same moon phase one synodic month on');
  assert.ok(Math.abs(cycle.totalDays - 29.830589) < 1e-6, 'absolute days accumulate');

  cycle.setAbsoluteDays(100.25);
  assert.ok(Math.abs(cycle.phase - 0.25) < 1e-9, 'setAbsoluteDays sets time of day');
  assert.equal(cycle.state.dayFactor, 1, 'noon after restore');
  cycle.setPhase(0.75);
  assert.ok(Math.abs(cycle.phase - 0.75) < 1e-9, 'setPhase keeps the day count, swaps the fraction');
  assert.ok(cycle.totalDays >= 100 && cycle.totalDays < 101, 'setPhase preserves the current day');
});

test('day/night: shadow target snaps to a coarse grid, bounce warms at dusk', () => {
  const { snapShadowTarget } = dayNightModule;
  assert.deepEqual(snapShadowTarget(1.4, -1.4), [0, 0]);
  assert.deepEqual(snapShadowTarget(1.6, 4.4), [3, 3]);
  assert.deepEqual(snapShadowTarget(-4.6, 7.6), [-6, 9]);
  assert.deepEqual(snapShadowTarget(NaN, undefined), [0, 0], 'bad inputs fall back to origin');

  const sunrise = sampleDayNight(0, {});
  const noon = sampleDayNight(0.25, {});
  const warm = (s) => s.bounceColor.r - s.bounceColor.g;
  assert.ok(warm(sunrise) > warm(noon) + 0.05, 'dusk bounce is warmer than noon bounce');
  assert.ok(sunrise.bounceColor.r > sunrise.bounceColor.b, 'bounce leans orange at sunrise');
});
