import * as THREE from 'three';
import { createSpawnVerticalSlice } from './blueprints.js';
import { hash32, seededRandom } from './random.js';

function roomCenter(room) {
  return { x: room.x + Math.floor(room.w / 2), z: room.z + Math.floor(room.h / 2) };
}

/** A separate, playable modular dungeon interior for the vertical slice. */
export class DungeonField {
  constructor(scene, worldSeed, blueprint = null) {
    this.scene = scene;
    this.worldSeed = worldSeed;
    this.cellSize = 4;
    this.blueprint = blueprint || createSpawnVerticalSlice(worldSeed).dungeon;
    this.group = new THREE.Group();
    this.group.name = 'dungeon-interior';
    this.group.visible = false;
    this.scene.add(this.group);
    this.geometries = new Set();
    this.materials = [];
    this.lootItems = [];
    this.collectedLoot = new Set();
    this.enemies = [];
    this.enemyGroup = new THREE.Group();
    this.enemyGroup.name = 'dungeon-enemies';
    this.group.add(this.enemyGroup);
    this.build();
  }

  track(geometry) {
    this.geometries.add(geometry);
    return geometry;
  }

  material(options) {
    const material = new THREE.MeshStandardMaterial(options);
    this.materials.push(material);
    return material;
  }

  build() {
    const floorMaterial = this.material({ color: 0x46515a, roughness: 1 });
    const wallMaterial = this.material({ color: 0x26333e, roughness: 1, flatShading: true });
    const doorMaterial = this.material({ color: 0x8c6847, roughness: 0.9 });
    const lootMaterial = this.material({ color: 0xffd56a, emissive: 0x8a5a00, roughness: 0.35 });
    const spawnMaterial = this.material({ color: 0xe56b5d, emissive: 0x5c1712, roughness: 0.5 });
    const enemyMaterial = this.material({ color: 0xb64b4b, emissive: 0x3d1010, roughness: 0.8, flatShading: true });
    const floorGeometry = this.track(new THREE.BoxGeometry(this.cellSize, 0.2, this.cellSize));
    const unitBox = this.track(new THREE.BoxGeometry(1, 1, 1));
    const enemyGeometry = this.track(new THREE.ConeGeometry(0.65, 1.8, 5));
    const size = this.blueprint.size;

    const isFloor = (x, z) => x >= 0 && z >= 0 && x < size && z < size && this.blueprint.cells[z][x] === 1;
    const addWall = (x, y, z, scaleX, scaleZ) => {
      const wall = new THREE.Mesh(unitBox, wallMaterial);
      wall.position.set(x, y, z);
      wall.scale.set(scaleX, 4, scaleZ);
      this.group.add(wall);
    };

    for (let z = 0; z < size; z += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!isFloor(x, z)) continue;
        const centerX = (x + 0.5) * this.cellSize;
        const centerZ = (z + 0.5) * this.cellSize;
        const floor = new THREE.Mesh(floorGeometry, floorMaterial);
        floor.position.set(centerX, -0.1, centerZ);
        this.group.add(floor);

        if (!isFloor(x, z - 1)) addWall(centerX, 2, z * this.cellSize, this.cellSize, 0.25);
        if (!isFloor(x, z + 1)) addWall(centerX, 2, (z + 1) * this.cellSize, this.cellSize, 0.25);
        if (!isFloor(x - 1, z)) addWall(x * this.cellSize, 2, centerZ, 0.25, this.cellSize);
        if (!isFloor(x + 1, z)) addWall((x + 1) * this.cellSize, 2, centerZ, 0.25, this.cellSize);
      }
    }

    for (const door of this.blueprint.doors) this.addDoor(door, doorMaterial, unitBox);
    // Early deterministic blueprints can have no treasure room. Keep their
    // generator version stable and use the connected stairs as a prototype
    // reward location instead of silently changing world generation.
    const lootPoints = this.blueprint.lootPoints.length > 0
      ? this.blueprint.lootPoints
      : [this.blueprint.stairs].filter(Boolean);
    for (const [index, point] of lootPoints.entries()) {
      this.addLoot(point, lootMaterial, `loot-${index + 1}`);
    }
    for (const point of this.blueprint.spawnPoints) this.addSpawnMarker(point, spawnMaterial);
    const enemyPoints = this.blueprint.spawnPoints.length > 0
      ? this.blueprint.spawnPoints
      : [this.blueprint.stairs].filter(Boolean);
    for (const [index, point] of enemyPoints.slice(0, 3).entries()) {
      this.addEnemy(point, enemyMaterial, enemyGeometry, index);
    }
    this.addStairs(this.blueprint.stairs, doorMaterial, unitBox);

    const light = new THREE.PointLight(0x9bd7e2, 2.2, 65, 2);
    light.position.set(size * this.cellSize / 2, 7, size * this.cellSize / 2);
    this.group.add(light);
  }

  worldFromCell(point) {
    return new THREE.Vector3(
      (point.x + 0.5) * this.cellSize,
      0,
      (point.z + 0.5) * this.cellSize,
    );
  }

  isWalkable(x, z) {
    const cellX = Math.floor(x / this.cellSize);
    const cellZ = Math.floor(z / this.cellSize);
    return cellX >= 0 && cellZ >= 0
      && cellX < this.blueprint.size && cellZ < this.blueprint.size
      && this.blueprint.cells[cellZ][cellX] === 1;
  }

  addDoor(door, material, geometry) {
    const position = this.worldFromCell(door);
    const group = new THREE.Group();
    group.position.copy(position);
    for (const x of [-1.25, 1.25]) {
      const pillar = new THREE.Mesh(geometry, material);
      pillar.scale.set(0.25, 3, 0.25);
      pillar.position.set(x, 1.5, 0);
      group.add(pillar);
    }
    const top = new THREE.Mesh(geometry, material);
    top.scale.set(2.75, 0.25, 0.25);
    top.position.y = 3;
    group.add(top);
    this.group.add(group);
  }

  addLoot(point, material, id = `loot-${this.lootItems.length + 1}`) {
    const geometry = this.track(new THREE.SphereGeometry(0.38, 10, 8));
    const loot = new THREE.Mesh(geometry, material);
    loot.name = id;
    loot.userData.lootId = id;
    loot.position.copy(this.worldFromCell(point));
    loot.position.y = 0.8;
    this.group.add(loot);
    const item = { id, mesh: loot, collected: false };
    this.lootItems.push(item);
    return item;
  }

  addEnemy(point, material, geometry, index) {
    const home = this.worldFromCell(point);
    if (!this.isWalkable(home.x, home.z)) return null;
    home.y = 0.9;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `enemy-${index + 1}`;
    mesh.position.copy(home);
    this.enemyGroup.add(mesh);

    const random = seededRandom(hash32(this.worldSeed, 'dungeon-enemy-v1', this.blueprint.id, index));
    const enemy = {
      id: mesh.name,
      mesh,
      home: home.clone(),
      phase: random() * Math.PI * 2,
      patrolRadius: 1.2 + random() * 1.8,
      patrolSpeed: 0.35 + random() * 0.25,
      state: 'patrol',
    };
    this.enemies.push(enemy);
    return enemy;
  }

  /**
   * Small deterministic patrol/chase prototype. It deliberately does not
   * implement combat, pathfinding, or persistent enemy state yet.
   */
  updateEnemies(delta, playerPosition) {
    if (!Number.isFinite(delta) || delta <= 0 || !playerPosition
      || !Number.isFinite(playerPosition.x) || !Number.isFinite(playerPosition.z)) return;
    const stepDelta = Math.min(delta, 0.1);

    for (const enemy of this.enemies) {
      const position = enemy.mesh.position;
      const dx = playerPosition.x - position.x;
      const dz = playerPosition.z - position.z;
      const distance = Math.hypot(dx, dz);
      let target = null;

      if (distance <= 14) {
        enemy.state = 'chase';
        if (distance > 1.25) target = playerPosition;
      } else {
        enemy.state = 'patrol';
        enemy.phase += stepDelta * enemy.patrolSpeed;
        target = {
          x: enemy.home.x + Math.cos(enemy.phase) * enemy.patrolRadius,
          z: enemy.home.z + Math.sin(enemy.phase) * enemy.patrolRadius,
        };
      }
      if (!target) continue;

      const targetDx = target.x - position.x;
      const targetDz = target.z - position.z;
      const targetDistance = Math.hypot(targetDx, targetDz);
      if (targetDistance < 0.001) continue;
      const step = Math.min(targetDistance, 2.4 * stepDelta);
      const nextX = position.x + (targetDx / targetDistance) * step;
      const nextZ = position.z + (targetDz / targetDistance) * step;

      if (this.isWalkable(nextX, nextZ)) {
        position.x = nextX;
        position.z = nextZ;
      } else {
        // Slide along a wall when possible instead of crossing into a void.
        const movedX = Math.abs(nextX - position.x) > 0.000001;
        const movedZ = Math.abs(nextZ - position.z) > 0.000001;
        if (movedX && this.isWalkable(nextX, position.z)) position.x = nextX;
        else if (movedZ && this.isWalkable(position.x, nextZ)) position.z = nextZ;
        else if (enemy.state === 'patrol') enemy.phase += Math.PI;
      }
      position.y = 0.9;
    }
  }

  getEnemyStates() {
    return this.enemies.map((enemy) => ({
      id: enemy.id,
      state: enemy.state,
      position: {
        x: enemy.mesh.position.x,
        y: enemy.mesh.position.y,
        z: enemy.mesh.position.z,
      },
    }));
  }

  collectLoot(position, radius = 1.5) {
    if (!position || !Number.isFinite(radius) || radius < 0) return [];
    const collected = [];
    const radiusSquared = radius * radius;
    for (const item of this.lootItems) {
      if (item.collected) continue;
      const dx = item.mesh.position.x - position.x;
      const dz = item.mesh.position.z - position.z;
      if (dx * dx + dz * dz > radiusSquared) continue;
      item.collected = true;
      item.mesh.visible = false;
      this.collectedLoot.add(item.id);
      collected.push(item.id);
    }
    return collected;
  }

  getLootSnapshot() {
    return this.lootItems.filter((item) => item.collected).map((item) => item.id);
  }

  restoreLoot(ids) {
    if (!Array.isArray(ids)) throw new Error('Dungeon loot state must be an array');
    const allowed = new Set(this.lootItems.map((item) => item.id));
    if (ids.some((id) => typeof id !== 'string' || !allowed.has(id))) {
      throw new Error('Dungeon loot state contains an unknown ID');
    }
    const restored = new Set(ids);
    this.collectedLoot = restored;
    for (const item of this.lootItems) {
      item.collected = restored.has(item.id);
      item.mesh.visible = !item.collected;
    }
    return this.getLootSnapshot();
  }

  addSpawnMarker(point, material) {
    const geometry = this.track(new THREE.TorusGeometry(0.55, 0.09, 6, 16));
    const marker = new THREE.Mesh(geometry, material);
    marker.rotation.x = Math.PI / 2;
    marker.position.copy(this.worldFromCell(point));
    marker.position.y = 0.15;
    this.group.add(marker);
  }

  addStairs(stairs, material, geometry) {
    if (!stairs) return;
    const origin = this.worldFromCell(stairs);
    for (let step = 0; step < 4; step += 1) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(2.4, 0.25 + step * 0.25, 0.8);
      mesh.position.set(origin.x, (0.25 + step * 0.25) / 2, origin.z + step * 0.8);
      this.group.add(mesh);
    }
  }

  getSpawn() {
    const room = this.blueprint.rooms[0];
    const center = room ? roomCenter(room) : { x: Math.floor(this.blueprint.size / 2), z: Math.floor(this.blueprint.size / 2) };
    const spawn = this.worldFromCell(center);
    spawn.y = 1.6;
    return spawn;
  }

  getBounds() {
    const extent = this.blueprint.size * this.cellSize;
    return { minX: 0.5, maxX: extent - 0.5, minZ: 0.5, maxZ: extent - 0.5, floorY: 0 };
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  dispose() {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.clear();
    this.materials = [];
    this.lootItems = [];
    this.enemies = [];
    this.collectedLoot.clear();
    this.group.removeFromParent();
  }
}
