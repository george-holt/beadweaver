/** Retry a failed verify in the same session (docs/design/conventions.md#retry-bw-rdcs5). No `vscode` import. */

import { IssueBackend, MessageResult } from '../backend/types';
import {
  isDispatchLabel,
  isFailureWait,
  LABEL_MERGING,
  LABEL_RUNNING,
  LABEL_WAITING,
  FAILURE_TESTS_AFTER_MERGE,
  META_DISPATCH_SESSION,
  META_DISPATCH_STARTED_AT,
  META_FAILURE_REASON,
  MERGE_FIX_TOTAL_FACTOR,
  META_MERGE_FIX_COUNT,
  META_MERGE_FIX_TARGET,
  META_MERGE_FIX_TOTAL,
  META_RETRY_COUNT,
  noSessionMessage,
  META_VERIFY,
  META_WAITING_REASON,
  waitingLabelOf,
  waitingReasonOf,
} from './conventions';
import { transition, undoTransition } from './lifecycle';
import { neverStartedMessage, SESSION_ID, sessionNeverStarted, TranscriptCheck } from './sessionStarted';
import { verifyLogPathOf } from './verify';

export type RetryBackend = Pick<IssueBackend, 'show' | 'relabel' | 'setMetadata' | 'unsetMetadata'>;

export interface RetryDeps {
  backend: RetryBackend;
  /** `beadweaver.lite.verifyRetries`, read at each decision. */
  retries(): number;
  /** The launch-scoped permission flags of the bead's session: a resumed session keeps the prohibitions of its first launch, and asks the same way (bw-qjxw.1). */
  permissionFlags(beadId: string, resume?: boolean): string;
  /** Type `text` into the bead's live session (the registry's `message`, bw-eptd.4); refuses when it has no live interactive one. Only for text up to `MAX_TYPED`. */
  message(beadId: string, text: string): Promise<MessageResult>;
  /** Open the bead's session terminal, hidden, running `command` in `cwd` (the registry's `open`). May throw. */
  openTerminal(beadId: string, command: string, cwd: string): void;
  /** Whether the recorded session ever wrote a transcript (bw-jrmm). Absent: assume so. A session without one is refused, not resumed. */
  hasTranscript?: TranscriptCheck;
}

export type RetryRefusal = 'not-failed' | 'never-started' | 'handoff-blocked' | 'handoff-needs-input' | 'handoff-no-change' | 'budget-spent' | 'no-session' | 'no-worktree' | 'start-failed';
/** `via`: the failure went into the live session (`message`), or a hidden terminal resumed the ended one (`resume`). */
export type RetryOutcome = { retried: true; attempt: number; via: 'message' | 'resume' } | { retried: false; reason: RetryRefusal; message: string };

/** Metadata scalars as text: bd stores a numeric-looking value as a JSON number (bw-rdcs.14), so a number or boolean counts too. */
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/** The failure as one inert line: the command goes through a shell, so only a plain character set survives. */
export function inert(reason: string): string {
  return reason.replace(/[^A-Za-z0-9 .,:;_/()=+@#-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
}

/**
 * `verify`'s own `reason`, falling back to `failure_reason` metadata (bw-vwgq.2) when `verify`
 * carries none worth showing -- a merge-queue land failure stamps `failure_reason` without
 * rewriting `verify`, which then still holds an earlier, unrelated (often passing) result.
 */
function failureReason(verifyRaw: unknown, metaFailureReason: unknown): string {
  let fromVerify = '';
  try {
    fromVerify = text((JSON.parse(text(verifyRaw)) as { reason?: unknown }).reason);
  } catch {
    // no usable verify record: fall through to failure_reason
  }
  return fromVerify || text(metaFailureReason);
}

const refuse = (reason: RetryRefusal, message: string): RetryOutcome => ({ retried: false, reason, message });

export { SESSION_ID };

/** What a retry needs once nothing refuses it. */
interface RetryPlan {
  meta: Record<string, unknown>;
  spent: number;
  session: string;
  cwd: string;
  prompt: string;
}

/** Whether a failed verify of `id` can go back to its session (handoff, budget, session, worktree), and with what prompt. */
function planRetry(id: string, meta: Record<string, unknown>, deps: RetryDeps): RetryPlan | RetryOutcome {
  const outcome = text(meta.outcome);
  if (outcome === 'blocked' || outcome === 'needs-input' || outcome === 'no-change') {
    const why = outcome === 'blocked' ? 'handoff-blocked' : outcome === 'needs-input' ? 'handoff-needs-input' : 'handoff-no-change';
    return refuse(why, `${id}'s session reported ${outcome}: that goes to the user, not back to the session`);
  }
  const spent = Number(text(meta[META_RETRY_COUNT]) || '0');
  const budget = deps.retries();
  if (!(spent < budget)) {
    return refuse('budget-spent', `${id} has used ${Number.isFinite(spent) ? spent : '?'} of ${budget} retries (beadweaver.lite.verifyRetries)`);
  }
  const session = text(meta[META_DISPATCH_SESSION]);
  if (!SESSION_ID.test(session)) {
    return refuse('no-session', noSessionMessage(id, meta));
  }
  const cwd = text(meta.git_worktree_path);
  if (cwd === '') {
    return refuse('no-worktree', `${id} records no git_worktree_path to resume in`);
  }
  if (deps.hasTranscript && sessionNeverStarted(meta, deps.hasTranscript)) {
    return refuse('never-started', neverStartedMessage(id));
  }
  const log = verifyLogPathOf(meta[META_VERIFY]);
  const prompt = `Verification of this bead failed. Fix the failure below in this worktree, commit, and write the handoff again. Failure: ${inert(failureReason(meta[META_VERIFY], meta[META_FAILURE_REASON]))}${log ? ` Full output: ${inert(log)}.` : ''}`;
  return { meta, spent, session, cwd, prompt };
}

/** The attempt count and a fresh `dispatch_started_at` (so only a handoff written after this counts). */
async function recordAttempt(id: string, plan: RetryPlan, deps: RetryDeps): Promise<number> {
  const attempt = plan.spent + 1;
  await deps.backend.setMetadata(id, META_RETRY_COUNT, String(attempt));
  await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, new Date().toISOString());
  return attempt;
}

/** Undo `recordAttempt` for a retry that could not start. */
async function restoreAttempt(id: string, plan: RetryPlan, deps: RetryDeps): Promise<void> {
  await deps.backend.setMetadata(id, META_RETRY_COUNT, String(plan.spent));
  // A stamp the bead did not have before stays: it is overwritten by the next start and means nothing while waiting.
  const prior = plan.meta[META_DISPATCH_STARTED_AT];
  if (typeof prior === 'string') {
    await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, prior);
  }
}

/**
 * The longest text typed into a live session (bw-dvgg). Text typed into claude's TUI submits only when short: a longer
 * one sits in its input box as an unsent draft (bw-vkbn measured 150 characters doing so), and every retry prompt is
 * longer. A prompt over this goes in as `--resume`'s argument instead.
 */
export const MAX_TYPED = 80;

/**
 * `claude --name` for a bead's session (bw-gfmd): the display name in claude's prompt box, `/resume` picker and terminal
 * title, matching the VS Code terminal's own name ("bead <id>"). Every launch and resume of the bead passes it.
 */
export const sessionNameFlag = (id: string): string => `--name "bead ${id}"`;

/**
 * Type `prompt` into the live session -- kept alive after its handoff (bw-eptd.2) -- when it is short enough to submit;
 * otherwise, or with no live interactive session, resume `session` in a hidden terminal with `prompt` as its argument.
 * The registry's `open` replaces a live terminal, so the session's idle turn ends there and the resume carries on.
 * Throws when neither starts.
 */
async function deliver(id: string, prompt: string, session: string, cwd: string, deps: Pick<RetryDeps, 'message' | 'openTerminal' | 'permissionFlags'>): Promise<'message' | 'resume'> {
  if (prompt.length <= MAX_TYPED && (await deps.message(id, prompt)).sent) {
    return 'message';
  }
  // Flags asked for without a session id, like a terminal launch (bw-zfkb.4).
  deps.openTerminal(id, `claude ${deps.permissionFlags(id, true)} ${sessionNameFlag(id)} --resume ${session} "${prompt}"`, cwd);
  return 'resume';
}

const startRetry = (id: string, plan: RetryPlan, deps: RetryDeps): Promise<'message' | 'resume'> => deliver(id, plan.prompt, plan.session, plan.cwd, deps);

const startFailed = (id: string, err: unknown): RetryOutcome => refuse('start-failed', `could not resume the session of ${id}: ${err instanceof Error ? err.message : String(err)}`);

/**
 * Send a failed verify back to the bead's own session while verify still holds it at `dispatch-verifying`
 * (bw-xncg.3): verify's `sendBack`, asked before it writes any label, so the bead goes straight to `dispatch-running`
 * on `retried` and to `dispatch-waiting` on a refusal, never both. Checks what `retryFailedVerify` checks, records the
 * attempt and a fresh `dispatch_started_at`, then resumes the session with the failure in a hidden terminal (`deliver`).
 * Writes no label; a start that fails restores the count and the stamp.
 */
export async function sendFailedVerifyBack(id: string, deps: RetryDeps): Promise<RetryOutcome> {
  const plan = planRetry(id, (await deps.backend.show(id)).metadata ?? {}, deps);
  if ('retried' in plan) {
    return plan;
  }
  const attempt = await recordAttempt(id, plan, deps);
  try {
    return { retried: true, attempt, via: await startRetry(id, plan, deps) };
  } catch (err) {
    await restoreAttempt(id, plan, deps);
    return startFailed(id, err);
  }
}

/**
 * Send a bead already waiting on a failed check back to its own session, if the budget allows (bw-eptd.4): records
 * the attempt, relabels `dispatch-waiting` back to `dispatch-running` and drops its `waiting_reason` (bw-xncg.3), then
 * resumes `dispatch_session` interactively with the failure in a hidden terminal in the bead's worktree (`deliver`). The session's next handoff is verified like any other. Any refusal leaves the bead untouched: a
 * spent budget leaves it `dispatch-waiting` with the `waiting_reason` verify wrote (`checks-failed`). A session end's
 * own verify does not come through here: it asks `sendFailedVerifyBack` before writing a label.
 */
export async function retryFailedVerify(id: string, deps: RetryDeps): Promise<RetryOutcome> {
  const issue = await deps.backend.show(id);
  if (waitingLabelOf(issue) === undefined || !isFailureWait(issue)) {
    return refuse('not-failed', `${id} is not waiting on a failed check`);
  }
  const plan = planRetry(id, issue.metadata ?? {}, deps);
  if ('retried' in plan) {
    return plan;
  }
  const reason = waitingReasonOf(issue);
  const attempt = await recordAttempt(id, plan, deps);
  // One write: never outside a held state, never two labels on a read (bw-yyag). A stray second dispatch-*
  // label is cleared in the same write (bw-rdcs.17).
  await transition(deps.backend, id, { from: (issue.labels ?? []).filter((l) => isDispatchLabel(l) && l !== LABEL_RUNNING), to: LABEL_RUNNING });
  // After the label, so dispatch-waiting is never read without its reason; no reason outlives the wait (bw-xncg.3).
  if (plan.meta[META_WAITING_REASON] !== undefined) {
    await deps.backend.unsetMetadata(id, META_WAITING_REASON);
  }
  try {
    return { retried: true, attempt, via: await startRetry(id, plan, deps) };
  } catch (err) {
    // Back to Waiting on you, its reason first (a legacy label comes back as dispatch-waiting with the reason it implied).
    if (reason !== undefined) {
      await deps.backend.setMetadata(id, META_WAITING_REASON, reason);
    }
    await transition(deps.backend, id, { from: LABEL_RUNNING, to: LABEL_WAITING });
    await restoreAttempt(id, plan, deps);
    return startFailed(id, err);
  }
}

/**
 * What the merge queue sends back to the bead's session (bw-eptd.8): merging the ref into the branch conflicts in `files` (the
 * merge is left paused in the bead's worktree), or tests that fail once the branch holds the ref (`tests` names
 * them when the run log did; `detail` is the check's own words). `at: 'verify'` (bw-xncg.4): the conflict was found by the
 * session-end verify, not at Merge; only the prompt's first sentence differs.
 */
export type IntegrationFailure = { kind: 'conflict'; files: string[]; at?: 'verify' } | { kind: 'tests'; tests: string[]; detail: string };

/** The failure in one line, as `failure_reason` and the queue's report name it. */
export function describeIntegrationFailure(f: IntegrationFailure): string {
  return f.kind === 'conflict' ? `merging the ref conflicts in: ${f.files.join(', ')}` : `${FAILURE_TESTS_AFTER_MERGE}${f.tests.length > 0 ? f.tests.join(', ') : f.detail}`;
}

/** The text sent to the session (as a resume's argument: it is longer than `MAX_TYPED`). `git -c core.editor=true merge --continue` is exactly the rule permissions.ts allows. */
export function mergeFixPrompt(f: IntegrationFailure): string {
  const after = 'Then rerun the tests, commit any fix, and write the handoff again, even if the agent changed nothing (a failure that was not the code of the agent, such as a busy test slot, still ends with a handoff; ending the turn without one leaves the bead waiting on the user): the diff goes back to the user for approval before it lands.';
  return f.kind === 'conflict'
    ? `${f.at === 'verify' ? 'Verification found that the current integration ref does not merge into this bead cleanly' : 'The merge queue could not land this bead'}: merging the ref into it conflicts in: ${f.files.join(', ')}. That merge is paused in this worktree. Resolve each conflict keeping both what main changed and what this bead is for, git add the files, and run git -c core.editor=true merge --continue exactly as written. Do not rebase: the branch is append-only, and a conflict resolved in this merge commit stays resolved. ${after}`
    : `The merge queue merged the ref into this branch, and the tests now fail: ${f.tests.length > 0 ? f.tests.join(', ') : f.detail}. Fix them in this worktree. ${after}`;
}

export interface MergeFixDeps extends Omit<RetryDeps, 'retries'> {
  /** `beadweaver.lite.mergeFixRetries`, read at each decision. */
  retries(): number;
  /** The merge target's tip now (`QueueGit.targetTip`, bw-xgua). Absent or undefined: the count is charged as before. */
  targetTip?(): Promise<string | undefined>;
}

export type MergeFixOutcome = { sent: true; attempt: number; via: 'message' | 'resume' } | { sent: false; reason: 'budget-spent' | 'total-cap' | 'no-session' | 'no-worktree' | 'never-started' | 'start-failed'; message: string };

/**
 * Send a merge-queue integration failure into the bead's own session (bw-eptd.8), C4's mechanism (`retryFailedVerify`)
 * under its own budget: records the attempt in `merge_fix_count` and a fresh `dispatch_started_at`, relabels
 * `dispatch-merging` to `dispatch-running`, then resumes `dispatch_session` with the failure in a hidden terminal (`deliver`). The session's next handoff is verified like any other and lands only through Ready to merge
 * again. A refusal leaves the bead on the label it had (`dispatch-merging` from the queue, `dispatch-verifying` from a
 * session-end verify, bw-xncg.4) and its count unchanged; the caller then makes it wait on the human.
 */
export async function sendMergeFix(id: string, failure: IntegrationFailure, deps: MergeFixDeps): Promise<MergeFixOutcome> {
  const issue = await deps.backend.show(id);
  const meta = issue.metadata ?? {};
  const recorded = Number(text(meta[META_MERGE_FIX_COUNT]) || '0');
  const budget = deps.retries();
  // bw-xgua: a conflict after the merge target moved since the last fix is new work landing, not that fix failing: it starts a fresh count.
  const tip = (await deps.targetTip?.().catch(() => undefined)) || undefined;
  const lastTip = text(meta[META_MERGE_FIX_TARGET]);
  const moved = tip !== undefined && lastTip !== '' && tip !== lastTip;
  const spent = moved ? 0 : recorded;
  if (!(spent < budget)) {
    return { sent: false, reason: 'budget-spent', message: `${id} has used ${Number.isFinite(spent) ? spent : '?'} of ${budget} merge fixes (beadweaver.lite.mergeFixRetries)` };
  }
  const total = Math.max(Number(text(meta[META_MERGE_FIX_TOTAL]) || '0') || 0, Number.isFinite(recorded) ? recorded : 0);
  const cap = budget * MERGE_FIX_TOTAL_FACTOR;
  if (total >= cap) {
    return { sent: false, reason: 'total-cap', message: `${id} has had ${total} merge fixes in all, the cap of ${cap} (${MERGE_FIX_TOTAL_FACTOR} times beadweaver.lite.mergeFixRetries) was reached` };
  }
  const session = text(meta[META_DISPATCH_SESSION]);
  if (!SESSION_ID.test(session)) {
    return { sent: false, reason: 'no-session', message: noSessionMessage(id, meta) };
  }
  const cwd = text(meta.git_worktree_path);
  if (cwd === '') {
    return { sent: false, reason: 'no-worktree', message: `${id} records no git_worktree_path to resume in` };
  }
  if (deps.hasTranscript && sessionNeverStarted(meta, deps.hasTranscript)) {
    return { sent: false, reason: 'never-started', message: neverStartedMessage(id) };
  }
  const prompt = inert(mergeFixPrompt(failure));
  const attempt = spent + 1;
  const from = (issue.labels ?? []).filter((l) => isDispatchLabel(l) && l !== LABEL_RUNNING);
  await deps.backend.setMetadata(id, META_MERGE_FIX_COUNT, String(attempt));
  await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, new Date().toISOString());
  await deps.backend.setMetadata(id, META_MERGE_FIX_TOTAL, String(total + 1));
  if (tip !== undefined) {
    await deps.backend.setMetadata(id, META_MERGE_FIX_TARGET, tip);
  }
  await transition(deps.backend, id, { from, to: LABEL_RUNNING });
  try {
    return { sent: true, attempt, via: await deliver(id, prompt, session, cwd, deps) };
  } catch (err) {
    await undoTransition(deps.backend, id, LABEL_RUNNING, from[0] ?? LABEL_MERGING);
    await deps.backend.setMetadata(id, META_MERGE_FIX_COUNT, String(recorded));
    await deps.backend.setMetadata(id, META_MERGE_FIX_TOTAL, String(total));
    if (tip !== undefined) {
      if (lastTip === '') {
        await deps.backend.unsetMetadata(id, META_MERGE_FIX_TARGET);
      } else {
        await deps.backend.setMetadata(id, META_MERGE_FIX_TARGET, lastTip);
      }
    }
    const prior = meta[META_DISPATCH_STARTED_AT];
    if (typeof prior === 'string') {
      await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, prior);
    }
    return { sent: false, reason: 'start-failed', message: `could not reach the session of ${id}: ${err instanceof Error ? err.message : String(err)}` };
  }
}
