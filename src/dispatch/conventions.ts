/** Label and metadata names of the shared bead contract: docs/design/conventions.md. */

/**
 * The slash command Beadweaver ships in .claude/commands/ and launches. `bw-`-prefixed because an
 * unprefixed project command loses to a same-named user command, skill or plugin
 * (docs/design/command-names.md). Rename the file and this constant together.
 */
export const DISPATCH_COMMAND = 'bw-dispatch';

/** The shipped plugin's name (scripts/kit/build-plugin.js MANIFEST): its commands are `/<PLUGIN_NAME>:<command>` (bw-dfsv.3). */
export const PLUGIN_NAME = 'beadweaver-kit';

/** The plugin's Stealth variant of the dispatch contract (bw-dfsv.4, scripts/kit/stealth-contract.js): evidence on the bead, nothing of ours in the repo. */
export const DISPATCH_STEALTH_COMMAND = 'bw-dispatch-stealth';

/**
 * Labels that were a built-in dispatch hold before the draft state was removed (bw-qktp). No state, view or verb is
 * left for them, but a bead an existing store still carries one on must not become dispatch-eligible silently:
 * `checkEligibility` keeps refusing it (so the model reads it as Gated, Sling and `bw eligible` skip it) until a human
 * removes the label. The label is an ordinary user label now.
 */
export const RETIRED_HOLD_LABELS: readonly string[] = ['draft'];

/**
 * Human-only (bw-jbnb.9): work only a person can do (recording by hand, a purchase, a sign-off). Sling refuses the
 * bead with `HUMAN_ONLY_REASON` instead of launching a session that can only ask and wait; Sling Epic skips it and
 * names it. Set and cleared by the human; never by Beadweaver.
 */
export const LABEL_HUMAN_ONLY = 'human-only';
export const HUMAN_ONLY_REASON = 'human-only: work it with /bead';

/**
 * Hold (bw-eptd.5): a label outside the `dispatch-*` set, so it overlays whatever state a bead is
 * already in instead of replacing it (the one-dispatch-label rule still holds). While it is set,
 * `META_HOLD_AT` records when: the reconciler, the session-end/verify trigger, the merge queue, the
 * wait queue and the stall monitor all skip a bead carrying it; a live session is left running,
 * simply not acted on. Release removes both and re-derives the next step from facts (see
 * `reconcile.ts`'s `releaseHold`).
 */
export const LABEL_HOLD = 'hold';
/** metadata key holding when Hold was set (ISO UTC; bw-eptd.5): `releaseHold` compares a fresh handoff against it. */
export const META_HOLD_AT = 'hold_at';

/** Whether `issue` carries the hold overlay (bw-eptd.5); structural, so callers need not import `backend/types`. */
export function isHeld(issue: { labels?: readonly string[] }): boolean {
  return (issue.labels ?? []).includes(LABEL_HOLD);
}

export const LABEL_RUNNING = 'dispatch-running';
/** The refinery checkout's verify checks are running, after the session that produced the branch has exited (rev-4 §4; bw-vczt.2). */
export const LABEL_VERIFYING = 'dispatch-verifying';
/**
 * Waiting on you (bw-eptd.3): one state for every way a bead stops for the human -- a question at the session's
 * prompt, a blocked handoff, a failed check whose retries are spent, a conflict, a refused permission. `META_WAITING_REASON`
 * says which; it replaces `dispatch-needs-input` and `dispatch-failed`, which nothing writes any more (the
 * reconciler migrates a bead still carrying one, `reconcile.ts`'s `migrate-waiting`).
 */
export const LABEL_WAITING = 'dispatch-waiting';
/** metadata key holding why a `dispatch-waiting` bead waits (bw-eptd.3): one of `WAITING_REASONS`. Written before the label. */
export const META_WAITING_REASON = 'waiting_reason';
/**
 * `criteria-unmet` (bw-derz): the handoff came back and the `acceptance` check failed -- a criterion is unmet or has no
 * usable evidence -- so the failure is the work's, not a test's, a merge's or a session's. It is a failure wait (the
 * session can be sent back, Retry), and the decision form shows the unmet criteria and the agent's evidence.
 * `loop-stopped` (bw-tfwx.9): the agent's validation loop spent its failed rounds or hit the same cause again; `failure_reason` says which.
 */
export const WAITING_REASONS = ['question','blocked', 'checks-failed', 'criteria-unmet', 'conflict', 'permission', 'ai-review', 'loop-stopped', 'timed-out'] as const;
export type WaitingReason = (typeof WAITING_REASONS)[number];
/** Read only, for beads labelled before bw-eptd.3: the model shows them as `dispatch-waiting` and the reconciler migrates them. Never written. */
export const LEGACY_LABEL_NEEDS_INPUT = 'dispatch-needs-input';
/** Read only, for beads labelled before bw-eptd.3 (see `LEGACY_LABEL_NEEDS_INPUT`). Never written. */
export const LEGACY_LABEL_FAILED = 'dispatch-failed';
export const LABEL_NEEDS_MERGE = 'dispatch-needs-merge';
/**
 * Read only, for beads labelled before bw-eptd.6: Take over and a manual `/bead` claim wrote it. Every bead now follows
 * one lifecycle whoever started its session -- a manual claim is `dispatch-running` with `dispatch_session` = the
 * claiming session -- so nothing writes it; the reconciler migrates a bead still carrying it to `dispatch-running`
 * (`reconcile.ts`'s `migrate-manual`). Never written.
 */
export const LEGACY_LABEL_HUMAN = 'dispatch-human';
/**
 * Read only, for beads labelled before bw-eptd.6: the kit's Submit step wrote it (bw-rdcs.19/.20). Submit now only
 * writes the handoff, which `verifyOwed` (`reconcile.ts`) verifies whatever the label; the reconciler migrates a bead
 * still carrying it to `dispatch-running` (`migrate-manual`), whose fresh handoff is then verified. Never written.
 */
export const LEGACY_LABEL_SUBMITTED = 'dispatch-submitted';
/** Slung and waiting for a session slot (bw-dafz); holds no slot. */
export const LABEL_QUEUED = 'dispatch-queued';
/**
 * Read only since bw-eptd.4, for beads labelled before it: a failed check sent back to the same session (bw-dafz). A
 * retry now types the failure into the live session (or resumes it) and the bead is `dispatch-running` again, so
 * nothing writes this; readers still treat it like running, and the reconciler migrates it (`reconcile.ts`'s
 * `migrate-retrying`). Never written.
 */
export const LABEL_RETRYING = 'dispatch-retrying';
/** The human pressed Merge and the merge queue has the bead (bw-dafz); holds no slot. */
export const LABEL_MERGING = 'dispatch-merging';
/** On a CLOSED bead: merged, but its worktree or branch was not removed (bw-dafz). */
export const LABEL_CLEANUP_PENDING = 'dispatch-cleanup-pending';
/**
 * The merge queue's re-check failed with tests already failing on `main` itself (bw-eptd.9, docs/design/conventions.md
 * "Merge queue: parking"): nothing is wrong with this bead's own branch, so no session is messaged and no human is
 * asked. Holds no session slot. `META_PARKED_ON` names the `main` sha it was parked against; the reconciler returns
 * the bead to `dispatch-merging` once `main` moves on from it.
 */
export const LABEL_PARKED = 'dispatch-parked';
/**
 * PR open (bw-dfsv.7): a Stealth land opened a pull request (`META_PR_URL`) and the bead waits for GitHub to merge it.
 * Between Ready to merge and Merged. Holds no session slot. The merge watcher polls the PR (`prLanding.ts`'s
 * `PrHost.state`): MERGED closes the bead with `merged_commit` = the PR's merge commit, CLOSED unmerged moves it to
 * Waiting on you naming the PR, OPEN leaves it here.
 */
export const LABEL_PR_OPEN = 'dispatch-pr-open';
/**
 * Review (bw-uvke.19, bw-jjmt AC5): the merge queue landed a bead that carries `[after-merge]` criteria. The commit is
 * on main and `merged_commit` is recorded, but the bead stays open: a human still has to do the after-merge step and
 * say whether it worked. Holds no session slot; the queue neither closes the bead nor removes its worktree or branch.
 */
export const LABEL_REVIEW = 'dispatch-review';
/** Done in the Review state (bw-uvke.20): `{by, at}` of the person who did the after-merge steps and found they worked; written before the bead closes. */
export const META_REVIEW_DONE = 'review_done';
/** Didn't work… in the Review state (bw-uvke.20): `{by, at, note, bug}` of the person who found the after-merge steps failed, and the bug bead filed. */
export const META_REVIEW_FAILED = 'review_failed';

export const DISPATCH_LABELS = [
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LABEL_NEEDS_MERGE,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_MERGING,
  LABEL_CLEANUP_PENDING,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_REVIEW,
] as const;

/** Any `dispatch-*` label, known or not: the dispatcher skips a bead carrying one. */
export function isDispatchLabel(label: string): boolean {
  return label.startsWith('dispatch-');
}

/**
 * Whether `label` is a system label (bw-mxvu): one the dispatcher or the kit owns, so the cockpit's label surfaces
 * neither list it among a bead's labels nor let it be added or removed by hand -- doing so changes dispatch behaviour.
 * Every other label is a user label. The set: any `dispatch-*`, `pool:*` (a pool wait), `hold`, `human-only`.
 */
export function isSystemLabel(label: string): boolean {
  return (
    isDispatchLabel(label) ||
    label.startsWith(WAIT_REASON_POOL_PREFIX) ||
    label === LABEL_HOLD ||
    label === LABEL_HUMAN_ONLY
  );
}

/** `labels` without the system ones, order kept (bw-mxvu). */
export function userLabels(labels: readonly string[] | undefined): string[] {
  return (labels ?? []).filter((l) => !isSystemLabel(l));
}

function isWaitingReason(v: unknown): v is WaitingReason {
  return (WAITING_REASONS as readonly unknown[]).includes(v);
}

/**
 * Why `issue` is waiting on the human (bw-eptd.3), or undefined when it is not: `dispatch-waiting`'s own
 * `waiting_reason` (`checks-failed` when it is missing or unknown, the reason with the most verbs); a legacy
 * `dispatch-needs-input` is a `question`, a legacy `dispatch-failed` is `blocked` when its verify record says
 * the handoff was a well-formed `blocked` (bw-fdpq) and `checks-failed` otherwise.
 */
export function waitingReasonOf(issue: { labels?: readonly string[]; metadata?: Record<string, unknown> }): WaitingReason | undefined {
  const labels = issue.labels ?? [];
  if (labels.includes(LABEL_WAITING)) {
    const reason = issue.metadata?.[META_WAITING_REASON];
    return isWaitingReason(reason) ? reason : 'checks-failed';
  }
  if (labels.includes(LEGACY_LABEL_NEEDS_INPUT)) {
    return 'question';
  }
  if (labels.includes(LEGACY_LABEL_FAILED)) {
    return legacyVerifyBlocked(issue.metadata?.[META_VERIFY]) ? 'blocked' : 'checks-failed';
  }
  return undefined;
}

function legacyVerifyBlocked(raw: unknown): boolean {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return (v as { blocked?: unknown } | null)?.blocked === true;
  } catch {
    return false;
  }
}

/** The waiting label `issue` carries, current or legacy; undefined when it carries none. */
export function waitingLabelOf(issue: { labels?: readonly string[] }): string | undefined {
  return [LABEL_WAITING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED].find((l) => (issue.labels ?? []).includes(l));
}

/**
 * The reasons a human answers in words (the session asked, or asked for a permission it was refused): the old
 * `dispatch-needs-input` family. Every other reason is a failure the session can also be sent back to fix (the old
 * `dispatch-failed` family: Retry, the verify and session logs).
 */
export function isAnswerReason(reason: WaitingReason | undefined): boolean {
  return reason === 'question' || reason === 'permission';
}

/** Waiting on the human for a failure (`blocked`, `checks-failed`, `conflict`), not a question. */
export function isFailureWait(issue: { labels?: readonly string[]; metadata?: Record<string, unknown> }): boolean {
  const reason = waitingReasonOf(issue);
  return reason !== undefined && !isAnswerReason(reason);
}

// `markWaiting` and `markCleanupPending` live in lifecycle.ts (bw-bbjt): this file keeps the vocabulary, that one the writes.

/**
 * The `Customer value:` label opening an epic description's first paragraph (bw-ermd):
 * `/plan-epic` writes it there (who the epic is for and what they
 * cannot do today, or `none -- <reason>` when there genuinely is none) so it can be read back
 * without scanning the whole description. First paragraph only, like `description.split(/\n\s*\n/)[0]`.
 */
const CUSTOMER_VALUE_LABEL = /^Customer value:\s*([\s\S]*)$/;

/** The description's `Customer value:` text, if its first paragraph opens with that label; undefined for a bead without one (bw-ermd). */
export function customerValueOf(description: string | undefined): string | undefined {
  const firstParagraph = (description ?? '').trim().split(/\n\s*\n/, 1)[0] ?? '';
  const value = CUSTOMER_VALUE_LABEL.exec(firstParagraph.trim())?.[1]?.trim();
  return value ? value : undefined;
}

/**
 * The customer value shown on the decision screen (bw-jmqz.5): `issue`'s own `customerValueOf`,
 * falling back to its epic's when the bead carries none itself.
 */
export function customerValueFor(issue: { description?: string }, epic?: { description?: string }): string | undefined {
  return customerValueOf(issue.description) ?? (epic ? customerValueOf(epic.description) : undefined);
}

/** The human's judgment keys behind the WSJF score (bw-1wr.13, docs/design/conventions.md "Judgment keys"). */
export const META_RANK_VALUE = 'rank_value';
export const META_RANK_FLYWHEEL = 'rank_flywheel';
export const META_RANK_SIZE = 'rank_size';
export const META_JUDGED_AT = 'judged_at';
export const META_JUDGED_CHILDREN = 'judged_children';

export const JUDGMENT_KEYS = ['value', 'flywheel', 'size'] as const;
export type JudgmentKey = (typeof JUDGMENT_KEYS)[number];

export const JUDGMENT_META_KEYS: Readonly<Record<JudgmentKey, string>> = {
  value: META_RANK_VALUE,
  flywheel: META_RANK_FLYWHEEL,
  size: META_RANK_SIZE,
};

/** A judged key read from a bead: the number and where it came from, or `unset` (reads as unjudged). */
export type JudgmentReading =
  | { source: 'own'; value: number }
  | { source: 'inherited'; value: number }
  | { source: 'unset'; value: undefined };

export interface Judgment {
  value: JudgmentReading;
  flywheel: JudgmentReading;
  size: JudgmentReading;
  /** `judged_at` of the bead itself, else of the epic it inherited from (bw-1wr.13). */
  judgedAt: string | undefined;
}

/** An integer 1-5 as a number or a numeric string; anything else (0, 6, 2.5, "x", "", null) is undefined. */
export function judgmentNumber(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
}

function readJudgmentKey(meta: Record<string, unknown> | undefined, epicMeta: Record<string, unknown> | undefined, key: string): JudgmentReading {
  const own = judgmentNumber(meta?.[key]);
  if (own !== undefined) return { source: 'own', value: own };
  const inherited = judgmentNumber(epicMeta?.[key]);
  if (inherited !== undefined) return { source: 'inherited', value: inherited };
  return { source: 'unset', value: undefined };
}

function judgedAtOf(meta: Record<string, unknown> | undefined): string | undefined {
  const raw = meta?.[META_JUDGED_AT];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * The shared reader for the judgment keys (bw-kkqa.5): per key, the bead's own value, else its
 * epic's (marked `inherited`), else `unset`. A value that is not an integer 1-5 counts as unset,
 * so an invalid own value falls through to the epic's. Defaults (3, the measured size) are the
 * score's business, not this reader's.
 */
export function readJudgment(issue: { metadata?: Record<string, unknown> }, epic?: { metadata?: Record<string, unknown> }): Judgment {
  const read = (k: JudgmentKey): JudgmentReading => readJudgmentKey(issue.metadata, epic?.metadata, JUDGMENT_META_KEYS[k]);
  const value = read('value');
  const flywheel = read('flywheel');
  const size = read('size');
  const ownJudged = judgedAtOf(issue.metadata);
  const anyOwn = [value, flywheel, size].some(r => r.source === 'own');
  const judgedAt = ownJudged ?? (anyOwn ? undefined : judgedAtOf(epic?.metadata));
  return { value, flywheel, size, judgedAt };
}

/**
 * The Scope ask (bw-jmqz.6, `.claude/commands/bw-dispatch.md`): a dispatched session that discovers
 * mid-work scope asks one AskUserQuestion question with this header and exactly these three options
 * (that order), stating the scope in the question text. The ask form (askFormPanel.ts) recognises the
 * shape and opens the decision screen instead of the plain form; any other ask keeps the form.
 */
export const SCOPE_ASK_HEADER = 'Scope';
export const SCOPE_OPTION_ADD = 'Add to this bead';
export const SCOPE_OPTION_DEFER = 'Defer to a new bead';
export const SCOPE_OPTION_DROP = 'Drop';
export const SCOPE_ASK_OPTIONS = [SCOPE_OPTION_ADD, SCOPE_OPTION_DEFER, SCOPE_OPTION_DROP] as const;

/** Whether `question` is the Scope ask shape: structural, so callers need not import the views-layer `AskQuestion` type. */
export function isScopeAskQuestion(question: { header?: string; options: readonly { label: string }[] }): boolean {
  return (
    question.header === SCOPE_ASK_HEADER &&
    question.options.length === SCOPE_ASK_OPTIONS.length &&
    question.options.every((o, i) => o.label === SCOPE_ASK_OPTIONS[i])
  );
}

/** metadata key holding the footprint (a JSON array of path globs, see footprint.ts). */
export const META_FOOTPRINT = 'footprint';

/** metadata key holding the verify result (JSON; see verify.ts). */
export const META_VERIFY = 'verify';

/** metadata key holding a bead's validation loop in one JSON line, written when verify lands it at Ready to merge (validationSummary.ts, bw-tfwx.15). */
export const META_VALIDATION_SUMMARY = 'validation_summary';

/** Handoff metadata written by the session's last step, for every outcome. */
export const HANDOFF_KEYS = [
  'outcome',
  'summary',
  'question',
  'tests_touched',
  'handoff',
  'ac_evidence',
] as const;

/** metadata key holding why a bead went `dispatch-waiting` on a failure (shown in the attention inbox). */
export const META_FAILURE_REASON = 'failure_reason';
/**
 * The two phrases in a `failure_reason` that say a bead waiting with `waiting_reason` `conflict` did not stop on a merge
 * conflict (bw-nbqb): its tests failed after a clean merge, or the merge was refused. Peer selection
 * (`conflictOrder.ts`) reads them, so write them from these constants only.
 */
export const FAILURE_TESTS_AFTER_MERGE = 'tests fail after merging the ref: ';
export const FAILURE_MERGE_REFUSED = 'merge queue could not merge the ref into ';

/**
 * metadata key holding the owning Claude session's id (docs/design/conventions.md). Stamped by the claim
 * hooks (manual `/bead` sessions) and the source of the Agent badge; a dispatched session carries `META_DISPATCH_SESSION` instead.
 */
export const META_SESSION_ID = 'claude_session_id';

/**
 * metadata key holding the id the launcher chose for the dispatched session (`claude --session-id`;
 * bw-rdcs.2), which resume needs. Deliberately NOT `claude_session_id`: that is the global hooks'
 * ownership tag, which makes the stop guard block the session and which release clears. Nothing
 * clears this key before the bead closes.
 */
export const META_DISPATCH_SESSION = 'dispatch_session';

/**
 * metadata key holding when the dispatcher last started a session on the bead (ISO UTC; bw-rzuv.2). Written by
 * launch, relaunch, resume and retry before the session starts; the reconciler compares it with `handoff_at`.
 */
export const META_DISPATCH_STARTED_AT = 'dispatch_started_at';

/**
 * metadata keys the dispatcher writes when a background session's process exits (bw-rdcs.18): the exit status, and the
 * file the session's stdout/stderr was saved to. Rewritten at every session end; unset when that end had no process
 * (a relaunched terminal). They explain a missing handoff, so verify and Needs You read them.
 */
export const META_EXIT_CODE = 'dispatch_exit_code';
export const META_SESSION_LOG = 'dispatch_session_log';
/**
 * What bounds the writes of the bead's session (bw-dhns.7): the name of an OS boundary (`linux`, `windows`),
 * `linux-unsealed` (sandboxed with the main `.git` not locked) or `detection-only`. The kit guards read it (bw-dhns.8).
 * Written by Beadweaver at every session start, never by the session.
 */
export const META_SESSION_BOUNDARY = 'session_boundary';

/** metadata key holding when `handoff.js` wrote the handoff (ISO UTC; bw-rzuv.2). Written by the script, never by the session. */
export const META_HANDOFF_AT = 'handoff_at';

/** metadata key counting failed-check retries already spent on this bead's session (bw-dafz). */
export const META_RETRY_COUNT = 'dispatch_retry_count';

/** metadata key holding the squash commit the merge queue put on `main`; "is merged" checks accept it (bw-dafz). */
export const META_MERGED_COMMIT = 'merged_commit';

/**
 * metadata key on a closed bead whose land stands on the local integration ref but has not reached origin (bw-mjzh.2:
 * origin was unreachable at the push). Holds the squash commit. The bead's branch and worktree stay until a later push
 * of the ref lands it, which clears the key; the status bar shows the count of such beads.
 */
export const META_PUSH_PENDING = 'push_pending';

/**
 * metadata keys of a Stealth land (bw-dfsv.6): the pull request Merge opened, and the neutrally named branch it was
 * pushed as. `pr_branch` is written before the push, so a land interrupted after it finds its PR by branch; `pr_url`
 * is written once the PR exists.
 */
export const META_PR_URL = 'pr_url';
export const META_PR_BRANCH = 'pr_branch';

/**
 * metadata key holding a stack rank (bw-aggm): on an epic, its order among epics; on a bead, its order within its epic.
 * A lowercase a-z string, not ending in `a`, compared lexicographically (src/dispatch/model/stackRank.ts); absent = unranked.
 */
export const META_STACK_RANK = 'stack_rank';

/** check-main-health.js's metadata keys on a red-main bead, shared so a failure either one finds is filed once. */
export const META_RED_TEST = 'red_main_test';
export const META_RED_COMMIT = 'red_main_commit';
/** The last green tip before `red_main_commit`: the bisect range starts here. */
export const META_RED_SINCE = 'red_main_since';

/** The validation (tier) whose run filed a red-main bead (bw-xbqv): a later passing run of that tier closes it. Absent on older beads. */
export const META_RED_TIER = 'red_main_tier';

/** When the failure was last seen (bw-ghwn, ISO time), stamped at each filing: the main row says how old the newest is. */
export const META_RED_SEEN = 'red_main_seen_at';

/** The tier a red-main bead filed from main's GitHub CI carries (bw-pwhm): only CI's own run shows such a test fixed. */
export const MAIN_CI_TIER = 'github-ci';

/** metadata keys on a red-main bead (bw-zwmx.1): the commit the bisect found, and the bead whose `merged_commit` it is (absent when no bead landed it). */
export const META_CULPRIT_COMMIT = 'culprit_commit';
export const META_CULPRIT_BEAD = 'culprit_bead';

/**
 * Run records (bw-tbws, docs/design/checks.md): the run that filed a red-main bead (id and the log's path), and the
 * steps (runs) that decided its culprit, comma-joined. Pruning never removes a run an open red-main bead names.
 */
export const META_RED_RUN = 'red_main_run';
export const META_RED_LOG = 'red_main_log';
export const META_CULPRIT_RUNS = 'culprit_runs';
export const META_CULPRIT_LOGS = 'culprit_logs';

/**
 * metadata keys of the automatic revert (bw-zwmx.3). On the revert bead: the culprit commit it reverts. On the
 * red-main bead: the revert bead made for it, or why no revert could be made (a conflict); either one stops a
 * second pass from acting again.
 */
export const META_REVERTS_COMMIT = 'reverts_commit';
export const META_REVERT_BEAD = 'revert_bead';
export const META_REVERT_CONFLICT = 'revert_conflict';

/**
 * metadata key on a culprit bead whose merge was reverted (bw-zwmx.4): the revert bead that did it. Set when the
 * reconciler returns the culprit to its agent, and what makes a second pass do nothing -- it also stays set when the
 * rework later closes again.
 */
export const META_REVERTED_BY = 'reverted_by';

/**
 * metadata key of a human-initiated revert (bw-jktu): on the merged bead the human reverted, why they did (the Revert…
 * prompt's text). It marks the bead as reopened by the verb rather than by a red-main bisect (both write `revert_bead`
 * on the bead they return): the reconciler writes `reverted_by` on it when the revert bead merges.
 */
export const META_REVERT_REASON = 'revert_reason';

/**
 * metadata key holding why a `dispatch-cleanup-pending` bead's cleanup can never succeed on its own (bw-mjzh.5, R9,
 * docs/design/main-authority.md 4.7): origin's `bead/<id>` holds work nothing local has and none that is on main. The
 * reconciler stops retrying a bead that carries it; Needs You offers Delete origin branch anyway and Forget it.
 */
export const META_CLEANUP_TERMINAL = 'cleanup_terminal';

/**
 * A cleanup failure no retry can fix (bw-mjzh.5): thrown by `QueueGit.removeBranch` when origin's copy of the bead branch
 * is not contained in the local branch and, with no local branch left, is not on main. `retryCleanup` lets it through;
 * the reconciler records `reason` as `cleanup_terminal` instead of backing off.
 */
export class CleanupTerminalError extends Error {
  /** The reason code of a failed span or latency sample (src/metrics/reason.ts). */
  readonly reasonCode = 'cleanup-terminal';
  constructor(message: string) {
    super(message);
    this.name = 'CleanupTerminalError';
  }
}

/**
 * metadata key holding the bead's own branch's earliest commit not yet on `main`, author time, ISO UTC
 * (bw-bnak): squash merges leave no trace of this on `main` once the branch is deleted, so the merge queue reads
 * it off the branch itself, right before cleanup removes it. Absent when it could not be computed (e.g. the
 * branch was already gone) -- never blocks the merge.
 */
export const META_FIRST_COMMIT_AT = 'first_commit_at';

/** metadata key holding how many of the bead's own branch's commits were not yet on `main` (bw-bnak); companion to `first_commit_at`, same write and absence rules. */
export const META_BRANCH_COMMIT_COUNT = 'branch_commit_count';

/**
 * metadata key the merge watcher sets (to the merge commit) on a bead whose branch reached `main`
 * without having been `dispatch-needs-merge`: "merged, acceptance criteria not confirmed".
 */
export const META_MERGED_UNVERIFIED = 'merged_unverified';

/**
 * metadata key counting how many times the merge queue sent a merge conflict or a post-merge test failure back to
 * the bead's own session (bw-eptd.8); `beadweaver.lite.mergeFixRetries` is the budget. Kept until the bead closes.
 */
export const META_MERGE_FIX_COUNT = 'merge_fix_count';

/**
 * bw-xgua: the merge target's tip when the last merge fix was sent. A conflict that comes back after the target
 * moved is new work landing, not the fix failing, so it starts a fresh `merge_fix_count`.
 */
export const META_MERGE_FIX_TARGET = 'merge_fix_target';

/** bw-xgua: every merge fix ever sent for the bead, never reset; `MERGE_FIX_TOTAL_FACTOR` times the budget ends an endless loop. */
export const META_MERGE_FIX_TOTAL = 'merge_fix_total';

export const MERGE_FIX_TOTAL_FACTOR = 3;

/**
 * metadata key holding the human's approval of the bead's [review] criteria, recorded by Merge (bw-puwb.1): a JSON
 * string `{"criteria":[N...],"by":"...","at":"<iso>"}`. The merge queue and the merge gate refuse a bead whose
 * [review] criteria are not all listed. Absent on a bead with no [review] criteria.
 */
export const META_REVIEW_APPROVAL = 'review_approval';

/**
 * metadata key holding a "Merge anyway" under `beadweaver.review.unwatchedRecording` = ask (bw-czcn.7): a JSON string
 * `{"criteria":[N...],"by":"...","at":"<iso>"}` naming the recorded criteria the user had not watched.
 */
export const META_MERGE_UNWATCHED = 'merge_unwatched';

/** The criterion numbers a `review_approval` value approves; [] for absent or unreadable text (nothing is approved). */
export function approvedReviewCriteria(raw: unknown): number[] {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const list = (v as { criteria?: unknown } | null)?.criteria;
  return Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n)) : [];
}

/**
 * The criterion numbers a `review_approval` value lets Merge go past (bw-rabb): the ones the user marked Looks right
 * (`criteria`), the ones Merged anyway (`anyway`) and the ones deferred to a follow-up bead (`deferred`'s keys).
 */
export function coveredReviewCriteria(raw: unknown): number[] {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const { anyway, deferred } = (v ?? {}) as { anyway?: unknown; deferred?: unknown };
  const more = [...(Array.isArray(anyway) ? anyway : []), ...(deferred && typeof deferred === 'object' ? Object.keys(deferred).map(Number) : [])];
  return [...new Set([...approvedReviewCriteria(v), ...more.filter((n): n is number => Number.isInteger(n))])];
}

/** The [review] criteria (by number) that `review_approval` does not cover. */
export function unapprovedReviewCriteria(required: readonly number[], raw: unknown): number[] {
  const covered = new Set(coveredReviewCriteria(raw));
  return required.filter((n) => !covered.has(n));
}

/**
 * metadata key holding the human's override of failed checks, recorded by Merge on a bead waiting with
 * `checks-failed` (bw-eptd.4): a JSON string `{"checks":[name...],"reason":"...","by":"...","at":"<iso>"}`. The merge
 * queue's re-check skips exactly the named checks (the merge and every other check still run), and only while the
 * override is the current handoff's: one recorded before `handoff_at` is stale and skips nothing.
 */
export const META_VERIFY_OVERRIDE = 'verify_override';

/** The checks Merge may override: never `handoff` (nothing finished to merge) or `merge` (a conflict is its own reason). */
export const OVERRIDABLE_CHECKS = ['acceptance', 'rerun', 'test-integrity', 'outside-changes'] as const;

export interface VerifyOverride {
  checks: string[];
  reason: string;
  by: string;
  at: string;
}

/** A `verify_override` value (raw string or already-decoded); undefined for absent or unreadable text. */
export function verifyOverrideOf(raw: unknown): VerifyOverride | undefined {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const o = v as Partial<VerifyOverride> | null;
  if (!o || !Array.isArray(o.checks) || typeof o.reason !== 'string' || typeof o.at !== 'string') {
    return undefined;
  }
  return { checks: o.checks.filter((c): c is string => typeof c === 'string'), reason: o.reason, by: typeof o.by === 'string' ? o.by : '', at: o.at };
}

/**
 * The check names `issue`'s override lets the merge queue skip now: its own `verify_override`, unless a handoff was
 * written after it (`handoff_at` later than its `at`), which makes it the previous attempt's. Only overridable names.
 */
export function overriddenChecks(issue: { metadata?: Record<string, unknown> }): string[] {
  const o = verifyOverrideOf(issue.metadata?.[META_VERIFY_OVERRIDE]);
  if (!o) {
    return [];
  }
  const handoffAt = Date.parse(String(issue.metadata?.[META_HANDOFF_AT] ?? ''));
  if (!Number.isNaN(handoffAt) && handoffAt > Date.parse(o.at)) {
    return [];
  }
  return o.checks.filter((c) => (OVERRIDABLE_CHECKS as readonly string[]).includes(c));
}

/**
 * metadata key holding the human's rejection of a bead at the decision screen (Reject with reason,
 * bw-jmqz.5): a JSON string `{"criteria":[N...],"reason":"...","by":"...","at":"<iso>"}`, `criteria`
 * being the bead's own [review] criteria numbers at the time of rejection. Recorded before the
 * session is resumed with the reason, so a rejection is recorded, not only sent back; never read by
 * the merge gate, which only ever sees a rejected bead back in its session, not `dispatch-needs-merge`.
 */
export const META_REVIEW_REJECTION = 'review_rejection';

/**
 * metadata keys holding the human's experience rating of a merge (bw-gmcr): `dx_rating` a 1-5
 * integer (as a string), `dx_note` free text, both written by `DispatchActions.merge` only when
 * the decision screen's Merge button carried a rating; skipping it writes neither. Optional on
 * every merge -- absent on a bead merged before this existed, or whenever the human skipped it.
 */
export const META_DX_RATING = 'dx_rating';
export const META_DX_NOTE = 'dx_note';

/** metadata key holding the sling record: when a launch happened, and its rank and score breakdown. */
export const META_SLING = 'dispatch_sling';

/**
 * metadata key holding why a `dispatch-queued` bead (bw-hjrn.3) is still waiting: `sessions` (the
 * session cap, `beadweaver.lite.maxSessions`), `blocked` (slung while its blockers are open, bw-fuzw)
 * or `pool:<name>` (a full resource pool, bw-hjrn.4); later `window:<resetISO>` and `week:<resetISO>`
 * (budget, bw-hjrn.1/.2). Stale once the bead leaves `dispatch-queued`; readers key off the label, not
 * the metadata's absence.
 */
export const META_DISPATCH_WAIT_REASON = 'dispatch_wait_reason';

/** Waiting for a session slot (the cap). */
export const WAIT_REASON_SESSIONS = 'sessions';
/** Waiting for headroom (bw-szyr.2): admission said the cockpit is busy or a verify/rerun is running. Derived, never stored. */
export const WAIT_REASON_HEADROOM = 'headroom';
/** Slung while blocking deps were open (bw-fuzw): the wait queue starts it once they close. */
export const WAIT_REASON_BLOCKED = 'blocked';
/** Prefix of the `dispatch_wait_reason` value for a full resource pool (bw-hjrn.4): `pool:<name>`. */
export const WAIT_REASON_POOL_PREFIX = 'pool:';
/**
 * LEGACY separator (bw-sstr.2): older stores hold `pool:<name> held by <id> (<state>)`. Read, never written (bw-ayyu):
 * the holder and its state are derived from the snapshot where the wait is drawn.
 */
const HELD_BY = ' held by ';
/** The `dispatch_wait_reason` value for a bead waiting on pool `name` having no free unit: only the bead's own fact, `pool:<name>`. */
export function waitReasonPool(name: string): string {
  return `${WAIT_REASON_POOL_PREFIX}${name}`;
}
/** Prefix of the `dispatch_wait_reason` value for a queued bead skipped over because it shares a hot file with running work (bw-yjdk.8). */
export const WAIT_REASON_OVERLAP_PREFIX = 'overlap:';
/** `overlap:<file> with <id>`: the hot `file` the queued bead shares with the dispatched, unmerged bead `id`. */
export function waitReasonOverlap(file: string, id: string): string {
  return `${WAIT_REASON_OVERLAP_PREFIX}${file} with ${id}`;
}
/** A queued bead skipped this many times goes next regardless of overlap (bw-yjdk.8). */
export const OVERLAP_MAX_SKIPS = 3;
/** `window:<resetISO>` / `week:<resetISO>` (bw-yjdk.4): a queued bead held by the capacity gate until that period resets. */
export function waitReasonBudget(period: 'window' | 'week', resetISO: string): string {
  return `${period}:${resetISO}`;
}
/** The period and reset time from a `window:`/`week:` wait reason; undefined for any other. */
export function budgetFromWaitReason(reason: string | undefined): { period: 'window' | 'week'; resetISO: string } | undefined {
  const m = /^(window|week):(.+)$/.exec(reason ?? '');
  return m ? { period: m[1] as 'window' | 'week', resetISO: m[2] } : undefined;
}
/** The pool name from a `dispatch_wait_reason` value, if it names a pool; undefined otherwise. */
export function poolFromWaitReason(reason: string | undefined): string | undefined {
  return reason?.startsWith(WAIT_REASON_POOL_PREFIX) ? reason.slice(WAIT_REASON_POOL_PREFIX.length).split(HELD_BY)[0] : undefined;
}
/** LEGACY: the `<id> (<state>)` a pre-bw-ayyu `pool:<name> held by ...` value carries; undefined for the current format. Read-only fallback. */
export function poolHolderFromWaitReason(reason: string | undefined): string | undefined {
  return poolFromWaitReason(reason) === undefined ? undefined : reason!.split(HELD_BY)[1];
}

/** Prefix of a pool name `/plan-epic` assigns to an intra-epic overlap group (`pool:plan-<epic>-<n>`, bw-sstr.1). */
export const PLAN_POOL_PREFIX = 'plan-';
/** A `/plan-epic` overlap-group pool: undeclared, it defaults to size 1 (bw-sstr.1); its slot is held until the bead lands (bw-sstr.2). */
export function isPlanPool(name: string): boolean {
  return name.startsWith(PLAN_POOL_PREFIX);
}

/** The pool name from a `pool:<name>` label, e.g. `pool:local-model` -> `local-model`; undefined for any other label. */
export function poolLabelName(label: string): string | undefined {
  return label.startsWith(WAIT_REASON_POOL_PREFIX) ? label.slice(WAIT_REASON_POOL_PREFIX.length) : undefined;
}

/**
 * metadata key holding the bead's session spend (JSON `DispatchUsage`; dispatch/capacity.ts): total_cost_usd,
 * input/output/cache tokens, and a per-model breakdown. Written best-effort at session end from the session's
 * own transcript's last `cost-state` line (bw-hjrn.1); absent when the transcript has none yet.
 */
export const META_DISPATCH_USAGE = 'dispatch_usage';

/**
 * metadata key holding how the bead's session is billed (bw-stxq.1; dispatch/billingMode.ts): `plan`, `plan+extra` or
 * `api`. Stamped by the launcher, in the claim write, from the environment the session is launched into plus the
 * latest capacity reading; absent when neither says (no API route in the environment and no reading yet).
 */
export const META_BILLING_MODE = 'billing_mode';

/**
 * metadata key holding a plan or plan+extra bead's share of the capacity it used (bw-erbt): JSON
 * `{"week": {"share": 4.2, "basis": 5}, "window": {...}}`, meter points (0-100 scale) and the number of beads the rate
 * was learned from; a period with no rate yet is absent. Written at session end beside `dispatch_usage`, from the
 * rate then (learned or kept, dispatch/keptRate.ts), and never rewritten by a later rate. Absent on a bead finished
 * before bw-erbt, which the Bill computes from the current rate instead.
 */
export const META_PLAN_SHARE = 'dispatch_plan_share';

/** The `main` sha a bead was `dispatch-parked` against (bw-eptd.9): main's own tests were already failing the
 * same way, so parking is this sha's doing, not the bead's. Set when `LABEL_PARKED` is added; stale once the
 * bead leaves it (readers key off the label, not this metadata's absence). */
export const META_PARKED_ON = 'parked_on';

/**
 * A bead Beadweaver wrote itself (an auto-revert: `reverts_commit` set, bw-sreq) with no `dispatch_session`, by design
 * (bw-dagv). A session has nothing to resume on it, so the cockpit offers no resume and the failure names Merge and /bead.
 */
export function isSessionless(meta: Record<string, unknown> | undefined): boolean {
  return String(meta?.[META_REVERTS_COMMIT] ?? '').trim() !== '' && String(meta?.[META_DISPATCH_SESSION] ?? '').trim() === '';
}

/**
 * The refusal for a bead with no usable `dispatch_session`. A bead with a sling record but no session was slung before
 * session tracking (bw-rdcs.2); say so and name the next step, instead of a bare "records no resumable session" (bw-buck).
 * A bead with no sling record and no session at all was never started by Beadweaver or a `/bead` claim (bw-eptd.6:
 * a claim now stamps `dispatch_session` too): tell the human to start one with `/bead`.
 */
export function noSessionMessage(id: string, meta: Record<string, unknown> | undefined): string {
  const session = String(meta?.[META_DISPATCH_SESSION] ?? '').trim();
  if (isSessionless(meta)) {
    return `${id} was written by Beadweaver and has no session to send the failure to: press Merge to retry the merge check, or run /bead ${id} to start a session on it, then Submit.`;
  }
  if (meta?.[META_SLING] === undefined && session === '') {
    return `${id} has no dispatch_session to resume: run /bead ${id} to start a session on it, then Submit.`;
  }
  if (meta?.[META_SLING] !== undefined && session === '') {
    return `${id} was started before session tracking, so no session was recorded to resume. Relaunch it to start a fresh session in its worktree.`;
  }
  return `${id} records no resumable session (${META_DISPATCH_SESSION})`;
}

/** What the dispatcher knew when it launched a bead. `rank` is 1-based; `score` maps component name to value. */
export interface SlingRecord {
  at: string;
  rank?: number;
  score?: Record<string, number>;
}

const SLING_NAME = /^[A-Za-z0-9_]+$/;
const SLING_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * Encode for `bd update --set-metadata`, whose adapter limits values to `[A-Za-z0-9._:/@+-]`
 * (no JSON braces, quotes or commas): `<iso-time>[/r<rank>][/<name>:<number>...]`, `/`-separated.
 * Numbers use JS `String(n)`, which round-trips through `Number()`. Throws on anything that would not.
 */
export function encodeSling(rec: SlingRecord): string {
  if (!SLING_AT.test(rec.at)) {
    throw new Error(`sling time is not a UTC ISO timestamp: ${rec.at}`);
  }
  const parts = [rec.at];
  if (rec.rank !== undefined) {
    if (!Number.isInteger(rec.rank) || rec.rank < 1) {
      throw new Error(`sling rank must be a positive integer: ${rec.rank}`);
    }
    parts.push(`r${rec.rank}`);
  }
  for (const [name, value] of Object.entries(rec.score ?? {})) {
    if (!SLING_NAME.test(name) || !Number.isFinite(value)) {
      throw new Error(`sling score component not encodable: ${name}=${value}`);
    }
    parts.push(`${name}:${value}`);
  }
  return parts.join('/');
}

/** Inverse of `encodeSling`; undefined for absent or foreign text. */
export function decodeSling(text: string | undefined): SlingRecord | undefined {
  if (!text) {
    return undefined;
  }
  const [at, ...rest] = text.split('/');
  if (!SLING_AT.test(at)) {
    return undefined;
  }
  const rec: SlingRecord = { at };
  for (const part of rest) {
    const rank = /^r(\d+)$/.exec(part);
    const comp = /^([A-Za-z0-9_]+):(.+)$/.exec(part);
    if (rank && rec.rank === undefined) {
      rec.rank = Number(rank[1]);
    } else if (comp && Number.isFinite(Number(comp[2]))) {
      (rec.score ??= {})[comp[1]] = Number(comp[2]);
    } else {
      return undefined;
    }
  }
  return rec;
}
