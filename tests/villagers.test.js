import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GREET_RADIUS,
  VILLAGER_GREETINGS,
  advanceWalker,
  buildRoadGraph,
  createWalkers,
  pickGreeting,
} from '../src/world/villagers.js';
import { pointAtDistance } from '../src/world/building-geometry.js';

// Three roads share a junction node; a fourth is isolated.
const ROADS = [
  [{ x: -10, z: 0 }, { x: 0, z: 0 }],
  [{ x: 0, z: 0 }, { x: 8, z: 6 }],
  [{ x: 0, z: 0 }, { x: -4, z: 9 }],
  [{ x: 20, z: 20 }, { x: 26, z: 20 }],
];

test('road graph merges shared endpoints into junction nodes', () => {
  const graph = buildRoadGraph(ROADS);
  assert.equal(graph.edges.length, 4);
  assert.equal(graph.nodes.length, 6, 'three outer ends + junction + isolated pair');
  const junction = graph.nodes.findIndex((node) => Math.hypot(node.x, node.z) < 0.01);
  assert.ok(junction >= 0);
  assert.equal(graph.adjacency[junction].length, 3, 'junction connects three roads');
  assert.equal(buildRoadGraph([]).edges.length, 0);
  assert.equal(buildRoadGraph([[{ x: 0, z: 0 }]]).edges.length, 0, 'degenerate roads dropped');
});

test('walkers spawn on roads at their lane offset and advance deterministically', () => {
  const graph = buildRoadGraph(ROADS);
  const walkers = createWalkers(graph, 6, 'SEA-2026');
  assert.equal(walkers.length, 6);
  for (const walker of walkers) {
    assert.ok(walker.dist >= 0 && walker.dist <= graph.edges[walker.edge].length);
    const point = pointAtDistance(graph.edges[walker.edge].points, walker.dist);
    const offset = Math.hypot(walker.x - point.x, walker.z - point.z);
    assert.ok(Math.abs(offset - Math.abs(walker.lane)) < 0.01, 'spawned at lane offset');
  }
  // Same seed, same walk after the same steps.
  const twin = createWalkers(graph, 6, 'SEA-2026');
  for (let step = 0; step < 120; step++) {
    for (const walker of walkers) advanceWalker(walker, graph, 0.1);
    for (const other of twin) advanceWalker(other, graph, 0.1);
  }
  walkers.forEach((walker, i) => {
    assert.equal(walker.edge, twin[i].edge);
    assert.ok(Math.abs(walker.x - twin[i].x) < 1e-9, 'deterministic replay');
    const edge = graph.edges[walker.edge];
    assert.ok(walker.dist >= -1e-9 && walker.dist <= edge.length + 1e-9, 'distance stays on the edge');
  });
});

test('walkers cross junctions and bounce at dead ends', () => {
  const graph = buildRoadGraph(ROADS);
  const [walker] = createWalkers(buildRoadGraph([[{ x: 0, z: 0 }, { x: 5, z: 0 }]]), 1, 7);
  const single = buildRoadGraph([[{ x: 0, z: 0 }, { x: 5, z: 0 }]]);
  walker.dist = 4.9;
  walker.dir = 1;
  walker.pause = 0;
  walker.rand = createWalkers(single, 1, 7)[0].rand;
  let bounced = false;
  for (let i = 0; i < 600 && !bounced; i++) {
    advanceWalker(walker, single, 0.1);
    bounced = walker.dir === -1 && walker.x < 4.9;
  }
  assert.ok(bounced, 'bounces at the dead end and walks back');

  // From the junction roads the walker population ends up spread over
  // more than one edge after a minute of walking.
  const crowd = createWalkers(graph, 8, 'junction-seed');
  const visited = new Set();
  for (let step = 0; step < 600; step++) {
    for (const w of crowd) {
      advanceWalker(w, graph, 0.1);
      visited.add(w.edge);
    }
  }
  assert.ok(visited.size >= 3, 'walkers traverse multiple connected roads');
});

test('greetings are picked from the pool and walkers start with cooldowns', () => {
  assert.ok(VILLAGER_GREETINGS.length >= 4);
  const rand = (values) => {
    let index = 0;
    return () => values[index++ % values.length];
  };
  assert.equal(pickGreeting(rand([0])), VILLAGER_GREETINGS[0]);
  assert.equal(pickGreeting(rand([0.999])), VILLAGER_GREETINGS.at(-1));
  assert.equal(pickGreeting(() => 2), VILLAGER_GREETINGS[0], 'out-of-range rolls wrap safely');
  const graph = buildRoadGraph(ROADS);
  for (const walker of createWalkers(graph, 8, 'greet-seed')) {
    assert.ok(walker.greetCooldown >= 0 && walker.greetCooldown < 6, 'staggered initial cooldown');
    assert.equal(walker.greetTimer, 0);
  }
  assert.ok(GREET_RADIUS >= 2 && GREET_RADIUS <= 6, 'greeting radius is conversational');
});

test('paused walkers stay put and report no movement', () => {
  const graph = buildRoadGraph(ROADS);
  const [walker] = createWalkers(graph, 1, 3);
  walker.pause = 2;
  const { x, z } = walker;
  assert.equal(advanceWalker(walker, graph, 0.5), 0);
  assert.equal(walker.x, x);
  assert.equal(walker.z, z);
  assert.ok(walker.pause > 0, 'still paused after 0.5s of a 2s pause');
});
