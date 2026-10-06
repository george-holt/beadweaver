/**
 * Goal-back planner (bw-1wr.11, docs/design/planning-views.md §Goal-back): pick a target, get back
 * exactly its transitive unfinished blockers, arranged into waves capped at a slot count, plus what
 * the route leaves untouched. Pure, and shaped around the `unmet` edges graph.ts already resolves to
 * open `blocks` targets (`GraphMetrics.unmet`), so a caller feeds it the same edges and the two views
 * can never disagree about what blocks what.
 */

export interface GoalBackNode {
  id: string;
  /** This node's open `blocks` targets, as graph.ts's `GraphMetrics.unmet` gives them. */
  unmet: readonly string[];
}

export interface GoalBackResult {
  target: string;
  /** The target's transitive unfinished blockers, sorted by id. The target itself is not included. */
  route: string[];
  /**
   * `route` partitioned into waves: wave n's beads have every route blocker in an earlier wave (or
   * off the route), and no wave exceeds `slots`. A cycle among route beads (should not occur, since
   * `unmet` only ever names open beads a real `blocks` edge targets) is placed by id rather than
   * left to loop forever.
   */
  waves: string[][];
  /** Nodes that are neither the target nor on the route. */
  untouched: number;
}

export function computeGoalBack(nodes: readonly GoalBackNode[], targetId: string, slots: number): GoalBackResult {
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const seen = new Set<string>([targetId]);
  const route: string[] = [];
  const stack = [...(byId.get(targetId)?.unmet ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (!seen.has(id)) {
      seen.add(id);
      route.push(id);
      const n = byId.get(id);
      if (n) {
        stack.push(...n.unmet);
      }
    }
  }
  route.sort();
  const inRoute = new Set(route);

  const cap = Math.max(1, slots);
  const placed = new Set<string>();
  const waves: string[][] = [];
  let remaining = route;
  while (remaining.length > 0) {
    const eligible = remaining.filter((id) => (byId.get(id)?.unmet ?? []).every((dep) => !inRoute.has(dep) || placed.has(dep)));
    const pool = eligible.length > 0 ? eligible : remaining;
    const wave = [...pool].sort().slice(0, cap);
    wave.forEach((id) => placed.add(id));
    waves.push(wave);
    remaining = remaining.filter((id) => !placed.has(id));
  }

  const untouched = nodes.filter((n) => n.id !== targetId && !inRoute.has(n.id)).length;
  return { target: targetId, route, waves, untouched };
}
