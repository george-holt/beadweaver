/** Retry a failed verify in the same session (docs/design/conventions.md#retry-bw-rdcs5). No `vscode` import. */

import { IssueBackend, MessageResult } from '../backend/types';
import { isDispatchLabel, isFailureWait, LABEL_RUNNING, LABEL_WAITING, META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_FAILURE_REASON, META_RETRY_COUNT, noSessionMessage, META_VERIFY, waitingLabelOf } from './conventions';
import { verifyLogPathOf } from './verify';

export type RetryBackend = Pick<IssueBackend, 'show' | 'relabel' | 'setMetadata'>;

export interface RetryDeps {
  backend: RetryBackend;
  /** `beadweaver.lite.verifyRetries`, read at each decision. */
  retries(): number;
  /** The launch-scoped permission flags of the bead's session: a resumed session keeps the prohibitions of its first launch, and asks the same way (bw-qjxw.1). */
  permissionFlags(beadId: string): string;
  /** Type `text` into the bead's live session (the registry's `message`, bw-eptd.4); refuses when it has no live interactive one. */
  message(beadId: string, text: string): Promise<MessageResult>;
  /** Open the bead's session terminal, hidden, running `command` in `cwd` (the registry's `open`). May throw. */
  openTerminal(beadId: string, command: string, cwd: string): void;
}

export type RetryRefusal = 'not-failed' | 'handoff-blocked' | 'handoff-needs-input' | 'budget-spent' | 'no-session' | 'no-worktree' | 'start-failed';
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

/** A claude session id is a UUID; it goes into a command line, so nothing else is accepted. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Send a failed verify back to the bead's own session, if the budget allows (bw-eptd.4): records the attempt count
 * and a fresh `dispatch_started_at` (so only a handoff written after this counts), relabels `dispatch-waiting` back
 * to `dispatch-running`, then types the failure into the live session -- kept alive after its handoff (bw-eptd.2) --
 * or, when there is none, resumes `dispatch_session` interactively in a hidden terminal in the bead's worktree. The
 * session's next handoff is verified like any other. Any refusal leaves the bead untouched: a spent budget leaves it
 * `dispatch-waiting` with the `waiting_reason` verify wrote (`checks-failed`).
 */
export async function retryFailedVerify(id: string, deps: RetryDeps): Promise<RetryOutcome> {
  const issue = await deps.backend.show(id);
  const meta = issue.metadata ?? {};
  const from = waitingLabelOf(issue);
  if (from === undefined || !isFailureWait(issue)) {
    return refuse('not-failed', `${id} is not waiting on a failed check`);
  }
  const outcome = text(meta.outcome);
  if (outcome === 'blocked' || outcome === 'needs-input') {
    return refuse(outcome === 'blocked' ? 'handoff-blocked' : 'handoff-needs-input', `${id}'s session reported ${outcome}: that goes to the human, not back to the session`);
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
  const log = verifyLogPathOf(meta[META_VERIFY]);
  const prompt = `Verification of this bead failed. Fix the failure below in this worktree, commit, and write the handoff again. Failure: ${inert(failureReason(meta[META_VERIFY], meta[META_FAILURE_REASON]))}${log ? ` Full output: ${inert(log)}.` : ''}`;
  const attempt = spent + 1;
  await deps.backend.setMetadata(id, META_RETRY_COUNT, String(attempt));
  await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, new Date().toISOString());
  // One write: never outside a held state, never two labels on a read (bw-yyag). A stray second dispatch-*
  // label is cleared in the same write (bw-rdcs.17).
  await deps.backend.relabel(id, LABEL_RUNNING, (issue.labels ?? []).filter((l) => isDispatchLabel(l) && l !== LABEL_RUNNING));
  try {
    const typed = await deps.message(id, prompt);
    if (typed.sent) {
      return { retried: true, attempt, via: 'message' };
    }
    // No live interactive session: resume it, flags asked for without a session id like a terminal launch (bw-zfkb.4).
    deps.openTerminal(id, `claude ${deps.permissionFlags(id)} --resume ${session} "${prompt}"`, cwd);
  } catch (err) {
    // Back to Waiting on you; its waiting_reason was never cleared (a legacy label comes back as dispatch-waiting).
    await deps.backend.relabel(id, LABEL_WAITING, [LABEL_RUNNING]);
    await deps.backend.setMetadata(id, META_RETRY_COUNT, String(spent));
    // A stamp the bead did not have before stays: it is overwritten by the next start and means nothing while waiting.
    const prior = meta[META_DISPATCH_STARTED_AT];
    if (typeof prior === 'string') {
      await deps.backend.setMetadata(id, META_DISPATCH_STARTED_AT, prior);
    }
    return refuse('start-failed', `could not resume the session of ${id}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { retried: true, attempt, via: 'resume' };
}
