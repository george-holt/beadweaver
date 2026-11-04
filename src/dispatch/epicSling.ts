/**
 * Sling epic (bw-fuzw): which beads a stack is made of, and what still holds one back. Pure; no I/O.
 *
 * Gas Town stages a convoy into waves and a patrol slings each wave as it frees up. Here the epic and
 * its `blocks` edges already are the stack: Sling epic queues every child at once, blockers first, and
 * the wait queue (waitQueue.ts), which already runs on every snapshot change, starts each one as its
 * blockers close.
 */

import { Issue } from '../backend/types';
import { isDispatchLabel, LABEL_HUMAN_ONLY } from './conventions';

/** Dep types that hold a bead back (bd's own blocking set); `parent-child`, `related` and the rest are hierarchy or links. */
export const BLOCKING_DEP_TYPES: ReadonlySet<string> = new Set(['blocks', 'conditional-blocks', 'waits-for']);

/** Children a sling never takes: containers, not work. */
const NOT_SLINGABLE_TYPES: ReadonlySet<string> = new Set(['epic', 'decision']);

/**
 * The ids `issue` is still waiting on: targets of its blocking deps that are in `all` and not closed.
 * A target missing from `all` counts as closed, since `bd list` leaves closed beads out.
 */
export function openBlockers(issue: Issue, all: readonly Issue[]): string[] {
  const status = new Map(all.map((i): [string, string] => [i.id, i.status]));
  return issue.dependencies
    .filter((d) => BLOCKING_DEP_TYPES.has(d.type))
    .map((d) => d.dependsOnId)
    .filter((id) => status.has(id) && status.get(id) !== 'closed');
}

/**
 * What `issue` is really waiting on (bw-ukrn): its own `openBlockers` plus those of its open parent, transitively,
 * since `bd ready` also omits a child of a blocked parent (bw-mmvr) -- the same rule as the model's effective
 * blockers (model/graph.ts). The parent itself is not a blocker; a closed or absent parent, or a parent cycle, adds nothing.
 */
export function effectiveBlockers(issue: Issue, all: readonly Issue[]): string[] {
  const byId = new Map(all.map((i): [string, Issue] => [i.id, i]));
  const out = openBlockers(issue, all);
  const seen = new Set([issue.id]);
  let b = issue;
  for (;;) {
    const pid = b.parent ?? b.dependencies.find((d) => d.type === 'parent-child')?.dependsOnId;
    const parent = pid !== undefined ? byId.get(pid) : undefined;
    if (!parent || parent.status === 'closed' || seen.has(parent.id)) {
      return out;
    }
    seen.add(parent.id);
    out.push(...openBlockers(parent, all).filter((id) => !out.includes(id) && id !== issue.id));
    b = parent;
  }
}

/** Whether Sling epic would take `i`: open, work (not an epic or decision), not already dispatched; human-only is decided separately. */
export function isSlingable(i: Issue): boolean {
  return i.status === 'open' && !NOT_SLINGABLE_TYPES.has(i.issueType) && !(i.labels ?? []).some(isDispatchLabel) && !(i.labels ?? []).includes(LABEL_HUMAN_ONLY);
}

/** `epicId`'s open direct children that are work (not an epic or decision) and not already dispatched. */
function slingableChildren(all: readonly Issue[], epicId: string): Issue[] {
  return all.filter(
    (i) => i.parent === epicId && i.status === 'open' && !NOT_SLINGABLE_TYPES.has(i.issueType) && !(i.labels ?? []).some(isDispatchLabel),
  );
}

const isHumanOnly = (i: Issue): boolean => (i.labels ?? []).includes(LABEL_HUMAN_ONLY);

/**
 * The beads Sling epic slings for `epicId`, in sling order: its open direct children that are work (not
 * an epic or decision), not already dispatched and not human-only (bw-jbnb.9; `epicHumanOnlyIds` names those), each
 * after the children it is blocked by. Within a wave, more urgent priority first, then id. A cycle cannot be ordered,
 * so its beads follow in the same tie order; each id appears once.
 */
export function epicSlingIds(all: readonly Issue[], epicId: string): string[] {
  const set = slingableChildren(all, epicId).filter((i) => !isHumanOnly(i));
  const ids = new Set(set.map((i) => i.id));
  const byTie = (a: Issue, b: Issue) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const waitingOn = new Map(set.map((i): [string, Set<string>] => [i.id, new Set(i.dependencies.filter((d) => BLOCKING_DEP_TYPES.has(d.type) && ids.has(d.dependsOnId)).map((d) => d.dependsOnId))]));
  const order: string[] = [];
  let left = [...set].sort(byTie);
  while (left.length > 0) {
    const wave = left.filter((i) => [...waitingOn.get(i.id)!].every((b) => order.includes(b)));
    // A cycle: nothing in what is left can go first, so take the rest in tie order.
    const next = wave.length > 0 ? wave : left;
    order.push(...next.map((i) => i.id));
    left = left.filter((i) => !next.includes(i));
  }
  return order;
}

/** The children Sling epic skips as human-only (bw-jbnb.9), in id order: those it would otherwise sling. */
export function epicHumanOnlyIds(all: readonly Issue[], epicId: string): string[] {
  return slingableChildren(all, epicId)
    .filter(isHumanOnly)
    .map((i) => i.id)
    .sort();
}

/** One bead's outcome as the Sling epic summary reads it: structurally a `BatchSlingResult` (actions.ts). */
export interface EpicSlingOutcome {
  id: string;
  launched: boolean;
  queued?: boolean;
  reason?: string;
}

/** Sling epic's one summary line (bw-jbnb.9): how many started now versus queued, then the human-only children it skipped, by id. */
export function slingEpicSummary(epicId: string, results: readonly EpicSlingOutcome[]): string {
  const skipped = results.filter((r) => r.reason === 'human-only').map((r) => r.id);
  const tried = results.filter((r) => r.reason !== 'human-only');
  const slung = tried.filter((r) => r.launched);
  const queued = slung.filter((r) => r.queued === true).length;
  // bw-pbhb: Sling epic records every child as queued in one write; the wait queue starts them. Name them, so the count and ids are on screen at once.
  const allQueued = slung.length > 0 && queued === slung.length;
  const head =
    tried.length === 0
      ? `${epicId}: no child to start`
      : allQueued
        ? `${epicId}: queued ${slung.length} of ${tried.length} (${slung.map((r) => r.id).join(', ')}); each starts as its blockers land and a session slot frees`
        : `${epicId}: started ${slung.length} of ${tried.length} (${slung.length - queued} running now, ${queued} queued behind blockers or the session cap)`;
  return skipped.length === 0 ? head : `${head}; skipped human-only ${skipped.join(', ')} (work them with /bead)`;
}
