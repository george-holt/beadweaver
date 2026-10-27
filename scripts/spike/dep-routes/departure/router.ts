/**
 * Spike bw-trds.6: a copy of src/views/depRouter.ts (as of bw-trds.3) with one added option, `departure`: a source
 * with at least that many dependants leaves through one shared trunk and a departure rail, the mirror of a fan-in's
 * merge rail and stem. With `departure` 0 it is the same router and gives the same geometry (departure.ts checks that
 * on every fixture). Every change is marked `bw-trds.6`; the rest is the original, so a diff against
 * src/views/depRouter.ts shows exactly what the variant costs.
 *
 * What a departure is:
 * - the trunk: one horizontal run from the source's right side to the departure rail, `trunk` px long if the
 *   column allows (never into the guard of a bead in the source's row, never past where a dependant's own route or
 *   merge rail needs room);
 * - the departure rail: the vertical at the trunk's end, clipped like a merge rail by the boxes in its column, at
 *   least `laneSpacing` from every other rail (departure or merge) whose heights overlap -- departure rails are
 *   reserved first, so merge rails move around them, and a fan-in's rail must sit right of its sources' departure
 *   rails;
 * - each dependant leaves the rail at its target's y (clamped to the rail) and is routed from there exactly as today's
 *   router routes from a source's side: direct, searched around boxes, or into its target's merge rail.
 * Each drawn branch still starts at the source (so every rule in src/views/depRouteChecks.ts applies unchanged): the
 * trunk and the rail are the same straight lines in every sibling, drawn over one another, and siblings of one source
 * never get crossing gaps against each other (as siblings of one target never do).
 */
import type { BendStyle, DepRoutes, Junction, Piece, Pt, Rail, RoutedPath, RouterGraph, RouterNode, RouterOptions as BaseOptions } from '../../../../src/views/depRouter';
import { DEFAULT_ROUTER_OPTIONS as BASE_DEFAULTS, pieceSegments } from '../../../../src/views/depRouter';

// bw-trds.6: the added options.
export interface RouterOptions extends BaseOptions {
  /** A source with at least this many dependants leaves through a trunk and a departure rail; 0 turns that off. */
  departure: number;
  /** The trunk's preferred length, from the source's right side to its departure rail. */
  trunk: number;
}

export const DEFAULT_ROUTER_OPTIONS: Readonly<RouterOptions> = Object.freeze({ ...BASE_DEFAULTS, departure: 0, trunk: 32 });

/** bw-trds.6: one source's trunk and departure rail. */
export interface Departure {
  source: string;
  x: number;
  /** The source's y: where the trunk meets the rail. */
  y: number;
  top: number;
  bottom: number;
  /** Per edge index, the y its branch leaves the rail at. */
  exits: Map<number, number>;
}

export interface DepartureRoutes extends DepRoutes {
  departures: Departure[];
  /** The dots where a departure's branches split off its trunk. */
  splits: Pt[];
}

interface Rect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function overlapBox(a: Omit<Rect, 'id'>, b: Rect): boolean {
  const eps = 1e-7;
  return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps;
}

/** An axis-aligned segment that does not run through the inside of any rectangle (touching an edge is fine). */
function segmentClear(a: Pt, b: Pt, rectangles: readonly Rect[]): boolean {
  const eps = 1e-6;
  if (Math.abs(a.y - b.y) < eps) {
    const l = Math.min(a.x, b.x);
    const r = Math.max(a.x, b.x);
    return !rectangles.some((o) => a.y > o.top + eps && a.y < o.bottom - eps && l < o.right - eps && r > o.left + eps);
  }
  if (Math.abs(a.x - b.x) < eps) {
    const t = Math.min(a.y, b.y);
    const bt = Math.max(a.y, b.y);
    return !rectangles.some((o) => a.x > o.left + eps && a.x < o.right - eps && t < o.bottom - eps && bt > o.top + eps);
  }
  return false;
}

/** Drops repeated points and the middle of any three collinear points running the same way. */
function simplify(points: readonly Pt[]): Pt[] {
  const result: Pt[] = [];
  for (const p of points) {
    const end = result[result.length - 1];
    if (end && Math.hypot(p.x - end.x, p.y - end.y) < 1e-6) continue;
    while (result.length > 1) {
      const a = result[result.length - 2];
      const b = result[result.length - 1];
      if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) > 1e-6 || (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) < 0) break;
      result.pop();
    }
    result.push(p);
  }
  return result;
}

/**
 * Rounds the polyline's corners, each up to `radius` but shrunk (by bisection) until its curve's bounding box
 * clears every obstacle; the last corner also leaves `head + approach` straight before the tip.
 */
function safeSmooth(input: readonly Pt[], radius: number, head: number, approach: number, obstacles: readonly Rect[], style: BendStyle) {
  const points = simplify(input);
  let d = `M${points[0].x},${points[0].y}`;
  let last = { ...points[0] };
  let previous = points[0];
  let tightened = 0;
  const pieces: Piece[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const d1 = Math.hypot(b.x - a.x, b.y - a.y);
    const d2 = Math.hypot(c.x - b.x, c.y - b.y);
    const make = (r: number) => ({
      p: { x: b.x + ((a.x - b.x) * r) / d1, y: b.y + ((a.y - b.y) * r) / d1 },
      q: { x: b.x + ((c.x - b.x) * r) / d2, y: b.y + ((c.y - b.y) * r) / d2 },
    });
    let r = Math.max(0, Math.min(radius, d1 / 2, i === points.length - 2 ? d2 - head - approach : d2 / 2));
    const clear = (value: number) => {
      const { p, q } = make(value);
      const box = { left: Math.min(p.x, q.x), right: Math.max(p.x, q.x), top: Math.min(p.y, q.y), bottom: Math.max(p.y, q.y) };
      return !obstacles.some((o) => overlapBox(box, o));
    };
    if (!clear(r)) {
      tightened++;
      let lo = 0;
      let hi = r;
      for (let j = 0; j < 18; j++) {
        const mid = (lo + hi) / 2;
        if (clear(mid)) lo = mid;
        else hi = mid;
      }
      r = lo;
    }
    const { p, q } = make(r);
    d += `L${p.x},${p.y}`;
    pieces.push({ kind: 'L', a: previous, b: p });
    if (style === 'circular' && r > 1e-6) {
      const sweep = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0 ? 1 : 0;
      d += `A${r},${r} 0 0 ${sweep} ${q.x},${q.y}`;
      pieces.push({ kind: 'A', a: p, b, c: q, r, sweep });
    } else {
      d += `Q${b.x},${b.y} ${q.x},${q.y}`;
      pieces.push({ kind: 'Q', a: p, b, c: q });
    }
    previous = q;
    last = q;
  }
  const tip = points[points.length - 1];
  d += `L${tip.x},${tip.y}`;
  pieces.push({ kind: 'L', a: previous, b: tip });
  return { d, last, tip, head, approach, points, pieces, tightened };
}

/**
 * A* over the grid of every obstacle's edges (plus a 24px margin), horizontal and vertical moves only, a bend
 * costing 24px. With `rail`, the goal is any point on the vertical line `goal.x` between `rail.low` and
 * `rail.high` reached by a horizontal move, and nothing may go right of it.
 */
function orthogonalSearch(start: Pt, goal: Pt, obstacles: readonly Rect[], rail: { low: number; high: number } | null = null): Pt[] | null {
  const xs = [start.x, goal.x];
  const ys = [start.y, goal.y];
  if (rail) ys.push(rail.low, rail.high);
  for (const o of obstacles) {
    xs.push(o.left, o.right);
    ys.push(o.top, o.bottom);
  }
  xs.push(Math.min(...xs) - 24, Math.max(...xs) + 24);
  ys.push(Math.min(...ys) - 24, Math.max(...ys) + 24);
  const round = (v: number) => +v.toFixed(6);
  const unique = (a: number[]) => [...new Set(a.map(round))].sort((p, q) => p - q);
  const xx = unique(xs);
  const yy = unique(ys);
  const nx = xx.length;
  const ny = yy.length;
  const total = nx * ny;
  const xIndex = new Map(xx.map((x, i) => [x, i]));
  const yIndex = new Map(yy.map((y, i) => [y, i]));
  const at = (index: Map<number, number>, v: number) => index.get(round(v)) as number;
  const horizontal = new Uint8Array(total);
  const vertical = new Uint8Array(total);
  for (const o of obstacles) {
    const l = at(xIndex, o.left);
    const r = at(xIndex, o.right);
    const t = at(yIndex, o.top);
    const b = at(yIndex, o.bottom);
    for (let y = t + 1; y < b; y++) for (let x = l; x < r; x++) horizontal[y * nx + x] = 1;
    for (let x = l + 1; x < r; x++) for (let y = t; y < b; y++) vertical[y * nx + x] = 1;
  }
  const sx = at(xIndex, start.x);
  const sy = at(yIndex, start.y);
  const gx = at(xIndex, goal.x);
  const gy = at(yIndex, goal.y);
  const begin = (sy * nx + sx) * 2;
  const end = gy * nx + gx;
  const costs = new Float64Array(total * 2).fill(Infinity);
  const parents = new Int32Array(total * 2).fill(-1);
  const closed = new Uint8Array(total * 2);
  const heap: { id: number; score: number }[] = [];
  const push = (id: number, score: number) => {
    let i = heap.length;
    heap.push({ id, score });
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].score <= score) break;
      heap[i] = heap[p];
      i = p;
    }
    heap[i] = { id, score };
  };
  const pop = () => {
    const first = heap[0];
    const last = heap.pop() as { id: number; score: number };
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1].score < heap[c].score) c++;
        if (last.score <= heap[c].score) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = last;
    }
    return first;
  };
  const yWeight = rail ? 0.9 : 1;
  costs[begin] = 0;
  push(begin, Math.abs(start.x - goal.x) + yWeight * Math.abs(start.y - goal.y));
  let found = -1;
  while (heap.length) {
    const { id } = pop();
    if (closed[id]) continue;
    closed[id] = 1;
    const cell = id >> 1;
    const x = cell % nx;
    const y = (cell / nx) | 0;
    const axis = id & 1;
    if (rail ? x === gx && yy[y] >= rail.low - 1e-5 && yy[y] <= rail.high + 1e-5 && axis === 0 : cell === end) {
      found = id;
      break;
    }
    const moves: [number, number, number][] = [];
    if (x + 1 < nx && !horizontal[cell]) moves.push([cell + 1, 0, xx[x + 1] - xx[x]]);
    if (x > 0 && !horizontal[cell - 1]) moves.push([cell - 1, 0, xx[x] - xx[x - 1]]);
    if (y + 1 < ny && !vertical[cell]) moves.push([cell + nx, 1, yy[y + 1] - yy[y]]);
    if (y > 0 && !vertical[cell - nx]) moves.push([cell - nx, 1, yy[y] - yy[y - 1]]);
    for (const [nextCell, nextAxis, distance] of moves) {
      const nextX = nextCell % nx;
      const nextY = (nextCell / nx) | 0;
      // Never leave the start, or arrive at the goal, heading left; never pass a rail goal.
      if ((id === begin && nextCell === cell - 1) || (nextCell === end && nextCell === cell - 1) || (rail && xx[nextX] > goal.x + 1e-5)) continue;
      const next = nextCell * 2 + nextAxis;
      const score = costs[id] + distance + (axis === nextAxis ? 0 : 24);
      if (score + 1e-7 >= costs[next]) continue;
      costs[next] = score;
      parents[next] = id;
      push(next, score + Math.abs(xx[nextX] - goal.x) + yWeight * Math.abs(yy[nextY] - goal.y));
    }
  }
  if (found < 0) return null;
  const result: Pt[] = [];
  for (let id = found; id >= 0; id = parents[id]) {
    const cell = id >> 1;
    result.push({ x: xx[cell % nx], y: yy[(cell / nx) | 0] });
  }
  return simplify(result.reverse());
}

/** The direct route from `s` (a source's right side) to `t` (just left of its target): straight, one two-corner
 * bend, or, when there is no room before the arrowhead, a loop over the top. */
function directPoints(s: Pt, t: Pt, o: RouterOptions): Pt[] {
  const { head, approach } = o;
  const gap = t.x - s.x;
  const dy = Math.abs(t.y - s.y);
  if (dy < 1e-5 && gap >= head + approach) return [s, t];
  const capacity = gap - head - approach - 10;
  if (capacity >= -1e-9) {
    const radius = Math.max(0, Math.min(o.corner, dy / 2, capacity / 2));
    const low = 10 + radius;
    const high = gap - head - approach - radius;
    const fraction = o.style === 'late' ? 1 : o.style === 'early' ? 0.2 : 0.5;
    const bend = high < low ? (low + high) / 2 : o.style === 'late' ? high : Math.max(low, Math.min(high, gap * fraction));
    const x = s.x + bend;
    return [s, { x, y: s.y }, { x, y: t.y }, t];
  }
  const r = Math.min(o.corner, 12);
  const x1 = s.x + 12;
  const x2 = t.x - head - approach - r;
  const y = Math.min(s.y, t.y) - 36;
  return [s, { x: x1, y: s.y }, { x: x1, y }, { x: x2, y }, { x: x2, y: t.y }, t];
}

/**
 * Routes every edge of `graph`. Throws if an edge has no clear route, or if a fan-in's stem still has no room
 * after widening the graph eight times.
 */
export function routeDependencies(graph: RouterGraph, options: Partial<RouterOptions> = {}): DepartureRoutes {
  const o: RouterOptions = { ...DEFAULT_ROUTER_OPTIONS, ...options };
  for (let attempt = 0; ; attempt++) {
    try {
      return routeAttempt(graph, o, attempt);
    } catch (error) {
      if (!(error instanceof NeedsRoom) || attempt >= 8) throw error;
    }
  }
}

/** A fan-in's stem or merge rail did not fit: retried with the graph widened by another 18%. */
class NeedsRoom extends Error {}

/** bw-trds.6: where an edge's own routing starts -- its source's side, or its exit off a departure rail -- and the
 * trunk-and-rail points before it. */
interface Start {
  point: Pt;
  prefix: Pt[];
  departure: Departure | null;
}

function routeAttempt(g: RouterGraph, o: RouterOptions, attempt: number): DepartureRoutes {
  const W = o.nodeWidth;
  const H = o.nodeHeight;
  const pad = o.clearance;
  const guard = pad + 3;
  const rectangle = (n: RouterNode, padding = 0): Rect => ({ id: n.id, left: n.x - W / 2 - padding, right: n.x + W / 2 + padding, top: n.y - H / 2 - padding, bottom: n.y + H / 2 + padding });
  const incoming: Record<string, number> = {};
  for (const [, target] of g.edges) incoming[target] = (incoming[target] ?? 0) + 1;
  // bw-trds.6: who departs through a trunk.
  const outgoing: Record<string, number> = {};
  for (const [source] of g.edges) outgoing[source] = (outgoing[source] ?? 0) + 1;
  const departs = (id: string) => o.departure > 0 && outgoing[id] >= o.departure;
  const stemMinimum = Math.max(32, o.head + o.approach + 12, guard + 4);
  let stretch = 1;
  for (const a of g.nodes)
    for (const b of g.nodes) {
      const dx = b.x - a.x;
      if (dx > 1e-6 && Math.abs(a.y - b.y) < H / 2 + guard) {
        const length = o.shared && incoming[b.id] > 1 ? stemMinimum + guard + 4 : o.head + o.approach + guard + 2;
        stretch = Math.max(stretch, (W + 1.5 + length) / dx);
      }
    }
  if (o.shared) {
    const lookup = new Map(g.nodes.map((n) => [n.id, n]));
    for (const [source, target] of g.edges) if (incoming[target] > 1) stretch = Math.max(stretch, (W + 1.5 + stemMinimum + guard + 12) / (lookup.get(target)!.x - lookup.get(source)!.x));
  }
  // bw-trds.6: room for a trunk, then the dependant's own route or merge rail, between a departing source and each
  // dependant.
  if (o.departure > 0) {
    const lookup = new Map(g.nodes.map((n) => [n.id, n]));
    for (const [source, target] of g.edges)
      if (departs(source)) {
        const end = o.shared && incoming[target] > 1 ? stemMinimum + o.laneSpacing + guard + 12 : o.head + o.approach + guard + 12;
        stretch = Math.max(stretch, (W + 1.5 + guard + 4 + end) / (lookup.get(target)!.x - lookup.get(source)!.x));
      }
  }
  stretch *= Math.pow(1.18, attempt);
  const nodes = g.nodes.map((n) => ({ id: n.id, x: n.x * stretch, y: n.y }));
  const index = new Map(nodes.map((n) => [n.id, n]));
  const node = (id: string) => {
    const n = index.get(id);
    if (!n) throw new Error(`Edge end ${id} is not a node`);
    return n;
  };
  // bw-trds.6: departure rails are reserved before any merge rail, so merge rails keep clear of them.
  const reserved: Rail[] = [];
  const departures = placeDepartures(g, nodes, o, departs, incoming, reserved);
  const bySource = new Map(departures.map((d) => [d.source, d]));
  const startOf = (i: number): Start => {
    const a = node(g.edges[i][0]);
    const s = { x: a.x + W / 2, y: a.y };
    const departure = bySource.get(a.id) ?? null;
    if (!departure) return { point: s, prefix: [], departure };
    const exit = { x: departure.x, y: departure.exits.get(i)! };
    return { point: exit, prefix: [s, { x: departure.x, y: s.y }], departure };
  };
  const routes: RoutedPath[] = [];
  let detours = 0;
  let tightened = 0;
  g.edges.forEach(([source, target], i) => {
    const a = node(source);
    const b = node(target);
    const ends = (n: RouterNode) => n.id === source || n.id === target;
    const obstacles = nodes.map((n) => rectangle(n, ends(n) ? 0 : pad + 0.8));
    const planning = nodes.map((n) => rectangle(n, ends(n) ? 0 : guard));
    // bw-trds.6: a departing edge is routed from its exit off the rail, after its trunk and rail run.
    const start = startOf(i);
    const s = start.point;
    const t = { x: b.x - W / 2 - 1.5, y: b.y };
    let points = directPoints(s, t, o);
    if (!points.slice(1).every((p, k) => segmentClear(points[k], p, planning))) {
      detours++;
      const middle = orthogonalSearch({ x: s.x + guard + 1, y: s.y }, { x: t.x - o.head - o.approach, y: t.y }, planning);
      if (!middle) throw new Error(`No clear route: ${source} → ${target}`);
      points = simplify([s, ...middle, t]);
      // Pull a detour's last vertical run back from the arrowhead, as far as half its neighbours allow.
      const k = points.length - 2;
      if (k >= 2 && Math.abs(points[k].x - points[k - 1].x) < 1e-6) {
        const shift = Math.min(o.corner, Math.abs(points[k].y - points[k - 1].y) / 2, Math.abs(points[k - 1].x - points[k - 2].x) / 2);
        const moved = (value: number) => points.map((p, j) => (j === k || j === k - 1 ? { x: p.x - value, y: p.y } : p));
        let lo = 0;
        let hi = shift;
        for (let j = 0; j < 16; j++) {
          const mid = (lo + hi) / 2;
          const test = moved(mid);
          if (test.slice(1).every((p, q) => segmentClear(test[q], p, planning))) lo = mid;
          else hi = mid;
        }
        points = moved(lo);
      }
    }
    if (start.prefix.length) points = simplify([...start.prefix, ...points]);
    const r = safeSmooth(points, o.corner, o.head, o.approach, obstacles, o.style);
    tightened += r.tightened;
    routes.push({ ...r, source, target, kind: 'branch', members: [i], bundled: false });
  });
  let bundled: Pick<DepRoutes, 'routes' | 'branches' | 'shared' | 'junctions' | 'rails' | 'bundleCount'> = { routes, branches: routes, shared: [], junctions: [], rails: [], bundleCount: 0 };
  if (o.shared) bundled = bundleIncoming(g, nodes, routes, o, reserved, startOf);
  const allPoints = bundled.routes.flatMap((r) => r.points);
  const bounds = {
    left: Math.min(...nodes.map((n) => n.x - W / 2), ...allPoints.map((p) => p.x)),
    right: Math.max(...nodes.map((n) => n.x + W / 2), ...allPoints.map((p) => p.x)),
    top: Math.min(...nodes.map((n) => n.y - H / 2), ...allPoints.map((p) => p.y)),
    bottom: Math.max(...nodes.map((n) => n.y + H / 2), ...allPoints.map((p) => p.y)),
  };
  const crossings = crossingGaps([...bundled.branches, ...bundled.shared], bundled.junctions, new Set(bySource.keys()));
  // bw-trds.6: a split dot where the trunk meets the rail, or, when every branch leaves to one side, at the nearest exit.
  const splits = departures.map((d) => {
    const ys = [...d.exits.values()];
    const above = ys.every((y) => y < d.y - 1e-6);
    const below = ys.every((y) => y > d.y + 1e-6);
    return { x: d.x, y: above ? Math.max(...ys) : below ? Math.min(...ys) : d.y };
  });
  return { nodes, ...bundled, bounds, stretch, detours, tightened, crossings, departures, splits };
}

/**
 * bw-trds.6: picks each departing source's rail x, right of its side (preferring a `trunk`-long trunk, never into the
 * guard of a bead in its row, leaving each dependant room for its own route or merge rail, never within
 * `laneSpacing` of a rail already reserved over overlapping heights), clips the rail to the boxes in its column, and
 * gives each of its edges an exit: its target's y, clamped to the rail.
 */
function placeDepartures(g: RouterGraph, nodes: RouterNode[], o: RouterOptions, departs: (id: string) => boolean, incoming: Record<string, number>, reserved: Rail[]): Departure[] {
  const W = o.nodeWidth;
  const H = o.nodeHeight;
  const guard = o.clearance + 3;
  const stemMinimum = Math.max(32, o.head + o.approach + 12, guard + 4);
  const rectangle = (n: RouterNode, padding = 0): Rect => ({ id: n.id, left: n.x - W / 2 - padding, right: n.x + W / 2 + padding, top: n.y - H / 2 - padding, bottom: n.y + H / 2 + padding });
  const index = new Map(nodes.map((n) => [n.id, n]));
  const node = (id: string) => index.get(id) as RouterNode;
  const groups = new Map<string, number[]>();
  g.edges.forEach(([source], i) => {
    if (!departs(source)) return;
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source)!.push(i);
  });
  const ordered = [...groups.entries()].sort((a, b) => node(a[0]).x - node(b[0]).x || node(a[0]).y - node(b[0]).y || byId(a[0], b[0]));
  const departures: Departure[] = [];
  for (const [source, edges] of ordered) {
    const src = node(source);
    const side = src.x + W / 2;
    const minimum = guard + 4;
    let maximum = Infinity;
    for (const i of edges) {
      const dest = node(g.edges[i][1]);
      const tip = dest.x - W / 2 - 1.5;
      const end = o.shared && incoming[dest.id] > 1 ? stemMinimum + o.laneSpacing : o.head + o.approach;
      maximum = Math.min(maximum, tip - end - guard - 12 - side);
    }
    for (const n of nodes) if (n.id !== source && n.x > src.x && Math.abs(n.y - src.y) < H / 2 + guard) maximum = Math.min(maximum, n.x - W / 2 - guard - 4 - side);
    if (maximum < minimum - 1e-5) throw new NeedsRoom('Departure trunk needs more horizontal room');
    const preferred = Math.max(minimum, Math.min(maximum, o.trunk));
    const distances: number[] = [];
    for (let delta = 0; delta <= maximum - minimum + 12; delta += 6)
      for (const value of delta ? [preferred - delta, preferred + delta] : [preferred])
        if (value >= minimum - 1e-6 && value <= maximum + 1e-6) distances.push(Math.max(minimum, Math.min(maximum, value)));
    distances.push(minimum, maximum);
    const railObstacles = nodes.map((n) => rectangle(n, n.id === source ? 0 : guard));
    const targets = edges.map((i) => node(g.edges[i][1]).y);
    let chosen: { x: number; top: number; bottom: number } | null = null;
    for (const distance of distances) {
      const x = side + distance;
      let low = Math.min(src.y, ...targets) - 8;
      let high = Math.max(src.y, ...targets) + 8;
      let blocked = false;
      for (const r of railObstacles)
        if (x > r.left - 0.5 && x - 4 < r.right + 0.5) {
          if (src.y > r.top - 1e-6 && src.y < r.bottom + 1e-6) {
            blocked = true;
            break;
          }
          if (r.bottom <= src.y) low = Math.max(low, r.bottom + 0.5);
          if (r.top >= src.y) high = Math.min(high, r.top - 0.5);
        }
      if (blocked || low > high) continue;
      if (reserved.some((r) => Math.abs(r.x - x) < o.laneSpacing - 1e-6 && low < r.bottom + 4 && high > r.top - 4)) continue;
      chosen = { x, top: low, bottom: high };
      break;
    }
    if (!chosen) throw new NeedsRoom('Departure rails need separate lanes');
    const exits = new Map(edges.map((i) => [i, Math.max(chosen!.top, Math.min(chosen!.bottom, node(g.edges[i][1]).y))]));
    // The rail as drawn: from the trunk to the farthest exit each way.
    const ys = [src.y, ...exits.values()];
    reserved.push({ x: chosen.x, top: Math.min(...ys), bottom: Math.max(...ys), target: `departure of ${source}` });
    departures.push({ source, x: chosen.x, y: src.y, top: Math.min(...ys), bottom: Math.max(...ys), exits });
  }
  return departures;
}

/**
 * Merges each fan-in into one shared stem: picks a merge-rail x left of the target (preferring room for a full
 * corner, never within `laneSpacing` of another destination's rail over overlapping heights), routes each
 * dependency to that rail, and draws the rail and the stem into the target once, with its single arrowhead.
 */
function bundleIncoming(g: RouterGraph, nodes: RouterNode[], routes: RoutedPath[], o: RouterOptions, reserved: Rail[], startOf: (i: number) => Start) {
  const W = o.nodeWidth;
  const H = o.nodeHeight;
  const pad = o.clearance;
  const guard = pad + 3;
  const rectangle = (n: RouterNode, padding = 0): Rect => ({ id: n.id, left: n.x - W / 2 - padding, right: n.x + W / 2 + padding, top: n.y - H / 2 - padding, bottom: n.y + H / 2 + padding });
  const index = new Map(nodes.map((n) => [n.id, n]));
  const node = (id: string) => index.get(id) as RouterNode;
  const groups = new Map<string, number[]>();
  // bw-trds.6: `reserved` comes in holding the departure rails; only merge rails are returned as `rails`.
  const departureRails = reserved.length;
  const branches = routes.slice();
  const logical = routes.slice();
  const shared: RoutedPath[] = [];
  const junctions: Junction[] = [];
  g.edges.forEach(([, target], i) => {
    if (!groups.has(target)) groups.set(target, []);
    groups.get(target)!.push(i);
  });
  const ordered = [...groups.entries()].filter(([, edges]) => edges.length > 1).sort((a, b) => node(a[0]).x - node(b[0]).x || node(a[0]).y - node(b[0]).y || byId(a[0], b[0]));
  for (const [target, edges] of ordered) {
    const dest = node(target);
    const tip = { x: dest.x - W / 2 - 1.5, y: dest.y };
    const minimum = Math.max(32, o.head + o.approach + 12, guard + 4);
    const wanted = Math.max(minimum, o.head + o.approach + o.corner + 8);
    let maximum = Infinity;
    // bw-trds.6: a departing edge's routing starts at its exit off the departure rail, not at its source's side.
    for (const i of edges) maximum = Math.min(maximum, tip.x - startOf(i).point.x - guard - 12);
    for (const n of nodes) if (n.id !== target && n.x < dest.x && Math.abs(n.y - dest.y) < H / 2 + guard) maximum = Math.min(maximum, tip.x - (n.x + W / 2) - guard - 4);
    if (maximum < minimum - 1e-5) throw new NeedsRoom('Shared stem needs more horizontal room');
    const preferred = Math.min(maximum, wanted);
    const distances: number[] = [];
    for (let delta = 0; delta <= maximum - minimum + 12; delta += 6)
      for (const value of delta ? [preferred - delta, preferred + delta] : [preferred])
        if (value >= minimum - 1e-6 && value <= maximum + 1e-6) distances.push(Math.max(minimum, Math.min(maximum, value)));
    distances.push(minimum, maximum);
    const railObstacles = nodes.map((n) => rectangle(n, n.id === target ? 0 : guard));
    const sources = edges.map((i) => startOf(i).point.y);
    let chosen: { x: number; sorted: { i: number; source: RouterNode }[]; top: number; bottom: number } | null = null;
    for (const distance of distances) {
      const x = tip.x - distance;
      let low = Math.min(dest.y, ...sources) - 8;
      let high = Math.max(dest.y, ...sources) + 8;
      let blocked = false;
      for (const r of railObstacles)
        if (x > r.left - 0.5 && x - 4 < r.right + 0.5) {
          if (dest.y > r.top - 1e-6 && dest.y < r.bottom + 1e-6) {
            blocked = true;
            break;
          }
          if (r.bottom <= dest.y) low = Math.max(low, r.bottom + 0.5);
          if (r.top >= dest.y) high = Math.min(high, r.top - 0.5);
        }
      if (blocked || low > high) continue;
      if (reserved.some((r) => Math.abs(r.x - x) < o.laneSpacing - 1e-6 && low < r.bottom + 4 && high > r.top - 4)) continue;
      const sorted = edges.map((i) => ({ i, source: node(g.edges[i][0]) })).sort((a, b) => a.source.y - b.source.y || byId(a.source.id, b.source.id));
      chosen = { x, sorted, top: low, bottom: high };
      break;
    }
    if (!chosen) throw new NeedsRoom('Shared merge rails need separate lanes');
    const rail = chosen;
    reserved.push({ x: rail.x, top: rail.top, bottom: rail.bottom, target });
    // Search to the clear rail, rather than to a fixed joining height: prefer reaching the shared rail early,
    // then following it to the target.
    const plans = rail.sorted
      .map((join) => {
        const source = join.source;
        // bw-trds.6: from the exit off the departure rail, if the source departs.
        const start = startOf(join.i);
        const s = start.point;
        const planning = nodes.map((n) => rectangle(n, n.id === source.id ? 0 : guard));
        const obstacles = nodes.map((n) => rectangle(n, n.id === source.id ? 0 : pad + 0.8));
        const direct = { x: rail.x, y: s.y };
        let points: Pt[];
        if (s.y >= rail.top && s.y <= rail.bottom && segmentClear(s, direct, planning)) points = [s, direct];
        else {
          const path = orthogonalSearch({ x: s.x + guard + 1, y: s.y }, { x: rail.x, y: dest.y }, planning, { low: rail.top, high: rail.bottom });
          if (!path) throw new Error(`No safe branch: ${source.id} -> ${target}`);
          path[path.length - 1].x = rail.x;
          points = simplify([s, ...path]);
        }
        // Slide a short clearance step farther toward the target when that gives its two corners room, without
        // adding travel or another bend.
        if (points.length >= 4) {
          const a = points[points.length - 3];
          const b = points[points.length - 2];
          const c = points[points.length - 1];
          const direction = Math.sign(dest.y - a.y);
          const run = Math.abs(b.y - a.y);
          const want = Math.min(2 * o.corner, Math.abs(dest.y - a.y) / 2);
          if (direction && Math.abs(a.x - b.x) < 1e-6 && Math.abs(b.y - c.y) < 1e-6 && direction * (b.y - a.y) > 0 && run < want) {
            const desired = Math.max(rail.top, Math.min(rail.bottom, a.y + direction * want));
            const delta = desired - b.y;
            if (direction * delta > 1e-6) {
              const moved = (f: number) => {
                const y = b.y + delta * f;
                return points.map((p, i) => (i >= points.length - 2 ? { x: p.x, y } : p));
              };
              const clear = (f: number) => {
                const ps = moved(f);
                return ps.slice(-2).every((p, i) => segmentClear(ps[ps.length - 3 + i], p, planning));
              };
              let fraction = 1;
              if (!clear(1)) {
                let lo = 0;
                let hi = 1;
                for (let i = 0; i < 20; i++) {
                  const mid = (lo + hi) / 2;
                  if (clear(mid)) lo = mid;
                  else hi = mid;
                }
                fraction = lo;
              }
              points = moved(fraction);
            }
          }
        }
        if (start.prefix.length) points = simplify([...start.prefix, ...points]);
        return { join, source, points, planning, obstacles };
      })
      .sort((a, b) => a.points[a.points.length - 1].y - b.points[b.points.length - 1].y || byId(a.source.id, b.source.id));
    const groupBranches: RoutedPath[] = [];
    for (const plan of plans) {
      const { join, source, planning, obstacles } = plan;
      const joinPoint = plan.points[plan.points.length - 1];
      const y = joinPoint.y;
      const direction = Math.abs(dest.y - y) < 1e-6 ? 0 : Math.sign(dest.y - y);
      const neighbours = plans.map((p) => p.points[p.points.length - 1].y).filter((next) => direction * (next - y) > 1e-6 && direction * (dest.y - next) >= 0);
      const nextY = direction > 0 ? Math.min(dest.y, ...neighbours) : direction < 0 ? Math.max(dest.y, ...neighbours) : y;
      const previous = plan.points[plan.points.length - 2];
      let radius = direction ? Math.max(0, Math.min(o.corner, Math.abs(nextY - y) / 2, Math.abs(joinPoint.x - previous.x) / 2)) : 0;
      while (radius > 0.001 && !segmentClear(joinPoint, { x: rail.x, y: y + direction * radius }, planning)) radius /= 2;
      const points = simplify([...plan.points, { x: rail.x, y: y + direction * radius }]);
      const branch: RoutedPath = { ...safeSmooth(points, o.corner, 0, 0, obstacles, o.style), source: source.id, target, kind: 'branch', members: [join.i], bundled: true };
      branches[join.i] = branch;
      groupBranches.push(branch);
    }
    const endpoints = groupBranches.map((b) => b.tip.y);
    const allAbove = endpoints.every((y) => y < dest.y - 1e-6);
    const allBelow = endpoints.every((y) => y > dest.y + 1e-6);
    const rootY = allAbove ? Math.max(...endpoints) : allBelow ? Math.min(...endpoints) : dest.y;
    const rootStart = { x: rail.x, y: rootY };
    const rootObstacles = nodes.map((n) => rectangle(n, n.id === target ? 0 : pad + 0.8));
    const stem: RoutedPath = { ...safeSmooth(simplify([rootStart, { x: rail.x, y: dest.y }, tip]), o.corner, o.head, o.approach, rootObstacles, o.style), target, kind: 'stem', members: edges, bundled: false };
    shared.push(stem);
    const ticks = [...new Set([...endpoints, rootY])].sort((a, b) => a - b);
    for (let i = 1; i < ticks.length; i++) {
      const mid = (ticks[i - 1] + ticks[i]) / 2;
      const members = groupBranches.filter((b) => mid > Math.min(b.tip.y, rootY) - 1e-6 && mid < Math.max(b.tip.y, rootY) + 1e-6).flatMap((b) => b.members);
      if (!members.length) continue;
      shared.push({ ...safeSmooth([{ x: rail.x, y: ticks[i - 1] }, { x: rail.x, y: ticks[i] }], 0, 0, 0, rootObstacles, o.style), target, kind: 'rail', members, bundled: false });
    }
    junctions.push({ x: rootStart.x, y: rootStart.y, members: edges, target });
    for (const branch of groupBranches) {
      const railPiece: Piece = { kind: 'L', a: branch.tip, b: rootStart };
      logical[branch.members[0]] = {
        ...stem,
        source: branch.source,
        kind: 'branch',
        members: branch.members,
        d: branch.d + ` M${branch.tip.x},${branch.tip.y}L${rootStart.x},${rootStart.y} ` + stem.d,
        points: [...branch.points, rootStart, ...stem.points],
        pieces: [...branch.pieces, railPiece, ...stem.pieces],
        bundled: true,
      };
    }
  }
  return { branches, routes: logical, shared, junctions, rails: reserved.slice(departureRails), bundleCount: ordered.length };
}

/**
 * Where drawn paths of different destinations cross, all in graph coordinates (curves included): the steeper of
 * the two gets the gap, unless the point is one of its protected places (its ends, its arrowhead's shaft, its
 * junction), in which case the other does, or neither.
 */
function crossingGaps(paths: readonly RoutedPath[], junctions: readonly Junction[], departing: ReadonlySet<string>): DepRoutes['crossings'] {
  const gaps: Pt[][] = paths.map(() => []);
  const crossings: DepRoutes['crossings']['crossings'] = [];
  const records = paths.map((path, index) => {
    const segments = path.pieces
      .flatMap(pieceSegments)
      .map(([a, b]) => ({ a, b, dx: b.x - a.x, dy: b.y - a.y, length: Math.hypot(b.x - a.x, b.y - a.y), left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }))
      .filter((s) => s.length > 1e-6);
    return { path, index, segments, left: Math.min(...segments.map((s) => s.left)), right: Math.max(...segments.map((s) => s.right)), top: Math.min(...segments.map((s) => s.top)), bottom: Math.max(...segments.map((s) => s.bottom)) };
  });
  const near = (a: Pt, b: Pt, r: number) => Math.hypot(a.x - b.x, a.y - b.y) < r;
  const protectedPoint = (record: (typeof records)[number], point: Pt) => {
    const p = record.path;
    if (near(p.points[0], point, 6) || near(p.tip, point, 6)) return true;
    if (p.head && Math.abs(point.y - p.tip.y) < 6 && point.x > p.tip.x - p.head - p.approach - 4) return true;
    return junctions.some((j) => j.target === p.target && near(j, point, 7));
  };
  for (let i = 0; i < records.length; i++)
    for (let j = i + 1; j < records.length; j++) {
      const a = records[i];
      const b = records[j];
      if (a.path.target === b.path.target || a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top) continue;
      // bw-trds.6: siblings of one departing source share its trunk and rail, as siblings of one target share its stem.
      if (a.path.source !== undefined && a.path.source === b.path.source && departing.has(a.path.source)) continue;
      for (const s of a.segments)
        for (const t of b.segments) {
          if (s.right < t.left || t.right < s.left || s.bottom < t.top || t.bottom < s.top) continue;
          const det = s.dx * t.dy - s.dy * t.dx;
          if (Math.abs(det) < 0.45 * s.length * t.length) continue;
          const dx = t.a.x - s.a.x;
          const dy = t.a.y - s.a.y;
          const along = (dx * t.dy - dy * t.dx) / det;
          const across = (dx * s.dy - dy * s.dx) / det;
          if (along < -1e-7 || along > 1 + 1e-7 || across < -1e-7 || across > 1 + 1e-7) continue;
          const point = { x: s.a.x + along * s.dx, y: s.a.y + along * s.dy };
          let under = Math.abs(s.dy) / s.length >= Math.abs(t.dy) / t.length ? a : b;
          let over = under === a ? b : a;
          if (protectedPoint(under, point)) {
            [under, over] = [over, under];
            if (protectedPoint(under, point)) continue;
          }
          if (gaps[under.index].some((p) => near(p, point, 3))) continue;
          gaps[under.index].push(point);
          crossings.push({ under: under.index, over: over.index, ...point });
        }
    }
  return { gaps, crossings };
}
