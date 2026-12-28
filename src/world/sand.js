import * as THREE from 'three';
import { seededRandom } from './random.js';

/**
 * Sand simulation: wind-blown grains drifting around the player on
 * sandy ground, plus short-lived footstep puff bursts. Pure particle
 * state (positions/velocities in Float32Arrays); the caller gates it
 * by sampleSandAmount (terrain.js) so grass, rock, interiors and
 * underwater never see drifting sand.
 */

const DRIFT_COUNT = 650;
const DRIFT_BOX = 28;
const DRIFT_HEIGHT = 3.2;
const PUFF_COUNT = 260;
const PARK_Y = -9999;
const WIND_X = 2.4;
const WIND_Z = 0.9;

function wrapRelative(value, size) {
  const half = size / 2;
  return ((((value + half) % size) + size) % size) - half;
}

export class SandSimulation {
  constructor(scene, seed = 'sand') {
    this.group = new THREE.Group();
    this.group.name = 'sand-simulation';
    scene?.add(this.group);
    const rand = seededRandom(seed);

    // Ambient wind drift.
    this.driftPositions = new Float32Array(DRIFT_COUNT * 3);
    this.driftPhases = new Float32Array(DRIFT_COUNT);
    for (let i = 0; i < DRIFT_COUNT; i++) {
      this.driftPositions[i * 3] = (rand() - 0.5) * DRIFT_BOX;
      this.driftPositions[i * 3 + 1] = rand() * DRIFT_HEIGHT;
      this.driftPositions[i * 3 + 2] = (rand() - 0.5) * DRIFT_BOX;
      this.driftPhases[i] = rand() * Math.PI * 2;
    }
    const driftGeometry = new THREE.BufferGeometry();
    driftGeometry.setAttribute('position', new THREE.BufferAttribute(this.driftPositions, 3));
    this.driftMaterial = new THREE.PointsMaterial({
      color: 0xe9d3a1,
      size: 0.055,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.driftPoints = new THREE.Points(driftGeometry, this.driftMaterial);
    this.driftPoints.frustumCulled = false;
    this.driftPoints.name = 'sand-drift';
    this.group.add(this.driftPoints);

    // Footstep / disturbance puffs (ring pool).
    this.puffPositions = new Float32Array(PUFF_COUNT * 3);
    this.puffVelocities = new Float32Array(PUFF_COUNT * 3);
    this.puffLife = new Float32Array(PUFF_COUNT);
    for (let i = 0; i < PUFF_COUNT; i++) this.puffPositions[i * 3 + 1] = PARK_Y;
    const puffGeometry = new THREE.BufferGeometry();
    puffGeometry.setAttribute('position', new THREE.BufferAttribute(this.puffPositions, 3));
    this.puffMaterial = new THREE.PointsMaterial({
      color: 0xdfc288,
      size: 0.13,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    this.puffPoints = new THREE.Points(puffGeometry, this.puffMaterial);
    this.puffPoints.frustumCulled = false;
    this.puffPoints.name = 'sand-puffs';
    this.group.add(this.puffPoints);
    this.puffCursor = 0;
    this.rand = rand;
    this.sandAmount = 0;
    this.elapsed = 0;
  }

  /** Kick up a small burst of grains at a world point (footsteps etc.). */
  spawnPuff(x, y, z, count = 6, spread = 0.55, power = 1) {
    const rand = this.rand;
    for (let n = 0; n < count; n++) {
      const i = this.puffCursor;
      this.puffCursor = (this.puffCursor + 1) % PUFF_COUNT;
      this.puffPositions[i * 3] = x + (rand() - 0.5) * 0.24;
      this.puffPositions[i * 3 + 1] = y + rand() * 0.08;
      this.puffPositions[i * 3 + 2] = z + (rand() - 0.5) * 0.24;
      this.puffVelocities[i * 3] = (rand() - 0.5) * 2 * spread * power;
      this.puffVelocities[i * 3 + 1] = (0.5 + rand() * 0.9) * power;
      this.puffVelocities[i * 3 + 2] = (rand() - 0.5) * 2 * spread * power;
      this.puffLife[i] = 0.45 + rand() * 0.45;
    }
  }

  /** Active (non-parked) puff count, for tests/diagnostics. */
  get activePuffs() {
    let count = 0;
    for (let i = 0; i < PUFF_COUNT; i++) if (this.puffLife[i] > 0) count++;
    return count;
  }

  update(dt, focus, sandAmount = 0, wind = null) {
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    this.elapsed += step;
    this.sandAmount = THREE.MathUtils.clamp(
      Number.isFinite(sandAmount) ? sandAmount : 0, 0, 1,
    );
    // Grains ride the prevailing wind at a settling fraction of its
    // speed; the built-in constants remain the calm-air fallback.
    const windX = Number.isFinite(wind?.x) ? wind.x * 0.45 : WIND_X;
    const windZ = Number.isFinite(wind?.z) ? wind.z * 0.45 : WIND_Z;
    this._windX = windX;
    this._windZ = windZ;
    const fx = focus?.x || 0;
    const fy = focus?.y || 0;
    const fz = focus?.z || 0;
    this.driftMaterial.opacity = 0.6 * this.sandAmount;

    const positions = this.driftPositions;
    for (let i = 0; i < DRIFT_COUNT; i++) {
      const phase = this.driftPhases[i] + this.elapsed * 2.1;
      const gust = 0.75 + 0.25 * Math.sin(phase * 0.37 + i * 0.13);
      let x = positions[i * 3] + (windX * gust + Math.sin(phase * 1.7 + i) * 0.4) * step;
      let z = positions[i * 3 + 2] + (windZ * gust + Math.cos(phase * 1.3 + i * 0.7) * 0.4) * step;
      let y = positions[i * 3 + 1]
        + (0.12 + Math.sin(phase * 2.3 + i * 1.7) * 0.18) * step;
      x = fx + wrapRelative(x - fx, DRIFT_BOX);
      z = fz + wrapRelative(z - fz, DRIFT_BOX);
      let relY = (y - fy - 0.05) % DRIFT_HEIGHT;
      if (relY < 0) relY += DRIFT_HEIGHT;
      y = fy + 0.05 + relY;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
    this.driftPoints.geometry.getAttribute('position').needsUpdate = true;

    const puffPositions = this.puffPositions;
    const puffVelocities = this.puffVelocities;
    for (let i = 0; i < PUFF_COUNT; i++) {
      if (this.puffLife[i] <= 0) continue;
      this.puffLife[i] -= step;
      if (this.puffLife[i] <= 0) {
        puffPositions[i * 3 + 1] = PARK_Y;
        continue;
      }
      const drag = Math.max(0, 1 - 1.9 * step);
      const puffWindX = this._windX ?? WIND_X;
      const puffWindZ = this._windZ ?? WIND_Z;
      puffVelocities[i * 3] = puffVelocities[i * 3] * drag + puffWindX * 0.35 * step;
      puffVelocities[i * 3 + 1] -= 1.5 * step;
      puffVelocities[i * 3 + 2] = puffVelocities[i * 3 + 2] * drag + puffWindZ * 0.35 * step;
      puffPositions[i * 3] += puffVelocities[i * 3] * step;
      puffPositions[i * 3 + 1] += puffVelocities[i * 3 + 1] * step;
      puffPositions[i * 3 + 2] += puffVelocities[i * 3 + 2] * step;
    }
    this.puffPoints.geometry.getAttribute('position').needsUpdate = true;
  }

  dispose() {
    this.group.traverse((object) => {
      if (object.isPoints) {
        object.geometry?.dispose();
        object.material?.dispose();
      }
    });
    this.group.removeFromParent();
  }
}
