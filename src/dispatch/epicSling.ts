/**
 * Sling epic (bw-fuzw): which beads a stack is made of, and what still holds one back. Pure; no I/O.
 *
 * Gas Town stages a convoy into waves and a patrol slings each wave as it frees up. Here the epic and
 * its `blocks` edges already are the stack: Sling epic queues every child at once, blockers first, and
 * the wait queue (waitQueue.ts), which already runs on every snapshot change, starts each one as its
 * blockers close.
 */

import { Issue } from '../backend/types';
import { isDispatchLabel } from './conventions';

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
 * The beads Sling epic slings for `epicId`, in sling order: its open direct children that are work (not
 * an epic or decision) and not already dispatched, each after the children it is blocked by. Within a
 * wave, more urgent priority first, then id. A cycle cannot be ordered, so its beads follow in the same
 * tie order; each id appears once.
 */
export function epicSlingIds(all: readonly Issue[], epicId: string): string[] {
  const set = all.filter(
    (i) => i.parent === epicId && i.status === 'open' && !NOT_SLINGABLE_TYPES.has(i.issueType) && !(i.labels ?? []).some(isDispatchLabel),
  );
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
