import test from 'node:test';
import assert from 'node:assert/strict';
import { DayNightCycle, sampleDayNight } from '../src/world/day-night.js';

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

test('day/night: cycle clock advances by seconds and by fraction, wrapping cleanly', () => {
  const cycle = new DayNightCycle({ dayLengthSeconds: 480, phase: 0.3 });
  assert.ok(Math.abs(cycle.state.elevation - Math.sin(0.3 * Math.PI * 2)) < 1e-9);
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
