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
  /** Open beads this one has a `blocks` dependency on, in dependency order, then those its open parent waits on (bd ready omits a child of a blocked parent). */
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
  /**
   * The graph-v4 column depth (rev-4 §2): 0 for a held bead or one with no unmet blocker (Ready or
   * In flight); 1 when every unmet blocker is depth 0 (Next); 2 otherwise (Later — the UI has no
   * column past "2+", so depth does not distinguish how much further below 2 the chain actually
   * runs; `steps` carries that). `depth(b) = 1 + max(depth(blocker))` over open blockers, memoized;
   * a cycle or a chain past 20 steps is guarded by returning 2 (Later) rather than recursing forever.
   */
  depth: number;
  /**
   * The longest chain of open blockers behind this bead, uncapped: 0 with nothing unmet; otherwise
   * 1 + max(steps(blocker)) over open blockers. Cycle-guarded like `wait` (a cycle contributes no
   * extra length to its own members) but never capped the way `depth` is — this is the figure the
   * lanes graph's "Later" column collapses away.
   */
  steps: number;
  /** The members of `unmet` that are themselves whole open epics, rather than a concrete blocking bead. */
  epicWaits: string[];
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

  // bd ready also omits a child of a blocked parent (bw-mmvr): a bead's effective blockers are its
  // own open `blocks` blockers plus its open parent's, transitively. A parent cycle adds nothing.
  const ownBlockers = (b: Issue): string[] => {
    const mine: string[] = [];
    for (const d of b.dependencies) {
      if (d.type === BLOCKS && open.has(d.dependsOnId) && !mine.includes(d.dependsOnId)) {
        mine.push(d.dependsOnId);
      }
    }
    return mine;
  };
  const parentOf = (b: Issue): string | undefined => b.parent ?? b.dependencies.find((d) => d.type === 'parent-child')?.dependsOnId;
  const effective = (b: Issue, seen: Set<string>): string[] => {
    const mine = ownBlockers(b);
    const pid = parentOf(b);
    const parent = pid !== undefined ? open.get(pid) : undefined;
    if (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      for (const id of effective(parent, seen)) {
        if (!mine.includes(id) && id !== b.id) {
          mine.push(id);
        }
      }
    }
    return mine;
  };

  const unmet = new Map<string, string[]>();
  const waiters = new Map<string, string[]>();
  for (const b of open.values()) {
    const mine = effective(b, new Set([b.id]));
    for (const id of mine) {
      (waiters.get(id) ?? waiters.set(id, []).get(id)!).push(b.id);
    }
    unmet.set(b.id, mine);
  }

  // The ids reachable from `start` along `next`, not `start` itself. One walk, no array copies (bw-caec: the old
  // per-bead walk spread and sorted arrays and was 44% of a 3.2 s freeze with 434 open beads).
  const reachSet = (start: string, next: Map<string, string[]>): Set<string> => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      for (const id of next.get(stack.pop()!) ?? []) {
        if (id !== start && !seen.has(id)) {
          seen.add(id);
          stack.push(id);
        }
      }
    }
    return seen;
  };
  const reach = (start: string, next: Map<string, string[]>): string[] => [...reachSet(start, next)].sort();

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

  const DEPTH_GUARD = 20;
  const depths = new Map<string, number>();
  const depthVisiting = new Set<string>();
  const depthOf = (id: string, chain = 0): number => {
    const known = depths.get(id);
    if (known !== undefined) {
      return known;
    }
    const mine = unmet.get(id) ?? [];
    if (isHeld(id) || mine.length === 0) {
      depths.set(id, 0);
      return 0;
    }
    if (chain >= DEPTH_GUARD || depthVisiting.has(id)) {
      return 2; // a cycle or a pathological chain: treat as Later, uncached (not necessarily the true value).
    }
    depthVisiting.add(id);
    let d = 0;
    for (const dep of mine) {
      d = Math.max(d, depthOf(dep, chain + 1));
    }
    depthVisiting.delete(id);
    const result = Math.min(2, d + 1);
    depths.set(id, result);
    return result;
  };

  const steps = new Map<string, number>();
  const stepsVisiting = new Set<string>();
  const stepsOf = (id: string): number => {
    const known = steps.get(id);
    if (known !== undefined) {
      return known;
    }
    if (stepsVisiting.has(id)) {
      return 0; // a cycle contributes no extra length to its own members (same rule as `wait`).
    }
    stepsVisiting.add(id);
    let s = 0;
    for (const dep of unmet.get(id)!) {
      s = Math.max(s, stepsOf(dep) + 1);
    }
    stepsVisiting.delete(id);
    steps.set(id, s);
    return s;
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
    const mine = unmet.get(b.id)!;
    out.set(b.id, {
      unmet: mine,
      wait,
      tier: isHeld(b.id) ? 0 : Math.min(3, 1 + wait),
      blockerCount: reachSet(b.id, unmet).size,
      unblocks,
      unblockCount: unblocks.length,
      effectivePriority,
      priorityFrom,
      depth: depthOf(b.id),
      steps: stepsOf(b.id),
      epicWaits: mine.filter((id) => open.get(id)?.issueType === 'epic'),
    });
  }
  return out;
}

export interface FixPreview {
  /** Transitive open dependents of the closing bead (REACH). */
  reach: string[];
  /** Direct waiters whose only unmet blocker is the closing bead: become eligible once it closes (OPENS). */
  opens: string[];
  /** The rest of REACH whose wait actually drops once the closing bead is gone, but that stay blocked (ADVANCES). */
  advances: string[];
}

/**
 * What closing `closingId` would do to the beads waiting on it, directly or transitively. Simulates
 * the close by re-running `computeGraph` with that bead marked closed, so it inherits the same
 * cycle-safety; a dependent dominated by a different, still-open blocker (its wait does not actually
 * shrink) lands in neither OPENS nor ADVANCES.
 */
export function computeFixPreview(issues: readonly Issue[], isHeld: (id: string) => boolean, closingId: string): FixPreview {
  const before = computeGraph(issues, isHeld);
  const reach = before.get(closingId)?.unblocks ?? [];
  if (reach.length === 0) {
    return { reach: [], opens: [], advances: [] };
  }
  const after = computeGraph(
    issues.map((b) => (b.id === closingId ? { ...b, status: 'closed' } : b)),
    isHeld,
  );
  const opens: string[] = [];
  const advances: string[] = [];
  for (const id of reach) {
    const a = after.get(id);
    if (!a) {
      continue;
    }
    if (a.unmet.length === 0) {
      opens.push(id);
    } else if (a.wait < before.get(id)!.wait) {
      advances.push(id);
    }
  }
  return { reach, opens, advances };
}

/**
 * What landing a whole batch would open (the planner's "When this batch lands", bw-1wr.10): the union of
 * each member's OPENS, minus the batch itself, sorted by id. A waiter held only by two members together is
 * in neither member's OPENS, so it is not counted here either.
 */
export function batchOpens(opensOf: (id: string) => readonly string[], batch: readonly string[]): string[] {
  const members = new Set(batch);
  const out = new Set<string>();
  for (const id of batch) {
    for (const o of opensOf(id)) {
      if (!members.has(o)) {
        out.add(o);
      }
    }
  }
  return [...out].sort();
}
