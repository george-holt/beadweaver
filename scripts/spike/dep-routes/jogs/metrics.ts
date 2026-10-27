// Spike bw-trds.5: what counts as a jog, a wobble and a sharp corner, measured on the drawn geometry.
import type { DepRoutes, RoutedPath } from '../../../../src/views/depRouter';
import { drawnPaths } from '../../../../src/views/depRouteChecks';

/** A vertical run between two corners that turn opposite ways (an S-step), so the line goes on in the same direction. */
export interface Jog {
  path: string;
  x: number;
  y1: number;
  y2: number;
  length: number;
}

export interface JogStats {
  /** Every S-step's vertical run shorter than twice the corner radius: its corners cannot both be full size. */
  short: Jog[];
  /** The visible wobble: an S-step under `wobble` px, a step the eye reads as a misalignment, not as a route. */
  wobbles: Jog[];
  /** Corners drawn with neither leg `sharp` px or longer: they read as a hard 90-degree turn. */
  sharp: number;
  /** All corners drawn. */
  corners: number;
  /** Total drawn line length, curves as their polyline. */
  length: number;
}

export const WOBBLE = 16;
export const SHARP = 8;

const name = (p: RoutedPath) => (p.kind === 'branch' ? `${p.source} -> ${p.target}` : `${p.kind} of ${p.target}`);

export function jogStats(routes: DepRoutes, corner: number): JogStats {
  const short: Jog[] = [];
  const wobbles: Jog[] = [];
  let sharp = 0;
  let corners = 0;
  let length = 0;
  for (const p of drawnPaths(routes)) {
    const pts = p.points;
    for (let i = 1; i + 2 < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const c = pts[i + 1];
      const d = pts[i + 2];
      if (Math.abs(b.x - c.x) > 1e-6 || Math.abs(b.y - c.y) < 1e-6) continue;
      if (Math.abs(a.y - b.y) > 1e-6 || Math.abs(c.y - d.y) > 1e-6) continue;
      if (Math.sign(b.x - a.x) !== Math.sign(d.x - c.x)) continue;
      const jog = { path: name(p), x: b.x, y1: b.y, y2: c.y, length: Math.abs(c.y - b.y) };
      if (jog.length < 2 * corner - 1e-6) short.push(jog);
      if (jog.length < WOBBLE) wobbles.push(jog);
    }
    for (const piece of p.pieces) {
      if (piece.kind === 'L') {
        length += Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y);
        continue;
      }
      corners++;
      // A corner with one long leg (variant (b)'s gentle S) does not read as a hard turn, however short the other.
      const leg = Math.max(Math.hypot(piece.a.x - piece.b.x, piece.a.y - piece.b.y), Math.hypot(piece.c.x - piece.b.x, piece.c.y - piece.b.y));
      if (leg < SHARP) sharp++;
      length += Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y) + Math.hypot(piece.c.x - piece.b.x, piece.c.y - piece.b.y);
    }
  }
  return { short, wobbles, sharp, corners, length };
}
