import { PlacedTile } from './dispatchGraphModel';
import { Route, Seg, Stub, fromStub, toStub } from './dispatchEdges';

/**
 * Arc jumps over a crossing (bw-gkqm.3): "line jumps" in Visio, "bridges" in yFiles. Computed on
 * the orthogonal skeleton before any corner rounding, as a pure function of the drawn routes --
 * whatever a caller passes in, which for this bead is every edge's full {@link Route}, since the
 * lanes graph has no stub/reveal mechanism yet (bw-gkqm.4). The horizontal run jumps and the vertical
 * run it crosses is drawn unchanged -- unless the horizontal one has no room there, when the vertical
 * one jumps instead (bw-gkqm.9).
 */
export const JUMP_R = 5;

/** Float slack, matching dispatchEdges' own. */
const EPS = 1e-6;

/**
 * One arc on a straight run of every edge in `keys`: one key for a lone edge, every mate riding the run for a bundle
 * (bw-gkqm.9), which draws one arc, not one per edge. `axis` is the run's: an arc on a horizontal run sits at
 * y = `line` and spans x `lo` to `hi`; on a vertical run (bw-gkqm.9), at x = `line` spanning y `lo` to `hi`. The span
 * is already widened by {@link JUMP_R} past the outermost crossing it covers.
 */
export interface Jump {
  keys: string[];
  axis: 'h' | 'v';
  line: number;
  lo: number;
  hi: number;
}

interface Pt {
  x: number;
  y: number;
}

/** Every point the route's own path turns or ends at: a jump may not sit within {@link JUMP_R} of one of these on its own run. */
function ownCorners(route: Route): Pt[] {
  const pts: Pt[] = [route.segments[0].p0];
  for (const s of route.segments) {
    pts.push(s.p3);
  }
  return pts;
}

const isHorizontal = (s: Seg): boolean => s.flat && s.p0.y === s.p3.y && s.p0.x !== s.p3.x;
const isVertical = (s: Seg): boolean => s.flat && s.p0.x === s.p3.x && s.p0.y !== s.p3.y;

/** Whether `route` has room for an arc at `at` on its run along `axis` at `line`: no corner, endpoint or arrowhead dot of its own within {@link JUMP_R}. */
function roomAt(corners: readonly Pt[], axis: 'h' | 'v', line: number, at: number): boolean {
  return !corners.some((c) => (axis === 'h' ? Math.abs(c.y - line) < EPS && Math.abs(c.x - at) < JUMP_R : Math.abs(c.x - line) < EPS && Math.abs(c.y - at) < JUMP_R));
}

/**
 * Every jump arc across `routes` (bw-gkqm.3): for each horizontal run, every vertical run of a *different* edge that
 * crosses it strictly in its interior gets an arc on the horizontal run -- unless the horizontal edge has a corner,
 * an endpoint or the arrowhead dot within {@link JUMP_R} there (no room for a clean arc), in which case the arc goes
 * on the vertical run instead, if *it* has room (bw-gkqm.9: dropping the arc left a right-angle crossing a reader
 * could take for a T-junction). Arcs on one run closer than `2*JUMP_R` merge into one wider jump. Edges whose arcs
 * land on exactly the same span -- a bundle's mates riding one trunk across the same line (bw-gkqm.9) -- share one
 * {@link Jump}.
 */
export function computeJumps(routes: ReadonlyMap<string, Route>): Jump[] {
  const entries = [...routes.entries()];
  const corners = new Map(entries.map(([k, r]) => [k, ownCorners(r)]));
  /** Arc positions per edge and run: `key|axis|line|lo|hi` -> crossings along it. */
  const marks = new Map<string, { key: string; axis: 'h' | 'v'; line: number; at: number[] }>();
  const mark = (key: string, axis: 'h' | 'v', s: Seg, at: number): void => {
    const line = axis === 'h' ? s.p0.y : s.p0.x;
    const id = `${key}|${axis}|${line}|${s.p0.x},${s.p0.y}|${s.p3.x},${s.p3.y}`;
    const m = marks.get(id) ?? { key, axis, line, at: [] };
    m.at.push(at);
    marks.set(id, m);
  };
  for (const [keyH, routeH] of entries) {
    for (const h of routeH.segments) {
      if (!isHorizontal(h)) {
        continue;
      }
      const hLo = Math.min(h.p0.x, h.p3.x);
      const hHi = Math.max(h.p0.x, h.p3.x);
      for (const [keyV, routeV] of entries) {
        if (keyV === keyH) {
          continue;
        }
        for (const v of routeV.segments) {
          if (!isVertical(v)) {
            continue;
          }
          const vLo = Math.min(v.p0.y, v.p3.y);
          const vHi = Math.max(v.p0.y, v.p3.y);
          const x = v.p0.x;
          const y = h.p0.y;
          if (!(x > hLo + EPS && x < hHi - EPS && y > vLo + EPS && y < vHi - EPS)) {
            continue;
          }
          if (roomAt(corners.get(keyH)!, 'h', y, x)) {
            mark(keyH, 'h', h, x);
          } else if (roomAt(corners.get(keyV)!, 'v', x, y)) {
            mark(keyV, 'v', v, y);
          }
        }
      }
    }
  }
  const jumps: Jump[] = [];
  const bySpan = new Map<string, Jump>();
  const add = (key: string, axis: 'h' | 'v', line: number, lo: number, hi: number): void => {
    const span = `${axis},${line},${lo},${hi}`;
    const existing = bySpan.get(span);
    if (existing) {
      if (!existing.keys.includes(key)) {
        existing.keys.push(key);
      }
      return;
    }
    const j: Jump = { keys: [key], axis, line, lo, hi };
    bySpan.set(span, j);
    jumps.push(j);
  };
  for (const m of marks.values()) {
    const at = [...new Set(m.at)].sort((a, b) => a - b);
    let lo = at[0];
    let hi = at[0];
    for (let i = 1; i < at.length; i++) {
      if (at[i] - hi < 2 * JUMP_R) {
        hi = at[i];
      } else {
        add(m.key, m.axis, m.line, lo - JUMP_R, hi + JUMP_R);
        lo = at[i];
        hi = at[i];
      }
    }
    add(m.key, m.axis, m.line, lo - JUMP_R, hi + JUMP_R);
  }
  return jumps;
}

const stubRoute = (s: Stub): Route => ({ segments: s.segments, d: s.d, end: s.segments[s.segments.length - 1].p3 });

/**
 * What the lanes graph actually draws, keyed for {@link computeJumps} (bw-gkqm.3 with bw-gkqm.4's stubs): an
 * expanded edge's full route under its own `from>to` key; a collapsed cross-epic edge's two at-rest stubs under
 * `from>to#from` and `from>to#to`, and never its hidden full path, so nothing jumps over a line that isn't there.
 */
export function drawnSkeletons(
  edges: readonly { from: string; to: string }[],
  routes: ReadonlyMap<string, Route>,
  cards: ReadonlyMap<string, PlacedTile>,
  expanded: (key: string) => boolean,
): Map<string, Route> {
  const out = new Map<string, Route>();
  for (const e of edges) {
    const key = `${e.from}>${e.to}`;
    const route = routes.get(key);
    if (!route) {
      continue;
    }
    if (expanded(key)) {
      out.set(key, route);
    } else {
      out.set(`${key}#from`, stubRoute(fromStub(e.from, cards)));
      out.set(`${key}#to`, stubRoute(toStub(e.to, cards)));
    }
  }
  return out;
}

const d3 = (n: number): string => String(Math.round(n * 1000) / 1000);

/**
 * `route`'s own `d` string, bumping an upward semicircular arc into every one of `jumps` that
 * belongs to `key` (bw-gkqm.3): a drawing-only transform, kept out of {@link Route} itself so the
 * length and bend metrics (epic's own bend/length scoring, bw-gkqm.2) stay exactly what they were
 * before jumps existed -- a jump is a bump on a run, not a change of route.
 */
export function pathWithJumps(key: string, route: Route, jumps: readonly Jump[]): string {
  const mine = jumps.filter((j) => j.keys.includes(key));
  if (mine.length === 0) {
    return route.d;
  }
  let d = `M ${d3(route.segments[0].p0.x)} ${d3(route.segments[0].p0.y)}`;
  for (const s of route.segments) {
    if (!s.flat) {
      d += ` C ${d3(s.p1.x)} ${d3(s.p1.y)}, ${d3(s.p2.x)} ${d3(s.p2.y)}, ${d3(s.p3.x)} ${d3(s.p3.y)}`;
      continue;
    }
    const axis = isHorizontal(s) ? 'h' : isVertical(s) ? 'v' : undefined;
    // Position along the run, and the run's fixed line, for this axis.
    const along = (p: Pt): number => (axis === 'h' ? p.x : p.y);
    const line = axis === 'h' ? s.p0.y : s.p0.x;
    const onThisRun =
      axis === undefined ? [] : mine.filter((j) => j.axis === axis && j.line === line && j.lo >= Math.min(along(s.p0), along(s.p3)) - EPS && j.hi <= Math.max(along(s.p0), along(s.p3)) + EPS);
    if (onThisRun.length === 0) {
      d += ` L ${d3(s.p3.x)} ${d3(s.p3.y)}`;
      continue;
    }
    const forward = along(s.p3) > along(s.p0);
    const pt = (t: number): string => (axis === 'h' ? `${d3(t)} ${d3(line)}` : `${d3(line)} ${d3(t)}`);
    const ordered = [...onThisRun].sort((a, b) => (forward ? a.lo - b.lo : b.hi - a.hi));
    for (const j of ordered) {
      const [enter, leave] = forward ? [j.lo, j.hi] : [j.hi, j.lo];
      d += ` L ${pt(enter)}`;
      const r = (j.hi - j.lo) / 2;
      // SVG's y points down, so a clockwise sweep (1) bows a left-to-right run up the screen and a downward run
      // to the right: horizontal arcs always bow up, vertical ones always to the right.
      const sweep = forward ? 1 : 0;
      d += ` A ${d3(r)} ${d3(r)} 0 0 ${sweep} ${pt(leave)}`;
    }
    d += ` L ${d3(s.p3.x)} ${d3(s.p3.y)}`;
  }
  return d;
}
