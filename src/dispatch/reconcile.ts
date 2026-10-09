/**
 * Reconcile (lite) (docs/design/conventions.md#reconcile-lite): what a bead's durable facts say should
 * happen to it next. Pure: no `vscode`, no I/O. The runner (reconciler.ts) gathers the facts and applies
 * an `auto` proposal; everything else is only reported.
 */

import { Issue } from '../backend/types';
import {
  LABEL_FAILED,
  LABEL_HUMAN,
  LABEL_MERGING,
  LABEL_NEEDS_INPUT,
  LABEL_NEEDS_MERGE,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  META_DISPATCH_STARTED_AT,
  META_HANDOFF_AT,
  META_VERIFY,
} from './conventions';

export type ReconcileKind = 'verify-lost-session' | 'status-matches-label' | 'none';

export interface Proposal {
  kind: ReconcileKind;
  /** `auto` is applied by the runner; `offer` is for a human to accept; `skip` is only reported. */
  mode: 'auto' | 'offer' | 'skip';
  reason: string;
}

export interface ReconcileFacts {
  /** A live session (terminal or Claude Code session file) is attributed to the bead. */
  live: boolean;
  /** A session-end / verify for this bead is already running in this window. */
  verifyInFlight: boolean;
  /** When the bead was first seen not live (this window); undefined if not yet seen. */
  notLiveSinceMs?: number;
  now: number;
  graceMs: number;
}

/** A handoff's `outcome` values (verify.ts OUTCOMES). */
const OUTCOMES = ['done', 'blocked', 'needs-input'];

/** The dispatcher-owned labels whose state is `in_progress` (conventions.md Lifecycle). `dispatch-human` is the human's. */
const OWNED_LABELS = [LABEL_RUNNING, LABEL_RETRYING, LABEL_VERIFYING, LABEL_NEEDS_INPUT, LABEL_FAILED, LABEL_NEEDS_MERGE, LABEL_MERGING, LABEL_QUEUED];

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : String(v).trim());

/** `a` and `b` are ISO UTC times; false when either does not parse. */
function isAtOrAfter(a: string, b: string): boolean {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return !Number.isNaN(x) && !Number.isNaN(y) && x >= y;
}

/** No start stamp: true with no verify key, or when `handoff_at` is at or after the verify record's `at`. */
function handoffFollowsVerify(meta: Record<string, unknown>): boolean {
  const raw = meta[META_VERIFY];
  if (text(raw) === '') {
    return true;
  }
  let record: unknown = raw;
  if (typeof raw === 'string') {
    try {
      record = JSON.parse(raw);
    } catch {
      return false;
    }
  }
  const at = (record as { at?: unknown } | null)?.at;
  return isAtOrAfter(text(meta[META_HANDOFF_AT]), text(at));
}

const skip = (kind: ReconcileKind, reason: string): Proposal => ({ kind, mode: 'skip', reason });

export function reconcileBead(issue: Issue, facts: ReconcileFacts): Proposal {
  const labels = issue.labels ?? [];
  if (issue.status === 'closed') {
    return skip('none', 'closed');
  }
  if (labels.includes(LABEL_HUMAN)) {
    return skip('none', "dispatch-human is the human's");
  }

  // R2: every held state is in_progress.
  const owned = OWNED_LABELS.find((l) => labels.includes(l));
  if (issue.status === 'open' && owned !== undefined) {
    return { kind: 'status-matches-label', mode: 'auto', reason: `open but carries ${owned}: held states are in_progress` };
  }

  // R1: a running or retrying bead whose session is gone, with a handoff that session wrote and nobody verified.
  if ((labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING)) && !labels.includes(LABEL_MERGING)) {
    const kind = 'verify-lost-session';
    const meta = issue.metadata ?? {};
    if (facts.live) {
      return skip(kind, 'live session');
    }
    if (facts.verifyInFlight) {
      return skip(kind, 'verify in flight');
    }
    if (facts.notLiveSinceMs === undefined || facts.now - facts.notLiveSinceMs < facts.graceMs) {
      return skip(kind, 'within grace');
    }
    const started = text(meta[META_DISPATCH_STARTED_AT]);
    // A handoff written since the session started is fresh; with no start stamp (a bead slung before the stamp
    // existed) it is fresh when the bead was never verified, or when it was written at or after the last verify.
    const fresh = started === '' ? handoffFollowsVerify(meta) : isAtOrAfter(text(meta[META_HANDOFF_AT]), started);
    if (!OUTCOMES.includes(text(meta.outcome)) || !fresh) {
      // Weak evidence that the session ended: shown to the human (Needs You), never applied alone (bw-rzuv.3).
      return { kind, mode: 'offer', reason: 'session ended without a fresh handoff' };
    }
    if (text(meta.git_worktree_path) === '') {
      return skip(kind, 'no git_worktree_path: nothing to verify in');
    }
    return { kind, mode: 'auto', reason: `session lost with a ${text(meta.outcome)} handoff and no verify record` };
  }

  return skip('none', '');
}
