import { CARD_H, CARD_W, PlacedTile } from './dispatchGraphModel';
import { Route, Seg, routeEdges } from './dispatchEdges';
import { computeJumps } from './edgeJumps';

export interface Pt {
  x: number;
  y: number;
}

function bezierPoint(s: Seg, t: number): Pt {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(s.p0.x, s.p1.x, s.p2.x, s.p3.x), y: f(s.p0.y, s.p1.y, s.p2.y, s.p3.y) };
}

/**
 * Points along one segment, at most `step` px apart (the control polygon's length bounds the arc length).
 * A flat run is still subdivided, not just its two ends: a long run can pass closest to an off-path card
 * at an interior point, which only {@link minClearance} would otherwise miss.
 */
function sampleSeg(s: Seg, step: number): Pt[] {
  if (s.flat) {
    const len = Math.hypot(s.p3.x - s.p0.x, s.p3.y - s.p0.y);
    const n = Math.max(1, Math.ceil(len / step));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: s.p0.x + ((s.p3.x - s.p0.x) * i) / n, y: s.p0.y + ((s.p3.y - s.p0.y) * i) / n }));
  }
  const len = Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) + Math.hypot(s.p3.x - s.p2.x, s.p3.y - s.p2.y);
  const n = Math.max(2, Math.ceil(len / step));
  return Array.from({ length: n + 1 }, (_, i) => bezierPoint(s, i / n));
}

/** `route` as one polyline: every segment's samples, joined end to end (each segment's first point is the previous one's last). */
export function samplePolyline(route: Route, step = 1): Pt[] {
  const out: Pt[] = [];
  route.segments.forEach((s, i) => {
    const pts = sampleSeg(s, step);
    out.push(...(i === 0 ? pts : pts.slice(1)));
  });
  return out;
}

/** The route's drawn length: the sampled polyline's total length. */
export function routeLength(route: Route, step = 1): number {
  const pts = samplePolyline(route, step);
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

/** How many curved (non-flat) pieces the route draws: every extra one is a visual bend a reader has to follow. */
export function routeBends(route: Route): number {
  return route.segments.filter((s) => !s.flat).length;
}

/** Perpendicular distance from `p` to an axis-aligned `w`x`h` rect at `rect`; 0 when `p` is inside it. */
function distToRect(p: Pt, rect: { x: number; y: number }, w: number, h: number): number {
  const dx = Math.max(rect.x - p.x, 0, p.x - (rect.x + w));
  const dy = Math.max(rect.y - p.y, 0, p.y - (rect.y + h));
  return Math.hypot(dx, dy);
}

/** The route's closest approach to any card other than its own two endpoints (`ownIds`); `Infinity` with no other cards. */
export function minClearance(route: Route, cards: ReadonlyMap<string, PlacedTile>, ownIds: ReadonlySet<string>, step = 1): number {
  const pts = samplePolyline(route, step);
  let min = Infinity;
  for (const [id, c] of cards) {
    if (ownIds.has(id)) {
      continue;
    }
    for (const p of pts) {
      const d = distToRect(p, c, CARD_W, CARD_H);
      if (d < min) {
        min = d;
      }
    }
  }
  return min;
}

type Seg2 = { a: Pt; b: Pt };

/** Signed area of `p,q,r` (positive when `r` is left of `p->q`); 0 exactly when the three points are collinear. */
function cross(p: Pt, q: Pt, r: Pt): number {
  return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
}

/** Whether two straight segments properly cross (interior intersection) rather than merely touch or run collinear. Two edges that share a card touch exactly at that shared point, which this never flags: at that point one segment's endpoint IS the other's, so one of the two signed-area pairs is exactly 0 and the strict `<0`/`>0` test on both sides fails. */
function segsCross(s1: Seg2, s2: Seg2): boolean {
  const d1 = cross(s1.a, s1.b, s2.a);
  const d2 = cross(s1.a, s1.b, s2.b);
  const d3 = cross(s2.a, s2.b, s1.a);
  const d4 = cross(s2.a, s2.b, s1.b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Whether `a` and `b`, as drawn, cross anywhere (sampled polyline against sampled polyline). */
export function routesCross(a: Route, b: Route, step = 1): boolean {
  const pa = samplePolyline(a, step);
  const pb = samplePolyline(b, step);
  for (let i = 1; i < pa.length; i++) {
    for (let j = 1; j < pb.length; j++) {
      if (segsCross({ a: pa[i - 1], b: pa[i] }, { a: pb[j - 1], b: pb[j] })) {
        return true;
      }
    }
  }
  return false;
}

/** The flat (straight) runs of a route — the only pieces that can run collinear with another edge's. */
function flatRuns(route: Route): Seg[] {
  return route.segments.filter((s) => s.flat);
}

/** Whether two flat segments lie on the same horizontal or vertical line with an overlapping extent (not just a shared point). */
function flatOverlap(s1: Seg, s2: Seg): boolean {
  if (s1.p0.y === s1.p3.y && s2.p0.y === s2.p3.y && s1.p0.y === s2.p0.y) {
    const lo1 = Math.min(s1.p0.x, s1.p3.x);
    const hi1 = Math.max(s1.p0.x, s1.p3.x);
    const lo2 = Math.min(s2.p0.x, s2.p3.x);
    const hi2 = Math.max(s2.p0.x, s2.p3.x);
    return Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0;
  }
  if (s1.p0.x === s1.p3.x && s2.p0.x === s2.p3.x && s1.p0.x === s2.p0.x) {
    const lo1 = Math.min(s1.p0.y, s1.p3.y);
    const hi1 = Math.max(s1.p0.y, s1.p3.y);
    const lo2 = Math.min(s2.p0.y, s2.p3.y);
    const hi2 = Math.max(s2.p0.y, s2.p3.y);
    return Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0;
  }
  return false;
}

/** Whether `a` and `b` run along the same line for some stretch — two edges a reader could mistake for one. */
export function routesShareSegment(a: Route, b: Route): boolean {
  return flatRuns(a).some((s1) => flatRuns(b).some((s2) => flatOverlap(s1, s2)));
}

export interface RoutedEdge {
  from: string;
  to: string;
  route: Route;
}

/** Every pair of distinct edges that cross. */
export function countCrossings(edges: readonly RoutedEdge[]): number {
  let n = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (routesCross(edges[i].route, edges[j].route)) {
        n++;
      }
    }
  }
  return n;
}

/** Every pair of distinct edges that share a run. */
export function countSharedSegments(edges: readonly RoutedEdge[]): number {
  let n = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (routesShareSegment(edges[i].route, edges[j].route)) {
        n++;
      }
    }
  }
  return n;
}

/** The fixture's tightest clearance: the minimum over every edge of its {@link minClearance} to cards other than its own two ends. */
export function fixtureMinClearance(edges: readonly RoutedEdge[], cards: ReadonlyMap<string, PlacedTile>): number {
  let min = Infinity;
  for (const e of edges) {
    const d = minClearance(e.route, cards, new Set([e.from, e.to]));
    if (d < min) {
      min = d;
    }
  }
  return min;
}

export function fixtureLength(edges: readonly RoutedEdge[]): number {
  return edges.reduce((sum, e) => sum + routeLength(e.route), 0);
}

export function fixtureBends(edges: readonly RoutedEdge[]): number {
  return edges.reduce((sum, e) => sum + routeBends(e.route), 0);
}

/** How many arc jumps the fixture's edges draw (bw-gkqm.3): every crossing that got a jump, after the near-corner ones are suppressed and close-together ones are merged. */
export function fixtureJumps(edges: readonly RoutedEdge[]): number {
  const routes = new Map(edges.map((e) => [`${e.from}>${e.to}`, e.route]));
  return computeJumps(routes).length;
}

export interface FixtureScore {
  fixture: string;
  edges: number;
  crossings: number;
  sharedSegments: number;
  minClearance: number;
  bends: number;
  length: number;
  jumps: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The quality score of one fixture (bw-gkqm.2): every edge is routed with {@link routeEdge}, then scored for
 * crossings, shared segments, the tightest clearance to any other card, total bends and total length. An edge
 * whose endpoint is missing from `cards` is skipped (same as the view, which only draws edges it can place).
 */
export function scoreFixture(name: string, cards: ReadonlyMap<string, PlacedTile>, edgeList: readonly { from: string; to: string }[]): FixtureScore {
  const routes = routeEdges(edgeList, cards);
  const routed: RoutedEdge[] = edgeList
    .filter((e) => cards.has(e.from) && cards.has(e.to))
    .map((e) => ({ from: e.from, to: e.to, route: routes.get(`${e.from}>${e.to}`)! }));
  const clearance = fixtureMinClearance(routed, cards);
  const jumps = fixtureJumps(routed);
  return {
    fixture: name,
    edges: routed.length,
    crossings: countCrossings(routed),
    sharedSegments: countSharedSegments(routed),
    minClearance: Number.isFinite(clearance) ? round2(clearance) : -1,
    bends: fixtureBends(routed),
    length: round2(fixtureLength(routed)),
    jumps,
  };
}
