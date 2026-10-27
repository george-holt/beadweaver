// Spike bw-trds.5, variant (a): snap near-aligned beads to one y before routing, so a line between them is straight.
import type { RouterGraph, RouterNode } from '../../../../src/views/depRouter';

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface SnapOptions {
  nodeWidth: number;
  nodeHeight: number;
  /** Ends of an edge closer than this in y are moved onto one y. */
  tolerance: number;
  /** The least vertical gap kept between two boxes whose x ranges overlap (plus this much horizontal margin). */
  gap: number;
}

export interface Snapped {
  graph: RouterGraph & { nodes: RouterNode[] };
  /** Beads moved, and the largest move. */
  moved: number;
  maxMove: number;
}

/**
 * Edges are taken from the most nearly aligned up. Each bead belongs to a row (at first, alone); an edge whose ends
 * are within `tolerance` of each other merges the two rows, the smaller row moving onto the larger one's y (ties:
 * the target's row moves onto the source's). A merge is skipped if any moved box would come within `gap` of a box
 * outside the row that shares its x range. Rows only grow, so a later edge can never undo an earlier snap.
 */
export function snapGraph(graph: RouterGraph, o: SnapOptions): Snapped {
  const nodes = graph.nodes.map((n) => ({ ...n }));
  const index = new Map(nodes.map((n) => [n.id, n]));
  const row = new Map(nodes.map((n) => [n.id, [n]]));
  const original = new Map(nodes.map((n) => [n.id, n.y]));
  const fits = (moving: RouterNode[], y: number) =>
    moving.every((m) =>
      nodes.every((n) => moving.includes(n) || Math.abs(n.x - m.x) >= o.nodeWidth + o.gap || Math.abs(n.y - y) >= o.nodeHeight + o.gap),
    );
  for (;;) {
    const candidates = graph.edges
      .map(([s, t]) => ({ s: index.get(s)!, t: index.get(t)! }))
      .filter(({ s, t }) => row.get(s.id) !== row.get(t.id) && Math.abs(s.y - t.y) <= o.tolerance)
      .sort((a, b) => Math.abs(a.s.y - a.t.y) - Math.abs(b.s.y - b.t.y) || byId(a.s.id, b.s.id) || byId(a.t.id, b.t.id));
    let merged = false;
    for (const { s, t } of candidates) {
      const rs = row.get(s.id)!;
      const rt = row.get(t.id)!;
      const [moving, staying] = rt.length <= rs.length ? [rt, rs] : [rs, rt];
      const y = staying[0].y;
      if (!fits(moving, y)) continue;
      for (const m of moving) m.y = y;
      const joined = [...staying, ...moving];
      for (const m of joined) row.set(m.id, joined);
      merged = true;
      break;
    }
    if (!merged) break;
  }
  let moved = 0;
  let maxMove = 0;
  for (const n of nodes) {
    const d = Math.abs(n.y - original.get(n.id)!);
    if (d > 0) moved++;
    maxMove = Math.max(maxMove, d);
  }
  return { graph: { ...graph, nodes }, moved, maxMove };
}
