import { Issue } from '../backend/types';
import { isDispatchLabel } from '../dispatch/conventions';
import { checkEligibility } from '../dispatch/eligibility';

export interface QueueEntry {
  id: string;
  title: string;
  /** The bead's own priority (0 most urgent). */
  priority: number;
  /** The most urgent priority among the bead and everything it transitively blocks. */
  effectivePriority: number;
  /** Set when effectivePriority is more urgent than priority: the waiting bead it comes from. */
  priorityFrom?: string;
  /** Open beads transitively waiting on this one. */
  unblocks: number;
  /** Whole days since the bead was created; unset when bd gave no creation time. */
  ageDays?: number;
  /** "Why this bead": the ranking inputs in words. */
  why: string;
}

export interface IneligibleQueueEntry extends QueueEntry {
  reasons: string[];
  /** The bead lacks acceptance criteria: for the human to fix, not to launch. */
  flagged: boolean;
}

export interface Queue {
  eligible: QueueEntry[];
  ineligible: IneligibleQueueEntry[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The dependency type that means "waits on". Other types (parent-child, related) are not queue inputs. */
const BLOCKS = 'blocks';

/**
 * The v0 queue: `ready` (bd ready, rule 1 of the eligibility check) split by `checkEligibility`,
 * each half ranked by effective priority, then unblock count, then age, then id. The graph inputs
 * are computed over `all`; planner judgments are not part of v0 (docs/design/lite-v0.md). Pure.
 */
export function buildQueue(ready: readonly Issue[], all: readonly Issue[], now: number): Queue {
  const held = all.filter((b) => b.status !== 'closed' && (b.labels ?? []).some(isDispatchLabel));
  const { eligible, ineligible } = checkEligibility(ready, held);

  // waiters.get(x) = open beads with a `blocks` dependency on x.
  const open = new Map(all.filter((b) => b.status !== 'closed').map((b) => [b.id, b]));
  const waiters = new Map<string, Issue[]>();
  for (const b of open.values()) {
    for (const d of b.dependencies) {
      if (d.type === BLOCKS) {
        waiters.set(d.dependsOnId, [...(waiters.get(d.dependsOnId) ?? []), b]);
      }
    }
  }

  const entry = (issue: Issue): QueueEntry => {
    const seen = new Set<string>([issue.id]);
    const stack = [...(waiters.get(issue.id) ?? [])];
    let effectivePriority = issue.priority;
    let priorityFrom: string | undefined;
    while (stack.length > 0) {
      const w = stack.pop()!;
      if (seen.has(w.id)) {
        continue;
      }
      seen.add(w.id);
      if (w.priority < effectivePriority || (w.priority === effectivePriority && priorityFrom !== undefined && w.id < priorityFrom)) {
        effectivePriority = w.priority;
        priorityFrom = w.id;
      }
      stack.push(...(waiters.get(w.id) ?? []));
    }
    const created = issue.createdAt ? Date.parse(issue.createdAt) : NaN;
    const ageDays = Number.isNaN(created) ? undefined : Math.max(0, Math.floor((now - created) / DAY_MS));
    const unblocks = seen.size - 1;
    const parts = [priorityFrom ? `P${effectivePriority} via ${priorityFrom}` : `P${effectivePriority}`, `unblocks ${unblocks}`];
    parts.push(ageDays === undefined ? 'age unknown' : `${ageDays} day${ageDays === 1 ? '' : 's'} old`);
    return { id: issue.id, title: issue.title, priority: issue.priority, effectivePriority, priorityFrom, unblocks, ageDays, why: parts.join(', ') };
  };

  const rank = (a: QueueEntry, b: QueueEntry): number =>
    a.effectivePriority - b.effectivePriority ||
    b.unblocks - a.unblocks ||
    (b.ageDays ?? -1) - (a.ageDays ?? -1) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  return {
    eligible: eligible.map(entry).sort(rank),
    ineligible: ineligible
      .map((i) => ({ ...entry(i.issue), reasons: i.reasons.map((r) => r.message), flagged: i.flagged }))
      .sort(rank),
  };
}
