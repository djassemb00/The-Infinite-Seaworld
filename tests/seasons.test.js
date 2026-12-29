import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  YEAR_DAYS,
  precipitationMode,
  sampleTemperature,
  seasonAt,
  seasonalDaylightAmplitude,
  snowAmountFor,
  snowLineFor,
  vegetationTintAt,
} from '../src/world/seasons.js';
import { sampleDayNight } from '../src/world/day-night.js';
import { sampleWind } from '../src/world/wind.js';
import { Rain } from '../src/world/sky.js';
import { snowUniforms, updateSnow } from '../src/world/terrain.js';

test('seasons cycle through the year with neutral equinox defaults', () => {
  assert.equal(YEAR_DAYS, 365, 'the year has 365 game days');
  assert.equal(seasonAt(0).name, 'ربيع');
  assert.equal(seasonAt(0).index, 0);
  assert.equal(seasonAt(YEAR_DAYS / 4).name, 'صيف');
  assert.equal(seasonAt(YEAR_DAYS / 2).name, 'خريف');
  assert.equal(seasonAt((3 * YEAR_DAYS) / 4).name, 'شتاء');
  assert.equal(seasonAt(YEAR_DAYS).season01, 0, 'year wraps');
  assert.equal(seasonalDaylightAmplitude(0), 1, 'spring equinox neutral');
  assert.ok(Math.abs(seasonalDaylightAmplitude(0.25) - 1.28) < 1e-9, 'summer days long');
  assert.ok(Math.abs(seasonalDaylightAmplitude(0.75) - 0.72) < 1e-9, 'winter days short');
  assert.equal(seasonAt(NaN).name, 'ربيع', 'bad input falls back to spring');
  assert.equal(seasonAt(-50).name, 'ربيع', 'negative days clamp to the start');
});

test('temperature follows season, day, altitude, and cloud cover', () => {
  const summerNoon = sampleTemperature({ totalDays: YEAR_DAYS / 4, phase: 0.35, altitude: 0, elevation: 0.9 });
  const winterNoon = sampleTemperature({ totalDays: (3 * YEAR_DAYS) / 4, phase: 0.35, altitude: 0, elevation: 0.5 });
  assert.ok(summerNoon > winterNoon + 10, `summer warmer than winter (${summerNoon.toFixed(1)} vs ${winterNoon.toFixed(1)})`);
  const night = sampleTemperature({ totalDays: YEAR_DAYS / 4, phase: 0.85, altitude: 0, elevation: -0.3 });
  assert.ok(night < summerNoon - 4, 'night cools off');
  const high = sampleTemperature({ totalDays: YEAR_DAYS / 4, phase: 0.35, altitude: 2000, elevation: 0.9 });
  assert.ok(Math.abs(high - (summerNoon - 13)) < 0.6, 'lapse rate ~6.5°C/km');
  const cloudyDay = sampleTemperature({ totalDays: YEAR_DAYS / 4, phase: 0.35, altitude: 0, elevation: 0.9, cloudCover: 1 });
  assert.ok(cloudyDay < summerNoon, 'clouds cool the day');
  const cloudyNight = sampleTemperature({ totalDays: YEAR_DAYS / 4, phase: 0.85, altitude: 0, elevation: -0.3, cloudCover: 1 });
  assert.ok(cloudyNight > night, 'clouds warm the night');
  assert.ok(Number.isFinite(sampleTemperature({ totalDays: NaN, phase: undefined, altitude: Infinity })), 'bad inputs stay finite');
});

test('snow line and amount track the freezing level', () => {
  assert.ok(snowLineFor(13) > 1500, 'warm day: snow only very high');
  assert.ok(snowLineFor(0) === 0, 'freezing at sea level');
  assert.ok(snowLineFor(-6.5) < 0, 'deep freeze: snow line below the sea');
  assert.equal(snowAmountFor(-6), 1, 'hard freeze fully blankets');
  assert.equal(snowAmountFor(10), 0, 'warm ground bare');
  assert.ok(snowAmountFor(1) > snowAmountFor(2), 'monotonic near freezing');
  assert.equal(precipitationMode(0.5), 'snow');
  assert.equal(precipitationMode(8), 'rain');

  updateSnow(2, -5000);
  assert.equal(snowUniforms.uSnowAmount.value, 1, 'amount clamps');
  assert.equal(snowUniforms.uSnowLine.value, -100, 'line clamps');
  updateSnow(NaN, undefined);
  assert.equal(snowUniforms.uSnowAmount.value, 0, 'bad amount sanitized');
});

test('vegetation tint turns amber in autumn and pale in winter', () => {
  const spring = vegetationTintAt(0.1);
  const autumn = vegetationTintAt(0.55);
  const winter = vegetationTintAt(0.85);
  assert.ok(autumn.r > autumn.b * 1.8, 'autumn leans hard orange');
  assert.ok(autumn.r > spring.r, 'autumn warmer than spring');
  const spread = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  assert.ok(spread(winter) < spread(autumn), 'winter desaturated');
  const before = vegetationTintAt(0.249);
  const after = vegetationTintAt(0.251);
  assert.ok(Math.abs(before.r - after.r) < 0.02, 'cyclic tint is continuous');
});

test('day/night sun arc stretches with the season, intensities preserved', () => {
  const springNoon = sampleDayNight(0.25, {}, 0.5, 0, 0);
  const summerNoon = sampleDayNight(0.25, {}, 0.5, 0, 0.25);
  const winterNoon = sampleDayNight(0.25, {}, 0.5, 0, 0.75);
  assert.ok(summerNoon.sunVec.y > springNoon.sunVec.y, 'summer sun rides higher');
  assert.ok(winterNoon.sunVec.y < springNoon.sunVec.y - 0.03, 'winter sun rides low');
  assert.equal(summerNoon.sunIntensity, springNoon.sunIntensity, 'noon brightness unchanged');
  assert.equal(winterNoon.sunIntensity, 2.7, 'winter noon still full day');
  assert.equal(winterNoon.season01, 0.75, 'state records the season');
  const defaulted = sampleDayNight(0.25, {}, 0.5, 0);
  assert.equal(defaulted.sunVec.y, springNoon.sunVec.y, 'default season is neutral (legacy behaviour)');
});

test('wind swings seasonally: winter stronger, prevailing veers', () => {
  const meanSpeed = (s01) => {
    let sum = 0;
    let n = 0;
    for (let x = -400; x <= 400; x += 53) {
      for (let z = -400; z <= 400; z += 61) {
        sum += sampleWind(x, 10, z, 240, 'SEA-2026', s01).speed;
        n++;
      }
    }
    return sum / n;
  };
  assert.ok(meanSpeed(0.75) > meanSpeed(0.25) * 1.2, 'winter storms outrun summer calm');
  const spring = sampleWind(0, 0, 0, 100, 'SEA-2026');
  const springExplicit = sampleWind(0, 0, 0, 100, 'SEA-2026', 0);
  assert.deepEqual(spring, springExplicit, 'default season keeps legacy wind');
  const summerAngle = sampleWind(0, 0, 0, 100, 'SEA-2026', 0.25).angle;
  const winterAngle = sampleWind(0, 0, 0, 100, 'SEA-2026', 0.75).angle;
  assert.ok(Math.abs(summerAngle - winterAngle) > 0.8, 'prevailing direction swings with season');
});

test('rain field becomes slow drifting snow in snow mode', () => {
  const focus = new THREE.Vector3(0, 0, 0);
  const rain = new Rain({ count: 200, radius: 30, height: 36, seed: 777 });
  const snow = new Rain({ count: 200, radius: 30, height: 36, seed: 777 });
  snow.setPrecipitation('snow');
  assert.equal(snow.mode, 'snow');
  assert.ok(snow.material.size > rain.material.size, 'flakes bigger than streaks');
  assert.ok(snow.fallFactor < 0.25, 'flakes fall slowly');

  const fallen = (field) => {
    const start = field.positions[1];
    let y = start;
    for (let s = 0; s < 60; s++) {
      field.update(1 / 60, focus, 0, 0, 1);
      y = field.positions[1];
    }
    return Math.abs(y - start);
  };
  const rainFall = fallen(rain);
  const snowFall = fallen(snow);
  assert.ok(snowFall < rainFall * 0.35, `snow descends slower (${snowFall.toFixed(2)} vs ${rainFall.toFixed(2)})`);
  snow.setPrecipitation('rain');
  assert.equal(snow.fallFactor, 1, 'rain mode restores fall speed');
  rain.dispose();
  snow.dispose();
});
