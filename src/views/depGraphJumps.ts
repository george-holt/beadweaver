/**
 * Arc jumps for the Dependencies view (bw-gkqm.7), over the lanes graph's {@link computeJumps}
 * (bw-gkqm.3): "line jumps" in Visio, "bridges" in yFiles, the arc style the human chose on
 * 2026-10-20. ELK's `ORTHOGONAL` routing (`dependencyLayout.ts`) gives every edge an axis-aligned
 * polyline, so a crossing is always one horizontal run meeting one vertical one; the horizontal run
 * bumps up with a semicircle of radius {@link JUMP_R} and the vertical run is drawn unchanged.
 *
 * What differs from the lanes graph: this view's rule is horizontal-only. Where the horizontal run
 * has no room (a bend or an endpoint of its own within {@link JUMP_R}), the crossing is left plain
 * rather than handed to the vertical run, as bw-gkqm.9 does there. And a stub's tip dot and its
 * far-end label (bw-gkqm.5) are suppression points: an arc that would come within {@link JUMP_R} of
 * one is dropped, so a bump never collides with the dot or the text that names the far end.
 *
 * Only what is drawn counts: the caller passes the pieces actually on screen (a same-group edge's
 * full path; a cross-group edge's two stubs at rest, or its full path once revealed), so revealing
 * an edge on hover adds its jumps and hiding it removes them.
 */
import type { Pt } from './dependencyLayout';
import { DEFAULT_ROUTER_OPTIONS } from './depRouter';
import { JUMP_R, Jump, Route, Seg, computeJumps, pathWithJumps } from './edgeJumps';

export { JUMP_R };

/** One polyline as drawn, under a key unique among everything drawn at this level. */
export interface DrawnPiece {
  key: string;
  points: readonly Pt[];
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where no arc may sit within {@link JUMP_R}: stub tip dots (`points`) and stub labels (`rects`). */
export interface JumpSuppression {
  points?: readonly Pt[];
  rects?: readonly Rect[];
}

/** SVG path data for a polyline, straight runs only. */
export function pathFor(points: readonly Pt[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
}

/** `points` without repeated points or collinear midpoints (ELK emits both), so a straight run is one segment and only a real turn counts as a bend. */
function simplify(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) {
      continue;
    }
    const prev = out[out.length - 2];
    if (prev && last && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) {
      out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

/** Largest corner radius of a cross-epic line, the router's own (bw-pmgy), so it turns like an in-epic line. */
const CORNER = DEFAULT_ROUTER_OPTIONS.corner;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const toward = (from: Pt, to: Pt, by: number): Pt => {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: r3(from.x + ((to.x - from.x) * by) / len), y: r3(from.y + ((to.y - from.y) * by) / len) };
};

/**
 * `points` as straight runs joined by quadratic corners (bw-pmgy), each turn rounded up to {@link CORNER} but never
 * past half of either run, like the router's output for an in-epic line. A run of two points is one straight line.
 */
function roundedSegments(points: readonly Pt[]): Seg[] {
  const pts = simplify(points);
  const segments: Seg[] = [];
  let at = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const [b, next] = [pts[i], pts[i + 1]];
    const r = next ? Math.min(CORNER, Math.hypot(b.x - at.x, b.y - at.y) / 2, Math.hypot(next.x - b.x, next.y - b.y) / 2) : 0;
    const enter = r > 0 ? toward(b, at, r) : b;
    if (enter.x !== at.x || enter.y !== at.y) {
      segments.push({ p0: at, p1: at, p2: enter, p3: enter, flat: true });
    }
    if (r > 0) {
      const leave = toward(b, next, r);
      // A quadratic corner at `b` as the cubic that traces it.
      const [c1, c2] = [toward(enter, b, (2 / 3) * Math.hypot(b.x - enter.x, b.y - enter.y)), toward(leave, b, (2 / 3) * Math.hypot(b.x - leave.x, b.y - leave.y))];
      segments.push({ p0: enter, p1: c1, p2: c2, p3: leave, flat: false });
      at = leave;
    } else {
      at = enter;
    }
  }
  return segments;
}

/** SVG path data for a polyline with its corners rounded (bw-pmgy); straight where it never turns, so a line's `M`/`L` form is {@link pathFor}'s. */
export function roundedPathFor(points: readonly Pt[]): string {
  const segments = roundedSegments(points);
  if (segments.length === 0) {
    return pathFor(points);
  }
  return `M${segments[0].p0.x} ${segments[0].p0.y} ` + segments.map((s) => (s.flat ? `L${s.p3.x} ${s.p3.y}` : `C${s.p1.x} ${s.p1.y} ${s.p2.x} ${s.p2.y} ${s.p3.x} ${s.p3.y}`)).join(' ');
}

function toRoute(points: readonly Pt[]): Route {
  const pts = simplify(points);
  const segments = roundedSegments(points);
  return { segments, d: roundedPathFor(points), end: pts[pts.length - 1] };
}

/** Whether `j`'s arc (x `lo`..`hi`, bowing up from y = `line` by its own radius), grown by {@link JUMP_R}, touches a suppression point or rect. */
function suppressed(j: Jump, s: JumpSuppression): boolean {
  const r = (j.hi - j.lo) / 2;
  const box = { x0: j.lo - JUMP_R, x1: j.hi + JUMP_R, y0: j.line - r - JUMP_R, y1: j.line + JUMP_R };
  const hitsPoint = (s.points ?? []).some((p) => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1);
  const hitsRect = (s.rects ?? []).some((q) => q.x < box.x1 && box.x0 < q.x + q.w && q.y < box.y1 && box.y0 < q.y + q.h);
  return hitsPoint || hitsRect;
}

/**
 * Every arc across `pieces` under this view's rules: horizontal runs only, crossings on one run closer than
 * `2*JUMP_R` merged into one wider jump (computeJumps), none within {@link JUMP_R} of the horizontal run's own bend
 * or endpoint, nor of anything in `suppress`. Layout geometry only, never the zoom: a crossing jumps at every
 * scale (bw-trds.4), so where the arcs sit does not change as the view is drawn larger or smaller.
 */
export function depJumps(pieces: readonly DrawnPiece[], suppress: JumpSuppression = {}): Jump[] {
  const routes = new Map(pieces.filter((p) => p.points.length >= 2).map((p): [string, Route] => [p.key, toRoute(p.points)]));
  return computeJumps(routes).filter((j) => j.axis === 'h' && !suppressed(j, suppress));
}

/** Each piece's path data, keyed like `pieces`, with {@link depJumps}'s arcs bumped into its horizontal runs; a piece with no arc keeps {@link pathFor}'s exact string. */
export function depPathsWithJumps(pieces: readonly DrawnPiece[], suppress: JumpSuppression = {}): Map<string, string> {
  const jumps = depJumps(pieces, suppress);
  return new Map(pieces.map((p): [string, string] => [p.key, p.points.length >= 2 ? pathWithJumps(p.key, toRoute(p.points), jumps) : pathFor(p.points)]));
}
