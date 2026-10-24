import { CARD_H, CARD_W, PlacedTile } from './dispatchGraphModel';
import { ApproachZone, MIN_SEPARATION, RUN_PAD, Route, Seg, approachZones, routeEdges } from './dispatchEdges';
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

/**
 * The route's closest approach to any card other than its own two endpoints (`ownIds`); `Infinity` with no other
 * cards. `zones` (bw-gkqm.8): the edge's {@link approachZones}; samples inside one count toward
 * {@link zoneClearance} instead, where the rule is half the gutter's width, not {@link EDGE_MARGIN}.
 */
export function minClearance(route: Route, cards: ReadonlyMap<string, PlacedTile>, ownIds: ReadonlySet<string>, step = 1, zones: readonly ApproachZone[] = []): number {
  return closest(samplePolyline(route, step).filter((p) => !inZone(p, zones)), cards, ownIds);
}

/** The route's closest approach to any card other than its own two, over its samples inside its `zones` only (bw-gkqm.8); `Infinity` when none lie in one. */
export function zoneClearance(route: Route, cards: ReadonlyMap<string, PlacedTile>, ownIds: ReadonlySet<string>, zones: readonly ApproachZone[], step = 1): number {
  return closest(samplePolyline(route, step).filter((p) => inZone(p, zones)), cards, ownIds);
}

const inZone = (p: Pt, zones: readonly ApproachZone[]): boolean => zones.some((z) => p.x >= z.lo && p.x <= z.hi);

function closest(pts: readonly Pt[], cards: ReadonlyMap<string, PlacedTile>, ownIds: ReadonlySet<string>): number {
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

/**
 * How many ways `route` runs along a border of its own two cards (bw-gkqm.8; bw-gkqm.9's review read such a run as
 * part of the card's outline, not a line between two cards): its first segment must be a flat run out of the
 * blocker's right edge heading right, at least {@link RUN_PAD} long, its last one a flat run heading right into the
 * dependent's left edge, as long; and every flat run lying on a border of either card, overlapping it, counts once.
 */
export function ownBorderRuns(route: Route, from: PlacedTile, to: PlacedTile): number {
  let n = 0;
  const first = route.segments[0];
  const last = route.segments[route.segments.length - 1];
  const stub = (s: Seg, at: Pt, out: boolean): boolean =>
    s.flat && s.p0.y === s.p3.y && s.p3.x - s.p0.x >= RUN_PAD - EPS && (out ? s.p0 : s.p3).x === at.x && (out ? s.p0 : s.p3).y === at.y;
  if (!stub(first, { x: from.x + CARD_W, y: from.y + CARD_H / 2 }, true)) {
    n++;
  }
  if (!stub(last, { x: to.x, y: to.y + CARD_H / 2 }, false)) {
    n++;
  }
  for (const r of axisRuns(route)) {
    for (const c of [from, to]) {
      const [lines, lo, hi] = r.axis === 'h' ? [[c.y, c.y + CARD_H], c.x, c.x + CARD_W] : [[c.x, c.x + CARD_W], c.y, c.y + CARD_H];
      if (lines.includes(r.coord) && Math.min(r.hi, hi) - Math.max(r.lo, lo) > EPS) {
        n++;
      }
    }
  }
  return n;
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

/**
 * Whether `a` and `b`, as drawn, cross anywhere (sampled polyline against sampled polyline). A horizontal run
 * crossing a vertical one strictly inside both is checked exactly first (bw-gkqm.9): on integer coordinates the
 * crossing point is usually a sample vertex of both polylines, which the strict proper-intersection test reads as
 * a touch, so such crossings -- the very ones that get an arc jump -- went uncounted.
 */
export function routesCross(a: Route, b: Route, step = 1): boolean {
  const ra = axisRuns(a);
  const rb = axisRuns(b);
  const hv = (h: Run, v: Run): boolean => h.axis === 'h' && v.axis === 'v' && v.coord > h.lo && v.coord < h.hi && h.coord > v.lo && h.coord < v.hi;
  if (ra.some((x) => rb.some((y) => hv(x, y) || hv(y, x)))) {
    return true;
  }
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

/** One straight horizontal or vertical run of a route: its line, its extent along it, and which way the edge travels it. */
interface Run {
  axis: 'h' | 'v';
  coord: number;
  lo: number;
  hi: number;
  dir: 1 | -1;
}

/** The axis-aligned flat runs of a route — the only pieces that can lie on, or right beside, another edge's line. */
function axisRuns(route: Route): Run[] {
  const out: Run[] = [];
  for (const s of route.segments) {
    if (!s.flat) {
      continue;
    }
    if (s.p0.y === s.p3.y && s.p0.x !== s.p3.x) {
      out.push({ axis: 'h', coord: s.p0.y, lo: Math.min(s.p0.x, s.p3.x), hi: Math.max(s.p0.x, s.p3.x), dir: s.p3.x > s.p0.x ? 1 : -1 });
    } else if (s.p0.x === s.p3.x && s.p0.y !== s.p3.y) {
      out.push({ axis: 'v', coord: s.p0.x, lo: Math.min(s.p0.y, s.p3.y), hi: Math.max(s.p0.y, s.p3.y), dir: s.p3.y > s.p0.y ? 1 : -1 });
    }
  }
  return out;
}

export interface RoutedEdge {
  from: string;
  to: string;
  route: Route;
}

/** Why two drawn edges could be misread (bw-gkqm.9). */
export type Ambiguity = 'overlap' | 'near-parallel';

/**
 * Whether `a` and `b`, as drawn, could be misread, and how (bw-gkqm.9; replaces bw-gkqm.2's "shared segments",
 * which counted a bundle's shared trunk as a defect):
 * - `overlap`: they run along the same line for some stretch without being bundle-mates going the same way
 *   (mates share a source or a target). Unrelated edges on one line, or mates heading opposite ways, can't be
 *   told apart; mates riding one trunk can, because each one's split off it is visible.
 * - `near-parallel`: two parallel runs whose extents overlap sit closer than {@link MIN_SEPARATION} but not on
 *   the same line -- a split or merge that doesn't read as one, or two lanes that read as a smear.
 */
export function pairAmbiguity(a: RoutedEdge, b: RoutedEdge): Ambiguity | undefined {
  const mates = a.from === b.from || a.to === b.to;
  let near = false;
  for (const ra of axisRuns(a.route)) {
    for (const rb of axisRuns(b.route)) {
      if (ra.axis !== rb.axis || Math.min(ra.hi, rb.hi) - Math.max(ra.lo, rb.lo) <= 0) {
        continue;
      }
      const gap = Math.abs(ra.coord - rb.coord);
      if (gap === 0 && (!mates || ra.dir !== rb.dir)) {
        return 'overlap';
      }
      if (gap > 0 && gap < MIN_SEPARATION) {
        near = true;
      }
    }
  }
  return near ? 'near-parallel' : undefined;
}

/** A place where drawn edges cross, and whether it is a right angle between two straight runs: the kind a reader can mistake for a T-junction unless an arc jump marks it. */
export interface CrossingPlace {
  x: number;
  y: number;
  square: boolean;
}

/** Crossings closer than this are one place on screen (bw-gkqm.9): a bundle's mates cross a line at the same point. */
const PLACE_R = 3;

/** Every point where `a` and `b` cross: exact for a straight horizontal run over a straight vertical one, else where their sampled polylines properly intersect. */
function pairCrossings(a: Route, b: Route, step = 1): CrossingPlace[] {
  const out: CrossingPlace[] = [];
  const ra = axisRuns(a);
  const rb = axisRuns(b);
  for (const x of ra) {
    for (const y of rb) {
      const [h, v] = x.axis === 'h' && y.axis === 'v' ? [x, y] : x.axis === 'v' && y.axis === 'h' ? [y, x] : [undefined, undefined];
      if (h && v && v.coord > h.lo && v.coord < h.hi && h.coord > v.lo && h.coord < v.hi) {
        out.push({ x: v.coord, y: h.coord, square: true });
      }
    }
  }
  const pa = samplePolyline(a, step);
  const pb = samplePolyline(b, step);
  for (let i = 1; i < pa.length; i++) {
    for (let j = 1; j < pb.length; j++) {
      const s1 = { a: pa[i - 1], b: pa[i] };
      const s2 = { a: pb[j - 1], b: pb[j] };
      if (segsCross(s1, s2)) {
        const d1 = cross(s2.a, s2.b, s1.a);
        const d2 = cross(s2.a, s2.b, s1.b);
        const t = d1 / (d1 - d2);
        out.push({ x: s1.a.x + (s1.b.x - s1.a.x) * t, y: s1.a.y + (s1.b.y - s1.a.y) * t, square: false });
      }
    }
  }
  return out;
}

/**
 * Every place the drawn edges cross (bw-gkqm.9; replaces bw-gkqm.2's count of crossing *pairs*): crossings within
 * {@link PLACE_R} of each other are one place, so a bundle of mates crossing a line, or another bundle, counts once
 * -- once per place a reader's eye has to pick a way, not once per pair of edges passing through it, which would
 * score every trunk as a defect and push the router back toward stacks of parallel lines. A place is `square` if any
 * crossing in it is.
 */
export function crossingPlaces(edges: readonly RoutedEdge[]): CrossingPlace[] {
  const places: CrossingPlace[] = [];
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      for (const p of pairCrossings(edges[i].route, edges[j].route)) {
        const same = places.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < PLACE_R);
        if (same) {
          same.square = same.square || p.square;
        } else {
          places.push({ ...p });
        }
      }
    }
  }
  return places;
}

/** How many places the drawn edges cross: see {@link crossingPlaces}. */
export function countCrossings(edges: readonly RoutedEdge[]): number {
  return crossingPlaces(edges).length;
}

/**
 * Right-angle crossings no arc jump marks (bw-gkqm.9): at such a place a reader cannot tell a crossing from a
 * T-junction. A curve crossing at an angle draws an X, which can't be mistaken for one, so only `square` places count.
 */
export function countUnjumped(edges: readonly RoutedEdge[]): number {
  const jumps = computeJumps(new Map(edges.map((e) => [`${e.from}>${e.to}`, e.route])));
  const marked = (p: CrossingPlace): boolean =>
    jumps.some((j) => (j.axis === 'h' ? Math.abs(j.line - p.y) < EPS && p.x > j.lo && p.x < j.hi : Math.abs(j.line - p.x) < EPS && p.y > j.lo && p.y < j.hi));
  return crossingPlaces(edges).filter((p) => p.square && !marked(p)).length;
}

const EPS = 1e-6;

/** Every pair of distinct edges a reader could misread, per {@link pairAmbiguity}. */
export function countAmbiguous(edges: readonly RoutedEdge[]): number {
  let n = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (pairAmbiguity(edges[i], edges[j]) !== undefined) {
        n++;
      }
    }
  }
  return n;
}

/**
 * The fixture's tightest clearance: the minimum over every edge of its {@link minClearance} to cards other than its
 * own two ends, outside that edge's {@link approachZones} (bw-gkqm.8) -- or, with `zone`, of its
 * {@link zoneClearance} inside them.
 */
export function fixtureMinClearance(edges: readonly RoutedEdge[], cards: ReadonlyMap<string, PlacedTile>, zone = false): number {
  let min = Infinity;
  for (const e of edges) {
    const own = new Set([e.from, e.to]);
    const from = cards.get(e.from);
    const to = cards.get(e.to);
    const zones = from && to ? approachZones(from, to) : [];
    const d = zone ? zoneClearance(e.route, cards, own, zones) : minClearance(e.route, cards, own, 1, zones);
    if (d < min) {
      min = d;
    }
  }
  return min;
}

/** How many ways the fixture's edges run along their own cards' borders (bw-gkqm.8): the sum of {@link ownBorderRuns}. */
export function fixtureOwnBorder(edges: readonly RoutedEdge[], cards: ReadonlyMap<string, PlacedTile>): number {
  return edges.reduce((sum, e) => sum + ownBorderRuns(e.route, cards.get(e.from)!, cards.get(e.to)!), 0);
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
  /** Places the drawn edges cross (bw-gkqm.9): see {@link crossingPlaces}. */
  crossings: number;
  /** Right-angle crossings without an arc jump (bw-gkqm.9): see {@link countUnjumped}. */
  unjumped: number;
  /** Pairs of edges a reader could misread (bw-gkqm.9): see {@link pairAmbiguity}. */
  ambiguity: number;
  /** The tightest clearance to a card other than an edge's own two, outside its approach zones (bw-gkqm.8); -1 with no other cards. */
  minClearance: number;
  /** The tightest clearance inside an edge's approach zones (bw-gkqm.8): the rule there is half the gutter's width; -1 when no edge enters one. */
  zoneClearance: number;
  /** Ways edges run along their own cards' borders (bw-gkqm.8): see {@link ownBorderRuns}. */
  ownBorder: number;
  bends: number;
  length: number;
  jumps: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The quality score of one fixture (bw-gkqm.2): every edge is routed with {@link routeEdges}, then scored for
 * crossing places and unmarked right-angle crossings (bw-gkqm.9), ambiguous pairs (bw-gkqm.9), the tightest
 * clearance to any other card, total bends, total length and jumps. An edge
 * whose endpoint is missing from `cards` is skipped (same as the view, which only draws edges it can place).
 */
export function scoreFixture(name: string, cards: ReadonlyMap<string, PlacedTile>, edgeList: readonly { from: string; to: string }[]): FixtureScore {
  const routes = routeEdges(edgeList, cards);
  const routed: RoutedEdge[] = edgeList
    .filter((e) => cards.has(e.from) && cards.has(e.to))
    .map((e) => ({ from: e.from, to: e.to, route: routes.get(`${e.from}>${e.to}`)! }));
  const clearance = fixtureMinClearance(routed, cards);
  const inZone = fixtureMinClearance(routed, cards, true);
  const jumps = fixtureJumps(routed);
  return {
    fixture: name,
    edges: routed.length,
    crossings: countCrossings(routed),
    unjumped: countUnjumped(routed),
    ambiguity: countAmbiguous(routed),
    minClearance: Number.isFinite(clearance) ? round2(clearance) : -1,
    zoneClearance: Number.isFinite(inZone) ? round2(inZone) : -1,
    ownBorder: fixtureOwnBorder(routed, cards),
    bends: fixtureBends(routed),
    length: round2(fixtureLength(routed)),
    jumps,
  };
}
