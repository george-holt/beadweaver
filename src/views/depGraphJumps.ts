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
import type { Route, Seg } from './dispatchEdges';
import { JUMP_R, Jump, computeJumps, pathWithJumps } from './edgeJumps';

export { JUMP_R };

/** Below this many screen pixels of radius a jump reads as noise, not an arc: a level drawn that small omits them. */
export const MIN_JUMP_SCREEN_R = 3;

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

function toRoute(points: readonly Pt[]): Route {
  const pts = simplify(points);
  const segments: Seg[] = [];
  for (let i = 1; i < pts.length; i++) {
    segments.push({ p0: pts[i - 1], p1: pts[i - 1], p2: pts[i], p3: pts[i], flat: true });
  }
  return { segments, d: pathFor(points), end: pts[pts.length - 1] };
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
 * or endpoint, nor of anything in `suppress`. `scale` is screen pixels per layout pixel: none at all when
 * `JUMP_R * scale` is under {@link MIN_JUMP_SCREEN_R} (no level is drawn scaled today -- the view's zoom is
 * semantic, `dependencyViewState.ts` -- so callers pass the default).
 */
export function depJumps(pieces: readonly DrawnPiece[], suppress: JumpSuppression = {}, scale = 1): Jump[] {
  if (JUMP_R * scale < MIN_JUMP_SCREEN_R) {
    return [];
  }
  const routes = new Map(pieces.filter((p) => p.points.length >= 2).map((p): [string, Route] => [p.key, toRoute(p.points)]));
  return computeJumps(routes).filter((j) => j.axis === 'h' && !suppressed(j, suppress));
}

/** Each piece's path data, keyed like `pieces`, with {@link depJumps}'s arcs bumped into its horizontal runs; a piece with no arc keeps {@link pathFor}'s exact string. */
export function depPathsWithJumps(pieces: readonly DrawnPiece[], suppress: JumpSuppression = {}, scale = 1): Map<string, string> {
  const jumps = depJumps(pieces, suppress, scale);
  return new Map(pieces.map((p): [string, string] => [p.key, p.points.length >= 2 ? pathWithJumps(p.key, toRoute(p.points), jumps) : pathFor(p.points)]));
}
