import test from 'node:test';
import assert from 'node:assert/strict';
import { createDungeonBlueprint, createSpawnVerticalSlice, createSettlementBlueprint } from '../src/world/blueprints.js';
import {
  buildingCorners,
  buildingFootprintsOverlap,
  distanceToBuilding,
  roadPath,
} from '../src/world/building-geometry.js';
import { sampleHeight } from '../src/world/terrain.js';

function centerOf(room) {
  return { x: room.x + Math.floor(room.w / 2), z: room.z + Math.floor(room.h / 2) };
}

function assertDungeonConnected(dungeon) {
  const start = centerOf(dungeon.rooms[0]);
  const queue = [start];
  const visited = new Set([`${start.x},${start.z}`]);
  while (queue.length > 0) {
    const current = queue.shift();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = current.x + dx;
      const z = current.z + dz;
      const key = `${x},${z}`;
      if (x < 0 || z < 0 || x >= dungeon.size || z >= dungeon.size) continue;
      if (dungeon.cells[z][x] !== 1 || visited.has(key)) continue;
      visited.add(key);
      queue.push({ x, z });
    }
  }
  assert.ok(visited.has(`${dungeon.stairs.x},${dungeon.stairs.z}`), 'stairs must be reachable from the entrance');
}

test('settlement and dungeon blueprints are deterministic', () => {
  const first = createSpawnVerticalSlice('SEA-2026');
  const second = createSpawnVerticalSlice('SEA-2026');
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.ok(first.settlement.buildings.length > 0);
  assert.ok(first.dungeon.rooms.length > 0);
});

test('island restyle preserves the original deterministic settlement plan', () => {
  const island = createSpawnVerticalSlice('SEA-2026').settlement;
  // The spawn plan is structure-preserved; the restyle comparison must
  // pass the same flag, or the direct call would draw streamed tier types.
  const original = createSettlementBlueprint('SEA-2026', 'spawn-village', { x: 0, z: 0 }, 'medieval', 'medieval', { preserveStructure: true, targetBuildings: 49 });
  assert.equal(island.style, 'island');
  assert.equal(island.seed, original.seed);
  assert.deepEqual(
    island.buildings.map((building) => [
      building.id, building.position.x, building.position.z,
      building.width, building.depth, building.rotation,
    ]),
    original.buildings.map((building) => [
      building.id, building.position.x, building.position.z,
      building.width, building.depth, building.rotation,
    ]),
  );
});

test('settlement buildings are placed on valid land', () => {
  const settlement = createSettlementBlueprint('SEA-2026', 'test-village');
  assert.ok(settlement.buildings.length > 0);
  for (const building of settlement.buildings) {
    assert.ok(sampleHeight(building.position.x, building.position.z, 'SEA-2026') >= 2.2);
    const cornerHeights = buildingCorners(building).map((point) => sampleHeight(point.x, point.z, 'SEA-2026'));
    assert.ok(building.position.y >= Math.max(...cornerHeights));
    assert.ok(building.width > 0 && building.depth > 0 && building.height > 0);
  }
});

test('settlement has an organic lane hierarchy with direct alley frontages', () => {
  const { buildings, roads, plazas } = createSettlementBlueprint('SEA-2026', 'test-village');
  assert.ok(buildings.length >= 16);
  assert.ok(roads.length >= 6);
  assert.ok(plazas.length >= 2);
  assert.ok(roads.some((road) => road.kind === 'main' && road.width >= 2));
  assert.ok(roads.some((road) => road.kind === 'lane' && road.width >= 1.2));
  assert.ok(roads.some((road) => road.kind === 'alley' && road.width < 1.2));
  assert.ok(roads.every((road) => road.points.length >= 2 && road.width > 0));
  assert.equal(roads.some((road) => road.kind === 'driveway'), false);

  const roadById = new Map(roads.map((road) => [road.id, road]));
  const plazaById = new Map(plazas.map((plaza) => [plaza.id, plaza]));
  assert.ok(buildings.some((building) => building.frontagePlazaId), 'houses must face the public squares');
  for (const building of buildings) {
    assert.ok(Number.isFinite(building.rotation));
    // Tier cycles: hamlets stay legacy-simple, grander tiers unlock
    // hall/manor/terrace/spire (see tests/settlement-tiers.test.js).
    assert.ok(['flat', 'courtyard', 'dome', 'tower', 'hall', 'terrace', 'spire', 'manor'].includes(building.type));
    if (building.frontagePlazaId) {
      assert.ok(plazaById.has(building.frontagePlazaId));
      assert.equal(building.frontageRoadId, null);
    } else {
      assert.ok(roadById.has(building.frontageRoadId), 'every other house must open directly onto a planned lane');
    }
    // No lane centerline may cut through a house, including at bends and
    // junctions; this is deliberately an exact oriented-footprint distance.
    for (const road of roads) {
      for (const point of roadPath(road)) {
        assert.ok(distanceToBuilding(building, point.x, point.z) >= road.width / 2 + 0.17);
      }
    }
  }
});

test('settlement lanes and squares form one connected network with cul-de-sacs', () => {
  const { roads, plazas } = createSettlementBlueprint('SEA-2026', 'test-village');
  const nodes = [
    ...roads.map((road) => ({ id: road.id, kind: 'road', points: road.points })),
    ...plazas.map((plaza) => ({ id: plaza.id, kind: 'plaza', x: plaza.x, z: plaza.z, radius: plaza.radius })),
  ];
  const edges = nodes.map(() => new Set());
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < 0.02;
  for (let a = 0; a < nodes.length; a += 1) {
    for (let b = a + 1; b < nodes.length; b += 1) {
      const first = nodes[a];
      const second = nodes[b];
      let connected = false;
      if (first.kind === 'road' && second.kind === 'road') {
        connected = first.points.some((point) => second.points.some((other) => near(point, other)));
      } else if (first.kind === 'road') {
        connected = first.points.some((point) => Math.hypot(point.x - second.x, point.z - second.z) <= second.radius + 0.25);
      } else if (second.kind === 'road') {
        connected = second.points.some((point) => Math.hypot(point.x - first.x, point.z - first.z) <= first.radius + 0.25);
      }
      if (connected) {
        edges[a].add(b);
        edges[b].add(a);
      }
    }
  }
  const visited = new Set([0]);
  const queue = [0];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of edges[current]) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  assert.equal(visited.size, nodes.length, 'every lane and square must be reachable');

  const hasDeadEnd = roads.some((road) => road.kind === 'alley' && !roads.some((other) => (
    other !== road && other.points.some((point) => near(point, road.to))
  )) && !plazas.some((plaza) => Math.hypot(road.to.x - plaza.x, road.to.z - plaza.z) <= plaza.radius + 0.25));
  assert.ok(hasDeadEnd, 'residential branches must include cul-de-sacs');
});

test('settlement footprints stay separate across world seeds', () => {
  const first = {
    position: { x: 0, y: 0, z: 0 }, width: 4, depth: 2, rotation: 0,
  };
  const overlapping = {
    position: { x: 3, y: 0, z: 0 }, width: 4, depth: 2, rotation: 0,
  };
  const separated = {
    position: { x: 5, y: 0, z: 0 }, width: 4, depth: 2, rotation: 0,
  };
  assert.equal(buildingFootprintsOverlap(first, overlapping), true);
  assert.equal(buildingFootprintsOverlap(first, separated), false);
  assert.equal(buildingFootprintsOverlap(first, separated, 0.6), true);

  for (const seed of ['SEA-2026', 'another-seed', 'sky-islands']) {
    const { buildings } = createSettlementBlueprint(seed, 'test-village');
    assert.ok(buildings.length > 0);
    for (let a = 0; a < buildings.length; a += 1) {
      for (let b = a + 1; b < buildings.length; b += 1) {
        assert.equal(
          buildingFootprintsOverlap(buildings[a], buildings[b]),
          false,
          `${seed}: ${buildings[a].id} overlaps ${buildings[b].id}`,
        );
      }
    }
  }
});

test('every generated dungeon has a path from entrance to stairs', () => {
  for (const seed of ['SEA-2026', 'another-seed', 'sky-islands']) {
    const dungeon = createDungeonBlueprint(seed, 'test-dungeon');
    assertDungeonConnected(dungeon);
    assert.equal(dungeon.cells[dungeon.stairs.z][dungeon.stairs.x], 1);
  }
});
