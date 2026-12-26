import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ocean } from '../src/world/Ocean.js';
import { createOceanNormalTexture } from '../src/world/ocean-texture.js';
import { OceanDepth } from '../src/world/ocean-depth.js';
import { WORLD_BOUNDS } from '../src/world/terrain.js';

test('ocean normal detail is deterministic and repeatable', () => {
  const first = createOceanNormalTexture(32);
  const second = createOceanNormalTexture(32);
  try {
    assert.deepEqual(first.image.data, second.image.data);
    assert.equal(first.image.width, 32);
    assert.equal(first.image.height, 32);
    assert.equal(first.wrapS, THREE.RepeatWrapping);
    assert.equal(first.wrapT, THREE.RepeatWrapping);
    assert.equal(first.colorSpace, THREE.NoColorSpace);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test('ocean depth refreshes after movement and disables at extreme altitude', () => {
  const depth = new OceanDepth('SEA-2026', 16, 64);
  const position = new THREE.Vector3(0, 5, 60);
  try {
    assert.equal(depth.update(position), true);
    assert.equal(depth.enabled, true);
    assert.deepEqual(depth.center.toArray(), [0, 60]);
    const version = depth.texture.version;
    depth.update(position);
    assert.equal(depth.texture.version, version, 'nearby updates reuse the height field');

    position.x = 40;
    depth.update(position);
    assert.notEqual(depth.texture.version, version, 'movement refreshes the height field');
    assert.deepEqual(depth.center.toArray(), [40, 60]);

    position.y = 1000;
    assert.equal(depth.update(position), false);
    assert.equal(depth.enabled, false);
  } finally {
    depth.dispose();
  }
});

test('ocean waves follow the player without losing world-space shader detail', () => {
  const scene = new THREE.Scene();
  const ocean = new Ocean(scene);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(4, 8, 12);
  const position = new THREE.Vector3(20, 30, 40);
  try {
    ocean.update(12.5, position, camera);
    assert.equal(ocean.uniforms.uTime.value, 12.5);
    assert.deepEqual(ocean.uniforms.uCameraPosition.value.toArray(), [4, 8, 12]);
    assert.equal(ocean.uniforms.uUnderwater.value, 0);
    assert.equal(ocean.mesh.position.x, 20);
    assert.equal(ocean.mesh.position.z, 40);
    assert.equal(ocean.mesh.scale.x, 1);
    assert.deepEqual(ocean.uniforms.uWorldBounds.value.toArray(), [
      WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ,
    ]);
    assert.ok(ocean.material.fragmentShader.includes('uWorldBounds'));
    assert.ok(ocean.material.vertexShader.includes('modelMatrix * vec4(position'));
    assert.ok(ocean.material.fragmentShader.includes('uNormalMap'));
    assert.ok(ocean.mesh.geometry.parameters.widthSegments >= 192);

    camera.position.y = -2;
    ocean.update(Number.NaN, position, camera);
    assert.equal(ocean.uniforms.uTime.value, 0);
    assert.equal(ocean.uniforms.uUnderwater.value, 1);
  } finally {
    ocean.dispose();
  }
  assert.equal(scene.children.includes(ocean.mesh), false);
});
