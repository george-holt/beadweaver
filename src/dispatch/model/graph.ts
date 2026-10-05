/**
 * Dependency-graph metrics for the dispatch model (docs/design/dispatch-views.md §9). Pure and
 * cycle-safe. Extracted from the old Queue tab's `buildQueue` (retired in bw-bhmc.4); `deriveDispatch`
 * reads it, and the queue tree is the model's rank, so the two cannot disagree about priority
 * inheritance or unblock counts.
 */

import { Issue } from '../../backend/types';

/** The dependency type that means "waits on". Other types (parent-child, related) are not graph edges. */
export const BLOCKS = 'blocks';

export interface GraphMetrics {
  /** Open beads this one has a `blocks` dependency on, in dependency order. */
  unmet: string[];
  /** 0 with nothing unmet; else the max over unmet blockers of (1 if held, else their wait + 1). */
  wait: number;
  /** 0 for a held bead; otherwise min(3, 1 + wait). Tier 1 is the ready frontier. */
  tier: number;
  /** Transitive unfinished blockers. */
  blockerCount: number;
  /** Open beads transitively waiting on this one, sorted by id. */
  unblocks: string[];
  unblockCount: number;
  /** The most urgent priority among the bead and its unblock set. */
  effectivePriority: number;
  /** Set when effectivePriority is more urgent than the bead's own: the waiting bead it comes from. */
  priorityFrom?: string;
}

/**
 * Metrics for every open (non-closed) bead in `issues`; closed beads are neither blockers nor
 * waiters and get no entry. A blocker is any open bead, whatever its type: that is what `bd ready`
 * does (§4.3). `isHeld` says whether a bead is in a held state, which the wait/tier rule needs.
 * A dependency cycle contributes no extra wait to its own members.
 */
export function computeGraph(issues: readonly Issue[], isHeld: (id: string) => boolean): Map<string, GraphMetrics> {
  const open = new Map<string, Issue>();
  for (const b of [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (b.status !== 'closed') {
      open.set(b.id, b);
    }
  }

  const unmet = new Map<string, string[]>();
  const waiters = new Map<string, string[]>();
  for (const b of open.values()) {
    const mine: string[] = [];
    for (const d of b.dependencies) {
      if (d.type === BLOCKS && open.has(d.dependsOnId) && !mine.includes(d.dependsOnId)) {
        mine.push(d.dependsOnId);
        (waiters.get(d.dependsOnId) ?? waiters.set(d.dependsOnId, []).get(d.dependsOnId)!).push(b.id);
      }
    }
    unmet.set(b.id, mine);
  }

  const reach = (start: string, next: Map<string, string[]>): string[] => {
    const seen = new Set<string>([start]);
    const stack = [...(next.get(start) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (!seen.has(id)) {
        seen.add(id);
        stack.push(...(next.get(id) ?? []));
      }
    }
    seen.delete(start);
    return [...seen].sort();
  };

  const waits = new Map<string, number>();
  const visiting = new Set<string>();
  const waitOf = (id: string): number => {
    const known = waits.get(id);
    if (known !== undefined) {
      return known;
    }
    if (visiting.has(id)) {
      return 0;
    }
    visiting.add(id);
    let wait = 0;
    for (const dep of unmet.get(id)!) {
      wait = Math.max(wait, isHeld(dep) ? 1 : waitOf(dep) + 1);
    }
    visiting.delete(id);
    waits.set(id, wait);
    return wait;
  };

  const out = new Map<string, GraphMetrics>();
  for (const b of open.values()) {
    const unblocks = reach(b.id, waiters);
    let effectivePriority = b.priority;
    let priorityFrom: string | undefined;
    for (const id of unblocks) {
      const p = open.get(id)!.priority;
      if (p < effectivePriority) {
        effectivePriority = p;
        priorityFrom = id;
      }
    }
    const wait = waitOf(b.id);
    out.set(b.id, {
      unmet: unmet.get(b.id)!,
      wait,
      tier: isHeld(b.id) ? 0 : Math.min(3, 1 + wait),
      blockerCount: reach(b.id, unmet).length,
      unblocks,
      unblockCount: unblocks.length,
      effectivePriority,
      priorityFrom,
    });
  }
  return out;
}
