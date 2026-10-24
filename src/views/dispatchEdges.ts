import { CARD_H, CARD_W, GRAPH_SCALE, LANE_COLUMN_X, PlacedTile } from './dispatchGraphModel';

/**
 * rev-4 §2 Edges: an edge keeps this far from every card it passes -- its own two included, but for the stubs it
 * leaves and enters them on (bw-gkqm.8) -- and half a narrow gutter's width in one of its {@link approachZones}.
 */
export const EDGE_MARGIN = 12 * GRAPH_SCALE;
/**
 * How far a flat run extends past a column's card edges, so the cubics joining it sit in the gutters; also how much
 * of each end's stub stays straight when the turn off it is rounded (bw-gkqm.8).
 */
export const RUN_PAD = 6 * GRAPH_SCALE;
/** Float slack: a point on the margin boundary (a flat run at card top-margin) is outside it. */
const EPS = 1e-6;
/**
 * Extra candidate rows/columns offered beyond a card's exact margin boundary (bw-gkqm.3): a joint
 * lane assignment needs somewhere else to put a second edge through the same corridor once the
 * nearest line is already taken, not just the single nearest clear line every edge would otherwise
 * converge on.
 */
const LANE_STEPS = [0, 10, 20, 30, 40].map((n) => n * GRAPH_SCALE);
/**
 * Two parallel runs closer than this read as one smeared line, or at best a busy stack (bw-gkqm.9): a reader can't
 * tell which is which, or where one splits off the other -- bw-gkqm.3's lanes 1-4px apart were exactly this, and
 * 6px still read as a stack. The router keeps every pair of runs either on one line (a bundle's trunk) or at least
 * this far apart, and {@link LANE_STEPS} steps by it.
 */
export const MIN_SEPARATION = 10 * GRAPH_SCALE;
/** A turn costs this many px in the search (bw-gkqm.3): prefer a longer straight run over a shorter one with an extra bend, up to a point. */
const TURN_COST = 24 * GRAPH_SCALE;
/** Reusing an unrelated edge's exact reserved line costs this many px (bw-gkqm.3): enough to make the search detour rather than overlap whenever a detour of any reasonable size is available, but never an outright block -- a reservation is a strong preference, not an obstacle. */
const RESERVED_COST = 2000 * GRAPH_SCALE;
/**
 * A step along a bundle-mate's run costs this fraction of its length (bw-gkqm.9): edges that share a
 * source or a target and travel the same way ride one trunk instead of a stack of parallel lines, so
 * the search is pulled onto a mate's line for as long as it is going the same way, and leaves it
 * where its own path really turns off. The heuristic is scaled by the same factor to stay admissible.
 */
const BUNDLE_FACTOR = 0.5;
/** How much further from the current y a column skip will reach to join a bundle-mate's run rather than take a free line beside it (bw-gkqm.9): a free line a few px off a mate's is exactly the near-parallel pair bundling exists to avoid. */
const BUNDLE_PULL = 32 * GRAPH_SCALE;
/**
 * The radius a corner is rounded to when there is room (bw-gkqm.9; bw-gkqm.3 used 4px everywhere, which read as a
 * circuit trace's right angle). Never more than half either adjacent run; where the full radius would cut into a
 * card's margin, {@link CORNER_RADII} are tried in turn, and only if none clears does the corner stay sharp.
 */
export const CORNER_R = 10 * GRAPH_SCALE;
const CORNER_RADII = [10, 8, 6, 4].map((n) => n * GRAPH_SCALE);
/** How far past the hop's own span the search looks for a way around (bw-gkqm.3): enough to clear one more card's margin, not the whole canvas. */
const DETOUR_X = CARD_W + EDGE_MARGIN * 2 + RUN_PAD + 24 * GRAPH_SCALE;
const DETOUR_Y = 420 * GRAPH_SCALE;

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
export const STUB_LEN = 22 * GRAPH_SCALE;

/**
 * A card as the router sees it for one edge (bw-gkqm.8): its box grown by the clearance that edge must keep from
 * each side. `cx` is the card's own x, so a column's cards can still be picked out.
 */
interface Obstacle {
  /** One of the edge's own two cards: the rounding of a turn off a stub may cut into its margin (bw-gkqm.8). */
  own: boolean;
  cx: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * A gutter one edge may run through closer than {@link EDGE_MARGIN} (bw-gkqm.8): the gutter beside its blocker's
 * right edge or its dependent's left edge, when it is narrower than two margins. bw-gkqm.3 proved that at the full
 * margin a middle-row card's attachment point in the 14px Ready->In-flight gutter is walled in on all four sides; on
 * its own final approach (and first leg out) an edge may run as close as half the gutter's width to the cards lining
 * it, centred in the gutter. Everywhere else it keeps the full margin.
 */
export interface ApproachZone {
  /** The gutter's left wall (the right edge of the column before it) and right wall (the left edge of the column after it). */
  lo: number;
  hi: number;
  /** The clearance kept from the cards lining it: half its width. */
  margin: number;
}

/** The {@link ApproachZone}s of an edge from the card at `from` to the card at `to` (bw-gkqm.8). */
export function approachZones(from: { x: number }, to: { x: number }): ApproachZone[] {
  const out: ApproachZone[] = [];
  for (let i = 0; i + 1 < LANE_COLUMN_X.length; i++) {
    const lo = LANE_COLUMN_X[i] + CARD_W;
    const hi = LANE_COLUMN_X[i + 1];
    if (hi - lo < EDGE_MARGIN * 2 && (lo === from.x + CARD_W || hi === to.x)) {
      out.push({ lo, hi, margin: (hi - lo) / 2 });
    }
  }
  return out;
}

/**
 * Every card grown by what the edge `fromId`->`toId` must keep from it (bw-gkqm.8): {@link EDGE_MARGIN} on every
 * side, except a side lining one of the edge's {@link approachZones}, which gets that zone's half-width. The edge's own
 * two cards are no exception -- an edge running along its own card's border reads as part of the card's outline --
 * so it reaches them only along the stubs {@link planEdge} lays across that margin.
 */
function obstaclesFor(fromId: string, toId: string, cards: ReadonlyMap<string, PlacedTile>): Obstacle[] {
  const zones = approachZones(cards.get(fromId)!, cards.get(toId)!);
  return [...cards].map(([id, c]): Obstacle => {
    const left = zones.find((z) => z.hi === c.x)?.margin ?? EDGE_MARGIN;
    const right = zones.find((z) => z.lo === c.x + CARD_W)?.margin ?? EDGE_MARGIN;
    return { own: id === fromId || id === toId, cx: c.x, x0: c.x - left, x1: c.x + CARD_W + right, y0: c.y - EDGE_MARGIN, y1: c.y + CARD_H + EDGE_MARGIN };
  });
}

/** The edge a route is being planned for (bw-gkqm.9): whose reserved runs it may share. */
interface Owner {
  from: string;
  to: string;
}

/** An already-placed edge's exact run (bw-gkqm.3's joint lane assignment), with which way it travels along its line and whose it is (bw-gkqm.9). */
interface Reservation {
  /** The run's line: its y for a horizontal run, its x for a vertical one. */
  coord: number;
  lo: number;
  hi: number;
  /** +1 when the edge travels toward increasing x (or y) along this run, -1 otherwise. */
  dir: 1 | -1;
  from: string;
  to: string;
}

/** What a step along a line runs into (bw-gkqm.9): nothing, only bundle-mates' runs, or some unrelated edge's run. */
type LineUse ='free' | 'mate' | 'foreign';

/**
 * Whether `r` may share a run with `owner` travelling `dir` (bw-gkqm.9): only a bundle-mate -- an edge with the
 * same source or the same target -- going the same way along the line. Two unrelated edges, or two mates going
 * opposite ways, never share one line: a reader could not tell where one ends and the other begins.
 */
const isMate = (r: Reservation, owner: Owner, dir: 1 | -1): boolean => r.dir === dir && (r.from === owner.from || r.to === owner.to);

/**
 * Every reserved line, bucketed by its coordinate (bw-gkqm.3): a plain array scanned in full
 * for every grid edge the search considers made a dense fixture's batch route quadratic in its
 * edge count (and, in the extension host's tighter heap, eventually failed to allocate at all on a
 * 686-edge stress fixture). Buckets are {@link MIN_SEPARATION} wide (bw-gkqm.9), so a lookup reads
 * its own bucket and the two beside it: the handful of reservations on this line or close enough to
 * it to read as one smeared line with it.
 */
class Reservations {
  private readonly h = new Map<number, Reservation[]>();
  private readonly v = new Map<number, Reservation[]>();

  add(axis: 'h' | 'v', r: Reservation): void {
    const bucket = axis === 'h' ? this.h : this.v;
    const k = Math.floor(r.coord / MIN_SEPARATION);
    const list = bucket.get(k);
    if (list) {
      list.push(r);
    } else {
      bucket.set(k, [r]);
    }
  }

  /**
   * A mate's run on this exact line, going this way, is `mate`; any other run overlapping this step on this line,
   * or on a parallel line closer than {@link MIN_SEPARATION}, is `foreign` -- a near-parallel pair is the smear
   * bundling replaces, whoever owns it.
   */
  private use(bucket: Map<number, Reservation[]>, coord: number, a: number, b: number, owner: Owner): LineUse {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const dir = b > a ? 1 : -1;
    const k = Math.floor(coord / MIN_SEPARATION);
    let mate = false;
    for (let i = k - 1; i <= k + 1; i++) {
      for (const r of bucket.get(i) ?? []) {
        const gap = Math.abs(r.coord - coord);
        if (gap >= MIN_SEPARATION - EPS || Math.min(hi, r.hi) - Math.max(lo, r.lo) <= EPS) {
          continue;
        }
        if (gap > EPS || !isMate(r, owner, dir)) {
          return 'foreign';
        }
        mate = true;
      }
    }
    return mate ? 'mate' : 'free';
  }

  /** A horizontal step at `y` from `x1` to `x2`, travelling that way. */
  useH(x1: number, x2: number, y: number, owner: Owner): LineUse {
    return this.use(this.h, y, x1, x2, owner);
  }

  /** A vertical step at `x` from `y1` to `y2`, travelling that way. */
  useV(y1: number, y2: number, x: number, owner: Owner): LineUse {
    return this.use(this.v, x, y1, y2, owner);
  }
}

const NO_RESERVATIONS = new Reservations();

const flatRun = (a: Pt, b: Pt): Seg => ({ p0: a, p1: a, p2: b, p3: b, flat: true });

/** Horizontal-tangent cubic `a` to `b` with `dx = max(8, (bx-ax)*0.5)`. */
function cubic(a: Pt, b: Pt): Seg {
  const dx = Math.max(8 * GRAPH_SCALE, (b.x - a.x) * 0.5);
  return { p0: a, p1: { x: a.x + dx, y: a.y }, p2: { x: b.x - dx, y: b.y }, p3: b, flat: false };
}

function point(s: Seg, t: number): Pt {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(s.p0.x, s.p1.x, s.p2.x, s.p3.x), y: f(s.p0.y, s.p1.y, s.p2.y, s.p3.y) };
}

/** Whether `s` passes through any obstacle's grown box. */
function hits(s: Seg, obs: readonly Obstacle[]): boolean {
  const len = Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) + Math.hypot(s.p3.x - s.p2.x, s.p3.y - s.p2.y);
  const n = Math.max(2, Math.ceil(len / 1));
  for (let i = 0; i <= n; i++) {
    const p = point(s, i / n);
    for (const o of obs) {
      if (p.x > o.x0 + EPS && p.x < o.x1 - EPS && p.y > o.y0 + EPS && p.y < o.y1 - EPS) {
        return true;
      }
    }
  }
  return false;
}

/** The obstacles that could plausibly matter to a hop between `a` and `b`: in x-span, within one extra card's reach either side, and within a generous y-band of the hop itself -- a real pathfinder still bounds its search, or a dense fixture's cross product of candidate lines blows up. */
function relevantRects(a: Pt, b: Pt, obs: readonly Obstacle[], wide = false): Obstacle[] {
  const { loX, hiX, loY, hiY } = searchWindow(a, b, wide);
  return obs.filter((o) => o.x1 > loX && o.x0 < hiX && o.y1 > loY && o.y0 < hiY);
}

/**
 * The box a hop between `a` and `b` searches in: {@link relevantRects} only loads the obstacles that reach into it.
 * `wide`, the whole plane (bw-gkqm.8): the fallback when the bounded box has no way through -- seen while the rows
 * were still 8px apart, when a dependent straight below its own blocker in a column taller than the box could only be
 * reached around the whole column.
 */
function searchWindow(a: Pt, b: Pt, wide = false): { loX: number; hiX: number; loY: number; hiY: number } {
  if (wide) {
    return { loX: -Infinity, hiX: Infinity, loY: -Infinity, hiY: Infinity };
  }
  return { loX: Math.min(a.x, b.x) - DETOUR_X, hiX: Math.max(a.x, b.x) + DETOUR_X, loY: Math.min(a.y, b.y) - DETOUR_Y, hiY: Math.max(a.y, b.y) + DETOUR_Y };
}

/** Whether a horizontal move at `y` from `x1` to `x2` passes through any obstacle's grown box. */
function blockedH(x1: number, x2: number, y: number, obs: readonly Obstacle[]): boolean {
  const lo = Math.min(x1, x2);
  const hi = Math.max(x1, x2);
  if (hi - lo < EPS) {
    return false;
  }
  for (const o of obs) {
    if (y <= o.y0 + EPS || y >= o.y1 - EPS) {
      continue;
    }
    if (Math.min(hi, o.x1 - EPS) - Math.max(lo, o.x0 + EPS) > 0) {
      return true;
    }
  }
  return false;
}

/** Whether a vertical move at `x` from `y1` to `y2` passes through any obstacle's grown box. */
function blockedV(y1: number, y2: number, x: number, obs: readonly Obstacle[]): boolean {
  const lo = Math.min(y1, y2);
  const hi = Math.max(y1, y2);
  if (hi - lo < EPS) {
    return false;
  }
  for (const o of obs) {
    if (x <= o.x0 + EPS || x >= o.x1 - EPS) {
      continue;
    }
    if (Math.min(hi, o.y1 - EPS) - Math.max(lo, o.y0 + EPS) > 0) {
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
function buildCandidates(a: Pt, b: Pt, relevant: readonly Obstacle[], wide: boolean): { xs: number[]; ys: number[] } {
  const xs = new Set<number>([a.x, b.x]);
  const ys = new Set<number>([a.y, b.y]);
  // A few nudges just past each endpoint, away from its own card (bw-gkqm.3): sibling edges that
  // leave the exact same source point, or arrive at the exact same target point, otherwise have
  // nowhere to diverge but the one shared line out of it.
  for (const step of [...[1, 2, 3].map((n) => n * GRAPH_SCALE), ...LANE_STEPS.slice(1)]) {
    xs.add(a.x + step);
    xs.add(b.x - step);
  }
  for (const o of relevant) {
    xs.add(o.x0);
    xs.add(o.x1);
    for (const step of LANE_STEPS) {
      ys.add(o.y0 - step);
      ys.add(o.y1 + step);
    }
  }
  for (const colX of LANE_COLUMN_X) {
    if (colX + CARD_W > Math.min(a.x, b.x) - DETOUR_X && colX < Math.max(a.x, b.x) + DETOUR_X) {
      xs.add(colX - RUN_PAD);
      xs.add(colX + CARD_W + RUN_PAD);
    }
  }
  // Only lines inside the search window (bw-gkqm.8): a card wholly outside it was never loaded as an obstacle, so a
  // line past the window could run straight through one.
  const { loX, hiX, loY, hiY } = searchWindow(a, b, wide);
  return { xs: [...xs].filter((x) => x >= loX && x <= hiX).sort((p, q) => p - q), ys: [...ys].filter((y) => y >= loY && y <= hiY).sort((p, q) => p - q) };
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
function search(a: Pt, b: Pt, obs: readonly Obstacle[], reserved: Reservations, owner: Owner): Seg[] {
  for (const wide of [false, true]) {
    const relevant = relevantRects(a, b, obs, wide);
    const { xs, ys } = buildCandidates(a, b, relevant, wide);
    const pts = astar(a, b, xs, ys, relevant, reserved, owner);
    if (pts) {
      return roundCorners(simplify(pts), relevant);
    }
  }
  return [flatRun(a, { x: b.x, y: a.y }), flatRun({ x: b.x, y: a.y }, b)];
}

/**
 * A turn off a hop's first run, or onto its last, this close to the hop's end (bw-gkqm.8): the corner can only be
 * rounded to half the run, so it costs the radius it loses and the search turns where it rounds fully whenever there
 * is room. Without it, every turn point along a run costs the same and the search took the last one, a corner
 * a few px short of the next column's pad that could not be rounded at all.
 */
const shortTurnCost = (run: number): number => Math.max(0, CORNER_R * 2 - run);

/**
 * What a corner that can't be rounded at all costs ({@link sharpCorner}). More than moving it {@link CORNER_R} clear
 * with one extra turn (24 + 10px out and back + that turn's 10px {@link shortTurnCost} = 54), so a loop through a row
 * gap swings wide enough to round its corners. Less than a jog around it (two extra turns + 20px = 68), so where the
 * corner is forced -- the 14px gutter's centre line meeting a column's top margin -- the search keeps it sharp
 * rather than add a hump to dodge the price.
 */
const SHARP_COST = TURN_COST * 2 + CORNER_R;
/**
 * Whether rounding a turn at (`x`, `y`), arriving along (`inX`, `inY`) and leaving along (`outX`, `outY`) (unit
 * steps), would cut into an obstacle (bw-gkqm.8): the {@link CORNER_R} square inside the corner is the curve's
 * extent. With 24px between rows the only line through a row gap sits on both rows' margins, so a turn exactly at a
 * margin box's corner can't be rounded at all; the search pays {@link SHARP_COST} for one, and turns
 * {@link CORNER_R} further out instead whenever there is room.
 */
function sharpCorner(x: number, y: number, inX: number, inY: number, outX: number, outY: number, obs: readonly Obstacle[]): boolean {
  const xa = x - inX * CORNER_R;
  const xb = x + outX * CORNER_R;
  const ya = y - inY * CORNER_R;
  const yb = y + outY * CORNER_R;
  const [lx, hx] = [Math.min(x, xa, xb), Math.max(x, xa, xb)];
  const [ly, hy] = [Math.min(y, ya, yb), Math.max(y, ya, yb)];
  return obs.some((o) => Math.min(hx, o.x1) - Math.max(lx, o.x0) > EPS && Math.min(hy, o.y1) - Math.max(ly, o.y0) > EPS);
}

function astar(a: Pt, b: Pt, xs: readonly number[], ys: readonly number[], obs: readonly Obstacle[], reserved: Reservations, owner: Owner): Pt[] | undefined {
  const xi0 = xs.indexOf(a.x);
  const yi0 = ys.indexOf(a.y);
  const xi1 = xs.indexOf(b.x);
  const yi1 = ys.indexOf(b.y);
  if (xi0 < 0 || yi0 < 0 || xi1 < 0 || yi1 < 0) {
    return undefined;
  }
  const nY = ys.length;
  // A state is a grid point and the heading it was reached on (bw-gkqm.8; bw-gkqm.3 kept only the axis): 0 +x, 1 -x,
  // 2 +y, 3 -y. With the axis alone a step out and straight back along the same line cost no turn, which let the
  // search dodge every per-turn cost below; a heading lets it rule reversals out.
  type Heading = 0 | 1 | 2 | 3;
  const HX = [1, -1, 0, 0];
  const HY = [0, 0, 1, -1];
  const stateKey = (xi: number, yi: number, h: Heading): number => (xi * nY + yi) * 4 + h;
  const decode = (k: number): { xi: number; yi: number; h: Heading } => {
    const h = (k % 4) as Heading;
    const rest = (k - h) / 4;
    const yi = rest % nY;
    const xi = (rest - yi) / nY;
    return { xi, yi, h };
  };

  const gScore = new Map<number, number>();
  const prevOf = new Map<number, number>();
  const seen = new Set<number>();
  const heap = new MinHeap();
  const heuristic = (xi: number, yi: number): number => (Math.abs(xs[xi] - b.x) + Math.abs(ys[yi] - b.y)) * BUNDLE_FACTOR;

  // Every hop starts at the tip of a run heading right (the blocker's stub, or a skipped column's flat run) and ends
  // where one starts (a column's run, or the dependent's stub), so it sets off heading right, and a turn off or onto
  // that run at either end costs like any other turn (bw-gkqm.8; bw-gkqm.3 let a hop set off either way for free,
  // which made a turn at a hop's end the cheap place for a corner).
  gScore.set(stateKey(xi0, yi0, 0), 0);
  heap.push(heuristic(xi0, yi0), stateKey(xi0, yi0, 0));

  let goal: number | undefined;
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (seen.has(cur)) {
      continue;
    }
    seen.add(cur);
    const { xi, yi, h } = decode(cur);
    if (xi === xi1 && yi === yi1) {
      goal = cur;
      break;
    }
    const g = gScore.get(cur)!;
    const consider = (nxi: number, nyi: number, nh: Heading, blocked: boolean, use: LineUse): void => {
      const turn = h >> 1 !== nh >> 1;
      if (blocked || (!turn && h !== nh)) {
        return; // blocked, or doubling back along the same line
      }
      const stepLen = nh < 2 ? Math.abs(xs[nxi] - xs[xi]) : Math.abs(ys[nyi] - ys[yi]);
      let turnPenalty = turn ? TURN_COST : 0;
      // What the corner loses in rounding: none, some (a run too short), or all of it (no room); the worst one counts.
      let rounding = 0;
      if (turn && h === 0 && ys[yi] === a.y && xs[xi] > a.x) {
        rounding = shortTurnCost(xs[xi] - a.x);
      }
      if (turn && nh === 0 && ys[yi] === b.y && xs[xi] < b.x) {
        rounding = Math.max(rounding, shortTurnCost(b.x - xs[xi]));
      }
      // At `a` itself the turn is off the stub or column run, which roundJoins rounds on its own terms.
      if (turn && g > 0 && sharpCorner(xs[xi], ys[yi], HX[h], HY[h], HX[nh], HY[nh], obs)) {
        rounding = SHARP_COST;
      }
      turnPenalty += rounding;
      if (nxi === xi1 && nyi === yi1 && nh !== 0) {
        turnPenalty += TURN_COST; // arriving at `b` off the run that leaves it
      }
      // An unrelated edge's line is heavily discouraged, never forbidden (bw-gkqm.3): it is always
      // still there as a last resort, so a later edge in the batch is never left with no path at all
      // once the near lines are already taken. A bundle-mate's line is the opposite: cheaper than a
      // free one, so mates ride one trunk (bw-gkqm.9).
      const stepCost = use === 'mate' ? stepLen * BUNDLE_FACTOR : use === 'foreign' ? stepLen + RESERVED_COST : stepLen;
      const newG = g + stepCost + turnPenalty;
      const nKey = stateKey(nxi, nyi, nh);
      const existing = gScore.get(nKey);
      if (existing === undefined || newG < existing - EPS) {
        gScore.set(nKey, newG);
        prevOf.set(nKey, cur);
        heap.push(newG + heuristic(nxi, nyi), nKey);
      }
    };
    if (xi > 0) {
      consider(xi - 1, yi, 1, blockedH(xs[xi], xs[xi - 1], ys[yi], obs), reserved.useH(xs[xi], xs[xi - 1], ys[yi], owner));
    }
    if (xi < xs.length - 1) {
      consider(xi + 1, yi, 0, blockedH(xs[xi], xs[xi + 1], ys[yi], obs), reserved.useH(xs[xi], xs[xi + 1], ys[yi], owner));
    }
    if (yi > 0) {
      consider(xi, yi - 1, 3, blockedV(ys[yi], ys[yi - 1], xs[xi], obs), reserved.useV(ys[yi], ys[yi - 1], xs[xi], owner));
    }
    if (yi < ys.length - 1) {
      consider(xi, yi + 1, 2, blockedV(ys[yi], ys[yi + 1], xs[xi], obs), reserved.useV(ys[yi], ys[yi + 1], xs[xi], owner));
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

const toward = (from: Pt, to: Pt, d: number): Pt => {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  return len < EPS ? from : { x: from.x + ((to.x - from.x) * d) / len, y: from.y + ((to.y - from.y) * d) / len };
};

/** The cubic that rounds `corner` between `enter` (on the incoming run) and `leave` (on the outgoing one). */
const cornerBend = (enter: Pt, corner: Pt, leave: Pt): Seg => ({
  p0: enter,
  p1: { x: enter.x + ((corner.x - enter.x) * 2) / 3, y: enter.y + ((corner.y - enter.y) * 2) / 3 },
  p2: { x: leave.x + ((corner.x - leave.x) * 2) / 3, y: leave.y + ((corner.y - leave.y) * 2) / 3 },
  p3: leave,
  flat: false,
});

/**
 * The widest rounding of `corner` (between runs from `before` and on to `after`) that clears every card's margin
 * (bw-gkqm.9): {@link CORNER_RADII} in turn, each capped at half either run; `undefined` when none clears, and the
 * corner stays sharp. `keepBefore`/`keepAfter` (bw-gkqm.8): that run is a stub, with no other corner at its far end
 * to share it with, so the cap is all of it but this much, which stays straight.
 */
function fitBend(before: Pt, corner: Pt, after: Pt, obs: readonly Obstacle[], keepBefore = 0, keepAfter = 0): Seg | undefined {
  const lenBefore = Math.hypot(corner.x - before.x, corner.y - before.y);
  const lenAfter = Math.hypot(after.x - corner.x, after.y - corner.y);
  const cap = Math.min(keepBefore > 0 ? lenBefore - keepBefore : lenBefore / 2, keepAfter > 0 ? lenAfter - keepAfter : lenAfter / 2);
  for (const want of CORNER_RADII) {
    const r = Math.min(want, cap);
    if (r < EPS) {
      return undefined;
    }
    const bend = cornerBend(toward(corner, before, r), corner, toward(corner, after, r));
    if (!hits(bend, obs)) {
      return bend;
    }
  }
  return undefined;
}

/**
 * The search's orthogonal skeleton as drawn segments (bw-gkqm.3): runs stay flat, and each corner
 * is rounded by a cubic ({@link fitBend}), so the lanes graph still draws cubics at its bends.
 */
function roundCorners(pts: readonly Pt[], obs: readonly Obstacle[]): Seg[] {
  const segs: Seg[] = [];
  let at = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const corner = pts[i];
    if (i === pts.length - 1) {
      segs.push(flatRun(at, corner));
      break;
    }
    const bend = fitBend(pts[i - 1], corner, pts[i + 1], obs);
    if (!bend) {
      segs.push(flatRun(at, corner));
      at = corner;
      continue;
    }
    if (Math.hypot(bend.p0.x - at.x, bend.p0.y - at.y) > EPS) {
      segs.push(flatRun(at, bend.p0));
    }
    segs.push(bend);
    at = bend.p3;
  }
  return segs;
}

const isH = (s: Seg): boolean => s.flat && s.p0.y === s.p3.y && s.p0.x !== s.p3.x;
const isV = (s: Seg): boolean => s.flat && s.p0.x === s.p3.x && s.p0.y !== s.p3.y;

/**
 * Rounds the right-angle joints *between* hops (bw-gkqm.9): {@link roundCorners} only sees one search's own
 * skeleton, so where a search hop turns off a column's flat run, or onto one, the corner stayed sharp -- and with
 * bundling that joint is often exactly where a mate merges onto or splits off a trunk, the point a reader has to
 * see. Rounded the same way, by {@link fitBend}. `segs` starts and ends with the edge's stubs (bw-gkqm.8): a joint
 * with either one rounds only as far as leaves {@link RUN_PAD} of it straight, and may cut into its own card's margin
 * to do so -- the stub crosses that margin anyway, and the curve stays at least RUN_PAD off the card.
 */
function roundJoins(segs: readonly Seg[], obs: readonly Obstacle[]): Seg[] {
  const out: Seg[] = [];
  const others = obs.filter((o) => !o.own);
  for (const [i, s] of segs.entries()) {
    const prev = out[out.length - 1];
    if (!prev || !((isH(prev) && isV(s)) || (isV(prev) && isH(s))) || Math.hypot(prev.p3.x - s.p0.x, prev.p3.y - s.p0.y) > EPS) {
      out.push(s);
      continue;
    }
    const stub = i === 1 || i === segs.length - 1;
    const bend = fitBend(prev.p0, s.p0, s.p3, relevantRects(prev.p0, s.p3, stub ? others : obs), i === 1 ? RUN_PAD : 0, i === segs.length - 1 ? RUN_PAD : 0);
    if (!bend) {
      out.push(s);
      continue;
    }
    out[out.length - 1] = flatRun(prev.p0, bend.p0);
    out.push(bend, flatRun(bend.p3, s.p3));
  }
  return out;
}

/**
 * A hop between two points (bw-gkqm.3): the direct cubic when it clears, else the full grid search.
 * The common case (adjacent columns, nothing in the way) stays the exact legacy shape; everything
 * else gets a real search instead of a fixed menu of per-hop shapes.
 */
function hop(a: Pt, b: Pt, obs: readonly Obstacle[], reserved: Reservations, owner: Owner): Seg[] {
  if (Math.hypot(b.x - a.x, b.y - a.y) < EPS) {
    return []; // the two stubs meet head on, straight across a narrow gutter (bw-gkqm.8)
  }
  const relevant = relevantRects(a, b, obs);
  const c = cubic(a, b);
  if (!hits(c, relevant)) {
    return [c];
  }
  return search(a, b, obs, reserved, owner);
}

/**
 * Every Y a column is free at, merged into bands (bw-gkqm.3): at rev-4's 8px row gap consecutive
 * rows' grown ranges overlapped, so a column's cards merged into one solid blocked span with only
 * the two outer bands -- above everything, below everything -- left clear. Since bw-gkqm.8's 24px
 * gap they exactly touch, and touching ranges still merge: a column skip still runs above or below
 * the whole column, and only a hop's search uses the one line between two rows. A real per-column
 * search considers both outer bands, not just the nearest card's own top/bottom.
 */
function clearBands(colX: number, obs: readonly Obstacle[]): Array<[number, number]> {
  const blocked = obs
    .filter((o) => o.cx === colX)
    .map((o): [number, number] => [o.y0, o.y1])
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
 * the nearest band edge, each tried outward in {@link LANE_STEPS} so a reserved line (an unrelated
 * edge already skipping this same column on this same row) doesn't force a detour around the column
 * when the next row over is just as clear. A bundle-mate's run across the column (bw-gkqm.9) wins
 * over a free line up to {@link BUNDLE_PULL} px nearer, so mates cross it as one trunk.
 */
function pickColumnY(y: number, bands: readonly (readonly [number, number])[], colX: number, reserved: Reservations, owner: Owner): number {
  const loX = colX - RUN_PAD;
  const hiX = colX + CARD_W + RUN_PAD;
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
  const usable = uniq.map((cand) => ({ cand, use: reserved.useH(loX, hiX, cand, owner) })).filter((c) => c.use !== 'foreign');
  if (usable.length === 0) {
    return uniq[0] ?? y;
  }
  const mate = usable.find((c) => c.use === 'mate');
  return mate && Math.abs(mate.cand - y) <= Math.abs(usable[0].cand - y) + BUNDLE_PULL ? mate.cand : usable[0].cand;
}

const d3 = (n: number): string => String(Math.round(n * 1000) / 1000);

function pathData(segs: readonly Seg[]): string {
  let d = `M ${d3(segs[0].p0.x)} ${d3(segs[0].p0.y)}`;
  for (const s of segs) {
    d += s.flat ? ` L ${d3(s.p3.x)} ${d3(s.p3.y)}` : ` C ${d3(s.p1.x)} ${d3(s.p1.y)}, ${d3(s.p2.x)} ${d3(s.p2.y)}, ${d3(s.p3.x)} ${d3(s.p3.y)}`;
  }
  return d;
}

/** A route's length by its control polygons: exact for flat runs, an upper bound for cubics -- enough to rank routes by. */
function drawnLength(segs: readonly Seg[]): number {
  return segs.reduce((sum, s) => sum + Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) + Math.hypot(s.p3.x - s.p2.x, s.p3.y - s.p2.y), 0);
}

/** Reserves every flat segment of `segs` in `reserved` as `owner`'s, with its direction of travel, for whichever edges route after this one. */
function reserveSegments(segs: readonly Seg[], reserved: Reservations, owner: Owner): void {
  for (const s of segs) {
    if (!s.flat) {
      continue;
    }
    if (s.p0.y === s.p3.y && s.p0.x !== s.p3.x) {
      reserved.add('h', { coord: s.p0.y, lo: Math.min(s.p0.x, s.p3.x), hi: Math.max(s.p0.x, s.p3.x), dir: s.p3.x > s.p0.x ? 1 : -1, from: owner.from, to: owner.to });
    } else if (s.p0.x === s.p3.x && s.p0.y !== s.p3.y) {
      reserved.add('v', { coord: s.p0.x, lo: Math.min(s.p0.y, s.p3.y), hi: Math.max(s.p0.y, s.p3.y), dir: s.p3.y > s.p0.y ? 1 : -1, from: owner.from, to: owner.to });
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
 * assignment instead of a hash guess. Every route keeps the margin from its own two cards too (bw-gkqm.8), crossing
 * it only on a stub straight out of the blocker's right edge and one straight into the dependent's left edge, so it
 * never runs along either card's border; it may come within half a narrow gutter's width of the cards lining one of
 * its {@link approachZones}. Pure: no DOM.
 */
function planEdge(fromId: string, toId: string, cards: ReadonlyMap<string, PlacedTile>, reserved: Reservations): { segments: Seg[]; end: Pt } {
  const from = cards.get(fromId)!;
  const to = cards.get(toId)!;
  const obs = obstaclesFor(fromId, toId, cards);
  const owner: Owner = { from: fromId, to: toId };
  const start = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
  const end = { x: to.x, y: to.y + CARD_H / 2 };
  // Each stub spans its card's margin on that side: EDGE_MARGIN, or an approach zone's half-width (both >= RUN_PAD).
  const zones = approachZones(from, to);
  const out = { x: start.x + (zones.find((z) => z.lo === start.x)?.margin ?? EDGE_MARGIN), y: start.y };
  const into = { x: end.x - (zones.find((z) => z.hi === end.x)?.margin ?? EDGE_MARGIN), y: end.y };

  if (end.x < start.x) {
    return { segments: roundJoins([flatRun(start, out), ...hop(out, into, obs, reserved, owner), flatRun(into, end)], obs), end };
  }

  const segments: Seg[] = [flatRun(start, out)];
  let at = out;
  for (const colX of LANE_COLUMN_X) {
    if (colX < start.x || colX + CARD_W > end.x) {
      continue;
    }
    const bands = clearBands(colX, obs);
    const y = pickColumnY(at.y, bands, colX, reserved, owner);
    const enter = { x: colX - RUN_PAD, y };
    const leave = { x: colX + CARD_W + RUN_PAD, y };
    segments.push(...hop(at, enter, obs, reserved, owner), flatRun(enter, leave));
    at = leave;
  }
  segments.push(...hop(at, into, obs, reserved, owner), flatRun(into, end));
  return { segments: roundJoins(segments, obs), end };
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
 * order and each one's flat runs are reserved before the next is planned, so the search itself
 * decides who shares a line: bundle-mates ride one trunk, unrelated edges keep off it and at least
 * {@link MIN_SEPARATION} away (bw-gkqm.9). Forward edges go first, by `from>to` id; backward loops
 * go last, shortest solo route first, so the loop nearest the grid takes the inner lane and longer
 * ones nest around it instead of crossing it. The view, the gallery and the metrics all route a
 * whole graph at once, so they call this rather than {@link routeEdge} in a loop.
 */
export function routeEdges(edges: readonly { from: string; to: string }[], cards: ReadonlyMap<string, PlacedTile>): Map<string, Route> {
  const backward = (e: { from: string; to: string }): boolean => cards.get(e.to)!.x < cards.get(e.from)!.x + CARD_W;
  const ordered = [...edges]
    .filter((e) => cards.has(e.from) && cards.has(e.to))
    .map((e) => ({ e, key: `${e.from}>${e.to}`, loop: backward(e), solo: backward(e) ? drawnLength(planEdge(e.from, e.to, cards, NO_RESERVATIONS).segments) : 0 }))
    .sort((a, b) => Number(a.loop) - Number(b.loop) || a.solo - b.solo || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((o) => o.e);
  const reserved = new Reservations();
  const out = new Map<string, Route>();
  for (const e of ordered) {
    const { segments, end } = planEdge(e.from, e.to, cards, reserved);
    out.set(`${e.from}>${e.to}`, { segments, d: pathData(segments), end });
    reserveSegments(segments, reserved, e);
  }
  return out;
}
