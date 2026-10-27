/**
 * The rule checks for {@link routeDependencies}'s output (bw-trds.1): what makes a routed Dependencies view
 * traceable, measured on the geometry itself rather than trusted from the router's own bookkeeping. Pure, so the
 * unit suite, the dep-route gallery (bw-trds.2) and the spikes can all run the same checks on any fixture.
 *
 * - `represented`: every dependency has a logical route from its source's right side to its target's arrow tip,
 *   and its drawn line either carries the arrowhead itself or reaches the merge rail its target's stem starts on.
 * - `arrowhead`: each destination is drawn with exactly one arrowhead, however many dependencies it has.
 * - `approach`: every arrowhead sits on a straight horizontal shaft at least `approach` long.
 * - `rail-spacing`: merge rails of different destinations whose heights overlap are at least `laneSpacing` apart.
 * - `clearance`: every drawn line, curves sampled, stays at least `clearance` from every box that is not one of
 *   its own ends.
 */
import { DEFAULT_ROUTER_OPTIONS, DepRoutes, Pt, RoutedPath, RouterGraph, RouterNode, RouterOptions, pieceSegments } from './depRouter';

export type RouteRule = 'represented' | 'arrowhead' | 'approach' | 'rail-spacing' | 'clearance';

export const ROUTE_RULES: readonly RouteRule[] = ['represented', 'arrowhead', 'approach', 'rail-spacing', 'clearance'];

export interface RouteViolation {
  rule: RouteRule;
  message: string;
}

export interface RouteCheck {
  violations: RouteViolation[];
  counts: Record<RouteRule, number>;
  /** The least distance any drawn line keeps from a box that is not one of its ends. */
  minClearance: number;
  /** The shortest straight shaft before any arrowhead. */
  minShaft: number;
  /** The least distance between rails of different destinations whose heights overlap (Infinity if none do). */
  minRailGap: number;
}

const EPS = 1e-6;
const near = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function pointBoxDistance(p: Pt, b: Box): number {
  const dx = Math.max(b.left - p.x, 0, p.x - b.right);
  const dy = Math.max(b.top - p.y, 0, p.y - b.bottom);
  return Math.hypot(dx, dy);
}

function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Whether segment a-b enters the box (Liang-Barsky clipping). */
function segmentHitsBox(a: Pt, b: Pt, box: Box): boolean {
  let lo = 0;
  let hi = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - box.left],
    [dx, box.right - a.x],
    [-dy, a.y - box.top],
    [dy, box.bottom - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) lo = Math.max(lo, r);
      else hi = Math.min(hi, r);
      if (lo > hi) return false;
    }
  }
  return true;
}

/** The least distance between segment a-b and a box: 0 if it enters it. */
export function segmentBoxDistance(a: Pt, b: Pt, box: Box): number {
  if (segmentHitsBox(a, b, box)) return 0;
  const corners = [
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
    { x: box.left, y: box.bottom },
    { x: box.right, y: box.bottom },
  ];
  return Math.min(pointBoxDistance(a, box), pointBoxDistance(b, box), ...corners.map((c) => pointSegmentDistance(c, a, b)));
}

/** Every path drawn once: each edge's own branch (unbundled, or up to its rail), then the stems and rail pieces. */
export function drawnPaths(routes: DepRoutes): RoutedPath[] {
  return [...routes.branches, ...routes.shared];
}

/** Checks a routed graph against every rule in {@link ROUTE_RULES}. `options` must be the ones it was routed with. */
export function checkRoutes(graph: RouterGraph, routes: DepRoutes, options: Partial<RouterOptions> = {}): RouteCheck {
  const o: RouterOptions = { ...DEFAULT_ROUTER_OPTIONS, ...options };
  const W = o.nodeWidth;
  const H = o.nodeHeight;
  const violations: RouteViolation[] = [];
  const fail = (rule: RouteRule, message: string) => violations.push({ rule, message });
  const index = new Map<string, RouterNode>(routes.nodes.map((n) => [n.id, n]));
  const box = (n: RouterNode): Box => ({ left: n.x - W / 2, right: n.x + W / 2, top: n.y - H / 2, bottom: n.y + H / 2 });
  const drawn = drawnPaths(routes);
  const stems = new Map(routes.shared.filter((p) => p.kind === 'stem').map((p) => [p.target, p]));

  // represented
  if (routes.nodes.length !== graph.nodes.length) fail('represented', `${graph.nodes.length} nodes in, ${routes.nodes.length} out`);
  graph.edges.forEach(([source, target], i) => {
    const name = `${source} -> ${target}`;
    const a = index.get(source);
    const b = index.get(target);
    const route = routes.routes[i];
    const branch = routes.branches[i];
    if (!a || !b) return fail('represented', `${name}: an end is not a node`);
    if (!route || route.source !== source || route.target !== target) return fail('represented', `${name}: no logical route`);
    if (!near(route.points[0], { x: a.x + W / 2, y: a.y })) fail('represented', `${name}: does not start at its source's right side`);
    if (!near(route.tip, { x: b.x - W / 2 - 1.5, y: b.y })) fail('represented', `${name}: does not end at its target's arrow tip`);
    if (!branch || branch.source !== source || branch.target !== target || !branch.members.includes(i)) return fail('represented', `${name}: no drawn line`);
    if (!near(branch.points[0], route.points[0])) fail('represented', `${name}: its drawn line does not start at its source`);
    if (branch.bundled) {
      const stem = stems.get(target);
      if (!stem || !stem.members.includes(i)) fail('represented', `${name}: bundled, but its target's stem does not carry it`);
      else if (Math.abs(branch.tip.x - stem.points[0].x) > EPS) fail('represented', `${name}: its drawn line stops off its target's merge rail`);
    } else if (!near(branch.tip, route.tip)) fail('represented', `${name}: its drawn line stops short of its target`);
  });

  // arrowhead
  const heads = new Map<string, number>();
  for (const p of drawn) if (p.head > 0) heads.set(p.target, (heads.get(p.target) ?? 0) + 1);
  for (const target of new Set(graph.edges.map(([, t]) => t))) {
    const count = heads.get(target) ?? 0;
    if (count !== 1) fail('arrowhead', `${target}: ${count} arrowheads`);
  }

  // approach
  let minShaft = Infinity;
  for (const p of drawn) {
    if (p.head <= 0) continue;
    const final = p.pieces[p.pieces.length - 1];
    const shaft = p.tip.x - p.last.x - p.head;
    minShaft = Math.min(minShaft, shaft);
    if (final.kind !== 'L' || Math.abs(p.last.y - p.tip.y) > EPS || p.tip.x <= p.last.x) fail('approach', `${p.source ?? 'stem'} -> ${p.target}: the arrowhead is not on a horizontal run`);
    else if (shaft < o.approach - EPS) fail('approach', `${p.source ?? 'stem'} -> ${p.target}: shaft ${shaft.toFixed(2)} < ${o.approach}`);
  }

  // rail-spacing: each fan-in's drawn rail, measured from its stem's start and every point of its paths on that x
  const rails = [...stems.values()].map((stem) => {
    const x = stem.points[0].x;
    const ys = drawn
      .filter((p) => p.target === stem.target && (p.kind !== 'branch' || p.bundled))
      .flatMap((p) => p.pieces.flatMap(pieceSegments).flat())
      .filter((q) => Math.abs(q.x - x) < EPS)
      .map((q) => q.y);
    return { target: stem.target, x, top: Math.min(...ys), bottom: Math.max(...ys) };
  });
  let minRailGap = Infinity;
  for (let i = 0; i < rails.length; i++)
    for (let j = i + 1; j < rails.length; j++) {
      const a = rails[i];
      const b = rails[j];
      if (a.top > b.bottom || b.top > a.bottom) continue;
      const gap = Math.abs(a.x - b.x);
      minRailGap = Math.min(minRailGap, gap);
      if (gap < o.laneSpacing - EPS) fail('rail-spacing', `${a.target} and ${b.target}: rails ${gap.toFixed(2)} apart over overlapping heights`);
    }

  // clearance
  let minClearance = Infinity;
  for (const p of drawn) {
    const others = routes.nodes.filter((n) => n.id !== p.source && n.id !== p.target).map((n) => ({ id: n.id, box: box(n) }));
    let worst: { id: string; distance: number } | null = null;
    for (const [a, b] of p.pieces.flatMap(pieceSegments))
      for (const other of others) {
        const distance = segmentBoxDistance(a, b, other.box);
        minClearance = Math.min(minClearance, distance);
        if (distance < o.clearance - EPS && (!worst || distance < worst.distance)) worst = { id: other.id, distance };
      }
    if (worst) fail('clearance', `${p.source ?? p.kind} -> ${p.target}: ${worst.distance.toFixed(2)} from ${worst.id}`);
  }

  const counts = Object.fromEntries(ROUTE_RULES.map((rule) => [rule, violations.filter((v) => v.rule === rule).length])) as Record<RouteRule, number>;
  return { violations, counts, minClearance, minShaft, minRailGap };
}
