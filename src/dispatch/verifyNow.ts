/**
 * Verify now's one decision (bw-eptd.11, docs/design/conventions.md "Verify now"): offered on every open bead, it
 * never silently does nothing. Which of five things it does comes from this one function, and so does the reason
 * text: the Active Beads row tooltip, the palette picker, the notification and the first prompt of a brought-forward
 * session all read it, so they never disagree. No `vscode` import.
 */

import { Issue } from '../backend/types';
import {
  isDispatchLabel,
  isHeld,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  META_DISPATCH_SESSION,
  META_HANDOFF_AT,
  META_VERIFY,
  waitingLabelOf,
} from './conventions';
import type { DispatchItem } from './model/dispatch';
import { verifyOwed } from './reconcile';
import { SESSION_ID } from './retry';

/** What the model knows about the bead that its stored fields do not: whether a session is live, and what it is doing. */
export type VerifyNowFacts = Pick<DispatchItem, 'state' | 'endedNoHandoff'> & { sessionWaiting?: boolean };

/**
 * `recheck`: a bead waiting on you or ready to merge is re-checked as it stands, with no session (bw-eptd.7). `verify`:
 * run it (owed a verify, or ended without a handoff). `working`: a live session is mid-work; leave it alone. `resume`: a
 * session with nothing to re-check is brought forward with `prompt` as its next message. `none`: nothing to verify,
 * re-check or resume. `reason` is the human-facing why, for every kind but `verify` and `recheck`.
 */
export type VerifyNowDecision =
  | { kind: 'recheck' }
  | { kind: 'verify' }
  | { kind: 'working'; reason: string }
  | { kind: 'resume'; reason: string; prompt: string }
  | { kind: 'none'; reason: string };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : String(v).trim());

/** The last verify record (`verify` metadata), if one parses: when it ran, whether it passed, and why not. */
function lastVerify(raw: unknown): { at: string; passed: boolean; reason: string } | undefined {
  let v: unknown = raw;
  if (typeof v === 'string') {
    if (v.trim() === '') {
      return undefined;
    }
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const r = v as { at?: unknown; passed?: unknown; ok?: unknown; reason?: unknown } | null;
  const at = text(r?.at);
  return at === '' ? undefined : { at, passed: r?.passed === true || r?.ok === true, reason: text(r?.reason) };
}

const outcome = (v: NonNullable<ReturnType<typeof lastVerify>>): string => (v.passed ? 'passed' : `rejected: ${v.reason || 'no reason recorded'}`);

const none = (reason: string): VerifyNowDecision => ({ kind: 'none', reason });

/** What a session with nothing to re-check is told, and the human with it: why Verify now could not run, and what would unblock it. */
function resumeOf(id: string, handoffAt: string, last: ReturnType<typeof lastVerify>): VerifyNowDecision {
  const prompt =
    handoffAt !== '' && last !== undefined
      ? `Verify now was requested, but the agent's last handoff (${handoffAt}) was already verified at ${last.at} and ${outcome(last)}. If the work is complete and committed, the agent re-submits its handoff; otherwise it says what is missing.`
      : `Verify now was requested, but this session has not written a handoff yet${last ? ` (the last verify, at ${last.at}, ${outcome(last)})` : ''}. If the work is complete and committed, the agent writes its handoff; otherwise it says what is missing.`;
  const why =
    handoffAt !== '' && last !== undefined
      ? `its last handoff (${handoffAt}) was already verified at ${last.at} and ${outcome(last)}`
      : 'its session has not written a handoff yet';
  return { kind: 'resume', reason: `${id} has nothing new to verify: ${why}. Its session was brought forward to re-submit or say what is missing.`, prompt };
}

/**
 * What Verify now does for `issue` (a fresh read), given what the model knows of it (`item`; undefined when the model
 * does not list it). Order matters: a waiting or ready-to-merge bead is re-checked (bw-eptd.7 AC6), and a bead owed a
 * verify is verified, before any of the reasons not to.
 */
export function verifyNowDecision(issue: Issue, item: VerifyNowFacts | undefined): VerifyNowDecision {
  const id = issue.id;
  const labels = issue.labels ?? [];
  const meta = issue.metadata ?? {};
  if (issue.status === 'closed' || labels.includes(LABEL_CLEANUP_PENDING)) {
    return none(`${id} is closed, so there is nothing to verify`);
  }
  // The model's own `verifyOwed` is false while a verify is showing (dispatch.ts); a second one would race it.
  if (item?.state === 'verifying') {
    return none(`${id} is being verified: a verify is already running`);
  }
  if (isHeld(issue)) {
    return none(`${id} is on hold: Beadweaver does not verify it until the user releases the hold`);
  }
  const worktree = text(meta.git_worktree_path) !== '';
  if (worktree && (waitingLabelOf(issue) !== undefined || labels.includes(LABEL_NEEDS_MERGE))) {
    return { kind: 'recheck' };
  }
  const runningOrRetrying = labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING);
  if (verifyOwed(issue) || (item?.endedNoHandoff === true && runningOrRetrying)) {
    return { kind: 'verify' };
  }
  if (!labels.some(isDispatchLabel)) {
    return issue.status === 'in_progress'
      ? none(`${id} is held by a user outside the dispatcher (in progress, no dispatch-* label): its handoff is verified once it is written`)
      : none(`${id} was never dispatched, so there is no handoff to verify`);
  }
  if (!worktree) {
    return none(`${id} records no git_worktree_path, so there is no work to verify`);
  }
  const last = lastVerify(meta[META_VERIFY]);
  if (labels.includes(LABEL_MERGING) || labels.includes(LABEL_PARKED)) {
    return none(`${id} is in the merge queue${labels.includes(LABEL_PARKED) ? ' (parked until main changes)' : ''}: it was verified before it was queued`);
  }
  if (labels.includes(LABEL_QUEUED)) {
    return none(`${id} is waiting for a session slot: it has no session or handoff yet`);
  }
  const working = (item?.state === 'in-session' && item.sessionWaiting !== true) || (item?.state === 'retrying' && item.endedNoHandoff !== true);
  if (working || (item === undefined && runningOrRetrying)) {
    return { kind: 'working', reason: `${id}'s session is still working; verify runs on its own when it hands off` };
  }
  if (!SESSION_ID.test(text(meta[META_DISPATCH_SESSION]))) {
    return none(`${id} has no dispatched session to resume and nothing new to verify${last ? ` (last verified at ${last.at})` : ''}`);
  }
  return resumeOf(id, text(meta[META_HANDOFF_AT]), last);
}

/**
 * How a re-check came out, from the bead read back after it (bw-eptd.11 "re-check, then explain"): the verify record it
 * wrote and where the bead now is, so a re-check that fails again says why rather than looking like nothing happened.
 */
export function recheckOutcome(after: Issue): string {
  const id = after.id;
  const last = lastVerify(after.metadata?.[META_VERIFY]);
  const at = last ? ` at ${last.at}` : '';
  if ((after.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    return `${id} re-checked${at}: passed, ready to merge`;
  }
  if (waitingLabelOf(after) !== undefined) {
    return `${id} re-checked${at}: still waiting on the user${last && !last.passed ? `, ${outcome(last)}` : ''}`;
  }
  return `${id} re-checked${at}${last ? `: ${outcome(last)}` : ''}`;
}

/** One line for a row tooltip or a picker row: what Verify now would do. */
export function verifyNowHint(d: VerifyNowDecision): string {
  switch (d.kind) {
    case 'verify':
      return 'Verify now: verifies it';
    case 'recheck':
      return 'Verify now: re-checks its current handoff and branch, with no session';
    default:
      return `Verify now: ${d.reason}`;
  }
}
