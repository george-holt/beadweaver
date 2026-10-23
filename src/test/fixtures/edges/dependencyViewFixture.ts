import { Box, LayoutBead, LayoutEdge, LayoutGroup, Pt } from '../../../views/dependencyLayout';

/** One beads-level fixture for the Dependencies view (bw-gkqm.5): groups, their open beads, and the dependency lines between them. */
export interface DepViewFixture {
  groups: LayoutGroup[];
  beads: LayoutBead[];
  edges: LayoutEdge[];
}

/**
 * Four epics, laid out left to right by ELK's layered algorithm (A -> B -> C -> D, from the chain edges
 * below): one "skip-level" edge per fixture jumps straight from an early epic to a later one, the same
 * shape as the epic's own cited bug (a line running the whole canvas width, through an epic it has nothing
 * to do with, docs/demos/dep-views/screenshots/dependencies-dark.png). Drawn in full, `a2 -> d2` and
 * `a3 -> c3` both pass directly over B's (and, for the first, C's) box and label; the stub rule
 * (`depGraphEdges.ts`) is what keeps them inside their own two ends instead.
 */
export function skipLevelFixture(): DepViewFixture {
  const groups: LayoutGroup[] = [
    { id: 'a', title: 'Epic A' },
    { id: 'b', title: 'Epic B' },
    { id: 'c', title: 'Epic C' },
    { id: 'd', title: 'Epic D' },
  ];
  const beads: LayoutBead[] = [
    { id: 'a1', epic: 'a' },
    { id: 'a2', epic: 'a' },
    { id: 'a3', epic: 'a' },
    { id: 'b1', epic: 'b' },
    { id: 'b2', epic: 'b' },
    { id: 'c1', epic: 'c' },
    { id: 'c2', epic: 'c' },
    { id: 'c3', epic: 'c' },
    { id: 'd1', epic: 'd' },
    { id: 'd2', epic: 'd' },
  ];
  const edges: LayoutEdge[] = [
    { from: 'a1', to: 'b1' },
    { from: 'b1', to: 'c1' },
    { from: 'c1', to: 'd1' },
    { from: 'b2', to: 'c2' },
    { from: 'c2', to: 'd2' },
    // Skip-level: a direct line from an early epic to a later one, bypassing the epic(s) in between.
    { from: 'a2', to: 'd2' },
    { from: 'a3', to: 'c3' },
  ];
  return { groups, beads, edges };
}

/** A beads level as drawn: group boxes and each edge's routed polyline, the shape `layoutBeads` returns. */
export interface DepDrawnFixture {
  groupBoxes: Box[];
  groupOf: Record<string, string>;
  edges: { from: string; to: string; points: Pt[] }[];
}

/**
 * Crossings for bw-gkqm.7's arc jumps, as routed geometry rather than layout input so every jump position is
 * hand-computable (ELK's own routing minimises crossings, so a layout fixture would pin them to its tuning).
 * Three groups in a row, each 200x200, 100px gutters: A at x 0..200, C at 300..500, B at 600..800.
 *
 * - `h1`: A's horizontal run at y = 100, x 20..180, crossed by `v1` (x = 80) and `v2` (x = 88): 8px apart, under
 *   2*JUMP_R, so one merged arc from 75 to 93.
 * - `bent`: A's horizontal run at y = 140 from x 20 to its bend at (150, 140), crossed by `v3` at x = 147 -- 3px
 *   from the bend, under JUMP_R, so the crossing is left plain (and `v3` is not jumped instead).
 * - `skip`: a cross-group edge A -> B, straight across at y = 100 through C, the skip-level shape. Inside C, `cv`
 *   (x = 400, y 50..150) crosses it: drawn only once `skip` is revealed (at rest it is two box-clipped stubs), so
 *   revealing it adds exactly one arc, x 395..405 at y = 100.
 */
export function crossingFixture(): DepDrawnFixture {
  return {
    groupBoxes: [
      { id: 'A', x: 0, y: 0, w: 200, h: 200 },
      { id: 'C', x: 300, y: 0, w: 200, h: 200 },
      { id: 'B', x: 600, y: 0, w: 200, h: 200 },
    ],
    groupOf: { h1a: 'A', h1b: 'A', v1a: 'A', v1b: 'A', v2a: 'A', v2b: 'A', bentA: 'A', bentB: 'A', v3a: 'A', v3b: 'A', cva: 'C', cvb: 'C', skipA: 'A', skipB: 'B' },
    edges: [
      { from: 'h1a', to: 'h1b', points: [{ x: 20, y: 100 }, { x: 180, y: 100 }] },
      { from: 'v1a', to: 'v1b', points: [{ x: 80, y: 60 }, { x: 80, y: 120 }] },
      { from: 'v2a', to: 'v2b', points: [{ x: 88, y: 60 }, { x: 88, y: 120 }] },
      { from: 'bentA', to: 'bentB', points: [{ x: 20, y: 140 }, { x: 150, y: 140 }, { x: 150, y: 190 }] },
      { from: 'v3a', to: 'v3b', points: [{ x: 147, y: 125 }, { x: 147, y: 175 }] },
      { from: 'cva', to: 'cvb', points: [{ x: 400, y: 50 }, { x: 400, y: 150 }] },
      { from: 'skipA', to: 'skipB', points: [{ x: 190, y: 30 }, { x: 250, y: 30 }, { x: 250, y: 100 }, { x: 700, y: 100 }] },
    ],
  };
}
