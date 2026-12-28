import * as THREE from 'three';
import { seededRandom } from './random.js';
import { localToWorld } from './building-geometry.js';
import { getChimneySpec } from './building-interior.js';

/**
 * Chimney smoke that interacts with the wind: grains rise buoyantly,
 * then relax horizontally toward the prevailing wind, so plumes bend
 * leeward and stretch as gusts strengthen. Pure particle pools; the
 * caller supplies the current wind vector each frame.
 */

export function chimneyEmitters(buildings, origin = null) {
  const emitters = [];
  for (const building of buildings || []) {
    const spec = getChimneySpec(building);
    if (!spec) continue;
    const pitched = building.roofStyle === 'gable' || building.roofStyle === 'hip';
    const baseY = pitched
      ? building.height + (building.roofHeight || 0.9) * 0.45
      : building.height;
    const world = localToWorld(building, spec.x, spec.z);
    const topY = (building.position?.y || 0) + baseY + 1.15;
    emitters.push({
      x: world.x - (origin?.x || 0),
      y: topY - (origin?.y || 0),
      z: world.z - (origin?.z || 0),
    });
  }
  return emitters;
}

const PER_EMITTER = 22;

export class ChimneySmoke {
  constructor(parent, emitters, { seed = 'smoke', perEmitter = PER_EMITTER } = {}) {
    this.emitters = emitters || [];
    this.rand = seededRandom(seed);
    const count = this.emitters.length * perEmitter;
    this.count = count;
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.age = new Float32Array(count);
    this.owner = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      const emitterIndex = Math.floor(i / perEmitter);
      this.owner[i] = emitterIndex;
      this.age[i] = this.rand() * 3;
      this.life[i] = 2.6 + this.rand() * 2.2;
      const e = this.emitters[emitterIndex];
      this.positions[i * 3] = e.x + (this.rand() - 0.5) * this.age[i] * 0.5;
      this.positions[i * 3 + 1] = e.y + this.age[i] * 1.15;
      this.positions[i * 3 + 2] = e.z + (this.rand() - 0.5) * this.age[i] * 0.5;
      this.velocities[i * 3 + 1] = 1.1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.PointsMaterial({
      color: 0xd6dbdd,
      size: 0.5,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'chimney-smoke';
    if (count) parent?.add(this.points);
    this.group = this.points;
  }

  _respawn(index) {
    const e = this.emitters[this.owner[index]];
    const rand = this.rand;
    this.positions[index * 3] = e.x + (rand() - 0.5) * 0.16;
    this.positions[index * 3 + 1] = e.y;
    this.positions[index * 3 + 2] = e.z + (rand() - 0.5) * 0.16;
    this.velocities[index * 3] = (rand() - 0.5) * 0.25;
    this.velocities[index * 3 + 1] = 1.15 + rand() * 0.45;
    this.velocities[index * 3 + 2] = (rand() - 0.5) * 0.25;
    this.age[index] = 0;
    this.life[index] = 2.6 + rand() * 2.2;
  }

  update(dt, wind) {
    if (!this.count) return;
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    const windX = Number.isFinite(wind?.x) ? wind.x : 0;
    const windZ = Number.isFinite(wind?.z) ? wind.z : 0;
    const relax = Math.min(1, step * 1.5);
    for (let i = 0; i < this.count; i++) {
      this.age[i] += step;
      if (this.age[i] > this.life[i]) this._respawn(i);
      const vx = i * 3;
      this.velocities[vx] += (windX * 0.85 - this.velocities[vx]) * relax;
      this.velocities[vx + 2] += (windZ * 0.85 - this.velocities[vx + 2]) * relax;
      this.velocities[vx + 1] += (0.55 - this.velocities[vx + 1]) * step * 0.5;
      this.positions[vx] += this.velocities[vx] * step;
      this.positions[vx + 1] += this.velocities[vx + 1] * step;
      this.positions[vx + 2] += this.velocities[vx + 2] * step;
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
  }

  dispose() {
    this.points.geometry?.dispose();
    this.material?.dispose();
    this.points.removeFromParent();
  }
}
