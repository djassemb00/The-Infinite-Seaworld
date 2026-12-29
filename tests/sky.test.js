import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CloudPuffs,
  Rain,
  cloudDensityAt,
  cloudNoiseAt,
  createCloudNoiseTexture,
  createSkyDomeMaterial,
  sampleSkyWeather,
} from '../src/world/sky.js';
import { cloudShadowUniforms, updateCloudShadow } from '../src/world/terrain.js';

test('sky weather is deterministic, bounded, and pushed by wind', () => {
  const a = sampleSkyWeather(1234.5, 8);
  const b = sampleSkyWeather(1234.5, 8);
  assert.deepEqual(a, b, 'same inputs, same weather');
  for (let t = 0; t < 5000; t += 37) {
    for (const spd of [0, 4, 9, 15, 22]) {
      const w = sampleSkyWeather(t, spd);
      assert.ok(w.cloudCover >= 0 && w.cloudCover <= 1, 'cover in range');
      assert.ok(w.rainIntensity >= 0 && w.rainIntensity <= 1, 'rain in range');
      if (w.cloudCover < 0.62) assert.equal(w.rainIntensity, 0, 'no rain under an open deck');
    }
  }
  const calm = sampleSkyWeather(800, 0);
  const storm = sampleSkyWeather(800, 18);
  assert.ok(storm.cloudCover >= calm.cloudCover, 'storm wind closes the deck');
  const bad = sampleSkyWeather(NaN, undefined);
  assert.ok(Number.isFinite(bad.cloudCover) && Number.isFinite(bad.rainIntensity), 'bad inputs stay finite');
});

test('cloud density field is bounded, varied, and tileable', () => {
  let min = 1;
  let max = 0;
  for (let x = -40; x < 160; x += 7) {
    for (let y = -40; y < 160; y += 9) {
      const d = cloudDensityAt(x, y);
      assert.ok(d >= 0 && d <= 1 && Number.isFinite(d), 'density in range');
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
  }
  assert.ok(max - min > 0.25, `field has real structure (${min.toFixed(2)}..${max.toFixed(2)})`);
  assert.ok(Math.abs(cloudNoiseAt(13.4, 51.7) - cloudNoiseAt(13.4 + 128, 51.7)) < 1e-9, 'lattice wraps');
  assert.ok(Math.abs(cloudNoiseAt(13.4, 51.7) - cloudNoiseAt(13.4, 51.7 - 256)) < 1e-9, 'lattice wraps negatively');
  assert.ok(Number.isFinite(cloudDensityAt(NaN, Infinity)), 'bad coords stay finite');

  const tex = createCloudNoiseTexture();
  assert.ok(tex.isDataTexture, 'noise texture is a DataTexture');
  assert.equal(tex.image.width, 128);
  assert.equal(tex.image.data.length, 128 * 128 * 4);
});

test('sky dome material exposes the simulation uniforms', () => {
  const material = createSkyDomeMaterial();
  for (const key of ['uZenith', 'uHorizon', 'uSunDir', 'uSunColor', 'uCloudLit', 'uCloudShade', 'uCloudCover', 'uCloudOffset']) {
    assert.ok(material.uniforms[key], `uniform ${key} present`);
  }
  assert.ok(material.fragmentShader.includes('fbm'), 'clouds are procedural FBM');
  assert.ok(material.fragmentShader.includes('uCloudCover'), 'coverage drives the deck');
  assert.equal(material.side, THREE.BackSide);
});

test('cloud puffs drift with the wind and wrap around the focus', () => {
  const puffs = new CloudPuffs({ count: 12, radius: 900 });
  const focus = new THREE.Vector3(100, 5, -50);
  puffs.update(0.5, focus, 6, 0, 0.8, new THREE.Color(0xffffff));
  assert.ok(puffs.material.opacity > 0.5, 'opacity follows weather input');
  puffs.update(0, new THREE.Vector3(5000, 0, -3000), 0, 0, 0.8, null);
  for (const sprite of puffs.sprites) {
    assert.ok(Math.abs(sprite.position.x - 5000) <= 900, 'puff wraps near focus X');
    assert.ok(Math.abs(sprite.position.z + 3000) <= 900, 'puff wraps near focus Z');
    assert.ok(Number.isFinite(sprite.position.y), 'puff altitude finite');
  }
  // Strong wind must not fling puffs out of the local box.
  for (let i = 0; i < 40; i++) puffs.update(0.1, focus, 60, -40, 1, null);
  for (const sprite of puffs.sprites) {
    assert.ok(Math.abs(sprite.position.x - focus.x) <= 900, 'still wrapped after drift');
    assert.ok(Math.abs(sprite.position.z - focus.z) <= 900, 'still wrapped after drift');
  }
  puffs.dispose();
});

test('rain falls, slants with wind, recycles, and hides when calm', () => {
  const rain = new Rain({ count: 300, radius: 30, height: 36 });
  const focus = new THREE.Vector3(10, 20, -5);
  rain.update(0.016, focus, 8, 2, 0);
  assert.equal(rain.points.visible, false, 'hidden without rain');
  assert.equal(rain.material.opacity, 0);

  rain.update(0.016, focus, 8, 2, 0.9);
  assert.equal(rain.points.visible, true, 'shower visible');
  assert.ok(rain.material.opacity > 0.3, 'opacity follows intensity');
  for (let step = 0; step < 120; step++) rain.update(1 / 60, focus, 9, -3, 0.9);
  const pos = rain.positions;
  for (let i = 0; i < rain.count; i++) {
    assert.ok(Number.isFinite(pos[i * 3]) && Number.isFinite(pos[i * 3 + 1]) && Number.isFinite(pos[i * 3 + 2]), 'positions finite');
    assert.ok(Math.abs(pos[i * 3]) <= 30 && Math.abs(pos[i * 3 + 2]) <= 30, 'inside the cylinder');
    assert.ok(Math.abs(pos[i * 3 + 1]) <= 18, 'inside the height band');
  }
  assert.equal(rain.points.position.x, 10, 'field follows the focus');
  assert.equal(rain.points.position.y, 20);
  rain.dispose();
});

test('terrain cloud uniforms sanitize and clamp', () => {
  updateCloudShadow(0.25, -1.5, 0.4);
  const uniforms = cloudShadowUniforms;
  assert.ok(uniforms, 'shared cloud uniforms exported for tests');
  assert.equal(uniforms.uCloudDarken.value, 0.4);
  updateCloudShadow(NaN, undefined, 5);
  assert.equal(uniforms.uCloudDarken.value, 0.75, 'darken clamps');
  assert.equal(uniforms.uCloudOffset.value.x, 0, 'bad offset sanitized');
});
