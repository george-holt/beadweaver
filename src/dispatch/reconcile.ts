/**
 * Reconcile (lite) (docs/design/conventions.md#reconcile-lite): what a bead's durable facts say should
 * happen to it next. Pure: no `vscode`, no I/O. The runner (reconciler.ts) gathers the facts and applies
 * an `auto` proposal; everything else is only reported.
 */

import { Issue, IssueBackend } from '../backend/types';
import {
  isDispatchLabel,
  isHeld,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_NEEDS_MERGE,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_HUMAN,
  LEGACY_LABEL_NEEDS_INPUT,
  LEGACY_LABEL_SUBMITTED,
  META_CULPRIT_BEAD,
  META_CULPRIT_COMMIT,
  META_FAILURE_REASON,
  META_DISPATCH_STARTED_AT,
  META_HANDOFF_AT,
  META_MERGE_FIX_COUNT,
  META_CLEANUP_TERMINAL,
  META_MERGED_COMMIT,
  META_PARKED_ON,
  META_RED_COMMIT,
  META_RED_SINCE,
  META_RED_TEST,
  META_REVERT_BEAD,
  META_REVERT_REASON,
  META_REVERTED_BY,
  META_REVERTS_COMMIT,
  META_VERIFY,
  WaitingReason,
  waitingReasonOf,
} from './conventions';

export type ReconcileKind =
  | 'verify-handoff'
  | 'verify-cannot-start'
  | 'verify-lost-session'
  | 'status-matches-label'
  | 'retry-cleanup'
  | 'mark-cleanup-pending'
  | 'un-park'
  | 'migrate-waiting'
  | 'migrate-retrying'
  | 'migrate-manual'
  | 'session-waiting'
  | 'session-busy'
  | 'merge-fix-idle'
  | 'return-reverted'
  | 'finish-enqueue'
  | 'clear-wait-reason'
  | 'none';

export interface Proposal {
  kind: ReconcileKind;
  /** `auto` is applied by the runner; `offer` is for a human to accept; `skip` is only reported. */
  mode: 'auto' | 'offer' | 'skip';
  reason: string;
  /**
   * `migrate-waiting`, `migrate-retrying` (bw-eptd.4), `migrate-manual` (bw-eptd.6), `session-waiting` and `session-busy` only
   * (bw-eptd.3): the relabel to apply -- add `to` and remove `from` in one write, after writing `waitingReason` when set.
   */
  relabel?: { to: string; from: string[]; waitingReason?: WaitingReason; failureReason?: string };
}

/**
 * metadata key holding a verify's start claim (bw-xncg.2): JSON `{ "window": <the claiming window's id>, "at": <ISO time> }`,
 * written before a verify starts and refreshed while it runs, so a second window's reconciler leaves it alone.
 */
export const META_VERIFY_CLAIM = 'verify_claim';

/** The `failure_reason` prefix of a verify that could not start (bw-xncg.2): no worktree, or its workspace failing to open. */
export const VERIFY_NOT_STARTED = 'verification could not start';

/** The bead's `verify_claim`, parsed; undefined when absent or malformed. */
export function verifyClaimOf(meta: Record<string, unknown>): { window: string; atMs: number } | undefined {
  const raw = meta[META_VERIFY_CLAIM];
  let claim: unknown = raw;
  if (typeof raw === 'string') {
    try {
      claim = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  const c = claim as { window?: unknown; at?: unknown } | null;
  const atMs = Date.parse(text(c?.at));
  return typeof c?.window === 'string' && c.window !== '' && !Number.isNaN(atMs) ? { window: c.window, atMs } : undefined;
}

export interface ReconcileFacts {
  /** A live session (terminal or Claude Code session file) is attributed to the bead. */
  live: boolean;
  /**
   * What that live session's own status file says (bw-eptd.2's signal, read by bw-eptd.3): `waiting` on the human at its
   * prompt, or `busy` mid-turn. Undefined when not gathered, not live, or any other status (idle, shell).
   */
  sessionStatus?: 'waiting' | 'busy';
  /** bw-tagp: the session reads `waiting` but its transcript ends on the user's row: no question was put to the human. */
  sessionDeadTurn?: boolean;
  /** The live session has read `idle` for the whole grace (bw-dxyw's `stopped`): its turn is over and it is waiting for a prompt that will not come (bw-cbqz.4). */
  sessionStopped?: boolean;
  /** The session's last reply, from its transcript, for R8b's reason; undefined when unreadable. */
  lastReply?: string;
  /** A session-end / verify for this bead is already running in this window. */
  verifyInFlight: boolean;
  /**
   * When this window first saw the bead owed a verify (`verifyOwed`), or running/retrying with no live session; undefined
   * if not yet seen. The grace for both R1 rules is counted from it.
   */
  notLiveSinceMs?: number;
  now: number;
  graceMs: number;
  /** This window's id (bw-xncg.2): a `verify_claim` it wrote itself never holds it back. Undefined: every claim is another window's. */
  windowId?: string;
  /**
   * `beadweaver.lite.verifyStartSeconds` in ms (bw-xncg.2): how long another window's `verify_claim` holds a verify back
   * before it is taken over. Undefined: claims are not honoured.
   */
  verifyStartMs?: number;
  /** Cleanup-pending beads only (bw-rzuv.4): the bead's merged_commit is on main. Undefined when not gathered. */
  mergedOnMain?: boolean;
  /** Cleanup-pending beads only: its worktree has uncommitted or untracked changes. Undefined when not gathered. */
  worktreeDirty?: boolean;
  /**
   * Closed, not-yet-`dispatch-cleanup-pending` beads with a recorded workspace only (bw-ftbk): whether a
   * worktree or branch is still actually there to clean up. Undefined when not gathered (no recorded
   * workspace at all, or facts could not be read) -- never treated the same as `false`.
   */
  unlabeledHasLeftover?: boolean;
  /** Companion to `unlabeledHasLeftover`: the commit that proves it merged (recorded `merged_commit`, or
   * the branch's own tip), undefined when neither does. */
  unlabeledCommit?: string;
  /** Companion to `unlabeledHasLeftover`: its worktree has uncommitted or untracked changes. */
  unlabeledWorktreeDirty?: boolean;
  /** A merge-queue pass is running now. */
  queueBusy?: boolean;
  /** `dispatch-parked` beads only (bw-eptd.9): origin main's current sha, fetched fresh. Undefined when not
   * gathered -- a parked bead is never un-parked without it, since there is nothing to compare `parked_on` to. */
  mainSha?: string;
}

/** The dispatcher-owned labels whose state is `in_progress` (conventions.md Lifecycle). */
const OWNED_LABELS = [LABEL_RUNNING, LABEL_RETRYING, LABEL_VERIFYING, LABEL_WAITING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED, LABEL_NEEDS_MERGE, LABEL_MERGING, LABEL_PR_OPEN, LABEL_QUEUED, LEGACY_LABEL_SUBMITTED];

/**
 * The states whose next step belongs to someone else, never to a verify: the merge queue's (merging, parked), the
 * wait queue's (queued: no session yet), and a merged bead's cleanup. Every other dispatch-* label can be owed one.
 */
const NOT_VERIFIABLE = [LABEL_MERGING, LABEL_PR_OPEN, LABEL_PARKED, LABEL_QUEUED, LABEL_CLEANUP_PENDING];

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : String(v).trim());

/** `a` and `b` are ISO UTC times; false when either does not parse. */
function isAtOrAfter(a: string, b: string): boolean {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return !Number.isNaN(x) && !Number.isNaN(y) && x >= y;
}

/** The verify record's `at` in ms: null when there is no record, NaN when it does not parse. */
function verifyRecordAtMs(meta: Record<string, unknown>): number | null {
  const raw = meta[META_VERIFY];
  if (text(raw) === '') {
    return null;
  }
  let record: unknown = raw;
  if (typeof raw === 'string') {
    try {
      record = JSON.parse(raw);
    } catch {
      return NaN;
    }
  }
  return Date.parse(text((record as { at?: unknown } | null)?.at));
}

/** `handoff_at` parses and is later than the verify record's `at`, or there is no verify record at all. */
function handoffPostdatesVerify(meta: Record<string, unknown>): boolean {
  const handoffAt = Date.parse(text(meta[META_HANDOFF_AT]));
  if (Number.isNaN(handoffAt)) {
    return false;
  }
  const at = verifyRecordAtMs(meta);
  return at === null || (!Number.isNaN(at) && handoffAt > at);
}

/**
 * Another window's live `verify_claim` (bw-xncg.2): written by a window other than `facts.windowId`, younger than
 * `facts.verifyStartMs`, and with no verify result recorded at or after it. Undefined when there is none, so a claim
 * that is this window's, too old (its window stopped refreshing it) or already answered by a result is taken over.
 */
function liveForeignClaim(meta: Record<string, unknown>, facts: ReconcileFacts): { window: string; ageMs: number } | undefined {
  const claim = verifyClaimOf(meta);
  if (claim === undefined || facts.verifyStartMs === undefined || claim.window === facts.windowId) {
    return undefined;
  }
  const ageMs = facts.now - claim.atMs;
  const resultAt = verifyRecordAtMs(meta);
  const answered = resultAt !== null && !Number.isNaN(resultAt) && resultAt >= claim.atMs;
  return ageMs < facts.verifyStartMs && !answered ? { window: claim.window, ageMs } : undefined;
}

/**
 * The one verify trigger (bw-eptd.6, the epic's Simplification B): verify follows a fact, not a label transition.
 * A bead is owed a verify when it is open, not held, records a `git_worktree_path`, carries a dispatch-* label whose
 * next step is not someone else's (`NOT_VERIFIABLE`), and either its `handoff_at` postdates its last verify record's
 * `at` (or it has no verify record) -- whatever that label is (running, waiting, needs-merge, ...) and whoever wrote
 * the handoff (a dispatched session, Show session, a /bead session in a terminal Beadweaver does not own) -- or it is
 * `dispatch-verifying`, a verify that started and never recorded its result. The reconciler's verify rule
 * (`verify-handoff`) and `verifyFinishedSession`'s gate both read this.
 */
export function verifyOwed(issue: Issue): boolean {
  const labels = issue.labels ?? [];
  const meta = issue.metadata ?? {};
  if (issue.status === 'closed' || isHeld(issue) || text(meta.git_worktree_path) === '') {
    return false;
  }
  if (!labels.some(isDispatchLabel) || labels.some((l) => NOT_VERIFIABLE.includes(l))) {
    return false;
  }
  return labels.includes(LABEL_VERIFYING) || handoffPostdatesVerify(meta);
}

/** The longest slice of a session's last reply kept as a failure reason. */
const MAX_REPLY = 500;

/** `handoff_at` is later than `dispatch_started_at` (every merge fix restamps it): the session wrote a handoff since it was sent to. */
function handedOffSinceStart(meta: Record<string, unknown>): boolean {
  const handoff = Date.parse(text(meta[META_HANDOFF_AT]));
  const started = Date.parse(text(meta[META_DISPATCH_STARTED_AT]));
  return !Number.isNaN(handoff) && (Number.isNaN(started) || handoff > started);
}

const skip = (kind: ReconcileKind, reason: string): Proposal => ({ kind, mode: 'skip', reason });

/**
 * R3: a merged bead whose worktree/branch removal failed. The queue's own cleanup is retried once the commit
 * is on main, the queue is idle and the worktree holds nothing uncommitted (removal is `git worktree remove --force`).
 * What no later pass can fix on its own -- no `merged_commit`, one not on main, a dirty worktree -- is an `offer`
 * (bw-hbeg): a person has to look, and the Active Beads pane shows the bead under Needs You rather than Done. A busy
 * queue or facts not gathered yet are transient: a plain skip.
 */
function retryCleanup(issue: Issue, facts: ReconcileFacts): Proposal {
  const kind = 'retry-cleanup';
  const offer = (reason: string): Proposal => ({ kind, mode: 'offer', reason });
  // bw-mjzh.5 (R9): a job that ended terminal is never retried; only the human's two verbs move it.
  const terminal = text(issue.metadata?.[META_CLEANUP_TERMINAL]);
  if (terminal !== '') {
    return offer(`cleanup ended and will not be retried: ${terminal}`);
  }
  if (text(issue.metadata?.[META_MERGED_COMMIT]) === '') {
    return offer('no merged_commit recorded: nothing proves the work is on main');
  }
  if (facts.queueBusy) {
    return skip(kind, 'a merge-queue pass is running');
  }
  if (facts.mergedOnMain === undefined || facts.worktreeDirty === undefined) {
    return skip(kind, 'git facts not gathered');
  }
  if (!facts.mergedOnMain) {
    return offer('merged_commit is not on main');
  }
  if (facts.worktreeDirty) {
    return offer('worktree has uncommitted or untracked changes; removing it would discard them');
  }
  return { kind, mode: 'auto', reason: 'merged to main, worktree clean: retry the queue cleanup' };
}

/**
 * R3b (bw-ftbk): a closed bead that never got `dispatch-cleanup-pending` at all. Every close path
 * other than the merge queue's own `finish()` (a raw `bd close`, or a close action written before
 * this fix) can leave a worktree/branch behind forever, since `retryCleanup` above is never reached
 * until a bead already carries the label -- this is the backstop that gets it labeled, so the very
 * next pass's `retryCleanup` finishes the job through the normal path. Only runs at all when the
 * runner gathered `unlabeledHasLeftover` for this bead (a recorded workspace was worth checking);
 * otherwise falls through to the ordinary `skip('none', 'closed')`.
 */
function markCleanupPendingRule(issue: Issue, facts: ReconcileFacts): Proposal {
  const kind = 'mark-cleanup-pending';
  if (!facts.unlabeledHasLeftover) {
    return skip(kind, 'no worktree or branch left to clean up');
  }
  if (facts.unlabeledCommit === undefined) {
    return skip(kind, "neither its recorded merged_commit nor its branch's own tip is provably on main");
  }
  if (facts.unlabeledWorktreeDirty) {
    return skip(kind, 'its worktree has uncommitted or untracked changes');
  }
  return { kind, mode: 'auto', reason: 'closed with a leftover, merged workspace and no dispatch-cleanup-pending label: marking it for cleanup' };
}

export function reconcileBead(issue: Issue, facts: ReconcileFacts): Proposal {
  const labels = issue.labels ?? [];
  if (issue.status === 'closed') {
    if (labels.includes(LABEL_CLEANUP_PENDING)) {
      return retryCleanup(issue, facts);
    }
    if (facts.unlabeledHasLeftover === undefined) {
      return skip('none', 'closed');
    }
    return markCleanupPendingRule(issue, facts);
  }
  // Hold (bw-eptd.5): a held bead is skipped before anything else proposes to touch it, whatever
  // dispatch-* label it carries underneath -- Release re-derives the next step (releaseHold below).
  if (isHeld(issue)) {
    return skip('none', 'held');
  }

  // R6: dispatch-parked whose parked_on no longer matches main's current sha returns to dispatch-merging
  // (bw-eptd.9 AC2): the tests it was parked against are not necessarily still main's, so the queue's own
  // re-check decides afresh rather than this rule guessing whether they still pass.
  if (labels.includes(LABEL_PARKED)) {
    const kind = 'un-park';
    if (facts.mainSha === undefined) {
      return skip(kind, 'main sha not gathered');
    }
    const parkedOn = text(issue.metadata?.[META_PARKED_ON]);
    if (parkedOn === facts.mainSha) {
      return skip(kind, 'main unchanged since parking');
    }
    return { kind, mode: 'auto', reason: `main moved to ${facts.mainSha} since parking at ${parkedOn || '(unknown)'}` };
  }

  // R2: every held state is in_progress.
  const owned = OWNED_LABELS.find((l) => labels.includes(l));
  if (issue.status === 'open' && owned !== undefined) {
    return { kind: 'status-matches-label', mode: 'auto', reason: `open but carries ${owned}: held states are in_progress` };
  }

  // R7 (bw-eptd.3): a bead labelled before Waiting on you existed is moved onto it once, keeping what its old label
  // meant as the reason (`waitingReasonOf`); the label then no longer matches, so the rule never fires for it again.
  const legacy = [LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED].filter((l) => labels.includes(l));
  if (legacy.length > 0) {
    const waitingReason = waitingReasonOf({ labels: legacy, metadata: issue.metadata });
    return {
      kind: 'migrate-waiting',
      mode: 'auto',
      reason: `carries ${legacy.join(', ')}: now dispatch-waiting (${waitingReason})`,
      relabel: { to: LABEL_WAITING, from: legacy, waitingReason },
    };
  }

  // R9 (bw-eptd.4): a retry no longer has its own state -- a failed check goes back into the session and the bead is
  // Running again -- so a bead still carrying `dispatch-retrying` is moved onto `dispatch-running` once, and from there
  // R1/R8 treat it like any running bead.
  if (labels.includes(LABEL_RETRYING)) {
    return { kind: 'migrate-retrying', mode: 'auto', reason: 'carries dispatch-retrying: now dispatch-running', relabel: { to: LABEL_RUNNING, from: [LABEL_RETRYING] } };
  }

  // R10 (bw-eptd.6): `dispatch-human` (Take over, a manual claim) and `dispatch-submitted` (Submit) are gone: a bead still
  // carrying one is Running, with whatever session it has. A submitted bead's handoff is then fresh, so R1 verifies it.
  const manual = [LEGACY_LABEL_HUMAN, LEGACY_LABEL_SUBMITTED].filter((l) => labels.includes(l));
  if (manual.length > 0) {
    return { kind: 'migrate-manual', mode: 'auto', reason: `carries ${manual.join(', ')}: now dispatch-running`, relabel: { to: LABEL_RUNNING, from: manual } };
  }

  // R11 (bw-xncg.2): Verifying is a promise the system keeps or explains. A dispatch-verifying bead with no worktree
  // recorded has nothing to verify in, so it is never owed a verify (R1) and would sit in Verifying for good: it goes to
  // Waiting on you instead, saying why.
  if (labels.includes(LABEL_VERIFYING) && text(issue.metadata?.git_worktree_path) === '') {
    const kind = 'verify-cannot-start';
    if (facts.verifyInFlight) {
      return skip(kind, 'verify in flight');
    }
    return {
      kind,
      mode: 'auto',
      reason: 'dispatch-verifying with no git_worktree_path: no worktree to verify in',
      relabel: {
        to: LABEL_WAITING,
        from: labels.filter((l) => isDispatchLabel(l) && l !== LABEL_WAITING),
        waitingReason: 'checks-failed',
        failureReason: `${VERIFY_NOT_STARTED}: ${issue.id} records no git_worktree_path, so there is no worktree to verify in`,
      },
    };
  }

  // R1 (bw-eptd.6): a verify is owed (`verifyOwed`: a fresh handoff, whatever the label, or an unfinished verify). A live
  // session does not hold it back -- a session stays alive, idle at its prompt, after its handoff (bw-eptd.2). For a
  // fresh handoff under another label, the grace, counted from when this window first saw it owed, lets the session
  // registry's own handoff path go first. dispatch-verifying waits for no grace (bw-xncg.2): the handoff already promised
  // a verify, so one starts on this pass -- unless another window's `verify_claim` says that window is starting or
  // running it (`liveForeignClaim`); a claim it stopped refreshing is taken over.
  if (verifyOwed(issue)) {
    const kind = 'verify-handoff';
    if (facts.verifyInFlight) {
      return skip(kind, 'verify in flight');
    }
    const claim = liveForeignClaim(issue.metadata ?? {}, facts);
    if (claim) {
      return skip(kind, `verify claimed by window ${claim.window} ${Math.round(claim.ageMs / 1000)}s ago`);
    }
    const verifying = labels.includes(LABEL_VERIFYING);
    if (!verifying && (facts.notLiveSinceMs === undefined || facts.now - facts.notLiveSinceMs < facts.graceMs)) {
      return skip(kind, 'within grace');
    }
    const stale = verifyClaimOf(issue.metadata ?? {});
    const takeover = stale !== undefined && stale.window !== facts.windowId ? `; taking over window ${stale.window}'s stale verify claim` : '';
    const reason = verifying
      ? `dispatch-verifying with no verify in flight in this window${takeover}`
      : `handoff_at postdates the last verify record${takeover}`;
    return { kind, mode: 'auto', reason };
  }

  // R8 (bw-eptd.3): a live session waiting at its prompt is Waiting on you, and its next turn makes it Running again.
  // Only a bead this rule moved (reason `question`) is moved back: a failed check stays waiting on the human.
  if (labels.includes(LABEL_RUNNING) && facts.live && facts.sessionStatus === 'waiting') {
    return { kind: 'session-waiting', mode: 'auto', reason: 'its live session is waiting at its prompt for the user', relabel: { to: LABEL_WAITING, from: [LABEL_RUNNING], waitingReason: 'question' } };
  }
  if (labels.includes(LABEL_WAITING) && waitingReasonOf(issue) === 'question' && facts.live && facts.sessionStatus === 'busy') {
    return { kind: 'session-busy', mode: 'auto', reason: 'its live session took its next turn', relabel: { to: LABEL_RUNNING, from: [LABEL_WAITING] } };
  }
  // bw-tagp: a `question` the transcript shows was never asked (the turn died mid-request, so the session idles at its prompt
  // reading `waiting`) is not Waiting on you; back to Running, where it reads as a stopped session with Stop and Relaunch.
  if (labels.includes(LABEL_WAITING) && waitingReasonOf(issue) === 'question' && facts.live && facts.sessionDeadTurn) {
    return { kind: 'session-busy', mode: 'auto', reason: 'its live session never asked a question: its last turn ended mid-request', relabel: { to: LABEL_RUNNING, from: [LABEL_WAITING] } };
  }

  // R8b (bw-cbqz.4): a merge-fix session (`merge_fix_count` > 0, resumed by sendMergeFix) that ended its turn without a new
  // handoff stays alive and idle, so nothing else would move the bead out of Running -- the stale handoff is not fresh, so R1
  // does not apply. It waits on the human instead, with the session's own last reply as the reason: Waiting on you
  // (checks-failed) offers Merge, so "re-queue the merge" is one click. A first session going idle is bw-dxyw's, not this.
  if (labels.includes(LABEL_RUNNING) && facts.live && facts.sessionStopped && Number(text(issue.metadata?.[META_MERGE_FIX_COUNT]) || '0') > 0 && !handedOffSinceStart(issue.metadata ?? {})) {
    const reply = (facts.lastReply ?? '').replace(/\s+/g, ' ').trim();
    const failureReason = `The merge-fix session ended without a new handoff${reply === '' ? '' : `; its last reply: ${reply.length > MAX_REPLY ? `${reply.slice(0, MAX_REPLY)}…` : reply}`}`;
    return {
      kind: 'merge-fix-idle',
      mode: 'auto',
      reason: 'its merge-fix session ended its turn without a new handoff',
      relabel: { to: LABEL_WAITING, from: labels.filter((l) => isDispatchLabel(l) && l !== LABEL_WAITING), waitingReason: 'checks-failed', failureReason },
    };
  }

  // R1b: a running or retrying bead whose session is gone with no fresh handoff (R1 did not apply): weak evidence that
  // the session ended, shown to the human (Needs You), never applied alone (bw-rzuv.3). Not a verify trigger.
  if ((labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING)) && !labels.includes(LABEL_MERGING)) {
    const kind = 'verify-lost-session';
    if (facts.live) {
      return skip(kind, 'live session');
    }
    if (facts.verifyInFlight) {
      return skip(kind, 'verify in flight');
    }
    if (facts.notLiveSinceMs === undefined || facts.now - facts.notLiveSinceMs < facts.graceMs) {
      return skip(kind, 'within grace');
    }
    return { kind, mode: 'offer', reason: 'session ended without a fresh handoff' };
  }

  return skip('none', '');
}

/**
 * R12 (bw-zwmx.4): what one merged revert bead owes. Derived from durable facts alone: a closed revert bead
 * (`reverts_commit`) that the queue merged (`merged_commit`), the red-main beads that name it in `revert_bead`, and the
 * culprit bead those record in `culprit_bead`.
 */
export interface RevertReturn {
  revertId: string;
  /** The squash commit the revert landed as on main. */
  revertCommit: string;
  culpritId: string;
  /** The culprit is closed and not yet marked `reverted_by` this revert: reopen it with the reason. Absent: only the red-main beads remain. */
  reopenCulprit: boolean;
  /** The still-open red-main beads naming this revert; each is closed citing it. */
  redIds: string[];
  /** The failing tests, the bisect result and the revert commit, as the culprit's `failure_reason` and notes carry them. */
  reason: string;
}

const shortSha = (sha: string): string => sha.slice(0, 10);

/**
 * Every merged revert bead in `issues` that still has something to do (R12). An unmerged revert bead (no `merged_commit`,
 * still open or in the queue) yields nothing; so does one already fully returned, which is what makes a second pass a
 * no-op. Pure.
 */
export function revertReturns(issues: readonly Issue[]): RevertReturn[] {
  const out: RevertReturn[] = [];
  for (const revert of issues) {
    const revertedSha = text(revert.metadata?.[META_REVERTS_COMMIT]);
    const revertCommit = text(revert.metadata?.[META_MERGED_COMMIT]);
    if (revert.status !== 'closed' || revertedSha === '' || revertCommit === '') {
      continue;
    }
    const reds = issues.filter((i) => text(i.metadata?.[META_REVERT_BEAD]) === revert.id);
    const culpritId = reds.map((r) => text(r.metadata?.[META_CULPRIT_BEAD])).find((c) => c !== '');
    if (culpritId === undefined) {
      continue;
    }
    const culprit = issues.find((i) => i.id === culpritId);
    const reopenCulprit = culprit !== undefined && culprit.status === 'closed' && text(culprit.metadata?.[META_REVERTED_BY]) !== revert.id;
    const openReds = reds.filter((r) => r.status !== 'closed');
    if (!reopenCulprit && openReds.length === 0) {
      continue;
    }
    const tests = reds.map((r) => text(r.metadata?.[META_RED_TEST])).filter((t) => t !== '');
    const first = reds[0];
    const range = `${text(first.metadata?.[META_RED_SINCE])}..${text(first.metadata?.[META_RED_COMMIT])}`;
    const reason =
      `Reverted from main: ${tests.map((t) => `"${t}"`).join(', ') || 'a post-merge check'} failed on main. ` +
      `Bisect of ${range} found commit ${text(first.metadata?.[META_CULPRIT_COMMIT]) || revertedSha} (this bead's merge) as the first failing commit. ` +
      `Revert ${revertCommit} (${revert.id}) landed on main. Redo the work so those tests pass.`;
    out.push({ revertId: revert.id, revertCommit, culpritId, reopenCulprit, redIds: openReds.map((r) => r.id), reason });
  }
  return out;
}

export type RevertReturnBackend = Pick<IssueBackend, 'reopen' | 'removeLabel' | 'setMetadata' | 'unsetMetadata' | 'appendNotes' | 'close'>;

/**
 * Applies one `RevertReturn`: the culprit gets its reason (`failure_reason` and a note) before it reopens, comes back
 * with no `dispatch-*` label and no record of the merge that was undone (`merged_commit`, the handoff and verify
 * records), and `reverted_by` is written last; then each open red-main bead is closed citing the revert. Each step is
 * idempotent on re-read, so a pass that fails halfway is simply run again.
 */
export async function applyRevertReturn(backend: RevertReturnBackend, culprit: Issue | undefined, r: RevertReturn): Promise<void> {
  if (r.reopenCulprit) {
    await backend.setMetadata(r.culpritId, META_FAILURE_REASON, r.reason);
    await backend.appendNotes(r.culpritId, `Returned to its agent by ${r.revertId}: ${r.reason}`);
    for (const label of (culprit?.labels ?? []).filter(isDispatchLabel)) {
      await backend.removeLabel(r.culpritId, label);
    }
    for (const key of [META_MERGED_COMMIT, META_HANDOFF_AT, META_VERIFY]) {
      if (culprit?.metadata?.[key] !== undefined) {
        await backend.unsetMetadata(r.culpritId, key);
      }
    }
    await backend.reopen(r.culpritId);
    await backend.setMetadata(r.culpritId, META_REVERTED_BY, r.revertId);
  }
  for (const id of r.redIds) {
    await backend.close(id, `Reverted by ${r.revertId} (${shortSha(r.revertCommit)}); ${r.culpritId} returned to its agent.`);
  }
}

/** A human-initiated revert (bw-jktu) whose revert bead has merged: the reopened bead is ready again once it records `reverted_by`. */
export interface HumanRevertReturn {
  originalId: string;
  revertId: string;
  revertCommit: string;
}

/**
 * Every bead reopened by Revert… (it carries `revert_reason` and a `revert_bead`) whose revert bead is closed with a
 * `merged_commit` and which does not yet carry `reverted_by` that revert. The bead is blocked on the revert bead, so
 * closing it is what frees it; this writes the durable record. Pure; a second pass finds nothing.
 */
export function humanRevertReturns(issues: readonly Issue[]): HumanRevertReturn[] {
  const out: HumanRevertReturn[] = [];
  for (const original of issues) {
    const revertId = text(original.metadata?.[META_REVERT_BEAD]);
    if (original.status === 'closed' || revertId === '' || original.metadata?.[META_REVERT_REASON] === undefined || text(original.metadata?.[META_REVERTED_BY]) === revertId) {
      continue;
    }
    const revert = issues.find((i) => i.id === revertId);
    const revertCommit = text(revert?.metadata?.[META_MERGED_COMMIT]);
    if (revert?.status === 'closed' && text(revert.metadata?.[META_REVERTS_COMMIT]) !== '' && revertCommit !== '') {
      out.push({ originalId: original.id, revertId, revertCommit });
    }
  }
  return out;
}

/** Records that the revert landed: `reverted_by` last, with a note, so a pass that fails halfway is simply run again. */
export async function applyHumanRevertReturn(backend: Pick<IssueBackend, 'setMetadata' | 'appendNotes'>, r: HumanRevertReturn): Promise<void> {
  await backend.appendNotes(r.originalId, `Reverted from main by ${r.revertId} (${shortSha(r.revertCommit)}); ready to be redone.`);
  await backend.setMetadata(r.originalId, META_REVERTED_BY, r.revertId);
}

/** What Release hold needs to re-derive the next step (bw-eptd.5): the hold overlay's own facts, gathered by the caller. */
export interface ReleaseFacts {
  /** A live session (terminal or Claude Code session file) is attributed to the bead right now. */
  live: boolean;
  /** `handoff_at`, if the bead carries one; undefined when it has none. */
  handoffAt?: string;
  /** `hold_at`, read before the hold label and metadata are removed. */
  holdAt: string;
}

export type ReleaseAction =
  | { kind: 'verify'; reason: string }
  | { kind: 'none'; reason: string };

/**
 * Release hold's own re-derivation (bw-eptd.5): a fresh handoff (written at or after `hold_at`) means the session
 * finished while held and was never verified, so verify runs now, same as a fresh handoff the reconciler finds on
 * its own (R1). Otherwise a live session is left exactly as it is -- it was never touched while held, so there is
 * nothing to do but let it keep running -- and with neither, the bead is simply left in the state it was held in
 * (its own `dispatch-*` label, untouched by Hold, already says what that is). The caller removes the hold label and
 * `hold_at` either way, then reads the bead back.
 */
export function releaseHold(facts: ReleaseFacts): ReleaseAction {
  if (facts.handoffAt !== undefined && isAtOrAfter(facts.handoffAt, facts.holdAt)) {
    return { kind: 'verify', reason: 'a fresh handoff since hold_at: verifying' };
  }
  if (facts.live) {
    return { kind: 'none', reason: 'a live session: left running' };
  }
  return { kind: 'none', reason: 'restored to the state it was held in' };
}
