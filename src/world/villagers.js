import { pathLength, pointAtDistance } from './building-geometry.js';
import { seededRandom } from './random.js';

/**
 * Villager road-walking logic for the spawn settlement.
 *
 * The road network becomes a small graph: nodes are merged road
 * endpoints, edges are the smoothed road paths. Each walker carries an
 * edge, a distance along it, a direction, a lane offset, and a pause
 * timer; advancing is pure math (no rendering), so the Settlements
 * field only mirrors walker.x/z/heading onto simple robed figures.
 */

const NODE_MERGE_DISTANCE = 0.75;

/** Horizontal distance (m) at which a villager greets the player. */
export const GREET_RADIUS = 3.4;

export const VILLAGER_GREETINGS = [
  'السلام عليك يا بحّار!',
  'أهلاً وسهلاً بك في قريتنا.',
  'الطريق سالك، تفضّل.',
  'يومك سعيد إن شاء الله.',
  'مرحباً! هل رأيت البحر اليوم؟',
  'حيّاك الله بيننا.',
];

export function pickGreeting(rand) {
  const value = typeof rand === 'function' ? rand() : Math.random();
  const index = Math.floor(value * VILLAGER_GREETINGS.length) % VILLAGER_GREETINGS.length;
  return VILLAGER_GREETINGS[index];
}

export function buildRoadGraph(roadPaths) {
  const nodes = [];
  const edges = [];
  const nodeFor = (point) => {
    for (let i = 0; i < nodes.length; i++) {
      const dx = nodes[i].x - point.x;
      const dz = nodes[i].z - point.z;
      if (dx * dx + dz * dz <= NODE_MERGE_DISTANCE * NODE_MERGE_DISTANCE) return i;
    }
    nodes.push({ x: point.x, z: point.z });
    return nodes.length - 1;
  };
  for (const points of roadPaths || []) {
    if (!points || points.length < 2) continue;
    const length = pathLength(points);
    if (!(length > 0.5)) continue;
    edges.push({ points, a: nodeFor(points[0]), b: nodeFor(points.at(-1)), length });
  }
  const adjacency = nodes.map(() => []);
  edges.forEach((edge, index) => {
    adjacency[edge.a].push(index);
    if (edge.b !== edge.a) adjacency[edge.b].push(index);
  });
  return { nodes, edges, adjacency };
}

function placeWalker(walker, graph) {
  const edge = graph.edges[walker.edge];
  const point = pointAtDistance(edge.points, walker.dist);
  const dirX = walker.dir >= 0 ? point.dx : -point.dx;
  const dirZ = walker.dir >= 0 ? point.dz : -point.dz;
  walker.heading = Math.atan2(dirX, dirZ);
  // Lane offset keeps walkers on their own side of the lane.
  walker.x = point.x - dirZ * walker.lane;
  walker.z = point.z + dirX * walker.lane;
}

export function createWalkers(graph, count, seed = 1) {
  const walkers = [];
  if (!graph || !graph.edges.length || count <= 0) return walkers;
  const rand = seededRandom(seed);
  for (let i = 0; i < count; i++) {
    const edgeIndex = Math.floor(rand() * graph.edges.length);
    const walker = {
      edge: edgeIndex,
      dist: rand() * graph.edges[edgeIndex].length,
      dir: rand() < 0.5 ? 1 : -1,
      speed: 0.9 + rand() * 0.5,
      lane: (rand() < 0.5 ? -1 : 1) * (0.22 + rand() * 0.18),
      pause: 0,
      greetCooldown: rand() * 6,
      greetTimer: 0,
      phase: rand() * Math.PI * 2,
      x: 0,
      z: 0,
      heading: 0,
      rand,
    };
    placeWalker(walker, graph);
    walkers.push(walker);
  }
  return walkers;
}

/**
 * Advance one walker by dt seconds. At a node the walker pauses
 * sometimes, then continues onto a connected road (deterministic via its
 * seeded stream) or bounces back at dead ends. Returns the metres moved
 * this step (0 while paused) for stride animation.
 */
export function advanceWalker(walker, graph, dt) {
  if (!walker || !graph || !(dt > 0)) return 0;
  if (walker.pause > 0) {
    walker.pause = Math.max(0, walker.pause - dt);
    placeWalker(walker, graph);
    return 0;
  }
  let remaining = walker.speed * dt;
  let moved = 0;
  let guard = 0;
  while (remaining > 0 && guard++ < 8) {
    const edge = graph.edges[walker.edge];
    const toEnd = walker.dir > 0 ? edge.length - walker.dist : walker.dist;
    if (remaining < toEnd) {
      walker.dist += walker.dir * remaining;
      moved += remaining;
      remaining = 0;
      break;
    }
    // Reach the node at the end of this edge.
    walker.dist = walker.dir > 0 ? edge.length : 0;
    moved += toEnd;
    remaining -= toEnd;
    const arrivedNode = walker.dir > 0 ? edge.b : edge.a;
    if (remaining > 0 && walker.rand() < 0.35) {
      walker.pause = 1 + walker.rand() * 2.5;
      break;
    }
    const options = (graph.adjacency[arrivedNode] || []).filter((index) => index !== walker.edge);
    if (!options.length) {
      walker.dir *= -1;
      continue;
    }
    const nextIndex = options[Math.floor(walker.rand() * options.length)];
    const next = graph.edges[nextIndex];
    walker.edge = nextIndex;
    if (next.a === arrivedNode) {
      walker.dir = 1;
      walker.dist = 0;
    } else {
      walker.dir = -1;
      walker.dist = next.length;
    }
    if (walker.rand() < 0.2) {
      walker.pause = 0.8 + walker.rand() * 1.8;
      break;
    }
  }
  walker.phase += moved * 2.4;
  placeWalker(walker, graph);
  return moved;
}
