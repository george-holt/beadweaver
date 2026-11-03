/**
 * The one definition of "this bead's session is live" and "this bead uses a session slot" (bw-tugu).
 *
 * Four callers used to answer this from their own sources (the wait queue, the launcher, the model and the
 * reconciler), so they could disagree: a free slot the wait queue saw and the launcher then refused. All four
 * now call these, with one input set: the beads with a registered, un-ended session terminal. A Claude session
 * file never decides a slot (a terminal whose file says ended still holds one; a file with no terminal holds
 * none); files only add to the *display/reconcile* notion of live, via `liveSessionIds`.
 */

import { Issue } from '../backend/types';
import { LABEL_RETRYING, LABEL_RUNNING } from './conventions';

/** Beads that have a registered session terminal which has not ended (`TerminalSessions.terminalSessions()`). */
export type TerminalSet = ReadonlySet<string> | ((beadId: string) => boolean);

function hasTerminal(terminals: TerminalSet | undefined, id: string): boolean {
  return terminals === undefined ? false : typeof terminals === 'function' ? terminals(id) : terminals.has(id);
}

/**
 * Whether `issue` counts against the session cap: not closed, and either labelled `dispatch-running` /
 * `dispatch-retrying` or holding a live session terminal (bw-eptd.2: a session waiting on the human, or idle
 * after its handoff, still holds its slot whatever its label says).
 */
export function usesSlot(issue: Issue, terminals?: TerminalSet): boolean {
  if (issue.status === 'closed') {
    return false;
  }
  return (issue.labels ?? []).some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING) || hasTerminal(terminals, issue.id);
}

/** How many of `issues` use a slot. */
export function slotsUsed(issues: readonly Issue[], terminals?: TerminalSet): number {
  return issues.filter((i) => usesSlot(i, terminals)).length;
}

/**
 * Ids with a live session for display and reconciling: a session terminal, plus sessions only a Claude session
 * file shows. The terminal part is the same set `usesSlot` reads.
 */
export function liveSessionIds(terminals: Iterable<string>, fileLive: Iterable<string> = []): Set<string> {
  return new Set([...terminals, ...fileLive]);
}
