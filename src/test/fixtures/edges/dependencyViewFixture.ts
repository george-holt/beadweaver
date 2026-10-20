import { LayoutBead, LayoutEdge, LayoutGroup } from '../../../views/dependencyLayout';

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
