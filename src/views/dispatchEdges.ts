import { CARD_H, CARD_W, LANE_COLUMN_X, PlacedTile } from './dispatchGraphModel';

/** rev-4 §2 Edges: an edge keeps this far from every card it passes (the card's own two ends excepted). */
export const EDGE_MARGIN = 4;
/** How far a flat run extends past a column's card edges, so the cubics joining it sit in the gutters. */
const RUN_PAD = 6;
/** Float slack: a point on the margin boundary (a flat run at card top-4) is outside it. */
const EPS = 1e-6;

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
}

/** How far a stub reaches from its card before the full path would start. */
export const STUB_LEN = 22;

type Rect = { id: string; x: number; y: number };

const flatRun = (a: Pt, b: Pt): Seg => ({ p0: a, p1: a, p2: b, p3: b, flat: true });

/** Horizontal-tangent cubic `a` to `b` with `dx = max(8, (bx-ax)*0.5)`. */
function cubic(a: Pt, b: Pt): Seg {
  const dx = Math.max(8, (b.x - a.x) * 0.5);
  return { p0: a, p1: { x: a.x + dx, y: a.y }, p2: { x: b.x - dx, y: b.y }, p3: b, flat: false };
}

/**
 * The same hop as an S confined to a 6px strip at the middle of the gap: for gutters too narrow (the 14px
 * between Ready and In flight) for the standard cubic to finish its vertical travel before the next column's
 * card margin begins.
 */
function steep(a: Pt, b: Pt): Seg[] {
  const mid = (a.x + b.x) / 2;
  const s = { x: mid - 3, y: a.y };
  const e = { x: mid + 3, y: b.y };
  return [flatRun(a, s), { p0: s, p1: { x: mid, y: a.y }, p2: { x: mid, y: b.y }, p3: e, flat: false }, flatRun(e, b)];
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

/**
 * A backward edge (the dependent's left-edge x behind the blocker's right-edge x — possible via Needs
 * planning cards, whose column cycles `n % 4` independent of row, or via two same-column cards in the
 * Next/Later buckets, rev-4 §2 is silent on this case): loop above or below every card between the two
 * columns, in the gutters flanking `start` and `end`'s own columns, rather than cut through them. The side
 * (above/below) is whichever needs less vertical travel from `start`. `start` and `end`'s own cards count
 * as obstacles too (bw-gkqm.1): when they share a column, their mid-heights alone don't bound their full
 * extent, so excluding them let the clear row land inside one of the two cards the edge connects.
 */
function backward(start: Pt, end: Pt, rects: readonly Rect[]): Seg[] {
  const lo = end.x - EDGE_MARGIN - RUN_PAD;
  const hi = start.x + EDGE_MARGIN + RUN_PAD;
  const relevant = rects.filter((r) => r.x + CARD_W > lo && r.x < hi);
  const top = Math.min(start.y, end.y, ...relevant.map((r) => r.y)) - EDGE_MARGIN - RUN_PAD;
  const bottom = Math.max(start.y, end.y, ...relevant.map((r) => r.y + CARD_H)) + EDGE_MARGIN + RUN_PAD;
  const clearY = Math.abs(top - start.y) <= Math.abs(bottom - start.y) ? top : bottom;
  const exit = { x: start.x + RUN_PAD, y: start.y };
  const enter = { x: end.x - RUN_PAD, y: end.y };
  return [
    flatRun(start, exit),
    flatRun(exit, { x: exit.x, y: clearY }),
    flatRun({ x: exit.x, y: clearY }, { x: enter.x, y: clearY }),
    flatRun({ x: enter.x, y: clearY }, enter),
    flatRun(enter, end),
  ];
}

/** A hop between two points: the standard cubic, or the steep S when the cubic would clip a card. */
function hop(a: Pt, b: Pt, rects: readonly Rect[], own: ReadonlySet<string>): Seg[] {
  const c = cubic(a, b);
  // Only cards in the hop's x span (grown by the margin and the cubic's control reach) can be hit.
  const lo = Math.min(a.x, b.x) - EDGE_MARGIN - 16;
  const hi = Math.max(a.x, b.x) + EDGE_MARGIN + 16;
  const near = rects.filter((r) => r.x + CARD_W > lo && r.x < hi);
  return hits(c, near, own) ? steep(a, b) : [c];
}

const d3 = (n: number): string => String(Math.round(n * 1000) / 1000);

function pathData(segs: readonly Seg[]): string {
  let d = `M ${d3(segs[0].p0.x)} ${d3(segs[0].p0.y)}`;
  for (const s of segs) {
    d += s.flat ? ` L ${d3(s.p3.x)} ${d3(s.p3.y)}` : ` C ${d3(s.p1.x)} ${d3(s.p1.y)}, ${d3(s.p2.x)} ${d3(s.p2.y)}, ${d3(s.p3.x)} ${d3(s.p3.y)}`;
  }
  return d;
}

/**
 * The route of one blocker-to-dependent edge over the laid-out `cards` (rev-4 §2 Edges): from the blocker's right
 * edge mid-height to the dependent's left edge mid-height. Adjacent columns are one horizontal-tangent cubic. For
 * each column skipped, a free y is picked (the current y if clear, else the nearest card top-4 / bottom+4 outside
 * every card in that column) and the edge runs flat across it between cx-6 and cx+CW+6. Vertical travel therefore
 * happens only in the gutters between columns, which hold no cards. A backward edge (dependent left of its
 * blocker, only possible via Needs planning cards) loops instead, via {@link backward}. Pure: no DOM.
 */
export function routeEdge(fromId: string, toId: string, cards: ReadonlyMap<string, PlacedTile>): Route {
  const from = cards.get(fromId)!;
  const to = cards.get(toId)!;
  const rects: Rect[] = [...cards].map(([id, c]) => ({ id, x: c.x, y: c.y }));
  const own = new Set([fromId, toId]);
  const start = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
  const end = { x: to.x, y: to.y + CARD_H / 2 };

  if (end.x < start.x) {
    const segments = backward(start, end, rects);
    return { segments, d: pathData(segments), end };
  }

  const free = (colX: number, y: number): boolean => !rects.some((r) => r.x === colX && y > r.y - EDGE_MARGIN && y < r.y + CARD_H + EDGE_MARGIN);

  const segments: Seg[] = [];
  let at = start;
  for (const colX of LANE_COLUMN_X) {
    if (colX < start.x || colX + CARD_W > end.x) {
      continue;
    }
    const candidates = [at.y, ...rects.filter((r) => r.x === colX).flatMap((r) => [r.y - EDGE_MARGIN, r.y + CARD_H + EDGE_MARGIN])].filter((y) => free(colX, y));
    const y = candidates.sort((a, b) => Math.abs(a - at.y) - Math.abs(b - at.y))[0] ?? at.y;
    const enter = { x: colX - RUN_PAD, y };
    const leave = { x: colX + CARD_W + RUN_PAD, y };
    segments.push(...hop(at, enter, rects, own), flatRun(enter, leave));
    at = leave;
  }
  segments.push(...hop(at, end, rects, own));
  return { segments, d: pathData(segments), end };
}

/** The stub at the blocker's own end (bw-gkqm.4): a flat run out from its right edge, mid-height, staying
 * well short of the next column and so of any other lane's band. */
export function fromStub(fromId: string, cards: ReadonlyMap<string, PlacedTile>): Stub {
  const from = cards.get(fromId)!;
  const p0 = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
  const p3 = { x: p0.x + STUB_LEN, y: p0.y };
  return { d: pathData([flatRun(p0, p3)]), label: p3 };
}

/** The stub at the dependent's own end (bw-gkqm.4): a flat run out from its left edge, mid-height, mirroring {@link fromStub}. */
export function toStub(toId: string, cards: ReadonlyMap<string, PlacedTile>): Stub {
  const to = cards.get(toId)!;
  const p0 = { x: to.x, y: to.y + CARD_H / 2 };
  const p3 = { x: p0.x - STUB_LEN, y: p0.y };
  return { d: pathData([flatRun(p0, p3)]), label: p3 };
}
