import { CARD_H, CARD_W, LANE_COLUMN_X, PlacedTile } from './dispatchGraphModel';

/** rev-4 §2 Edges: an edge keeps this far from every card it passes (the card's own two ends excepted). */
export const EDGE_MARGIN = 12;
/** How far a flat run extends past a column's card edges, so the cubics joining it sit in the gutters. */
const RUN_PAD = 6;
/** Float slack: a point on the margin boundary (a flat run at card top-margin) is outside it. */
const EPS = 1e-6;
/**
 * Extra candidate rows/columns offered beyond a card's exact margin boundary (bw-gkqm.3): a joint
 * lane assignment needs somewhere else to put a second edge through the same corridor once the
 * nearest line is already taken, not just the single nearest clear line every edge would otherwise
 * converge on.
 */
const LANE_STEPS = [0, 4, 8, 12, 16, 20, 24, 28, 32];
/** A turn costs this many px in the search (bw-gkqm.3): prefer a longer straight run over a shorter one with an extra bend, up to a point. */
const TURN_COST = 24;
/** Reusing a sibling edge's exact reserved line costs this many px (bw-gkqm.3): enough to make the search detour rather than overlap whenever a detour of any reasonable size is available, but never an outright block -- a reservation is a strong preference, not an obstacle. */
const RESERVED_COST = 2000;
/** The radius a search corner is rounded to (bw-gkqm.3): small enough to stay inside the clear space the orthogonal skeleton already proved. */
const CORNER_R = 4;
/** How far past the hop's own span the search looks for a way around (bw-gkqm.3): enough to clear one more card's margin, not the whole canvas. */
const DETOUR_X = CARD_W + EDGE_MARGIN * 2 + RUN_PAD + 24;
const DETOUR_Y = 420;

export interface Pt {
  x: number;
  y: number;
}

/** One piece of a route as a cubic Bézier; a flat run is the degenerate cubic along its line (`flat`). */
export interface Seg {
  p0: Pt;
  p1: Pt;
  p2: Pt;
  p3: Pt;
  flat: boolean;
}

export interface Route {
  segments: Seg[];
  /** The SVG path data. */
  d: string;
  /** Where the edge meets the dependent: the dot goes here. */
  end: Pt;
}

/** A cross-epic edge's at-rest stub (bw-gkqm.4): a short run out from one end's own card, never reaching
 * the next column's card, let alone another lane's band -- only hovering an end or selecting a bead on
 * the edge's path draws the full {@link Route} instead. */
export interface Stub {
  /** The SVG path data for the short run. */
  d: string;
  /** Where the label sits, just past the run's tip. */
  label: Pt;
  /** The run itself, so what is drawn at rest can be scored like a route (bw-gkqm.3's jumps). */
  segments: Seg[];
}

/** How far a stub reaches from its card before the full path would start. */
export const STUB_LEN = 22;

type Rect = { id: string; x: number; y: number };

/** An already-placed edge's exact line (bw-gkqm.3's joint lane assignment): a later edge sharing the same corridor is kept off it by the search itself, not by a hash guess. */
interface Reservation {
  axis: 'h' | 'v';
  coord: number;
  lo: number;
  hi: number;
}

/**
 * Every reserved line, indexed by its exact coordinate (bw-gkqm.3): a plain array scanned in full
 * for every grid edge the search considers made a dense fixture's batch route quadratic in its
 * edge count (and, in the extension host's tighter heap, eventually failed to allocate at all on a
 * 686-edge stress fixture). Bucketing by `coord` keeps each lookup to the handful of reservations
 * that actually share this edge's exact row or column.
 */
class Reservations {
  private readonly h = new Map<number, Array<[number, number]>>();
  private readonly v = new Map<number, Array<[number, number]>>();

  add(r: Reservation): void {
    const bucket = r.axis === 'h' ? this.h : this.v;
    const list = bucket.get(r.coord);
    if (list) {
      list.push([r.lo, r.hi]);
    } else {
      bucket.set(r.coord, [[r.lo, r.hi]]);
    }
  }

  private blocks(bucket: Map<number, Array<[number, number]>>, coord: number, lo: number, hi: number): boolean {
    const list = bucket.get(coord);
    return list !== undefined && list.some(([rlo, rhi]) => Math.min(hi, rhi) - Math.max(lo, rlo) > EPS);
  }

  blocksH(x1: number, x2: number, y: number): boolean {
    return this.blocks(this.h, y, Math.min(x1, x2), Math.max(x1, x2));
  }

  blocksV(y1: number, y2: number, x: number): boolean {
    return this.blocks(this.v, x, Math.min(y1, y2), Math.max(y1, y2));
  }
}

const NO_RESERVATIONS = new Reservations();

const flatRun = (a: Pt, b: Pt): Seg => ({ p0: a, p1: a, p2: b, p3: b, flat: true });

/** Horizontal-tangent cubic `a` to `b` with `dx = max(8, (bx-ax)*0.5)`. */
function cubic(a: Pt, b: Pt): Seg {
  const dx = Math.max(8, (b.x - a.x) * 0.5);
  return { p0: a, p1: { x: a.x + dx, y: a.y }, p2: { x: b.x - dx, y: b.y }, p3: b, flat: false };
}

function point(s: Seg, t: number): Pt {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(s.p0.x, s.p1.x, s.p2.x, s.p3.x), y: f(s.p0.y, s.p1.y, s.p2.y, s.p3.y) };
}

/** Whether `s` passes through any rect grown by the margin (`own` rects only touch, with no margin). */
function hits(s: Seg, rects: readonly Rect[], own: ReadonlySet<string>): boolean {
  const len = Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) + Math.hypot(s.p3.x - s.p2.x, s.p3.y - s.p2.y);
  const n = Math.max(2, Math.ceil(len / 1));
  for (let i = 0; i <= n; i++) {
    const p = point(s, i / n);
    for (const r of rects) {
      const m = own.has(r.id) ? 0 : EDGE_MARGIN;
      if (p.x > r.x - m + EPS && p.x < r.x + CARD_W + m - EPS && p.y > r.y - m + EPS && p.y < r.y + CARD_H + m - EPS) {
        return true;
      }
    }
  }
  return false;
}

/** The rects that could plausibly matter to a hop between `a` and `b`: in x-span, within one extra card's reach either side, and within a generous y-band of the hop itself -- a real pathfinder still bounds its search, or a dense fixture's cross product of candidate lines blows up. */
function relevantRects(a: Pt, b: Pt, rects: readonly Rect[]): Rect[] {
  const loX = Math.min(a.x, b.x) - DETOUR_X;
  const hiX = Math.max(a.x, b.x) + DETOUR_X;
  const loY = Math.min(a.y, b.y) - DETOUR_Y;
  const hiY = Math.max(a.y, b.y) + DETOUR_Y;
  return rects.filter((r) => r.x + CARD_W > loX && r.x < hiX && r.y + CARD_H > loY && r.y < hiY);
}

/** Whether a horizontal move at `y` from `x1` to `x2` passes through any rect grown by the margin. */
function blockedH(x1: number, x2: number, y: number, rects: readonly Rect[], own: ReadonlySet<string>): boolean {
  const lo = Math.min(x1, x2);
  const hi = Math.max(x1, x2);
  if (hi - lo < EPS) {
    return false;
  }
  for (const r of rects) {
    const m = own.has(r.id) ? 0 : EDGE_MARGIN;
    if (y <= r.y - m + EPS || y >= r.y + CARD_H + m - EPS) {
      continue;
    }
    if (Math.min(hi, r.x + CARD_W + m - EPS) - Math.max(lo, r.x - m + EPS) > 0) {
      return true;
    }
  }
  return false;
}

/** Whether a vertical move at `x` from `y1` to `y2` passes through any rect grown by the margin. */
function blockedV(y1: number, y2: number, x: number, rects: readonly Rect[], own: ReadonlySet<string>): boolean {
  const lo = Math.min(y1, y2);
  const hi = Math.max(y1, y2);
  if (hi - lo < EPS) {
    return false;
  }
  for (const r of rects) {
    const m = own.has(r.id) ? 0 : EDGE_MARGIN;
    if (x <= r.x - m + EPS || x >= r.x + CARD_W + m - EPS) {
      continue;
    }
    if (Math.min(hi, r.y + CARD_H + m - EPS) - Math.max(lo, r.y - m + EPS) > 0) {
      return true;
    }
  }
  return false;
}

/** A minimal binary min-heap keyed by `f`, so the search's open set pops its best candidate in `O(log n)`, not `O(n log n)` per push. */
class MinHeap {
  private items: { f: number; v: number }[] = [];

  push(f: number, v: number): void {
    this.items.push({ f, v });
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) {
        break;
      }
      [this.items[p], this.items[i]] = [this.items[i], this.items[p]];
      i = p;
    }
  }

  pop(): number | undefined {
    if (this.items.length === 0) {
      return undefined;
    }
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        let smallest = i;
        if (l < this.items.length && this.items[l].f < this.items[smallest].f) {
          smallest = l;
        }
        if (r < this.items.length && this.items[r].f < this.items[smallest].f) {
          smallest = r;
        }
        if (smallest === i) {
          break;
        }
        [this.items[smallest], this.items[i]] = [this.items[i], this.items[smallest]];
        i = smallest;
      }
    }
    return top.v;
  }

  get size(): number {
    return this.items.length;
  }
}

/**
 * The candidate grid lines a hop's search may use (bw-gkqm.3): every relevant card's margin
 * boundary, each offered again at a few steps further out (so a second edge through the same
 * corridor has somewhere else to go once the nearest line is taken), plus every lane column's
 * `RUN_PAD` pads (so a clean skip across an uncontested column still lands on the legacy
 * cx-RUN_PAD / cx+CARD_W+RUN_PAD convention) and the hop's own endpoints.
 */
function buildCandidates(a: Pt, b: Pt, relevant: readonly Rect[], own: ReadonlySet<string>): { xs: number[]; ys: number[] } {
  const xs = new Set<number>([a.x, b.x]);
  const ys = new Set<number>([a.y, b.y]);
  // A few nudges just past each endpoint, away from its own card (bw-gkqm.3): sibling edges that
  // leave the exact same source point, or arrive at the exact same target point, otherwise have
  // nowhere to diverge but the one shared line out of it.
  // 1-3px too: in the 14px Ready->In-flight gutter only x in [a.x, a.x+2] clears the next column's margin.
  for (const step of [1, 2, 3, ...LANE_STEPS.slice(1)]) {
    xs.add(a.x + step);
    xs.add(b.x - step);
  }
  for (const r of relevant) {
    const m = own.has(r.id) ? 0 : EDGE_MARGIN;
    xs.add(r.x - m);
    xs.add(r.x + CARD_W + m);
    for (const step of LANE_STEPS) {
      ys.add(r.y - m - step);
      ys.add(r.y + CARD_H + m + step);
    }
  }
  for (const colX of LANE_COLUMN_X) {
    if (colX + CARD_W > Math.min(a.x, b.x) - DETOUR_X && colX < Math.max(a.x, b.x) + DETOUR_X) {
      xs.add(colX - RUN_PAD);
      xs.add(colX + CARD_W + RUN_PAD);
    }
  }
  return { xs: [...xs].sort((p, q) => p - q), ys: [...ys].sort((p, q) => p - q) };
}

/**
 * A complete search over the margin-grown obstacle field (bw-gkqm.3): an orthogonal grid A*, the
 * way graph-layout routers such as ELK's work, over every candidate row/column `buildCandidates`
 * offers. Replaces the old fixed menu of per-hop shapes (cubic, steep S, bridge loop), each
 * confined to the one gutter it was crossing: this one sees the whole local obstacle field at
 * once, so it can detour around an obstruction entirely (over the top of a column) when no row
 * lets it transit a gutter directly. Always finds a path when the grid has one -- the candidate
 * set always includes the field's own extremes -- and falls back to a plain two-segment L rather
 * than ever returning nothing.
 */
function search(a: Pt, b: Pt, rects: readonly Rect[], own: ReadonlySet<string>, reserved: Reservations): Seg[] {
  const relevant = relevantRects(a, b, rects);
  const { xs, ys } = buildCandidates(a, b, relevant, own);
  const pts = astar(a, b, xs, ys, relevant, own, reserved);
  if (!pts) {
    return [flatRun(a, { x: b.x, y: a.y }), flatRun({ x: b.x, y: a.y }, b)];
  }
  return roundCorners(simplify(pts), relevant, own);
}

function astar(a: Pt, b: Pt, xs: readonly number[], ys: readonly number[], rects: readonly Rect[], own: ReadonlySet<string>, reserved: Reservations): Pt[] | undefined {
  const xi0 = xs.indexOf(a.x);
  const yi0 = ys.indexOf(a.y);
  const xi1 = xs.indexOf(b.x);
  const yi1 = ys.indexOf(b.y);
  if (xi0 < 0 || yi0 < 0 || xi1 < 0 || yi1 < 0) {
    return undefined;
  }
  const nY = ys.length;
  const stateKey = (xi: number, yi: number, dir: 0 | 1): number => (xi * nY + yi) * 2 + dir;
  const decode = (k: number): { xi: number; yi: number; dir: 0 | 1 } => {
    const dir = (k % 2) as 0 | 1;
    const rest = (k - dir) / 2;
    const yi = rest % nY;
    const xi = (rest - yi) / nY;
    return { xi, yi, dir };
  };

  const gScore = new Map<number, number>();
  const prevOf = new Map<number, number>();
  const seen = new Set<number>();
  const heap = new MinHeap();
  const heuristic = (xi: number, yi: number): number => Math.abs(xs[xi] - b.x) + Math.abs(ys[yi] - b.y);

  const startH = stateKey(xi0, yi0, 0);
  const startV = stateKey(xi0, yi0, 1);
  gScore.set(startH, 0);
  gScore.set(startV, 0);
  heap.push(heuristic(xi0, yi0), startH);
  heap.push(heuristic(xi0, yi0), startV);

  let goal: number | undefined;
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (seen.has(cur)) {
      continue;
    }
    seen.add(cur);
    const { xi, yi, dir } = decode(cur);
    if (xi === xi1 && yi === yi1) {
      goal = cur;
      break;
    }
    const g = gScore.get(cur)!;
    const consider = (nxi: number, nyi: number, ndir: 0 | 1, blocked: boolean, reservedHit: boolean): void => {
      if (blocked) {
        return;
      }
      const stepLen = ndir === 0 ? Math.abs(xs[nxi] - xs[xi]) : Math.abs(ys[nyi] - ys[yi]);
      const turnPenalty = g > 0 && dir !== ndir ? TURN_COST : 0;
      // A reserved line is heavily discouraged, never forbidden (bw-gkqm.3): a sibling edge's
      // line is always still there as a last resort, so a later edge in the batch is never left
      // with no path at all once the near lines are already taken.
      const reservedPenalty = reservedHit ? RESERVED_COST : 0;
      const newG = g + stepLen + turnPenalty + reservedPenalty;
      const nKey = stateKey(nxi, nyi, ndir);
      const existing = gScore.get(nKey);
      if (existing === undefined || newG < existing - EPS) {
        gScore.set(nKey, newG);
        prevOf.set(nKey, cur);
        heap.push(newG + heuristic(nxi, nyi), nKey);
      }
    };
    if (xi > 0) {
      consider(xi - 1, yi, 0, blockedH(xs[xi], xs[xi - 1], ys[yi], rects, own), reserved.blocksH(xs[xi], xs[xi - 1], ys[yi]));
    }
    if (xi < xs.length - 1) {
      consider(xi + 1, yi, 0, blockedH(xs[xi], xs[xi + 1], ys[yi], rects, own), reserved.blocksH(xs[xi], xs[xi + 1], ys[yi]));
    }
    if (yi > 0) {
      consider(xi, yi - 1, 1, blockedV(ys[yi], ys[yi - 1], xs[xi], rects, own), reserved.blocksV(ys[yi], ys[yi - 1], xs[xi]));
    }
    if (yi < ys.length - 1) {
      consider(xi, yi + 1, 1, blockedV(ys[yi], ys[yi + 1], xs[xi], rects, own), reserved.blocksV(ys[yi], ys[yi + 1], xs[xi]));
    }
  }
  if (goal === undefined) {
    return undefined;
  }
  const pts: Pt[] = [];
  let k: number | undefined = goal;
  while (k !== undefined) {
    const { xi, yi } = decode(k);
    pts.push({ x: xs[xi], y: ys[yi] });
    k = prevOf.get(k);
  }
  pts.reverse();
  return pts;
}

/** Drops every waypoint that sits strictly between its neighbours on the same line -- the search's grid moves one line at a time, so a straight run passes through several redundant interior points. */
function simplify(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = out[out.length - 1];
    const c = pts[i];
    const n = pts[i + 1];
    if ((p.x === c.x && c.x === n.x) || (p.y === c.y && c.y === n.y)) {
      continue;
    }
    out.push(c);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * The search's orthogonal skeleton as drawn segments (bw-gkqm.3): runs stay flat, and each corner
 * is rounded by a cubic of up to {@link CORNER_R} (never more than half either adjacent run), so the
 * lanes graph still draws cubics at its bends. A rounding that would cut into a card's margin --
 * it trims the inside of the corner -- is dropped for that corner, which then stays sharp.
 */
function roundCorners(pts: readonly Pt[], rects: readonly Rect[], own: ReadonlySet<string>): Seg[] {
  const toward = (from: Pt, to: Pt, d: number): Pt => {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    return len < EPS ? from : { x: from.x + ((to.x - from.x) * d) / len, y: from.y + ((to.y - from.y) * d) / len };
  };
  const segs: Seg[] = [];
  let at = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const corner = pts[i];
    if (i === pts.length - 1) {
      segs.push(flatRun(at, corner));
      break;
    }
    const next = pts[i + 1];
    const r = Math.min(CORNER_R, Math.hypot(corner.x - pts[i - 1].x, corner.y - pts[i - 1].y) / 2, Math.hypot(next.x - corner.x, next.y - corner.y) / 2);
    const enter = toward(corner, pts[i - 1], r);
    const leave = toward(corner, next, r);
    const bend: Seg = {
      p0: enter,
      p1: { x: enter.x + ((corner.x - enter.x) * 2) / 3, y: enter.y + ((corner.y - enter.y) * 2) / 3 },
      p2: { x: leave.x + ((corner.x - leave.x) * 2) / 3, y: leave.y + ((corner.y - leave.y) * 2) / 3 },
      p3: leave,
      flat: false,
    };
    if (r < EPS || hits(bend, rects, own)) {
      segs.push(flatRun(at, corner));
      at = corner;
      continue;
    }
    if (Math.hypot(enter.x - at.x, enter.y - at.y) > EPS) {
      segs.push(flatRun(at, enter));
    }
    segs.push(bend);
    at = leave;
  }
  return segs;
}

/**
 * A hop between two points (bw-gkqm.3): the direct cubic when it clears, else the full grid search.
 * The common case (adjacent columns, nothing in the way) stays the exact legacy shape; everything
 * else gets a real search instead of a fixed menu of per-hop shapes.
 */
function hop(a: Pt, b: Pt, rects: readonly Rect[], own: ReadonlySet<string>, reserved: Reservations): Seg[] {
  const relevant = relevantRects(a, b, rects);
  const c = cubic(a, b);
  if (!hits(c, relevant, own)) {
    return [c];
  }
  return search(a, b, rects, own, reserved);
}

/**
 * Every Y a column is free at (own cards excepted), merged into bands (bw-gkqm.3): consecutive
 * rows almost always touch at EDGE_MARGIN=12 (their grown ranges overlap once the gap between rows
 * is under 2*margin), so a column's cards typically merge into one solid blocked span with only
 * the two outer bands -- above everything, below everything -- left clear. A real per-column
 * search considers both, not just the nearest card's own top/bottom.
 */
function clearBands(colX: number, rects: readonly Rect[], own: ReadonlySet<string>): Array<[number, number]> {
  const blocked = rects
    .filter((r) => r.x === colX)
    .map((r): [number, number] => {
      const m = own.has(r.id) ? 0 : EDGE_MARGIN;
      return [r.y - m, r.y + CARD_H + m];
    })
    .sort((p, q) => p[0] - q[0]);
  const merged: Array<[number, number]> = [];
  for (const [lo, hi] of blocked) {
    const last = merged[merged.length - 1];
    if (last && lo <= last[1] + EPS) {
      last[1] = Math.max(last[1], hi);
    } else {
      merged.push([lo, hi]);
    }
  }
  const bands: Array<[number, number]> = [];
  let prevHi = -Infinity;
  for (const [lo, hi] of merged) {
    bands.push([prevHi, lo]);
    prevHi = hi;
  }
  bands.push([prevHi, Infinity]);
  return bands;
}

/**
 * The Y a column skip should use (bw-gkqm.3): `y` itself when it's already in a clear band, else
 * the nearest band edge, each tried outward in {@link LANE_STEPS} so a reserved line (another edge
 * already skipping this same column on this same row) doesn't force a detour around the column
 * when the next row over is just as clear.
 */
function pickColumnY(y: number, bands: readonly (readonly [number, number])[], colX: number, reserved: Reservations): number {
  const loX = colX - RUN_PAD;
  const hiX = colX + CARD_W + RUN_PAD;
  const free = (cand: number): boolean => !reserved.blocksH(loX, hiX, cand);
  const candidates: number[] = [];
  for (const [lo, hi] of bands) {
    if (y >= lo - EPS && y <= hi + EPS) {
      candidates.push(y);
    }
    if (Number.isFinite(lo)) {
      for (const step of LANE_STEPS) {
        const v = lo + step;
        if (v <= hi + EPS) {
          candidates.push(v);
        }
      }
    }
    if (Number.isFinite(hi)) {
      for (const step of LANE_STEPS) {
        const v = hi - step;
        if (v >= lo - EPS) {
          candidates.push(v);
        }
      }
    }
  }
  const uniq = [...new Set(candidates)].sort((p, q) => Math.abs(p - y) - Math.abs(q - y));
  for (const cand of uniq) {
    if (free(cand)) {
      return cand;
    }
  }
  return uniq[0] ?? y;
}

const d3 = (n: number): string => String(Math.round(n * 1000) / 1000);

function pathData(segs: readonly Seg[]): string {
  let d = `M ${d3(segs[0].p0.x)} ${d3(segs[0].p0.y)}`;
  for (const s of segs) {
    d += s.flat ? ` L ${d3(s.p3.x)} ${d3(s.p3.y)}` : ` C ${d3(s.p1.x)} ${d3(s.p1.y)}, ${d3(s.p2.x)} ${d3(s.p2.y)}, ${d3(s.p3.x)} ${d3(s.p3.y)}`;
  }
  return d;
}

/** Reserves every flat segment of `segs` in `reserved`, for whichever edges route after this one. */
function reserveSegments(segs: readonly Seg[], reserved: Reservations): void {
  for (const s of segs) {
    if (!s.flat) {
      continue;
    }
    if (s.p0.y === s.p3.y && s.p0.x !== s.p3.x) {
      reserved.add({ axis: 'h', coord: s.p0.y, lo: Math.min(s.p0.x, s.p3.x), hi: Math.max(s.p0.x, s.p3.x) });
    } else if (s.p0.x === s.p3.x && s.p0.y !== s.p3.y) {
      reserved.add({ axis: 'v', coord: s.p0.x, lo: Math.min(s.p0.y, s.p3.y), hi: Math.max(s.p0.y, s.p3.y) });
    }
  }
}

/**
 * The route of one blocker-to-dependent edge over the laid-out `cards` (rev-4 §2 Edges, bw-gkqm.3):
 * from the blocker's right edge mid-height to the dependent's left edge mid-height. Adjacent
 * columns are one horizontal-tangent cubic when clear. For each column fully skipped, a free Y is
 * picked for that column as a whole ({@link pickColumnY}, over {@link clearBands}: the column's own
 * merged-clear bands, not just a handful of nearby offsets), and the edge runs flat across it
 * between cx-RUN_PAD and cx+CARD_W+RUN_PAD; the hops into and out of that run, like a direct
 * adjacent-column hop or a backward loop, go through {@link hop}'s full search when the plain
 * cubic doesn't clear. `reserved` (bw-gkqm.3) keeps this edge's flat runs off lines a sibling edge
 * -- routed earlier in this same batch -- is already using, for a real per-corridor lane
 * assignment instead of a hash guess. Pure: no DOM.
 */
function planEdge(fromId: string, toId: string, cards: ReadonlyMap<string, PlacedTile>, reserved: Reservations): { segments: Seg[]; end: Pt } {
  const from = cards.get(fromId)!;
  const to = cards.get(toId)!;
  const rects: Rect[] = [...cards].map(([id, c]) => ({ id, x: c.x, y: c.y }));
  const own = new Set([fromId, toId]);
  const start = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
  const end = { x: to.x, y: to.y + CARD_H / 2 };

  if (end.x < start.x) {
    return { segments: hop(start, end, rects, own, reserved), end };
  }

  const segments: Seg[] = [];
  let at = start;
  for (const colX of LANE_COLUMN_X) {
    if (colX < start.x || colX + CARD_W > end.x) {
      continue;
    }
    const bands = clearBands(colX, rects, own);
    const y = pickColumnY(at.y, bands, colX, reserved);
    const enter = { x: colX - RUN_PAD, y };
    const leave = { x: colX + CARD_W + RUN_PAD, y };
    segments.push(...hop(at, enter, rects, own, reserved), flatRun(enter, leave));
    at = leave;
  }
  segments.push(...hop(at, end, rects, own, reserved));
  return { segments, end };
}

/** One edge, routed alone -- no sibling to share a lane with, so no joint assignment applies. See {@link routeEdges} for a batch that does. */
export function routeEdge(fromId: string, toId: string, cards: ReadonlyMap<string, PlacedTile>): Route {
  const { segments, end } = planEdge(fromId, toId, cards, NO_RESERVATIONS);
  return { segments, d: pathData(segments), end };
}

/** The stub at the blocker's own end (bw-gkqm.4): a flat run out from its right edge, mid-height, staying
 * well short of the next column and so of any other lane's band. */
export function fromStub(fromId: string, cards: ReadonlyMap<string, PlacedTile>): Stub {
  const from = cards.get(fromId)!;
  const p0 = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
  const p3 = { x: p0.x + STUB_LEN, y: p0.y };
  const segments = [flatRun(p0, p3)];
  return { d: pathData(segments), label: p3, segments };
}

/** The stub at the dependent's own end (bw-gkqm.4): a flat run out from its left edge, mid-height, mirroring {@link fromStub}. */
export function toStub(toId: string, cards: ReadonlyMap<string, PlacedTile>): Stub {
  const to = cards.get(toId)!;
  const p0 = { x: to.x, y: to.y + CARD_H / 2 };
  const p3 = { x: p0.x - STUB_LEN, y: p0.y };
  const segments = [flatRun(p0, p3)];
  return { d: pathData(segments), label: p3, segments };
}

/**
 * Every one of `edges`, routed together (bw-gkqm.3): edges are planned in a fixed, deterministic
 * order (by `from>to` id, never a hash) and each one's flat runs are reserved before the next is
 * planned, so two edges that would otherwise land on the exact same row through the same gutter
 * are kept apart by the search itself. The view, the gallery and the metrics all route a whole
 * graph at once, so they call this rather than {@link routeEdge} in a loop.
 */
export function routeEdges(edges: readonly { from: string; to: string }[], cards: ReadonlyMap<string, PlacedTile>): Map<string, Route> {
  const ordered = [...edges]
    .filter((e) => cards.has(e.from) && cards.has(e.to))
    .sort((a, b) => {
      const ka = `${a.from}>${a.to}`;
      const kb = `${b.from}>${b.to}`;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  const reserved = new Reservations();
  const out = new Map<string, Route>();
  for (const e of ordered) {
    const { segments, end } = planEdge(e.from, e.to, cards, reserved);
    out.set(`${e.from}>${e.to}`, { segments, d: pathData(segments), end });
    reserveSegments(segments, reserved);
  }
  return out;
}
