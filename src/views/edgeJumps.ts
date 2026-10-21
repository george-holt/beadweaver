import { PlacedTile } from './dispatchGraphModel';
import { Route, Seg, Stub, fromStub, toStub } from './dispatchEdges';

/**
 * Arc jumps over a crossing (bw-gkqm.3): "line jumps" in Visio, "bridges" in yFiles. Computed on
 * the orthogonal skeleton before any corner rounding, as a pure function of the drawn routes --
 * whatever a caller passes in, which for this bead is every edge's full {@link Route}, since the
 * lanes graph has no stub/reveal mechanism yet (bw-gkqm.4). Only a horizontal run ever jumps; the
 * vertical run it crosses is drawn unchanged.
 */
export const JUMP_R = 5;

/** Float slack, matching dispatchEdges' own. */
const EPS = 1e-6;

/** One arc on `key`'s horizontal run at `y`, spanning `x1` to `x2` (already widened by {@link JUMP_R} past the outermost crossing it covers). */
export interface Jump {
  key: string;
  y: number;
  x1: number;
  x2: number;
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

/**
 * Every jump arc across `routes` (bw-gkqm.3): for each horizontal run, every vertical run of a
 * *different* edge that crosses it strictly in its interior, filtered to drop any crossing within
 * {@link JUMP_R} of a corner, an endpoint or the arrowhead dot on the jumping edge's own path (no
 * room there for a clean arc), then merged into one wider jump wherever two surviving crossings on
 * the same run are closer than `2*JUMP_R` apart.
 */
export function computeJumps(routes: ReadonlyMap<string, Route>): Jump[] {
  const entries = [...routes.entries()];
  const jumps: Jump[] = [];
  for (const [keyH, routeH] of entries) {
    const corners = ownCorners(routeH);
    for (const h of routeH.segments) {
      if (!isHorizontal(h)) {
        continue;
      }
      const hLo = Math.min(h.p0.x, h.p3.x);
      const hHi = Math.max(h.p0.x, h.p3.x);
      const crossXs: number[] = [];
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
          if (v.p0.x > hLo + EPS && v.p0.x < hHi - EPS && h.p0.y > vLo + EPS && h.p0.y < vHi - EPS) {
            crossXs.push(v.p0.x);
          }
        }
      }
      const kept = crossXs
        .filter((x) => !corners.some((c) => Math.abs(c.y - h.p0.y) < EPS && Math.abs(c.x - x) < JUMP_R))
        .sort((a, b) => a - b);
      if (kept.length === 0) {
        continue;
      }
      let lo = kept[0];
      let hi = kept[0];
      for (let i = 1; i < kept.length; i++) {
        if (kept[i] - hi < 2 * JUMP_R) {
          hi = kept[i];
        } else {
          jumps.push({ key: keyH, y: h.p0.y, x1: lo - JUMP_R, x2: hi + JUMP_R });
          lo = kept[i];
          hi = kept[i];
        }
      }
      jumps.push({ key: keyH, y: h.p0.y, x1: lo - JUMP_R, x2: hi + JUMP_R });
    }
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
  const mine = jumps.filter((j) => j.key === key);
  if (mine.length === 0) {
    return route.d;
  }
  let d = `M ${d3(route.segments[0].p0.x)} ${d3(route.segments[0].p0.y)}`;
  for (const s of route.segments) {
    if (!s.flat) {
      d += ` C ${d3(s.p1.x)} ${d3(s.p1.y)}, ${d3(s.p2.x)} ${d3(s.p2.y)}, ${d3(s.p3.x)} ${d3(s.p3.y)}`;
      continue;
    }
    const onThisRun = isHorizontal(s) ? mine.filter((j) => j.y === s.p0.y && j.x1 >= Math.min(s.p0.x, s.p3.x) - EPS && j.x2 <= Math.max(s.p0.x, s.p3.x) + EPS) : [];
    if (onThisRun.length === 0) {
      d += ` L ${d3(s.p3.x)} ${d3(s.p3.y)}`;
      continue;
    }
    const forward = s.p3.x > s.p0.x;
    const ordered = [...onThisRun].sort((a, b) => (forward ? a.x1 - b.x1 : b.x2 - a.x2));
    for (const j of ordered) {
      const [enterX, leaveX] = forward ? [j.x1, j.x2] : [j.x2, j.x1];
      d += ` L ${d3(enterX)} ${d3(s.p0.y)}`;
      const r = Math.abs(j.x2 - j.x1) / 2;
      // SVG's y points down, so a clockwise sweep (1) left-to-right bows up the screen.
      const sweep = forward ? 1 : 0;
      d += ` A ${d3(r)} ${d3(r)} 0 0 ${sweep} ${d3(leaveX)} ${d3(s.p0.y)}`;
    }
    d += ` L ${d3(s.p3.x)} ${d3(s.p3.y)}`;
  }
  return d;
}
