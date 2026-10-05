import { Issue } from '../backend/types';
import { checkEligibility } from '../dispatch/eligibility';
import { computeGraph } from '../dispatch/model/graph';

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

/**
 * The v0 queue: `ready` (bd ready, rule 1 of the eligibility check) split by `checkEligibility`,
 * each half ranked by effective priority, then unblock count, then age, then id. The graph inputs
 * (`computeGraph`) are computed over `all`; planner judgments are not part of v0 (docs/design/lite-v0.md). Pure.
 */
export function buildQueue(ready: readonly Issue[], all: readonly Issue[], now: number): Queue {
  const { eligible, ineligible } = checkEligibility(ready);

  const graph = computeGraph(all, () => false);

  const entry = (issue: Issue): QueueEntry => {
    const g = graph.get(issue.id);
    const effectivePriority = g?.effectivePriority ?? issue.priority;
    const priorityFrom = g?.priorityFrom;
    const created = issue.createdAt ? Date.parse(issue.createdAt) : NaN;
    const ageDays = Number.isNaN(created) ? undefined : Math.max(0, Math.floor((now - created) / DAY_MS));
    const unblocks = g?.unblockCount ?? 0;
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
