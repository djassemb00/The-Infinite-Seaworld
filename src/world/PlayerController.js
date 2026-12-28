import * as THREE from 'three';
import {
  MAX_DEPTH_METERS,
  MAX_ELEVATION_METERS,
  clampToWorld,
  sampleHeight,
} from './terrain.js';
import { layerForHeight } from './World.js';

const MOVEMENT_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyC', 'ShiftLeft', 'ShiftRight',
]);

export function isEditableTarget(target) {
  return (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement)
    || (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement)
    || target?.isContentEditable === true;
}

/** Horizontal speeds (m/s) by context: rooms are walked, not crossed. */
export const PLAYER_MOVE_SPEEDS = {
  interiorWalk: 4.5,
  interiorSprint: 8,
  groundWalk: 8,
  groundSprint: 16,
  flyWalk: 14,
  flySprint: 30,
};

export class PlayerController {
  constructor(camera, domElement, worldSeed) {
    this.camera = camera;
    this.domElement = domElement;
    this.worldSeed = worldSeed;
    this.position = new THREE.Vector3();
    this.keys = new Set();
    this.virtualKeys = new Set();
    this.touchMovement = { x: 0, y: 0 };
    this.yaw = 0;
    this.pitch = -0.12;
    this.dragging = false;
    this.activePointer = null;
    this.lastPointer = { x: 0, y: 0 };
    this.dungeonMode = false;
    this.worldReturn = null;
    this.dungeonBounds = null;
    this.dungeonCollision = null;
    this.interiorMode = false;
    this.interiorReturn = null;
    this.interiorBounds = null;
    this.interiorCollision = null;
    this.interiorBuildingId = null;
    this.sitting = null;
    this.sittingStandRequested = false;
    this.worldCollision = null;
    this.windSampler = null;
    this.worldHeightSampler = null;
    this.floorSnap = false;
    this.inputEnabled = true;
    this.reset();
    this.bindEvents();
  }

  reset() {
    this.position.set(0, 18, 60);
    this.yaw = 0;
    this.pitch = -0.12;
    this.dungeonMode = false;
    this.worldReturn = null;
    this.dungeonBounds = null;
    this.dungeonCollision = null;
    this.interiorMode = false;
    this.interiorReturn = null;
    this.interiorBounds = null;
    this.interiorCollision = null;
    this.interiorBuildingId = null;
    this.sitting = null;
    this.sittingStandRequested = false;
    this.clearInputs();
    this.updateCamera();
  }

  clearInputs() {
    this.keys.clear();
    this.virtualKeys.clear();
    this.touchMovement = { x: 0, y: 0 };
    this.dragging = false;
    this.activePointer = null;
  }

  setInputEnabled(enabled) {
    this.inputEnabled = Boolean(enabled);
    if (!this.inputEnabled) this.clearInputs();
  }

  setTouchMovement(x, y) {
    if (!this.inputEnabled) {
      this.touchMovement.x = 0;
      this.touchMovement.y = 0;
      return;
    }
    const finiteX = Number.isFinite(x) ? x : 0;
    const finiteY = Number.isFinite(y) ? y : 0;
    const magnitude = Math.hypot(finiteX, finiteY);
    const scale = magnitude > 1 ? 1 / magnitude : 1;
    this.touchMovement.x = THREE.MathUtils.clamp(finiteX * scale, -1, 1);
    this.touchMovement.y = THREE.MathUtils.clamp(finiteY * scale, -1, 1);
  }

  setVirtualKey(code, pressed) {
    if (!this.inputEnabled) return;
    if (pressed) this.virtualKeys.add(code);
    else this.virtualKeys.delete(code);
  }

  /** The callback returns true when the candidate position is blocked. */
  setWorldCollision(collision) {
    this.worldCollision = typeof collision === 'function' ? collision : null;
  }

  /** Wind sampler (x, y, z) -> {x, z} m/s, injected by the world. */
  setWindSampler(sampler) {
    this.windSampler = typeof sampler === 'function' ? sampler : null;
  }

  /** Optional fixed-island floor query, combined with the terrain floor. */
  setWorldHeightSampler(heightSampler) {
    this.worldHeightSampler = typeof heightSampler === 'function' ? heightSampler : null;
  }

  /** Smoothly follow small floor changes such as thresholds and stairs. */
  setFloorSnap(enabled) {
    this.floorSnap = Boolean(enabled);
  }

  enterDungeon(spawn, bounds, collision = null) {
    if (this.dungeonMode) return;
    this.worldReturn = {
      position: this.position.clone(),
      yaw: this.yaw,
      pitch: this.pitch,
    };
    this.dungeonMode = true;
    this.dungeonBounds = bounds;
    this.dungeonCollision = collision;
    this.position.copy(spawn);
    this.yaw = 0;
    this.pitch = -0.08;
    this.clearInputs();
    this.updateCamera();
  }

  /**
   * GTA-style building interior: the room lives at a separate anchor and
   * the facade door is only a transition trigger. Bounds use the same
   * axis-aligned clamp as the dungeon, with floorY as the eye height.
   */
  enterInterior({ position, yaw = 0, pitch = -0.08, buildingId = null, bounds = null, collision = null } = {}) {
    if (this.interiorMode || this.dungeonMode || !position) return;
    this.interiorReturn = {
      position: this.position.clone(),
      yaw: this.yaw,
      pitch: this.pitch,
    };
    this.interiorMode = true;
    this.interiorBuildingId = buildingId;
    this.interiorBounds = bounds;
    this.interiorCollision = collision;
    this.sitting = null;
    this.sittingStandRequested = false;
    this.position.set(position.x, position.y, position.z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.clearInputs();
    this.updateCamera();
  }

  exitInterior() {
    if (!this.interiorMode) return;
    this.sitting = null;
    this.sittingStandRequested = false;
    this.interiorMode = false;
    if (this.interiorReturn) {
      this.position.copy(this.interiorReturn.position);
      this.yaw = this.interiorReturn.yaw;
      this.pitch = this.interiorReturn.pitch;
    }
    this.interiorReturn = null;
    this.interiorBounds = null;
    this.interiorCollision = null;
    this.interiorBuildingId = null;
    this.clearInputs();
    this.updateCamera();
  }

  exitDungeon() {
    if (!this.dungeonMode) return;
    this.dungeonMode = false;
    if (this.worldReturn) {
      this.position.copy(this.worldReturn.position);
      this.yaw = this.worldReturn.yaw;
      this.pitch = this.worldReturn.pitch;
    }
    this.worldReturn = null;
    this.dungeonBounds = null;
    this.dungeonCollision = null;
    this.sitting = null;
    this.clearInputs();
    this.updateCamera();
  }

  /**
   * Sit on furniture (problem 8): the eye stays at the seat point and
   * movement input is ignored until the player stands. Looking around
   * with the pointer still works. A fresh (non-repeat) movement keydown,
   * virtual touch keys, a pushed joystick, or the interact key stands
   * the player back up; held-key auto-repeat does not, so walking into
   * a chair and tapping interact stays seated.
   */
  sitAt(position, yaw) {
    if (!position || !Number.isFinite(position.x + position.y + position.z + yaw)) return;
    this.sittingStandRequested = false;
    this.sitting = { x: position.x, y: position.y, z: position.z };
    this.position.set(position.x, position.y, position.z);
    this.yaw = yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -0.55, 0.4);
    this.clearInputs();
    this.updateCamera();
  }

  standUp() {
    if (!this.sitting) return;
    this.sitting = null;
    this.sittingStandRequested = false;
    this.fallVelocity = 0;
  }

  get isSitting() {
    return this.sitting !== null;
  }

  bindEvents() {
    window.addEventListener('keydown', (event) => {
      if (!this.inputEnabled || isEditableTarget(event.target)) return;
      if (MOVEMENT_KEYS.has(event.code)) {
        this.keys.add(event.code);
        if (this.sitting && !event.repeat) this.sittingStandRequested = true;
        event.preventDefault();
      }
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.clearInputs());

    this.domElement.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.activePointer !== null) return;
      this.dragging = true;
      this.activePointer = event.pointerId;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      this.domElement.setPointerCapture(event.pointerId);
    });
    this.domElement.addEventListener('pointermove', (event) => {
      if (!this.dragging || event.pointerId !== this.activePointer) return;
      const dx = event.clientX - this.lastPointer.x;
      const dy = event.clientY - this.lastPointer.y;
      this.yaw -= dx * 0.005;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.005, -1.25, 1.25);
      this.lastPointer = { x: event.clientX, y: event.clientY };
    });
    const stopDragging = (event) => {
      if (event.pointerId !== this.activePointer) return;
      this.dragging = false;
      this.activePointer = null;
    };
    this.domElement.addEventListener('pointerup', stopDragging);
    this.domElement.addEventListener('pointercancel', stopDragging);
    this.domElement.addEventListener('lostpointercapture', stopDragging);
  }

  update(delta) {
    if (!this.inputEnabled) {
      this.updateCamera();
      return;
    }
    if (this.sitting) {
      const touchStand = Math.hypot(this.touchMovement.x, this.touchMovement.y) > 0.25
        || this.virtualKeys.size > 0;
      if (!this.sittingStandRequested && !touchStand) {
        this.position.set(this.sitting.x, this.sitting.y, this.sitting.z);
        this.updateCamera();
        return;
      }
      this.standUp();
    }
    const forwardInput = THREE.MathUtils.clamp(
      Number(this.keys.has('KeyW') || this.keys.has('ArrowUp'))
        - Number(this.keys.has('KeyS') || this.keys.has('ArrowDown'))
        + this.touchMovement.y,
      -1,
      1,
    );
    const rightInput = THREE.MathUtils.clamp(
      Number(this.keys.has('KeyD') || this.keys.has('ArrowRight'))
        - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'))
        + this.touchMovement.x,
      -1,
      1,
    );
    const verticalInput = this.dungeonMode || this.interiorMode ? 0 : THREE.MathUtils.clamp(
      Number(this.keys.has('Space') || this.virtualKeys.has('Space'))
        - Number(this.keys.has('KeyC') || this.virtualKeys.has('KeyC')),
      -1,
      1,
    );
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
      || this.virtualKeys.has('ShiftLeft') || this.virtualKeys.has('ShiftRight');
    // Context speeds: gentle indoors/underfoot, faster when flying
    // between islands. The old flat 22/38 m/s crossed rooms instantly.
    const flying = verticalInput !== 0 || this.layer === 'sky';
    const speed = (this.dungeonMode || this.interiorMode)
      ? (sprint ? PLAYER_MOVE_SPEEDS.interiorSprint : PLAYER_MOVE_SPEEDS.interiorWalk)
      : flying
        ? (sprint ? PLAYER_MOVE_SPEEDS.flySprint : PLAYER_MOVE_SPEEDS.flyWalk)
        : (sprint ? PLAYER_MOVE_SPEEDS.groundSprint : PLAYER_MOVE_SPEEDS.groundWalk);
    const step = Number.isFinite(delta) && delta > 0 ? delta : 0;

    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const movement = new THREE.Vector3()
      .addScaledVector(forward, forwardInput)
      .addScaledVector(right, rightInput);
    if (movement.lengthSq() > 0) movement.normalize();
    movement.y = verticalInput;
    if (movement.lengthSq() > 0) movement.normalize();
    const previousX = this.position.x;
    const previousY = this.position.y;
    const previousZ = this.position.z;
    const frameDelta = movement.clone().multiplyScalar(speed * step);
    // Wind interaction: while flying (or falling) the air carries the
    // player leeward at a fraction of the wind speed; grounded walking
    // is anchored by footing and interiors are sheltered entirely.
    if (!this.dungeonMode && !this.interiorMode && this.windSampler
      && (flying || (this.fallVelocity || 0) > 0)) {
      const wind = this.windSampler(this.position.x, this.position.y, this.position.z);
      if (wind && Number.isFinite(wind.x) && Number.isFinite(wind.z)) {
        const factor = flying ? 0.7 : 0.45;
        frameDelta.x += wind.x * factor * step;
        frameDelta.z += wind.z * factor * step;
      }
    }
    const collisionSteps = Math.max(1, Math.ceil(frameDelta.length() / 0.18));
    let nextX = previousX;
    let nextY = previousY;
    let nextZ = previousZ;
    if (this.dungeonMode) {
      // Dungeon movement intentionally uses its original all-or-nothing cell
      // transition so saved dungeon runs keep the same collision behavior.
      nextX = previousX + frameDelta.x;
      nextY = previousY + frameDelta.y;
      nextZ = previousZ + frameDelta.z;
      if (this.dungeonCollision && !this.dungeonCollision(nextX, nextZ)) {
        nextX = previousX;
        nextY = previousY;
        nextZ = previousZ;
      }
    } else {
      const activeCollision = this.interiorMode ? this.interiorCollision : this.worldCollision;
      for (let index = 0; index < collisionSteps; index += 1) {
        const t = (index + 1) / collisionSteps;
        const candidateX = previousX + frameDelta.x * t;
        const candidateY = previousY + frameDelta.y * t;
        const candidateZ = previousZ + frameDelta.z * t;
        const candidateBlocked = activeCollision && activeCollision(candidateX, candidateZ, candidateY);
        if (candidateBlocked) break;
        nextX = candidateX;
        nextY = candidateY;
        nextZ = candidateZ;
      }
    }
    this.position.set(nextX, nextY, nextZ);
    if (this.dungeonMode && this.dungeonBounds) {
      const bounds = this.dungeonBounds;
      this.position.x = THREE.MathUtils.clamp(this.position.x, bounds.minX, bounds.maxX);
      this.position.z = THREE.MathUtils.clamp(this.position.z, bounds.minZ, bounds.maxZ);
      this.position.y = bounds.floorY + 1.6;
    } else if (this.interiorMode && this.interiorBounds) {
      const bounds = this.interiorBounds;
      this.position.x = THREE.MathUtils.clamp(this.position.x, bounds.minX, bounds.maxX);
      this.position.z = THREE.MathUtils.clamp(this.position.z, bounds.minZ, bounds.maxZ);
      this.position.y = bounds.floorAt
        ? bounds.floorAt(this.position.x, this.position.z, this.position.y)
        : bounds.floorY;
    } else {
      const bounded = clampToWorld(this.position.x, this.position.z);
      this.position.x = bounded.x;
      this.position.z = bounded.z;
      // Simple floor collision is enough for this prototype. Swimming and flying
      // remain free above it; full character physics belongs to the Android slice.
      const terrainFloor = sampleHeight(this.position.x, this.position.z, this.worldSeed);
      const sampledIslandFloor = this.worldHeightSampler?.(this.position.x, this.position.z, this.position.y);
      const islandFloor = Number.isFinite(sampledIslandFloor) ? sampledIslandFloor : -Infinity;
      const floor = Math.max(terrainFloor, islandFloor);
      const floorPosition = floor + 1.4;
      if (this.floorSnap && verticalInput <= 0 && Number.isFinite(floorPosition)
        && this.position.y <= floorPosition + 0.65) {
        // Walking over a threshold or down a step should not leave the camera
        // floating; deliberate flying with Space still remains free.
        this.position.y = floorPosition;
        this.fallVelocity = 0;
      } else if (this.floorSnap && verticalInput <= 0 && Number.isFinite(floorPosition)
        && this.position.y > floorPosition + 0.65) {
        // Walked off an upper floor or ledge: settle under gravity instead
        // of hovering at the old height.
        this.fallVelocity = Math.min((this.fallVelocity || 0) + 22 * step, 16);
        this.position.y = Math.max(floorPosition, this.position.y - this.fallVelocity * step);
        if (this.position.y <= floorPosition + 0.01) this.fallVelocity = 0;
      } else {
        this.fallVelocity = 0;
        this.position.y = Math.max(this.position.y, floorPosition);
      }
      // Include the player's 1.4 m clearance at the deepest and highest floors.
      this.position.y = THREE.MathUtils.clamp(
        this.position.y,
        -MAX_DEPTH_METERS - 1.4,
        MAX_ELEVATION_METERS + 1.4,
      );
    }
    this.updateCamera();
  }

  updateCamera() {
    const cosPitch = Math.cos(this.pitch);
    const direction = new THREE.Vector3(
      -Math.sin(this.yaw) * cosPitch,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cosPitch,
    );
    this.camera.position.copy(this.position);
    this.camera.lookAt(this.position.clone().add(direction));
  }

  getSnapshot() {
    return {
      position: { x: this.position.x, y: this.position.y, z: this.position.z },
      yaw: this.yaw,
      pitch: this.pitch,
      dungeonMode: this.dungeonMode,
      interiorMode: this.interiorMode,
      interiorBuildingId: this.interiorBuildingId,
      interiorReturn: this.interiorReturn ? {
        position: {
          x: this.interiorReturn.position.x,
          y: this.interiorReturn.position.y,
          z: this.interiorReturn.position.z,
        },
        yaw: this.interiorReturn.yaw,
        pitch: this.interiorReturn.pitch,
      } : null,
      worldReturn: this.worldReturn ? {
        position: {
          x: this.worldReturn.position.x,
          y: this.worldReturn.position.y,
          z: this.worldReturn.position.z,
        },
        yaw: this.worldReturn.yaw,
        pitch: this.worldReturn.pitch,
      } : null,
    };
  }

  restoreSnapshot(snapshot, { dungeonBounds = null, collision = null, interiorBounds = null, interiorCollision = null } = {}) {
    this.position.set(snapshot.position.x, snapshot.position.y, snapshot.position.z);
    this.yaw = snapshot.yaw;
    this.pitch = snapshot.pitch;
    this.dungeonMode = snapshot.dungeonMode;
    if (!this.dungeonMode) {
      const bounded = clampToWorld(this.position.x, this.position.z);
      this.position.x = bounded.x;
      this.position.z = bounded.z;
    }
    this.worldReturn = snapshot.worldReturn ? {
      position: new THREE.Vector3(
        snapshot.worldReturn.position.x,
        snapshot.worldReturn.position.y,
        snapshot.worldReturn.position.z,
      ),
      yaw: snapshot.worldReturn.yaw,
      pitch: snapshot.worldReturn.pitch,
    } : null;
    this.dungeonBounds = snapshot.dungeonMode ? dungeonBounds : null;
    this.dungeonCollision = snapshot.dungeonMode ? collision : null;
    this.interiorMode = Boolean(snapshot.interiorMode);
    this.interiorBuildingId = snapshot.interiorBuildingId || null;
    this.interiorReturn = snapshot.interiorReturn ? {
      position: new THREE.Vector3(
        snapshot.interiorReturn.position.x,
        snapshot.interiorReturn.position.y,
        snapshot.interiorReturn.position.z,
      ),
      yaw: snapshot.interiorReturn.yaw,
      pitch: snapshot.interiorReturn.pitch,
    } : null;
    this.interiorBounds = this.interiorMode ? interiorBounds : null;
    this.interiorCollision = this.interiorMode ? interiorCollision : null;
    this.clearInputs();
    this.updateCamera();
  }

  get layer() {
    return this.dungeonMode ? 'dungeon' : this.interiorMode ? 'interior' : layerForHeight(this.position.y);
  }
}
