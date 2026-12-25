/**
 * The merge queue (docs/design/conventions.md#merge-mode, bw-rdcs.6): the only thing that lands
 * work on `main`. Beads the human merged (`dispatch-merging`) are processed one at a time: the
 * refinery check reruns against current main, the branch is squash-merged with the handoff summary
 * as the message and pushed, `merged_commit` is recorded, the bead closed, and its branch and
 * worktree removed. Any failure leaves `main` untouched. A merge conflict or a test failing after
 * the merge goes back to the bead's own session first (bw-eptd.8, `fixInSession`); anything else,
 * or a spent budget, leaves the bead `dispatch-waiting`. Git, bd and the checkout are injected.
 */

import { Issue, IssueBackend } from '../backend/types';
import {
  isHeld,
  LABEL_CLEANUP_PENDING,
  FAILURE_MERGE_REFUSED,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_REVIEW,
  LABEL_WAITING,
  META_BRANCH_COMMIT_COUNT,
  META_FAILURE_REASON,
  META_FIRST_COMMIT_AT,
  META_CLEANUP_TERMINAL,
  META_MERGED_COMMIT,
  META_PARKED_ON,
  META_PR_BRANCH,
  META_PR_URL,
  META_PUSH_PENDING,
  META_REVIEW_APPROVAL,
  META_VERIFY,
  overriddenChecks,
  unapprovedReviewCriteria,
  WaitingReason,
} from './conventions';
import { boundReason, type EventSink } from './events';
import { cancelMergedBranchRuns, type CiHost } from './githubCi';
import { markCleanupPending, markWaiting, transition } from './lifecycle';
import { prBody, prTitle, type PrHost } from './prLanding';
import { neverRerunFallback } from './intervalChecks';
import { MainBaselineGate, parkable } from './mainBaseline';
import { describeIntegrationFailure, type IntegrationFailure, type MergeFixOutcome } from './retry';
import type { CatchUp, LandedPass } from './landedRef';
import type { QueueRerun } from '../settings/projectSettings';
import { decideReuse, type ValidationReuse } from './validationReuse';
import { humanAfterDecisionOf } from '../gates/mergeDecision';
import type { AdmissionPort } from './admission';
import type { RemovalJudge } from './removalJudge';
import { addOutside, afterMergeCriteriaOf, checkBead, CheckResult, checkOutside, CommandPaths, OUTSIDE_CHECK, reviewCriteriaOf, verifiedTreeOf, VerifyResult, VerifyWorkspace, waitingReasonOfFailedChecks } from './verify';
import type { OutsideChanges } from './outsideChanges';
import type { RunTag } from './verifyWorkspace';

/** What a bead landed under `queueRerun: never` is recorded as (bw-unfy.2): no command ran on it, the interval checks cover it. */
export const LANDED_UNTESTED = 'landed untested; covered by interval checks';

/**
 * `result` with the checks overridden at Merge (bw-eptd.4) counted as passed: a failed one is kept, marked ok with a
 * warning and its detail prefixed; an overridden `rerun` that `skipRerun` kept from running is recorded as skipped. The
 * pass/fail, label, waiting reason and reason are then re-derived from what is left, exactly as `checkBead` derives them.
 * A failed handoff is never overridden (there is nothing finished to merge), so it is returned as it is.
 */
export function withOverride(result: VerifyResult, overridden: readonly string[]): VerifyResult {
  const handoff = result.checks.find((c) => c.name === 'handoff');
  if (overridden.length === 0 || !handoff?.ok) {
    return result;
  }
  const checks: CheckResult[] = result.checks.map((c) => (!c.ok && overridden.includes(c.name) ? { ...c, ok: true, warning: true, detail: `overridden at Merge: ${c.detail}` } : c));
  const merged = !checks.some((c) => c.name === 'merge' && !c.ok);
  if (overridden.includes('rerun') && merged && !checks.some((c) => c.name === 'rerun')) {
    checks.push({ name: 'rerun', ok: true, warning: true, detail: 'skipped: overridden at Merge' });
  }
  const failed = checks.filter((c) => !c.ok);
  const kept = { checks, ...(result.logPath ? { logPath: result.logPath } : {}) };
  return failed.length === 0
    ? { ...kept, passed: true, label: LABEL_NEEDS_MERGE }
    : { ...kept, passed: false, label: LABEL_WAITING, waitingReason: waitingReasonOfFailedChecks(failed), reason: failed.map((c) => `${c.name}: ${c.detail}`).join(' | ') };
}

/** `list` is optional: only the push-pending settling (bw-mjzh.2) reads it, and a queue without it simply never settles. */
export type QueueBackend = Pick<IssueBackend, 'show' | 'addLabel' | 'removeLabel' | 'relabel' | 'setMetadata' | 'close'> & Partial<Pick<IssueBackend, 'list' | 'unsetMetadata' | 'update'>>;

/**
 * `commit` is the squash itself. `kitCommit` (bw-jbnb.4) is the reinstall commit on top of it, present exactly when
 * the squash touched `kit/`: main's tip is then `kitCommit`. `kitInstall: true` on a failure means the squash went
 * through but reinstalling the kit (or its `--check`) failed, so nothing was pushed; `reason` carries its output.
 */
export type LandResult =
  | {
      ok: true;
      commit: string;
      kitCommit?: string;
      warning?: string;
      /** The land stands on the integration ref but origin could not be reached (bw-mjzh.2): the bead closes with `push_pending`. */
      pushPending?: true;
      /** The ref reached origin in this land, so every earlier `push_pending` land is on origin too. */
      pushed?: true;
    }
  /** `checks` (bw-vbsy.11): the land was refused by GitHub's checks (`requireChecks`), so `main` and the integration ref are as they were. */
  | { ok: false; reason: string; kitInstall?: true; checks?: ChecksOutcomeKind };

/** Why a land that waited for GitHub's checks did not reach `main`. */
export type ChecksOutcomeKind = 'failed' | 'timeout' | 'unreadable';

/** What a land reports while it runs (bw-vbsy.11): the wait for GitHub's checks starts and ends, so the bead's timeline shows it. */
export interface LandHooks {
  checks?(edge: { edge: 'started' | 'ended'; outcome?: 'passed' | 'failed'; detail?: string }): void | Promise<void>;
}

/**
 * `mergeRefInto`'s outcome (bw-hvjk). `ok: false` with a non-empty `conflicts` means the merge is left paused
 * there, git's own conflict markers in place, for the bead's own session to finish (bw-eptd.8) -- it is deliberately
 * not aborted. `ok: false` with no conflicts is some other failure (a dirty worktree, an unreadable ref, or the merge
 * itself erroring for a reason that leaves no conflict markers); nothing is left in progress.
 */
export type MergeRefResult = { ok: true } | { ok: false; reason: string; conflicts: string[] };

export interface QueueGit {
  /**
   * Squash `branch` onto main with `message` and push main; on `ok: false` main is untouched everywhere.
   * It never moves the user's local main (bw-mjzh, docs/design/main-authority.md 4.6): that is the Update main
   * verb's, and the extension raises a notice after a land when local main is behind (bw-yqxu). A push that
   * reaches origin is already a land: a later local-only failure is `ok: true` with a `warning` describing it,
   * never `ok: false` — the bead is not reverted. The same holds for failing to delete its own temporary
   * checkout afterward (bw-vwgq.6): a warning, never a throw.
   *
   * The installed kit never falls behind `kit/` (bw-jbnb.4): when the squash changes a path under `kit/` and the
   * squashed tree has `scripts/kit/install.js`, that script installs the kit into the squash checkout, whatever it
   * changed is committed on top of the squash (a second commit, so `.claude/kit/VERSION` -- the last commit that
   * touched `kit/` -- names the squash and stays true), `install.js --check` must then pass, and only then is
   * anything pushed. Either failing is `ok: false` with `kitInstall: true`, main untouched. Any other squash runs no
   * install.
   *
   * With the project's `requireChecks` on (bw-vbsy.11) the squash is first pushed to a staging branch and `main` is
   * advanced only once GitHub's checks on that commit pass; a failed, timed-out or unreadable check is `ok: false` with
   * `checks` set, the ref taken back to its base and the staging branch deleted. `hooks` is told when the wait starts and ends.
   */
  land(branch: string, message: string, hooks?: LandHooks): Promise<LandResult>;
  /** The catch-up against origin (docs/design/main-authority.md 4.4, bw-mjzh.3): at activation, on the timer and from the Sync with origin verb. Absent on a port that has no integration ref. */
  catchUp?(): Promise<CatchUp>;
  /** `pass`: a reconcile pass's landed-ref memo (bw-ygrr), so N checks in one pass resolve the ref once. */
  isOnMain(commit: string, pass?: LandedPass): Promise<boolean>;
  /** The checkout at `dir` has uncommitted or untracked changes (removeWorktree would discard them); false when `dir` is gone. */
  worktreeDirty(dir: string): Promise<boolean>;
  /** `dir` is a worktree git still knows about (bw-ftbk): cheap, local, no git-status read. */
  worktreeExists(dir: string): Promise<boolean>;
  /** `branch` exists locally (bw-ftbk): cheap, local, no fetch. */
  branchExists(branch: string): Promise<boolean>;
  /** Every local `bead/*` branch name in one spawn (bw-zfmf): lets a pass over many closed beads answer `branchExists` from a snapshot. Absent: callers fall back to `branchExists` per bead. */
  localBeadBranches?(): Promise<ReadonlySet<string>>;
  /** `branch`'s own tip when it is reachable from `main`, else undefined (bw-ftbk): see mergeGit.ts's own doc comment. */
  branchMergedTip(branch: string, pass?: LandedPass): Promise<string | undefined>;
  removeWorktree(dir: string): Promise<void>;
  /**
   * Delete the branch on origin, then locally; absent branches are fine. Origin's copy is deleted only when
   * `originBranch` calls it `contained`, or, with no local branch left, when its tip is on main (bw-rkyk); otherwise
   * this throws and deletes neither.
   */
  removeBranch(branch: string, opts?: { anyway?: boolean }): Promise<void>;
  // `anyway` (bw-mjzh.5, Delete origin branch anyway): skips the containment check; the delete is still leased on the tip just read.
  /**
   * origin's copy of the bead branch against the local branch (bw-rkyk): `contained` when origin's tip is the local
   * tip, an ancestor of it, or a tip the local branch once had (its reflog), so origin holds nothing this branch never
   * had; `diverged` otherwise (someone else pushed to it); `absent` with no origin or no such branch there.
   */
  originBranch(branch: string): Promise<OriginBranchState>;
  /** Remove this bead's verify-run logs (`verifyLogDir`, bw-fgum); a bead with none is fine. */
  removeVerifyLogs(id: string): Promise<void>;
  /**
   * Land recovery (bw-hvjk, AC2; bw-eptd.8; append-only since bw-mjzh.6): merge the integration ref into `branch`'s own
   * worktree (`dir`, must be clean), in place -- `merge --no-ff`, a new commit on the branch, no commit rewritten. Called
   * when `land` failed because the squash itself conflicted, and before a conflict or a post-merge test failure goes back
   * to the bead's session, so the session works on the branch that already holds the ref. A conflict is left paused.
   */
  mergeRefInto(branch: string, dir: string): Promise<MergeRefResult>;
  /** The merge target's tip now (the integration ref; the local branch when landing locally), one local read; undefined when unreadable (bw-xgua). */
  targetTip?(): Promise<string | undefined>;
  /** Whether `dir` is still paused mid-merge (unresolved conflicts left by `mergeRefInto`). */
  mergeInProgress(dir: string): Promise<boolean>;
  /** Abort a merge paused in `dir`, restoring its branch to the tip it had before `mergeRefInto`; a no-op if none is in progress. */
  abortMerge(dir: string): Promise<void>;
  /**
   * Commits on main whose message's first line equals `subject` exactly, newest first; `[]` when none match
   * (bw-buqh). Used to recover a bead whose squash landed and pushed but whose `merged_commit` metadata write
   * never happened (a crash between `land()` returning and that write): a retried `land()` of the same branch
   * then correctly reports "adds nothing to main" (the content is already there), and this is how `one()`
   * finds which commit that was.
   */
  findCommitsByMessage(subject: string): Promise<string[]>;
  /**
   * The bead's own branch's commits not yet on `main` (bw-bnak): its earliest one's author time (ISO UTC) and
   * how many there are. Squash merges leave no trace of this on `main` once the branch is deleted, so it is read
   * while the branch still exists -- called from `finish()`, just before `cleanup()` removes it. Never throws;
   * `undefined` on any failure (unknown branch, nothing ahead of `main`, a git error), so a failure here never
   * blocks the merge.
   */
  branchStats(branch: string, landedCommit?: string): Promise<{ firstCommitAt: string; commitCount: number } | undefined>;
  /**
   * The project's `landStrategy` (design 4.9, bw-mjzh.7); absent on a port that only squashes. The one question the queue
   * may ask about it -- to skip step 0's origin check under `merge` -- and never answered from a `merged_commit`'s shape.
   */
  landStrategy?(): 'squash' | 'merge';
  /**
   * Origin's just-fetched main sha when the repo has an origin, else local main's own (bw-eptd.9): the same
   * fresh-main base every other read in this file uses. Keys a park decision's baseline lookup and the
   * `parked_on` metadata a parked bead carries.
   */
  mainSha(): Promise<string>;
  /** The URL of the `origin` remote, or undefined when there is none (bw-dfsv.6: what a Stealth land checks is GitHub). */
  originUrl?(): Promise<string | undefined>;
  /**
   * A branch name for a pull request of `title` that origin does not already have (bw-dfsv.6): a slug of the title,
   * with a number appended when taken. Never contains a bead id.
   */
  pickPrBranch?(title: string): Promise<string>;
  /**
   * Stealth's land (bw-dfsv.6): squash `branch` onto freshly fetched origin main with `message` and push the result as
   * `prBranch` -- and only that; main is never pushed or moved, locally or on origin. When origin already has `prBranch`
   * (an interrupted earlier land) it is kept as it is: `reused: true`, nothing squashed. On `ok: false` nothing was pushed.
   */
  pushPrBranch?(branch: string, prBranch: string, message: string): Promise<{ ok: true; reused: boolean } | { ok: false; reason: string }>;
  /**
   * Why a local land (bw-perw) cannot run now, or undefined when it can: the local target branch is missing, checked out
   * in a worktree other than the main checkout, or the main checkout holding it has uncommitted changes. Read-only.
   */
  localLandProblem?(): Promise<string | undefined>;
  /**
   * Stealth's local land (bw-perw): squash `branch` onto the local target branch with `message` and push nothing, fetch
   * nothing. In the main checkout when it holds the target (clean), else in a temporary worktree with a compare-and-swap of
   * the branch ref. `ok: false` leaves the branch and the checkout exactly as they were; `conflict` marks a squash that conflicted.
   */
  /** The local target branch's tip now (bw-unfa): what a local land squashes onto, compared with verify's base before the squash. */
  localTargetTip?(): Promise<string | undefined>;
  landLocal?(branch: string, message: string): Promise<{ ok: true; commit: string } | { ok: false; reason: string; conflict?: true }>;
}

/** Stealth (bw-dfsv.6): the queue lands by pull request instead of pushing main. */
export interface PullRequestLanding {
  /** Read fresh at each pass: whether this repo is Stealth. */
  stealth(): boolean;
  /** Read fresh at each pass (bw-perw): whether a Stealth repo lands locally (squash onto the local target, push nothing) rather than by pull request. */
  local?(): boolean | Promise<boolean>;
  host: PrHost;
  /** The branch PRs target (`main`). */
  base: string | Promise<string>;
}

export interface MergeQueueDeps {
  backend: QueueBackend;
  git: QueueGit;
  /** Present: a Stealth repo's beads land by pull request (bw-dfsv.6), one each, never as a batch. Absent: every land pushes main. */
  pullRequests?: PullRequestLanding;
  /** The recorded target branch (bw-rjqy), read fresh each time it is named; undefined when beads land on the default branch. Only changes the words of messages and the close reason. */
  landsOn?: () => string | undefined;
  /**
   * The checkout the refinery check runs in; undefined when the bead records no worktree. `tag` is what the
   * test runs it starts record about who started them (bw-eawb: `source: 'queue'` and this bead's id;
   * `verifyWorkspace.ts` `runLogEnv`).
   */
  workspaceFor(issue: Issue, tag?: RunTag): VerifyWorkspace | undefined;
  commands: readonly string[];
  /**
   * What was written outside the bead's worktree since its baseline (bw-dhns.1). The queue compares again at Merge, so a
   * write after Verify is listed (bw-dhns.2); it records and never refuses. Absent: Verify's list stands.
   */
  outsideChanges?(issue: Issue): Promise<OutsideChanges | undefined>;
  /** Per-command path filters (bw-zgdn, `verify.ts` `CommandPaths`): the queue's rerun skips a command whose paths the bead did not touch. */
  commandPaths?: CommandPaths;
  /** The independent check for a removed test no tests_touched entry matches (bw-xrxu); the queue's own checks use it too (bw-ksjc). */
  judgeRemoval?(): RemovalJudge | undefined;
  /** Called with a line for each bead that merged, went stuck, or could not be cleaned up. */
  report?(message: string): void;
  /** The cockpit event log (bw-vayz.3): a `state` event when a bead is merged or stuck, and `conflict` when a merge conflict is found (bw-vzhd.12). */
  events?: EventSink;
  /**
   * How many times a land rejected because `main` moved is retried (bw-hvjk, AC1); default 3
   * (`preferences.ts` `DEFAULT_MERGE_LAND_RETRIES`). Read fresh at each land attempt.
   */
  landRetries?(): number;
  /**
   * Send a merge conflict (the merge of the ref left paused in the bead's worktree) or a post-merge test failure into the
   * bead's own session (bw-eptd.8, retry.ts `sendMergeFix`): on `sent` the bead is `dispatch-running` again and its
   * next handoff goes through verify to Ready to merge, never straight to land. A refusal (a spent
   * `beadweaver.lite.mergeFixRetries`, no session) leaves it `dispatch-merging` for the queue to make it wait on
   * the human. Undefined: every integration failure waits on the human at once.
   */
  fixInSession?(issue: Issue, failure: IntegrationFailure): Promise<MergeFixOutcome>;
  /**
   * bw-wdea (`conflictOrder.ts`): when the bead's conflict is one that conflicts with another unlanded bead's branch and
   * that bead is to be fixed first, the reason it waits ("waiting for bw-x, which conflicts with it, to land first");
   * undefined to send the fix now. Never called for a bead that conflicts with nothing else.
   */
  conflictHold?(issue: Issue): Promise<string | undefined>;
  /**
   * Main's own test baseline (bw-eptd.9): what is already failing on `main` itself, keyed by `git.mainSha()`.
   * Absent: a re-check whose only failing check is `rerun` always goes straight to Stuck, same as before this
   * existed -- parking is never attempted with no gate configured.
   */
  mainBaseline?: MainBaselineGate;
  /**
   * Close the bead's session, if it still has one (bw-eptd.2): sessions stay alive after their handoff and end when the
   * bead lands. Called once the bead is closed, before its worktree is removed (a live process in it would hold it open).
   * Best effort: a failure here never undoes the land. Absent: nothing to close.
   */
  closeSession?(id: string): Promise<unknown>;
  /**
   * Told each bead that merged and its squash commit, once it is closed (bw-atnb: the shadow heavy-tier runs,
   * shadowRuns.ts). Never awaited, and a throw is swallowed: whatever it starts must not block or delay a merge.
   */
  afterMerge?(id: string, commit: string): unknown;
  /**
   * GitHub CI (bw-gevp): once a bead has landed, the runs its branch still has queued or running are cancelled and each is
   * journaled as a `cancel` event (why `superseded`). Best effort: no `gh`, signed out or a refused cancel never fails the
   * merge, and a merge that does not land cancels nothing. Absent: nothing is cancelled.
   */
  ci?: CiHost;
  /**
   * Batching (bw-vvke, B3): how many ready beads one pass groups into a batch, read fresh each pass. Under 2, or with
   * no `batch`, every bead merges alone as before. A group of two or more goes to `batch` (a `MergeBatch`): the checks
   * run once for the group, and a red group bisects to the bad bead while the rest merge.
   */
  batchSize?(): number;
  batch?: BatchRunner;
  /** Whether the project requires GitHub's checks before `main` moves (bw-vbsy.11, `requireChecks`), read fresh each pass: a batch is never formed then. */
  checksRequired?(): boolean;
  /**
   * The project's `queueRerun` (bw-unfy.1), read fresh at each check: `whenChanged` skips the rerun when the merged tree
   * is the tree verify passed, `always` reruns. Absent: `whenChanged`, the setting's default.
   */
  queueRerun?(): QueueRerun;
  /**
   * The project's validations and their kept results (bw-tfwx.12): with it, `whenChanged` also skips each required validation
   * that already passed on the exact merged code, whoever asked for it, and counts a GitHub CI validation that passed on the
   * bead branch's current tip. Absent, or `queueRerun: always`: every gate command runs.
   */
  validationReuse?: ValidationReuse;
  /**
   * What `queueRerun: never` needs (bw-unfy.2, `neverRerunFallback`): the project's interval commands, whether it names
   * `onPostMergeFailure`, and whether main's last interval run was green. Any of them absent: `never` acts as `whenChanged`.
   */
  intervalCommands?(): readonly string[];
  onPostMergeFailureSet?(): boolean;
  mainIntervalGreen?(): Promise<boolean>;
  /**
   * Appends a line to the shared test-run log (`test-results/runs.jsonl`) for a rerun the queue skipped (bw-unfy.1), so
   * the log shows the gate was not run and why. Absent: only the bead's event history records it. Best effort: a throw
   * here never fails the check.
   */
  recordSkippedRun?(entry: SkippedRun): void | Promise<void>;
  /**
   * Take a merging-class test slot (bw-unfy.8), waiting for it. Present: a pass lands first every bead whose rerun
   * `whenChanged` skips (they run no tests, so never wait), then takes one slot for the rest and, once it is granted,
   * forms the batch from everything ready at that moment -- an idle machine lands one bead at once, a busy one batches
   * while it waits. The slot's `env` goes to the gate commands, so the runner under them does not queue for a second.
   * Absent: each gate command queues for its own slot, as before.
   */
  acquireSlot?(): Promise<HeldSlot>;
  /**
   * The shared admission budget (bw-szyr.2): every re-verify the queue runs waits here first, so it never begins while
   * a session start is in progress or the cockpit is lagging, and the wait queue starts nothing while it runs. Absent: no gate.
   */
  admission?: Pick<AdmissionPort, 'acquire'>;
}

/** What `recordSkippedRun` is told (bw-unfy.1): the bead whose rerun was skipped, the commands it would have run, and why. */
export interface SkippedRun {
  bead: string;
  commands: readonly string[];
  reason: string;
}

/** What the queue needs of `MergeBatch`: process one group of `dispatch-merging` beads to an outcome each. `env`: the test slot the queue holds (bw-unfy.8). */
export interface BatchRunner {
  process(issues: readonly Issue[], env?: Readonly<Record<string, string>>): Promise<QueueOutcome[]>;
}

/** A machine-wide test slot the queue holds (bw-unfy.8): `env` is passed to every gate command so none queues for a second one. */
export interface HeldSlot {
  env: Readonly<Record<string, string>>;
  release(): void;
}

/** What `mergeRefInWorktree` and `sendToSession` need: the merge queue passes its own deps, verify's session end its own (bw-xncg.4). */
export type IntegrationDeps = Pick<MergeQueueDeps, 'events' | 'fixInSession'> & { git: Pick<QueueGit, 'mergeRefInto' | 'abortMerge'> };

/**
 * Merge the integration ref into `branch` in its own worktree (`dir`), with a `merge` step started/ended pair and, when it conflicts,
 * a `conflict` event naming the files (bw-vzhd.12). A conflict is left paused there for the bead's session (bw-eptd.8).
 */
export async function mergeRefInWorktree(deps: IntegrationDeps, id: string, branch: string, dir: string): Promise<MergeRefResult> {
  await deps.events?.record(id, { kind: 'step', step: 'merge', edge: 'started' });
  const merge = await deps.git.mergeRefInto(branch, dir);
  await deps.events?.record(id, { kind: 'step', step: 'merge', edge: 'ended', outcome: merge.ok ? 'passed' : 'failed', ...(merge.ok ? {} : { detail: boundReason(merge.reason) }) });
  if (!merge.ok && merge.conflicts.length > 0) {
    await deps.events?.record(id, { kind: 'conflict', files: [...merge.conflicts] });
  }
  return merge;
}

/**
 * An integration failure goes to the bead's own session (bw-eptd.8): `sent: true` when `fixInSession` took it (the bead
 * is `dispatch-running` again). Otherwise a paused merge is aborted, so the worktree is left clean, and `reason` names
 * the files or tests and why it was not sent -- what the caller writes as `failure_reason` when the bead waits on the human.
 */
export async function sendToSession(deps: IntegrationDeps, issue: Issue, failure: IntegrationFailure, dir: string): Promise<{ sent: boolean; reason: string }> {
  const id = issue.id;
  const what = describeIntegrationFailure(failure);
  let refused = '';
  if (deps.fixInSession) {
    await deps.events?.record(id, { kind: 'step', step: 'send-to-session', edge: 'started' });
    const sent = await deps.fixInSession(issue, failure).catch((e: unknown): MergeFixOutcome => ({ sent: false, reason: 'start-failed', message: e instanceof Error ? e.message : String(e) }));
    await deps.events?.record(id, { kind: 'step', step: 'send-to-session', edge: 'ended', outcome: sent.sent ? 'passed' : 'failed', ...(sent.sent ? {} : { detail: boundReason(sent.message) }) });
    if (sent.sent) {
      return { sent: true, reason: what };
    }
    refused = `; not sent to its session: ${sent.message}`;
  }
  if (failure.kind === 'conflict') {
    await deps.git.abortMerge(dir);
  }
  return { sent: false, reason: `${what}${refused}` };
}

export type QueueOutcome =
  /** `target`: the recorded target branch it landed on (bw-rjqy), present only when the repo records one; absent means the default branch. */
  | { kind: 'merged'; id: string; commit: string; warning?: string; target?: string }
  | { kind: 'cleanup-pending'; id: string; commit: string; message: string }
  /** Stealth (bw-dfsv.6): the work was pushed as a neutrally named branch and a pull request opened; main was not touched. */
  | { kind: 'pr-opened'; id: string; url: string; branch: string; target?: string }
  | { kind: 'stuck'; id: string; reason: string }
  /** The land failed reaching origin (a fetch, or a push that never got an answer), not on the bead: it is back at Ready to merge, `reason` the git error (bw-hyuf). */
  | { kind: 'returned'; id: string; reason: string; /** True only when origin could not be reached (bw-wuxe); the headline says so. */ unreachable?: boolean }
  | { kind: 'parked'; id: string; mainSha: string }
  /** A conflict or post-merge test failure went back to the bead's own session (bw-eptd.8); `reason` names the files or tests. */
  | { kind: 'sent-back'; id: string; reason: string }
  | { kind: 'error'; id: string; message: string };

/** `QueueGit.originBranch`'s answer (bw-rkyk). `localTip` is '' when no local branch is left. */
export type OriginBranchState =
  | { kind: 'absent' }
  | { kind: 'contained'; originTip: string }
  | { kind: 'diverged'; originTip: string; localTip: string };

/** Why a bead whose origin branch diverged is not merged (bw-rkyk): both tips, and what the human does next. */
export function divergedReason(id: string, branch: string, state: { originTip: string; localTip: string }): string {
  return (
    `origin's ${branch} is at ${state.originTip.slice(0, 12)}, a commit the local branch (${state.localTip.slice(0, 12)}) never held: ` +
    `someone else pushed to it. Nothing was merged or deleted for ${id}; compare with git log ${state.localTip}..${state.originTip}, ` +
    `bring what belongs into the local branch, then Merge again.`
  );
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The bead's verify record as written; `{}` when there is none or it cannot be read. */
function verifyRecordOf(issue: Issue): Partial<VerifyResult> {
  const raw = issue.metadata?.[META_VERIFY];
  try {
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' && Array.isArray((parsed as VerifyResult).checks) ? (parsed as VerifyResult) : {};
  } catch {
    return {};
  }
}
const isHumanAfter = (issue: Issue): boolean => humanAfterDecisionOf(issue) !== undefined;

/** Shown as the Ready to merge reason when the re-check could not get a test slot (bw-cbqz.3). */
const SLOT_CONTENTION_REASON = 'test slots busy: the re-check waited for a machine-wide test slot and never got one, so nothing was tested. Nothing is wrong with the bead; Merge again once other test runs finish.';

/** The only failed check is a rerun that never got a test slot (bw-cbqz.3): not a test failure, so no merge fix is spent and nothing goes to the session. */
function isSlotContention(failed: readonly CheckResult[]): boolean {
  return failed.length === 1 && failed[0].name === 'rerun' && failed[0].slotContention === true;
}

/** The only failed check is a rerun the verify timeout killed (bw-yjdk.3): the machine's failure, not a test's. */
function isTimedOutRerun(failed: readonly CheckResult[]): boolean {
  return failed.length === 1 && failed[0].name === 'rerun' && failed[0].timedOut === true;
}

/** The Stuck reason for a rerun that timed out twice: says "infra" so it is not mistaken for the bead's own fault. */
function infraReason(failed: CheckResult): string {
  return `infra: the check was killed by the timeout on both attempts, so nothing was tested. Nothing is known to be wrong with the bead; Retry once the machine is quieter. ${failed.detail}`;
}

/** Matches `QueueGit.land`'s own `push of <mainRef> failed: ...` reason (mergeGit.ts, and the fake's equivalent): a land whose squash reached a fresh fetch cleanly but whose push was then rejected -- main moved again between this land's own fetch and its push (bw-hvjk, AC1). */
const PUSH_RACE_FAILURE = /^push of .+ failed:/;
/** Git's own wording when the remote could not be reached or stopped answering (bw-hyuf): the network, not the bead or a remote's decision. */
export const TRANSPORT_ERROR = /could not resolve host|unable to access|could not read from remote|couldn't connect|failed to connect|connection (?:timed out|refused|reset|closed)|network is unreachable|temporary failure in name resolution|early eof|remote end hung up|operation timed out|rpc failed|ssl_|tls |could not reach origin/i;
/** A land failure that says nothing about the bead (bw-hyuf): the fetch of origin failed, or the push died on the transport. A push the remote answered and declined (a hook, branch protection) is not one. */
export function isTransportLandFailure(reason: string): boolean {
  return /^fetch of origin\b.*\bfailed:/.test(reason) || (PUSH_RACE_FAILURE.test(reason) && TRANSPORT_ERROR.test(reason));
}
/** Matches `QueueGit.land`'s own `squash of <branch> onto <mainRef> failed: ...<conflict>...` reason: the squash itself conflicted against the freshly fetched base (bw-hvjk, AC2/AC3), as opposed to an unrelated squash failure (an unknown branch, a fetch error surfaced the same way). */
const SQUASH_CONFLICT_FAILURE = /^(squash|merge) of .+ failed:.*conflict/i;

const DEFAULT_LAND_RETRIES = 3; // keep in sync with preferences.ts DEFAULT_MERGE_LAND_RETRIES

export class MergeQueue {
  private running: Promise<QueueOutcome[]> | undefined;
  private trailing: readonly Issue[] | undefined;
  /** The env of the test slot this pass holds, while it holds one (bw-unfy.8): put on the tag of every workspace `one()` builds. */
  private slotEnv: Readonly<Record<string, string>> | undefined;

  constructor(private readonly deps: MergeQueueDeps) {}

  /** The branch a land names in its words: the recorded target, else `main` (what these messages always said). */
  private landedOn(): string {
    return this.deps.landsOn?.() ?? 'main';
  }

  private targetField(): { target?: string } {
    const target = this.deps.landsOn?.();
    return target === undefined ? {} : { target };
  }

  /**
   * Process the `dispatch-merging` beads among `issues`, oldest first, strictly one at a time. A
   * call while a pass runs queues one trailing pass over the newest snapshot; that snapshot can be
   * stale for a bead the first pass already finished (it was read before this pass's close landed),
   * so `done` remembers every id already given an outcome this call and a later pass never looks at
   * it again — otherwise a fresh `one()` would correctly, but confusingly, call it "no longer queued".
   */
  process(issues: readonly Issue[]): Promise<QueueOutcome[]> {
    if (this.running) {
      this.trailing = issues;
      return this.running;
    }
    const run = (async () => {
      const outcomes: QueueOutcome[] = [];
      const done = new Set<string>();
      try {
        let next: readonly Issue[] | undefined = issues;
        while (next) {
          this.trailing = undefined;
          const passed = await this.pass(next, done);
          outcomes.push(...passed);
          for (const o of passed) {
            done.add(o.id);
          }
          next = this.trailing;
        }
      } finally {
        this.running = undefined;
      }
      return outcomes;
    })();
    this.running = run;
    return run;
  }

  /** True while a pass is running (or queued behind one). */
  busy(): boolean {
    return this.running !== undefined;
  }

  /** What the reconciler needs to decide a cleanup retry for a closed `dispatch-cleanup-pending` bead (bw-rzuv.4). */
  async cleanupFacts(issue: Issue, pass?: LandedPass): Promise<{ mergedOnMain: boolean; worktreeDirty: boolean }> {
    const { git } = this.deps;
    const commit = text(issue.metadata?.[META_MERGED_COMMIT]);
    const dir = text(issue.metadata?.git_worktree_path);
    return {
      mergedOnMain: commit !== '' && (await git.isOnMain(commit, pass)),
      worktreeDirty: dir !== '' && (await git.worktreeDirty(dir)),
    };
  }

  /**
   * Finish a cleanup an earlier pass could not: remove the worktree and branch (the same `cleanup` the pass
   * uses), then drop `dispatch-cleanup-pending`. Throws, leaving the label, when a pass is running, the commit
   * is not on main, the worktree has changes (removal is `--force`), or the removal fails again.
   */
  async retryCleanup(id: string): Promise<void> {
    if (this.busy()) {
      throw new Error(`${id}: the merge queue is running a pass; cleanup retried later`);
    }
    const { backend } = this.deps;
    const issue = await backend.show(id);
    if (issue.status !== 'closed' || !(issue.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
      return;
    }
    const facts = await this.cleanupFacts(issue);
    if (!facts.mergedOnMain) {
      throw new Error(`${id}: merged_commit is missing or not on main; nothing removed`);
    }
    if (facts.worktreeDirty) {
      throw new Error(`${id}: its worktree has uncommitted or untracked changes; nothing removed`);
    }
    await this.cleanup(issue);
    await transition(backend, id, { from: LABEL_CLEANUP_PENDING, to: null });
  }

  /**
   * Ends a cleanup job nothing can finish (bw-mjzh.5, R9): records `reason` as `cleanup_terminal`. The bead keeps
   * `dispatch-cleanup-pending`; the reconciler's R3 reads the key and stops proposing a retry, and Needs You lists it.
   */
  async markCleanupTerminal(id: string, reason: string): Promise<void> {
    await this.deps.backend.setMetadata(id, META_CLEANUP_TERMINAL, reason);
  }

  /**
   * Delete origin branch anyway (bw-mjzh.5): the human's answer to a terminal cleanup. Removes the worktree, the local
   * branch and origin's copy whatever its tip holds (the delete is still leased on the tip just read), then drops the
   * label and the terminal reason. A dirty worktree still refuses, as everywhere else.
   */
  async deleteOriginBranchAnyway(id: string): Promise<void> {
    const { backend } = this.deps;
    const issue = await backend.show(id);
    if (issue.status !== 'closed' || !(issue.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
      return;
    }
    await this.cleanup(issue, { anyway: true });
    await transition(backend, id, { from: LABEL_CLEANUP_PENDING, to: null });
    await this.clearTerminal(id);
  }

  /** Drops `cleanup_terminal`; a backend that cannot unset a key blanks it, which R3 reads as absent. */
  private async clearTerminal(id: string): Promise<void> {
    const { backend } = this.deps;
    await (backend.unsetMetadata ? backend.unsetMetadata(id, META_CLEANUP_TERMINAL) : backend.setMetadata(id, META_CLEANUP_TERMINAL, ''));
  }

  /** Forget it (bw-mjzh.5): the human gives the cleanup up; nothing is removed, the label and the terminal reason go. */
  async forgetCleanup(id: string): Promise<void> {
    const { backend } = this.deps;
    const issue = await backend.show(id);
    if (!(issue.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
      return;
    }
    await transition(backend, id, { from: LABEL_CLEANUP_PENDING, to: null });
    await this.clearTerminal(id);
  }

  /**
   * What the reconciler needs to decide whether a CLOSED bead that is NOT already
   * `dispatch-cleanup-pending` still has a leftover workspace worth marking for cleanup (bw-ftbk):
   * every close path other than this file's own `finish()` (a raw `bd close`, or a close action
   * written before this fix) can leave one behind forever, since `retryCleanup` above is never
   * reached until a bead already carries the label. `hasLeftover` is a cheap, local check (the
   * worktree directory or the branch still exists); a bead that fails it needs no further, network
   * git calls. `commit` is only computed when `hasLeftover` is true: the bead's own recorded
   * `merged_commit` if it is on main, else `branch`'s own tip if THAT is on main (a fast-forward
   * merge, or a bead with no commits of its own) -- undefined when neither proves it, which a
   * caller must treat as "leave it alone", not "not merged yet" (a `merged_commit` that is NOT on
   * main is a sign something is wrong -- see bw-dcyz -- not a safe-to-ignore absence).
   */
  async unlabeledCleanupFacts(issue: Issue, branches?: ReadonlySet<string>, pass?: LandedPass): Promise<{ hasLeftover: boolean; commit?: string; worktreeDirty: boolean }> {
    const { git } = this.deps;
    const dir = text(issue.metadata?.git_worktree_path);
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    // bw-zfmf: a snapshot of the local bead branches (one spawn per pass) answers a `bead/*` name; any other name asks git.
    const branchHere = async (): Promise<boolean> => (branches !== undefined && branch.startsWith('bead/') ? branches.has(branch) : git.branchExists(branch));
    const hasLeftover = (dir !== '' && (await git.worktreeExists(dir))) || (await branchHere());
    if (!hasLeftover) {
      return { hasLeftover: false, worktreeDirty: false };
    }
    const recorded = text(issue.metadata?.[META_MERGED_COMMIT]);
    const commit = recorded !== '' && (await git.isOnMain(recorded, pass)) ? recorded : await git.branchMergedTip(branch, pass);
    const worktreeDirty = dir !== '' && (await git.worktreeDirty(dir));
    return { hasLeftover, commit, worktreeDirty };
  }

  /** The pass-wide branch snapshot for `unlabeledCleanupFacts` (bw-zfmf); undefined when the git port cannot list them. */
  async localBeadBranches(): Promise<ReadonlySet<string> | undefined> {
    return this.deps.git.localBeadBranches?.();
  }

  /**
   * Finishes what the reconciler's `mark-cleanup-pending` proposal decided (bw-ftbk): re-reads the
   * bead and re-derives `unlabeledCleanupFacts` itself rather than trusting the caller's possibly
   * stale snapshot (the same idiom `retryCleanup` already uses). Silently does nothing when the
   * bead is no longer closed-and-unlabeled (something else already handled it) or no longer has a
   * leftover to clean up; throws -- so the reconciler backs off and retries -- when it still has
   * one but is not (or no longer) safely markable.
   */
  async markUnlabeledCleanupPending(id: string, pass?: LandedPass): Promise<void> {
    const { backend } = this.deps;
    const issue = await backend.show(id);
    if (issue.status !== 'closed' || (issue.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
      return;
    }
    const facts = await this.unlabeledCleanupFacts(issue, undefined, pass);
    if (!facts.hasLeftover) {
      return;
    }
    if (facts.commit === undefined) {
      throw new Error(`${id}: neither its recorded merged_commit nor its branch's own tip is provably on main; not marking it`);
    }
    if (facts.worktreeDirty) {
      throw new Error(`${id}: its worktree has uncommitted or untracked changes; not marking it`);
    }
    const recorded = text(issue.metadata?.[META_MERGED_COMMIT]);
    await markCleanupPending(backend, id, facts.commit, recorded === '' ? undefined : recorded);
  }

  /** Remove the bead's worktree, branch and verify-run logs. The one implementation, shared by `finish` and `retryCleanup`. */
  private async cleanup(issue: Issue, opts?: { anyway?: boolean }): Promise<void> {
    const { git } = this.deps;
    const dir = text(issue.metadata?.git_worktree_path);
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    if (dir !== '') {
      // removeWorktree is --force: verify only sees committed work, so a dirty worktree holds files nothing else has (bw-yjdk.1).
      // Throwing keeps the worktree and branch; finish() labels the closed bead dispatch-cleanup-pending.
      if (await git.worktreeDirty(dir)) {
        throw new Error(`${issue.id}: its worktree has uncommitted or untracked changes; kept, not removed`);
      }
      await git.removeWorktree(dir);
    }
    await git.removeBranch(branch, opts);
    await git.removeVerifyLogs(issue.id);
  }

  /** Hold (bw-eptd.5): a held dispatch-merging bead is skipped, same as the reconciler, the wait queue and the stall monitor; Release re-derives whether it still belongs in the queue. */
  private queuedOf(issues: readonly Issue[], done: ReadonlySet<string>): Issue[] {
    return issues
      .filter((i) => !done.has(i.id) && i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING) && !isHeld(i))
      .sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '￿'));
  }

  /**
   * What the project's `queueRerun` means right now (bw-unfy.2): `never` only while `neverRerunFallback` finds nothing
   * against it, otherwise `whenChanged` with `note` saying which condition failed (it reaches the rerun check's detail).
   */
  private async rerunPlan(): Promise<{ mode: QueueRerun; note?: string }> {
    const mode = this.deps.queueRerun?.() ?? 'whenChanged';
    if (mode !== 'never') {
      return { mode };
    }
    const { deps } = this;
    let why: string | undefined;
    try {
      why = deps.mainIntervalGreen
        ? neverRerunFallback({
            gateCommands: deps.commands,
            intervalCommands: deps.intervalCommands?.() ?? [],
            onPostMergeFailureSet: deps.onPostMergeFailureSet?.() ?? false,
            mainIntervalGreen: await deps.mainIntervalGreen(),
          })
        : "main's interval checks are not known to be green";
    } catch (err) {
      why = `main's interval checks could not be read (${err instanceof Error ? err.message : String(err)})`;
    }
    return why === undefined ? { mode: 'never' } : { mode: 'whenChanged', note: `queueRerun "never" acts as "whenChanged": ${why}` };
  }

  /**
   * Whether landing `issue` would run the gate commands (bw-unfy.8): false when its rerun is overridden or `whenChanged`
   * will skip it (its merged tree is the verified one) or the merge conflicts (nothing to run), so it needs no slot.
   * Anything unclear is true: a wrong "needs one" costs a wait, a wrong "needs none" runs tests outside a held slot.
   */
  private async needsGate(issue: Issue): Promise<boolean> {
    if (overriddenChecks(issue).includes('rerun')) {
      return false;
    }
    const plan = await this.rerunPlan();
    if (plan.mode === 'never') {
      return false;
    }
    const reuse = plan.mode === 'whenChanged' ? verifiedTreeOf(issue.metadata?.[META_VERIFY]) : undefined;
    const perValidation = plan.mode === 'whenChanged' ? this.deps.validationReuse : undefined;
    if (reuse === undefined && perValidation === undefined) {
      return true;
    }
    const ws = this.deps.workspaceFor(issue);
    if (!ws?.mergedTree) {
      return true;
    }
    try {
      if (ws.prepare && !(await ws.prepare()).ok) {
        return false;
      }
      const tree = await ws.mergedTree();
      if (reuse !== undefined && tree === reuse) {
        return false;
      }
      // bw-tfwx.12: nothing to run when every required validation already passed on this code.
      return perValidation ? !(await decideReuse(perValidation, this.deps.commands, tree, await ws.branchTree?.())).nothingToRun : true;
    } catch {
      return true;
    } finally {
      await ws.dispose?.().catch(() => undefined);
    }
  }

  private async pass(issues: readonly Issue[], done: ReadonlySet<string>): Promise<QueueOutcome[]> {
    const queued = this.queuedOf(issues, done);
    if (!this.deps.acquireSlot) {
      return this.landGroup(queued);
    }
    // bw-unfy.8: beads that run no tests land now, whoever holds the slots.
    const outcomes: QueueOutcome[] = [];
    const handled = new Set<string>();
    const gated: Issue[] = [];
    for (const issue of queued) {
      if (await this.needsGate(issue)) {
        gated.push(issue);
      } else {
        handled.add(issue.id);
        outcomes.push(await this.alone(issue.id));
      }
    }
    if (gated.length === 0) {
      return outcomes;
    }
    let slot: HeldSlot;
    try {
      slot = await this.deps.acquireSlot();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return [...outcomes, ...gated.map((i): QueueOutcome => ({ kind: 'error', id: i.id, message: `no test slot: ${message}` }))];
    }
    try {
      // The batch is formed now, not when the wait began: what became ready while waiting goes in. That newer snapshot
      // is consumed here, so the trailing pass does not look at the same beads again.
      const latest = this.trailing;
      this.trailing = undefined;
      const ready = this.queuedOf(latest ?? issues, new Set([...done, ...handled]));
      outcomes.push(...(await this.landGroup(ready, slot.env)));
    } finally {
      slot.release();
    }
    return outcomes;
  }

  /** Land `queued` oldest first: in groups of `batchSize` through the batch when it is on, else one at a time. `slotEnv`: the slot this pass holds. */
  private async landGroup(queued: readonly Issue[], slotEnv?: Readonly<Record<string, string>>): Promise<QueueOutcome[]> {
    this.slotEnv = slotEnv;
    try {
      return await this.landQueued(queued, slotEnv);
    } finally {
      this.slotEnv = undefined;
    }
  }

  private async landQueued(queued: readonly Issue[], slotEnv?: Readonly<Record<string, string>>): Promise<QueueOutcome[]> {
    const outcomes: QueueOutcome[] = [];
    // Stealth (bw-dfsv.6) lands one pull request per bead: a batch is one push of main, which Stealth never makes.
    // Nor with `requireChecks` (bw-vbsy.11): a batch's one push of main would skip the staging branch and GitHub's checks.
    const size = this.deps.batch && !this.deps.pullRequests?.stealth() && !this.deps.checksRequired?.() ? Math.floor(this.deps.batchSize?.() ?? 1) : 1;
    if (size >= 2) {
      for (let i = 0; i < queued.length; i += size) {
        const group = queued.slice(i, i + size);
        if (group.length === 1) {
          outcomes.push(await this.alone(group[0].id));
        } else {
          outcomes.push(...(await this.batched(group, slotEnv)));
        }
      }
      return outcomes;
    }
    for (const issue of queued) {
      outcomes.push(await this.alone(issue.id));
    }
    return outcomes;
  }

  /** A group of two or more ready beads through the batch: one check for the group. A throw marks each as an error and leaves it queued. */
  private async batched(group: readonly Issue[], slotEnv?: Readonly<Record<string, string>>): Promise<QueueOutcome[]> {
    let outcomes: QueueOutcome[];
    for (const issue of group) {
      await this.compareOutside(issue);
    }
    try {
      outcomes = await (this.deps.batch as BatchRunner).process(group, slotEnv);
    } catch (e) {
      outcomes = group.map((i) => ({ kind: 'error', id: i.id, message: e instanceof Error ? e.message : String(e) }));
    }
    for (const o of outcomes) {
      if (o.kind === 'merged' || o.kind === 'cleanup-pending') {
        await this.deps.closeSession?.(o.id).catch(() => undefined);
        try {
          void Promise.resolve(this.deps.afterMerge?.(o.id, o.commit)).catch(() => undefined);
        } catch {
          // bw-atnb: a shadow run that cannot even be queued is no reason to stop this merge
        }
      }
      this.deps.report?.(describe(o));
    }
    return outcomes;
  }

  private async alone(id: string): Promise<QueueOutcome> {
    let outcome: QueueOutcome;
    try {
      outcome = await this.one(id);
    } catch (e) {
      outcome = { kind: 'error', id, message: e instanceof Error ? e.message : String(e) };
    }
    this.deps.report?.(describe(outcome));
    return outcome;
  }

  private async one(id: string): Promise<QueueOutcome> {
    const { backend, git } = this.deps;
    const issue = await backend.show(id);
    if (issue.status === 'closed' || !(issue.labels ?? []).includes(LABEL_MERGING)) {
      return { kind: 'error', id, message: 'no longer queued' };
    }
    const meta = issue.metadata ?? {};

    // Recovery: an earlier pass landed the commit but died before closing the bead. Never squash twice.
    const landed = text(meta[META_MERGED_COMMIT]);
    if (landed !== '' && (await git.isOnMain(landed))) {
      return this.finish(issue, landed);
    }

    // Merge approves the [review] criteria (bw-puwb.1); a bead queued without that approval never reaches the squash.
    const unapproved = unapprovedReviewCriteria(reviewCriteriaOf(issue.acceptanceCriteria), meta[META_REVIEW_APPROVAL]);
    if (unapproved.length > 0) {
      return this.stuck(issue, `${id} has [review] criteria not approved at Merge (no ${META_REVIEW_APPROVAL} for criterion ${unapproved.join(', ')}); nothing was merged`);
    }

    const ws = this.deps.workspaceFor(issue, { source: 'queue', beads: [id], ...(this.slotEnv ? { env: this.slotEnv } : {}) });
    if (!ws) {
      return this.stuck(issue, `${id} records no git_worktree_path, so there is no checkout to verify`);
    }

    // bw-dhns.2: before the queue runs anything, so that what its own commands write is not counted.
    await this.compareOutside(issue);

    const branch = text(meta.git_branch) || `bead/${id}`;
    const summary = text(meta.summary);
    const subject = `${issue.title} (${id})`;
    const message = `${subject}${summary === '' ? '' : `\n\n${summary}`}`;
    const dir = text(meta.git_worktree_path);

    // bw-rkyk: origin's copy of the branch must hold nothing the local branch never had, or the squash (of the local
    // branch) and the cleanup after it would lose someone else's push.
    // Under `merge` (design 4.9) the whole branch lands on main, so there is nothing to lose: the check is skipped and
    // `removeBranch` answers it with `merge-base --is-ancestor` after the land.
    let origin: OriginBranchState;
    try {
      origin = git.landStrategy?.() === 'merge' ? { kind: 'absent' } : await git.originBranch(branch);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (!(isTransportLandFailure(why) || TRANSPORT_ERROR.test(why))) {
        return this.stuck(issue, `could not read origin's ${branch}, so nothing was merged: ${why}`);
      }
      // bw-mjzh.2: an unreachable origin no longer stops a land (the base is the local ref). The comparison cannot be
      // made now, so it is made where it matters: `removeBranch` re-reads origin before deleting anything, and a
      // pending push keeps the branch until the push has landed.
      origin = { kind: 'absent' };
    }
    if (origin.kind === 'diverged') {
      return this.stuck(issue, divergedReason(id, branch, origin));
    }

    // Nothing to land (bw-wsfx): a branch whose tip is already on the target, with a clean worktree (a spike with no
    // code changes), has nothing to squash, push or open a pull request for, so it closes here, before the Stealth/Shared
    // split -- neither the PR host's preflight nor any push applies to it.
    const alreadyThere = await git.branchMergedTip(branch);
    if (alreadyThere !== undefined && (dir === '' || !(await git.worktreeDirty(dir)))) {
      return this.finish(issue, alreadyThere, undefined, false, `Merged to ${this.landedOn()}: the branch added nothing (its tip ${alreadyThere} is already there), so there was nothing to land.`);
    }

    // Stealth (bw-dfsv.6): without gh, a signed-in gh and a GitHub origin there is nowhere to open the PR, so Merge is
    // refused here, before any check runs and with nothing pushed.
    const stealthLanding = this.deps.pullRequests?.stealth() ? this.deps.pullRequests : undefined;
    // bw-perw: a Stealth repo that lands locally needs no gh and no GitHub remote; its own preflight is the local target's state.
    const landsLocally = stealthLanding !== undefined && git.landLocal !== undefined && (await stealthLanding.local?.()) === true;
    const pullRequests = landsLocally ? undefined : stealthLanding;
    if (landsLocally) {
      const problem = await git.localLandProblem?.();
      if (problem !== undefined) {
        return this.returnToReady(issue, `Merge is refused in Stealth (local landing): ${problem}.`);
      }
    }
    if (pullRequests) {
      let pre: Awaited<ReturnType<PrHost['preflight']>>;
      try {
        pre = await pullRequests.host.preflight(await git.originUrl?.());
      } catch (e) {
        pre = { ok: false, reason: `could not check that a pull request can be opened: ${e instanceof Error ? e.message : String(e)}` };
      }
      if (!pre.ok) {
        return this.returnToReady(issue, `Merge is refused in Stealth: ${pre.reason}. Nothing was pushed.`, false);
      }
    }

    const result = await this.reverify(issue, ws);
    if (!result.passed) {
      // This check already merges the branch onto the ref (in a temporary checkout) before anything else runs (bw-vwgq.3), so a
      // conflicting branch, or one whose tests fail on top of current main, fails right here rather than at the
      // squash below. When that is the *only* failure it is an integration failure (bw-eptd.8): the ref merged in the
      // bead's own worktree and sent back to its session. Any other failure goes straight to Stuck as before.
      const failed = result.checks.filter((c) => !c.ok);
      if (isSlotContention(failed)) {
        return this.returnToReady(issue, SLOT_CONTENTION_REASON);
      }
      const parked = await this.tryPark(issue, failed);
      if (parked) {
        return parked;
      }
      const record = JSON.stringify({ ...result, at: new Date().toISOString() });
      if (isTimedOutRerun(failed)) {
        return this.stuck(issue, infraReason(failed[0]), record, result.waitingReason);
      }
      if (failed.length !== 1 || (failed[0].name !== 'merge' && failed[0].name !== 'rerun') || dir === '') {
        return this.stuck(issue, `merge queue check failed: ${result.reason ?? result.label}`, record, result.waitingReason);
      }
      const integrated = await this.integrate(issue, branch, dir, ws, failed[0].name === 'rerun' ? failed[0] : undefined, record);
      if (!integrated.ok) {
        return integrated.outcome;
      }
    }

    if (pullRequests) {
      return this.landByPullRequest(issue, pullRequests, branch, dir, ws);
    }
    if (landsLocally) {
      return this.landLocally(issue, branch, dir, ws);
    }

    const landing = await this.landWithRecovery(issue, branch, message, ws, dir);
    if ('outcome' in landing) {
      return landing.outcome;
    }
    if (!landing.landed && landing.checks) {
      // bw-vbsy.11: GitHub's checks refused the land and `main` is untouched. A failed check is the bead's (it waits on the user,
      // the reason names the check); a timeout or an unreadable GitHub says nothing about it, so it is back at Ready to merge.
      return landing.checks === 'failed' ? this.stuck(issue, `merge queue could not land ${id}: ${landing.reason}. ${this.landedOn()} was not changed; fix it, then Merge again.`) : this.returnToReady(issue, landing.reason);
    }
    if (!landing.landed) {
      // Recovery (bw-buqh): "adds nothing to main" with no merged_commit recorded means either this exact
      // branch already landed and crashed before the stamp, or (rarely) something else put identical content
      // on main under a different message. Only a single commit whose message matches this land's own exact
      // subject is confident enough to self-heal; zero or several matches falls through to stuck, same as today.
      if (landed === '' && /adds nothing to/.test(landing.reason)) {
        const matches = await git.findCommitsByMessage(subject);
        if (matches.length === 1) {
          return this.finish(issue, matches[0]);
        }
      }
      if (isTransportLandFailure(landing.reason)) {
        return this.returnToReady(issue, landing.reason);
      }
      return this.stuck(issue, `merge queue could not land ${id}: ${landing.reason}`);
    }
    // Stamped before the reachability check below: land() already pushed this commit to origin, so this is
    // the source of truth a retried pass can self-heal from even if that check itself throws (bw-vwgq.1).
    // Mirrored onto the in-memory `issue` so `finish` below sees it is already set and does not write it twice.
    await this.stampLanded(issue, landing.commit, landing.pushPending === true);
    if (!(await git.isOnMain(landing.commit))) {
      throw new Error(`${id}: squash commit ${landing.commit} is not on main after landing; branch and worktree kept`);
    }
    // bw-fpmn: the squash itself was never built or tested, only the merged tree the re-verify ran in. It is already
    // pushed, so a mismatch cannot be undone here: the bead is parked (merged_commit stays stamped, so nothing is
    // squashed twice) for the human, rather than closed and promoted on an untested commit.
    const checked = await ws.checkLanded?.(landing.commit);
    if (checked?.ok && checked.untested !== undefined) {
      // bw-unfy.2: `queueRerun: never` -- no command ran on this tree, so it is recorded as untested, never as verified.
      await this.deps.events?.record(id, { kind: 'step', step: 'verify-landed', edge: 'ended', outcome: 'passed', detail: boundReason(checked.untested) });
    }
    if (checked && !checked.ok) {
      await this.deps.events?.record(id, { kind: 'step', step: 'verify-landed', edge: 'ended', outcome: 'failed', detail: boundReason(checked.detail) });
      return this.stuck(issue, `${id}: squash commit ${landing.commit} is on main but was not verified as landed: ${checked.detail}. Nothing was reverted; check main, then Retry to close the bead.`);
    }
    const outcome = await this.finish(issue, landing.commit, landing.warning, landing.pushPending === true);
    if (landing.pushed) {
      await this.settlePushPending(id);
    }
    return outcome;
  }

  /**
   * A push of the integration ref carries every earlier land with it (bw-mjzh.2): each closed bead still marked
   * `push_pending` (other than `except`, this land's own) is now on origin, so the mark is cleared and its branch and
   * worktree, which waited for the push, are cleaned up. Best effort: a bead that cannot be settled stays marked.
   */
  private async settlePushPending(except: string): Promise<void> {
    const { backend } = this.deps;
    let issues: Issue[];
    try {
      issues = (await backend.list?.()) ?? [];
    } catch {
      return;
    }
    for (const pending of issues) {
      if (pending.id === except || pending.status !== 'closed' || text(pending.metadata?.[META_PUSH_PENDING]) === '') {
        continue;
      }
      try {
        await backend.setMetadata(pending.id, META_PUSH_PENDING, '');
        await this.cleanup(pending);
      } catch (e) {
        await transition(backend, pending.id, { from: null, to: LABEL_CLEANUP_PENDING });
        this.deps.report?.(`${pending.id}: its land reached origin, but cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /**
   * The comparison of bw-dhns.1 again (bw-dhns.2): a path Verify did not list is added to the bead's verify record and
   * the user is told, since the bead may close before they look at it. Nothing here refuses the merge or sends the bead back.
   */
  private async compareOutside(issue: Issue): Promise<void> {
    const compare = this.deps.outsideChanges;
    if (!compare) {
      return;
    }
    const id = issue.id;
    try {
      const later = await checkOutside(() => compare(issue));
      if (later.warning && !later.outside) {
        this.deps.report?.(`${id}: ${later.detail} (at Merge; the list from Verify stands)`);
        return;
      }
      const record = verifyRecordOf(issue);
      const checks = record.checks ?? [];
      const at = checks.findIndex((c) => c.name === OUTSIDE_CHECK);
      const found = addOutside(checks[at], later);
      if (!found) {
        return;
      }
      const verify = JSON.stringify({ ...record, checks: at < 0 ? [...checks, found.check] : checks.map((c, i) => (i === at ? found.check : c)) });
      await this.deps.backend.setMetadata(id, META_VERIFY, verify);
      issue.metadata = { ...issue.metadata, [META_VERIFY]: verify };
      await this.deps.events?.record(id, { kind: 'step', step: OUTSIDE_CHECK, edge: 'ended', outcome: 'passed', detail: boundReason(found.check.detail) });
      const more = found.added.length > 5 ? ` and ${found.added.length - 5} more` : '';
      this.deps.report?.(`${id}: changed outside its worktree since Verify: ${found.added.slice(0, 5).join(', ')}${more}`);
    } catch (e) {
      this.deps.report?.(`${id}: changes outside the worktree could not be recorded at Merge: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * `checkBead`, wrapped in a `re-verify` step started/ended pair (bw-ajwn.3, docs/design/progress.md): the one
   * place every refinery check in this file goes through, so the bead's timeline shows an observed entry for
   * each one -- the first check in `one()` and the re-check `integrate` runs after a merge.
   */
  private async reverify(issue: Issue, ws: VerifyWorkspace) {
    const id = issue.id;
    await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'started' });
    // Merge with override (bw-eptd.4): the checks the human overrode are skipped; the merge and every other check run.
    const overridden = overriddenChecks(issue);
    const plan = await this.rerunPlan();
    const reuse = plan.mode === 'whenChanged' ? verifiedTreeOf(issue.metadata?.[META_VERIFY]) : undefined;
    if (plan.mode === 'never') {
      ws.declareUntested?.(LANDED_UNTESTED);
    }
    // bw-szyr.2: the check (a full compile and test run) draws from the same budget as session starts; it waits for
    // headroom rather than failing, and always gives the budget back.
    const judge = this.deps.judgeRemoval?.();
    const check = async () => {
      const release = await this.deps.admission?.acquire('rerun');
      try {
        return withOverride(
          await checkBead(issue, ws, {
            commands: this.deps.commands,
            commandPaths: this.deps.commandPaths,
            events: this.deps.events,
            ...(judge ? { judgeRemoval: judge } : {}),
            skipRerun: overridden.includes('rerun'),
            ...(reuse ? { reuseVerifiedTree: reuse } : {}),
            ...(plan.mode === 'whenChanged' && this.deps.validationReuse ? { reuseValidations: this.deps.validationReuse } : {}),
            ...(plan.mode === 'never' ? { skipRerunBecause: LANDED_UNTESTED } : {}),
            ...(plan.note ? { rerunNote: plan.note } : {}),
          }),
          overridden,
        );
      } finally {
        release?.();
      }
    };
    let result = await check();
    // bw-yjdk.3: a rerun the verify timeout killed says nothing about the bead; run it once more before anyone is blamed.
    if (!result.passed && isTimedOutRerun(result.checks.filter((c) => !c.ok))) {
      await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'ended', outcome: 'failed', detail: 'rerun killed by the timeout (infra); retrying once' });
      await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'started' });
      result = await check();
    }
    // bw-dhns.2: a record the queue writes back keeps the list of what changed outside the worktree.
    const outside = verifyRecordOf(issue).checks?.find((c) => c.name === OUTSIDE_CHECK);
    if (outside && !result.checks.some((c) => c.name === OUTSIDE_CHECK)) {
      // A failure the user overrode (bw-dhns.11's `sendBack` or `hold`) is marked as `withOverride` marks the others.
      const carried = !outside.ok && overridden.includes(outside.name) ? { ...outside, ok: true, warning: true, detail: `overridden at Merge: ${outside.detail}` } : outside;
      result = { ...result, checks: [...result.checks, carried] };
    }
    const skipped =result.checks.find((c) => c.name === 'rerun' && c.skipped && c.skipReason);
    if (skipped?.skipReason) {
      await this.deps.events?.record(id, { kind: 'state', to: 'verifying', source: 'observed', cause: 'rerun-skipped', reason: boundReason(skipped.skipReason) });
      try {
        await this.deps.recordSkippedRun?.({ bead: id, commands: this.deps.commands, reason: skipped.skipReason });
      } catch {
        // the run log is a record, never a check
      }
    }
    await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'ended', outcome: result.passed ? 'passed' : 'failed', ...(result.reason ? { detail: boundReason(result.reason) } : {}) });
    return result;
  }

  /**
   * Merge the integration ref into `branch` in its own worktree (`dir`) and settle what that leaves (bw-hvjk's land recovery,
   * bw-vwgq.3's pre-land step, bw-eptd.8): `ok: true` means `dir`'s branch tip now holds the ref cleanly and passes the
   * re-check, so landing can go on. Otherwise `main` is untouched and `outcome` says where the bead went: a conflict
   * (the merge left paused for the session) or tests failing on the merged tip are sent back to the bead's own
   * session (`sent-back`); a refusal, or any other failure, makes it wait on the human, a paused merge aborted first.
   * `rerun`: the pre-land check's own failed rerun, already run on this same merge in a temporary checkout, so it
   * is sent as it is rather than run a second time. `record`: that check's verify record, kept on a Stuck bead.
   */
  private async integrate(
    issue: Issue,
    branch: string,
    dir: string,
    ws: VerifyWorkspace,
    rerun?: CheckResult,
    record?: string,
  ): Promise<{ ok: true } | { ok: false; outcome: QueueOutcome }> {
    const id = issue.id;
    if (rerun && !this.deps.fixInSession) {
      // No session to send it to: the branch is left exactly as the human approved it.
      return { ok: false, outcome: await this.sendBack(issue, { kind: 'tests', tests: [...(rerun.failingTests ?? [])], detail: rerun.detail }, dir, record) };
    }
    const merge = await mergeRefInWorktree(this.deps, id, branch, dir);
    if (!merge.ok && merge.conflicts.length > 0) {
      // bw-wdea: behind a bead it conflicts with, it waits its turn (nothing is sent) and is tried again once that one lands.
      const behind = await this.deps.conflictHold?.(issue).catch(() => undefined);
      if (behind) {
        await this.deps.git.abortMerge(dir);
        return { ok: false, outcome: await this.returnToReady(issue, behind) };
      }
      return { ok: false, outcome: await this.sendBack(issue, { kind: 'conflict', files: [...merge.conflicts] }, dir, record) };
    }
    if (!merge.ok) {
      return { ok: false, outcome: await this.stuck(issue, `${FAILURE_MERGE_REFUSED}${id}: ${merge.reason}`, record, 'conflict') };
    }
    let failedRerun = rerun;
    if (!failedRerun) {
      const reverify = await this.reverify(issue, ws);
      if (reverify.passed) {
        return { ok: true };
      }
      const failed = reverify.checks.filter((c) => !c.ok);
      if (isSlotContention(failed)) {
        return { ok: false, outcome: await this.returnToReady(issue, SLOT_CONTENTION_REASON) };
      }
      const verify = JSON.stringify({ ...reverify, at: new Date().toISOString() });
      if (isTimedOutRerun(failed)) {
        return { ok: false, outcome: await this.stuck(issue, infraReason(failed[0]), verify, reverify.waitingReason) };
      }
      if (failed.length !== 1 || failed[0].name !== 'rerun') {
        return { ok: false, outcome: await this.stuck(issue, `merged the ref but the check failed: ${reverify.reason ?? reverify.label}`, verify, reverify.waitingReason) };
      }
      failedRerun = failed[0];
      record = verify;
    }
    return { ok: false, outcome: await this.sendBack(issue, { kind: 'tests', tests: [...(failedRerun.failingTests ?? [])], detail: failedRerun.detail }, dir, record) };
  }

  /**
   * An integration failure goes to the bead's own session (bw-eptd.8): `sent-back` when `fixInSession` took it (the
   * bead is `dispatch-running` again); otherwise a paused merge is aborted, so the worktree is left clean, and the
   * bead waits on the human with `waiting_reason` `conflict` and `failure_reason` naming the files or tests.
   */
  private async sendBack(issue: Issue, failure: IntegrationFailure, dir: string, record?: string): Promise<QueueOutcome> {
    const sent = await sendToSession(this.deps, issue, failure, dir);
    return sent.sent ? { kind: 'sent-back', id: issue.id, reason: sent.reason } : this.stuck(issue, `merge queue check failed: ${sent.reason}`, record, 'conflict');
  }

  /**
   * Stealth's local land (bw-perw): squash onto the local target branch and close; nothing is pushed and no pull request is
   * opened. The subject and body are id-free, as in a pull-request land. The squash is stamped as `merged_commit` before
   * the close, so a retried pass finds it on the local target and closes without squashing twice. A conflict is the user's
   * to resolve (the integration ref the queue merges into a branch is not the local target), so it is Stuck, nothing moved.
   */
  private async landLocally(issue: Issue, branch: string, dir: string, ws: VerifyWorkspace): Promise<QueueOutcome> {
    const { backend, git } = this.deps;
    const id = issue.id;
    const meta = issue.metadata ?? {};
    if (!git.landLocal) {
      return this.stuck(issue, `${id}: this repository's git adapter cannot land locally; nothing was changed`);
    }
    // bw-unfa: compare bases before anything lands. The squash is built on the target's tip, so when that is the commit verify
    // merged onto, the squash's tree is the verified tree; when it is not, nothing is squashed.
    let tip = await git.localTargetTip?.();
    let base = await ws.mergedBase?.();
    if (tip !== undefined && base !== undefined && tip !== base) {
      // The target moved since verify (or verify used another base): verify again on the new tip, once, instead of landing.
      await this.deps.events?.record(id, { kind: 'step', step: 'verify-landed', edge: 'ended', outcome: 'failed', detail: boundReason(`base ${base} is not the target tip ${tip}; verifying again`) });
      const seen = tip;
      await ws.dispose?.();
      const again = await this.reverify(issue, ws);
      if (!again.passed) {
        const failed = again.checks.filter((c) => !c.ok);
        if (isSlotContention(failed)) {
          return this.returnToReady(issue, SLOT_CONTENTION_REASON);
        }
        return this.stuck(issue, `merge queue check failed after the target moved: ${again.reason ?? again.label}`, JSON.stringify({ ...again, at: new Date().toISOString() }), again.waitingReason);
      }
      tip = await git.localTargetTip?.();
      base = await ws.mergedBase?.();
      if (tip !== undefined && base !== undefined && tip !== base) {
        return tip !== seen
          ? this.returnToReady(issue, `Merge is refused in Stealth (local landing): ${this.landedOn()} moved again while ${id} was verified (tip ${tip}); nothing was landed`)
          : this.stuck(issue, `${id}: verify and landing used different bases: verify merged onto ${base}, but the local target ${this.landedOn()} is at ${tip}. Nothing was landed.`);
      }
    }
    const title = prTitle(issue.title, id);
    const first = text(meta.summary) === '' ? title : `${title}\n\n${prBody({ id, summary: text(meta.summary), criteria: undefined, evidence: undefined })}`;
    await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'started' });
    const landed = await git.landLocal(branch, first);
    if (!landed.ok) {
      await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'failed', detail: boundReason(landed.reason) });
      if (landed.conflict) {
        return this.stuck(issue, `merge queue could not land ${id} locally: ${landed.reason}. ${this.landedOn()} and the checkout are as they were; resolve it in the bead's worktree, then Merge again.`);
      }
      if (/adds nothing to/.test(landed.reason)) {
        return this.stuck(issue, `merge queue could not land ${id}: ${landed.reason}`);
      }
      return this.returnToReady(issue, `Merge is refused in Stealth (local landing): ${landed.reason}.`);
    }
    await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'passed' });
    await this.stampLanded(issue, landed.commit, false);
    const checked = await ws.checkLanded?.(landed.commit);
    if (checked && !checked.ok) {
      await this.deps.events?.record(id, { kind: 'step', step: 'verify-landed', edge: 'ended', outcome: 'failed', detail: boundReason(checked.detail) });
      return this.stuck(issue, `${id}: squash commit ${landed.commit} is on ${this.landedOn()} but was not verified as landed: ${checked.detail}. Nothing was reverted; check it, then Retry to close the bead.`);
    }
    return this.finish(issue, landed.commit, undefined, false, `Merged to ${this.landedOn()} locally in ${landed.commit} by the merge queue (squash); nothing was pushed.`);
  }

  /**
   * Stealth's land (bw-dfsv.6): push the squash as one neutrally named branch and open a PR for it; main is never
   * pushed. `pr_branch` is recorded before the push, so a land interrupted after it (pushed, no `pr_url` yet) finds its
   * PR -- or opens the missing one for the branch already there -- by that branch, and never opens a second.
   */
  private async landByPullRequest(issue: Issue, pr: PullRequestLanding, branch: string, dir: string, ws: VerifyWorkspace): Promise<QueueOutcome> {
    const { backend, git } = this.deps;
    const id = issue.id;
    const meta = issue.metadata ?? {};
    if (!git.pickPrBranch || !git.pushPrBranch) {
      return this.stuck(issue, `${id}: this repository's git adapter cannot land by pull request; nothing was pushed`);
    }
    const title = prTitle(issue.title, id);
    const summary = prBody({ id, summary: text(meta.summary), criteria: issue.acceptanceCriteria, evidence: meta.ac_evidence });
    const first = text(meta.summary) === '' ? title : `${title}\n\n${prBody({ id, summary: text(meta.summary), criteria: undefined, evidence: undefined })}`;
    let prBranch = text(meta[META_PR_BRANCH]);
    let url = text(meta[META_PR_URL]);
    try {
      if (url === '') {
        if (prBranch === '') {
          prBranch = await git.pickPrBranch(title);
          await backend.setMetadata(id, META_PR_BRANCH, prBranch);
        }
        url = (await pr.host.find(prBranch)) ?? '';
      }
      if (url === '') {
        await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'started' });
        let pushed = await git.pushPrBranch(branch, prBranch, first);
        if (!pushed.ok && SQUASH_CONFLICT_FAILURE.test(pushed.reason) && dir !== '') {
          await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'failed', detail: boundReason(pushed.reason) });
          const integrated = await this.integrate(issue, branch, dir, ws);
          if (!integrated.ok) {
            return integrated.outcome;
          }
          pushed = await git.pushPrBranch(branch, prBranch, first);
        }
        if (!pushed.ok) {
          await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'ended', outcome: 'failed', detail: boundReason(pushed.reason) });
          return isTransportLandFailure(pushed.reason) || TRANSPORT_ERROR.test(pushed.reason) ? this.returnToReady(issue, pushed.reason) : this.stuck(issue, `merge queue could not land ${id} by pull request: ${pushed.reason}`);
        }
        await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'ended', outcome: 'passed' });
        url = await pr.host.create({ branch: prBranch, base: await pr.base, title, body: summary });
      }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      return this.stuck(issue, `merge queue could not open the pull request for ${id}: ${why}. Any pushed branch (${prBranch || 'none'}) is kept; Retry finds it and opens no second.`);
    }
    await backend.setMetadata(id, META_PR_URL, url);
    // bw-dfsv.7: PR open is its own state (one write, so the bead never shows two dispatch-* labels); the merge watcher follows the PR from here.
    await transition(backend, id, { from: LABEL_MERGING, to: LABEL_PR_OPEN });
    await this.deps.events?.record(id, { kind: 'step', step: 'pull-request', edge: 'ended', outcome: 'passed', detail: url });
    const target = this.deps.landsOn?.();
    return { kind: 'pr-opened', id, url, branch: prBranch, ...(target === undefined ? {} : { target }) };
  }

  /**
   * `git.land`, retried and recovered from, up to the point the bead actually merges or is given up on (bw-hvjk):
   *
   * - A push rejected because `main` moved (AC1): retried -- a fresh `land` call re-fetches, re-squashes and
   *   re-pushes from scratch -- up to `landRetries` (default 3) attempts total, in this call.
   * - A squash that conflicted against the freshly fetched base (AC2): the ref is merged into the bead's real
   *   branch in its own worktree (at most once per call) and, on success, re-verified before `land` is tried again -- the
   *   merged tip is what verify checks, not the earlier one. A merge that itself conflicts, or a merged tip
   *   whose tests fail, goes back to the bead's own session (`integrate`, bw-eptd.8): `outcome` is where it went.
   * - A kit reinstall that failed (bw-jbnb.4, `kitInstall`): Stuck at once with the install's own error, never
   *   retried -- the same squash would fail the same way -- and `main` untouched.
   * - Anything else (a fetch failure, an empty squash): `landed: false` with the reason, `main` untouched.
   */
  private async landWithRecovery(
    issue: Issue,
    branch: string,
    message: string,
    ws: VerifyWorkspace,
    dir: string,
  ): Promise<{ landed: true; commit: string; warning?: string; pushPending?: true; pushed?: true } | { landed: false; reason: string; checks?: ChecksOutcomeKind } | { outcome: QueueOutcome }> {
    const { git } = this.deps;
    const id = issue.id;
    const cap = Math.max(1, this.deps.landRetries?.() ?? DEFAULT_LAND_RETRIES);
    let mergeAttempted = false; // at most one real-worktree merge per call

    for (let attempt = 1; ; attempt++) {
      // `land` does the squash and the push in one call (mergeGit.ts); reported as two steps here since that is
      // how a human reasons about a landing attempt (bw-ajwn.3) -- `squash` is the whole call's outcome except
      // when it is specifically a push failure, in which case the squash itself is known to have gone through.
      await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'started' });
      const land = await git.land(branch, message, {
        checks: async (e) => {
          await this.deps.events?.record(id, { kind: 'step', step: 'checks', edge: e.edge, ...(e.outcome ? { outcome: e.outcome } : {}), ...(e.detail ? { detail: boundReason(e.detail) } : {}) });
        },
      });
      if (!land.ok && land.checks) {
        return { landed: false, reason: land.reason, checks: land.checks };
      }
      if (!land.ok && SQUASH_CONFLICT_FAILURE.test(land.reason)) {
        await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'failed', detail: boundReason(land.reason) });
        if (dir === '' || mergeAttempted) {
          return { landed: false, reason: land.reason };
        }
        mergeAttempted = true;
        const integrated = await this.integrate(issue, branch, dir, ws);
        if (!integrated.ok) {
          return { outcome: integrated.outcome };
        }
        continue; // land again on the merged tip
      }
      await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'passed' });
      // The kit reinstall (bw-jbnb.4) runs inside the same call, between the squash and the push.
      if (!land.ok && land.kitInstall) {
        await this.deps.events?.record(id, { kind: 'step', step: 'reinstall-kit', edge: 'started' });
        await this.deps.events?.record(id, { kind: 'step', step: 'reinstall-kit', edge: 'ended', outcome: 'failed', detail: boundReason(land.reason) });
        return { outcome: await this.stuck(issue, `kit reinstall failed for ${id}, nothing was merged: ${land.reason}`) };
      }
      if (land.ok && land.kitCommit !== undefined) {
        await this.deps.events?.record(id, { kind: 'step', step: 'reinstall-kit', edge: 'started' });
        await this.deps.events?.record(id, { kind: 'step', step: 'reinstall-kit', edge: 'ended', outcome: 'passed' });
      }
      await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'started' });
      if (land.ok) {
        await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'ended', outcome: 'passed' });
        return { landed: true, commit: land.commit, warning: land.warning, pushPending: land.pushPending, pushed: land.pushed };
      }
      const pushRace = PUSH_RACE_FAILURE.test(land.reason) && !TRANSPORT_ERROR.test(land.reason);
      await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'ended', outcome: 'failed', detail: pushRace ? `attempt ${attempt} of ${cap}` : boundReason(land.reason) });
      if (pushRace) {
        if (attempt < cap) {
          continue; // land() re-fetches, re-squashes and re-pushes from scratch
        }
        return { landed: false, reason: `${land.reason} (after ${attempt} attempts)` };
      }
      return { landed: false, reason: land.reason };
    }
  }

  /** bw-gevp: the landed bead's branch has nothing left to test, so its unfinished GitHub CI runs are stopped and journaled. Never throws. */
  private async cancelBranchRuns(issue: Issue, commit: string): Promise<void> {
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    await cancelMergedBranchRuns(this.deps.ci, branch, commit, (c) =>
      this.deps.events?.record(issue.id, { kind: 'validation', edge: 'cancel', validation: c.name, commit: c.sha, run: c.run, by: 'beadweaver', why: 'superseded', detail: boundReason(c.detail) }),
    );
  }

  /**
   * The commit is on main and recorded: close, then clean up. Cleanup failure only labels the closed bead. A
   * `close` rejection (e.g. the bead is still blocked by an open dependency) leaves the land on main untouched
   * but must not leave the bead silently `dispatch-merging` (bw-tugd): it goes to Needs You instead, same as
   * any other stuck bead, with the close error as the failure reason.
   */
  private async finish(issue: Issue, commit: string, warning?: string, pushPending = false, closeReason?: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    const id = issue.id;
    if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit || (pushPending && text(issue.metadata?.[META_PUSH_PENDING]) !== commit)) {
      await this.stampLanded(issue, commit, pushPending);
    }
    await this.cancelBranchRuns(issue, commit);
    if (afterMergeCriteriaOf(issue.acceptanceCriteria).length > 0 || isHumanAfter(issue)) {
      // bw-uvke.19: an [after-merge] criterion is a human step only possible now that the commit is on main, so the
      // bead stays open for it: dispatch-merging becomes dispatch-review in one write (never unlabelled, never two),
      // no close, and no cleanup (the worktree and branch stay until the bead is closed).
      // bw-uvke.9: a bead the Merge gate queued under a human-after rule (gate_decision.mode) is reviewed the same way.
      await transition(backend, id, { from: LABEL_MERGING, to: LABEL_REVIEW });
      await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
      await this.deps.closeSession?.(id).catch(() => undefined);
      try {
        void Promise.resolve(this.deps.afterMerge?.(id, commit)).catch(() => undefined);
      } catch {
        // bw-atnb: a shadow run that cannot even be queued is no reason to stop this merge
      }
      return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }), ...this.targetField() };
    }
    await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'started' });
    try {
      await backend.close(id, closeReason ?? `Merged to ${this.landedOn()} in ${commit} by the merge queue (squash).`);
    } catch (e) {
      await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'ended', outcome: 'failed' });
      return this.stuck(issue, `${id}: merged to ${this.landedOn()} in ${commit}, but bd close failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'ended', outcome: 'passed' });
    await transition(backend, id, { from: LABEL_MERGING, to: null });
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
    await this.deps.closeSession?.(id).catch(() => undefined);
    try {
      void Promise.resolve(this.deps.afterMerge?.(id, commit)).catch(() => undefined);
    } catch {
      // bw-atnb: a shadow run that cannot even be queued is no reason to stop this merge
    }
    if (pushPending) {
      // The land is not on origin yet: the branch (and its origin copy) wait, so nothing is deleted that origin does not yet hold.
      return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }), ...this.targetField() };
    }
    try {
      await this.cleanup(issue);
    } catch (e) {
      await transition(backend, id, { from: null, to: LABEL_CLEANUP_PENDING });
      return { kind: 'cleanup-pending', id, commit, message: e instanceof Error ? e.message : String(e) };
    }
    return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }), ...this.targetField() };
  }

  /**
   * `first_commit_at` / `branch_commit_count` (bw-bnak): read off the bead's own branch while it still exists --
   * called from `finish()`, before `cleanup()` deletes it. A failure to compute them (`git.branchStats` returning
   * `undefined`, or throwing) is recorded as absent and never blocks the merge.
   */
  private async stampLanded(issue: Issue, commit: string, pushPending: boolean): Promise<void> {
    const { backend } = this.deps;
    const metadata: Record<string, string> = {
      [META_MERGED_COMMIT]: commit,
      ...(pushPending ? { [META_PUSH_PENDING]: commit } : {}),
      ...(await this.branchStats(issue, commit)),
    };
    // One write (bw-kmvu): the stamp a retried pass self-heals from, the push mark and the branch stats together.
    if (backend.update) {
      await backend.update(issue.id, { metadata });
    } else {
      for (const [key, value] of Object.entries(metadata)) {
        await backend.setMetadata(issue.id, key, value);
      }
    }
    issue.metadata = { ...issue.metadata, ...metadata };
  }

  private async branchStats(issue: Issue, landedCommit: string): Promise<Record<string, string>> {
    const { git } = this.deps;
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    let stats: { firstCommitAt: string; commitCount: number } | undefined;
    try {
      stats = await git.branchStats(branch, landedCommit);
    } catch {
      stats = undefined;
    }
    return stats ? { [META_FIRST_COMMIT_AT]: stats.firstCommitAt, [META_BRANCH_COMMIT_COUNT]: String(stats.commitCount) } : {};
  }

  /**
   * Whether `failed` (the re-check's own failed checks) is tests already failing on `main` itself, not this
   * bead's own doing (bw-eptd.9 AC1/AC3): only when the sole failure is `rerun` (handoff, acceptance, merge,
   * test-integrity all go straight to Stuck regardless), it names actual failing test names, and every one of
   * them is also failing in `main`'s own baseline. Undefined (never parked) with no `mainBaseline`/`git.mainSha`
   * configured, or when any of the above does not hold.
   */
  private async tryPark(issue: Issue, failed: readonly CheckResult[]): Promise<QueueOutcome | undefined> {
    const { git, mainBaseline } = this.deps;
    if (!mainBaseline) {
      return undefined;
    }
    if (failed.length !== 1 || failed[0].name !== 'rerun' || !failed[0].failingTests || failed[0].failingTests.length === 0) {
      return undefined;
    }
    const sha = await git.mainSha();
    const baseline = await mainBaseline.failingTestsOnMain(sha);
    if (!parkable(failed[0].failingTests, baseline)) {
      return undefined;
    }
    return this.park(issue, sha);
  }

  /** Needs-you: nobody, main is untouched; `dispatch-parked` replaces `dispatch-merging`, `parked_on` names
   * the main sha whose own tests are already failing the same way (bw-eptd.9). No session is messaged. */
  private async park(issue: Issue, sha: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    await transition(backend, issue.id, { from: LABEL_MERGING, to: LABEL_PARKED, metadata: { [META_PARKED_ON]: sha } });
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'parked' });
    return { kind: 'parked', id: issue.id, mainSha: sha };
  }

  /**
   * A land that failed reaching origin after the bead's checks passed (bw-hyuf): nothing is wrong with the bead, so it
   * goes back to Ready to merge (`dispatch-needs-merge` replaces `dispatch-merging`) and the human merges again when the
   * network is back. No `failure_reason` or `waiting_reason`: this is a warning on the log and the report, not a failure.
   */
  private async returnToReady(issue: Issue, reason: string, unreachable = isTransportLandFailure(reason) || TRANSPORT_ERROR.test(reason)): Promise<QueueOutcome> {
    const { backend } = this.deps;
    await transition(backend, issue.id, { from: LABEL_MERGING, to: LABEL_NEEDS_MERGE });
    const bounded = boundReason(reason);
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'needs-merge', ...(bounded ? { reason: bounded } : {}) });
    return { kind: 'returned', id: issue.id, reason, unreachable };
  }

  /** Needs-you: main is untouched; the reason is recorded, `dispatch-waiting` (`why`, bw-eptd.3) replaces `dispatch-merging`. */
  private async stuck(issue: Issue, reason: string, verify?: string, why: WaitingReason = 'checks-failed'): Promise<QueueOutcome> {
    const { backend } = this.deps;
    await markWaiting(backend, issue.id, why, [LABEL_MERGING], { ...(verify === undefined ? {} : { [META_VERIFY]: verify }), [META_FAILURE_REASON]: reason });
    const bounded = boundReason(reason);
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'failed', ...(bounded ? { reason: bounded } : {}) });
    return { kind: 'stuck', id: issue.id, reason };
  }
}

function describe(o: QueueOutcome): string {
  switch (o.kind) {
    case 'merged':
      return `${o.id}: merged to ${o.target ?? 'main'} in ${o.commit}.${o.warning === undefined ? '' : ` Warning: ${o.warning}`}`;
    case 'cleanup-pending':
      return `${o.id}: merged in ${o.commit}, but cleanup did not finish: ${o.message}`;
    case 'pr-opened':
      return `${o.id}: pull request opened (${o.url}${o.target === undefined ? '' : `, against ${o.target}`}); ${o.target ?? 'main'} was not touched.`;
    case 'stuck':
      return `${o.id}: stuck, not merged. ${o.reason}`;
    case 'returned':
      // Only a transport failure says origin was unreachable; a refusal (Stealth preflight, slot contention) says its own reason.
      return o.unreachable
        ? `${o.id}: not merged, back at Ready to merge; could not reach origin. Warning: ${o.reason}`
        : `${o.id}: not merged, back at Ready to merge. ${o.reason}`;
    case 'parked':
      return `${o.id}: parked, main (${o.mainSha}) is already failing the same tests.`;
    case 'sent-back':
      return `${o.id}: not merged; sent back to its session to fix (${o.reason}). Its fixed diff comes back to Ready to merge.`;
    case 'error':
      return `Merge queue: ${o.id} failed: ${o.message}`;
  }
}
