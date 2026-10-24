/**
 * The merge queue (docs/design/conventions.md#merge-mode, bw-rdcs.6): the only thing that lands
 * work on `main`. Beads the human merged (`dispatch-merging`) are processed one at a time: the
 * refinery check reruns against current main, the branch is squash-merged with the handoff summary
 * as the message and pushed, `merged_commit` is recorded, the bead closed, and its branch and
 * worktree removed. Any failure leaves `main` untouched and the bead `dispatch-waiting` (retries
 * are bw-rdcs.5). Git, bd and the checkout are injected.
 */

import { Issue, IssueBackend } from '../backend/types';
import {
  isHeld,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_WAITING,
  markCleanupPending,
  markWaiting,
  META_AUTO_RESOLVED_CONFLICT,
  META_BRANCH_COMMIT_COUNT,
  META_FAILURE_REASON,
  META_FIRST_COMMIT_AT,
  META_MERGED_COMMIT,
  META_PARKED_ON,
  META_REVIEW_APPROVAL,
  META_VERIFY,
  overriddenChecks,
  unapprovedReviewCriteria,
  WaitingReason,
} from './conventions';
import type { ResolutionReport } from './conflictResolution';
import { boundReason, type EventSink } from './events';
import { MainBaselineGate, parkable } from './mainBaseline';
import { checkBead, CheckResult, reviewCriteriaOf, VerifyResult, VerifyWorkspace } from './verify';
import type { RunTag } from './verifyWorkspace';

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
  const rebased = !checks.some((c) => c.name === 'rebase' && !c.ok);
  if (overridden.includes('rerun') && rebased && !checks.some((c) => c.name === 'rerun')) {
    checks.push({ name: 'rerun', ok: true, warning: true, detail: 'skipped: overridden at Merge' });
  }
  const failed = checks.filter((c) => !c.ok);
  const kept = { checks, ...(result.logPath ? { logPath: result.logPath } : {}) };
  return failed.length === 0
    ? { ...kept, passed: true, label: LABEL_NEEDS_MERGE }
    : { ...kept, passed: false, label: LABEL_WAITING, waitingReason: failed.some((c) => c.name === 'rebase') ? 'conflict' : 'checks-failed', reason: failed.map((c) => `${c.name}: ${c.detail}`).join(' | ') };
}

export type QueueBackend = Pick<IssueBackend, 'show' | 'addLabel' | 'removeLabel' | 'relabel' | 'setMetadata' | 'close'>;

export type LandResult = { ok: true; commit: string; warning?: string } | { ok: false; reason: string };

/**
 * `rebaseOntoMain`'s outcome (bw-hvjk). `ok: false` with a non-empty `conflicts` means the rebase is left paused
 * there, git's own conflict markers in place, for a resolution session to finish -- it is deliberately not
 * aborted. `ok: false` with no conflicts is some other failure (a dirty worktree, a failed fetch, or the rebase
 * itself erroring for a reason that leaves no conflict markers); nothing is left in progress.
 */
export type RebaseResult = { ok: true } | { ok: false; reason: string; conflicts: string[] };

export interface QueueGit {
  /**
   * Squash `branch` onto main with `message`, push main, and move local main; on `ok: false` main is
   * untouched everywhere. A push that reaches origin is already a land: if moving the local main checkout
   * then fails (e.g. a dirty file the commit touches refuses a fast-forward), that is `ok: true` with a
   * `warning` describing it, never `ok: false` — the bead is not reverted by a local-only failure. The same
   * holds for failing to delete its own temporary checkout afterward (bw-vwgq.6): a warning, never a throw.
   */
  land(branch: string, message: string): Promise<LandResult>;
  isOnMain(commit: string): Promise<boolean>;
  /** The checkout at `dir` has uncommitted or untracked changes (removeWorktree would discard them); false when `dir` is gone. */
  worktreeDirty(dir: string): Promise<boolean>;
  /** `dir` is a worktree git still knows about (bw-ftbk): cheap, local, no git-status read. */
  worktreeExists(dir: string): Promise<boolean>;
  /** `branch` exists locally (bw-ftbk): cheap, local, no fetch. */
  branchExists(branch: string): Promise<boolean>;
  /** `branch`'s own tip when it is reachable from `main`, else undefined (bw-ftbk): see mergeGit.ts's own doc comment. */
  branchMergedTip(branch: string): Promise<string | undefined>;
  removeWorktree(dir: string): Promise<void>;
  /** Delete the branch locally and on origin; absent branches are fine. */
  removeBranch(branch: string): Promise<void>;
  /** Remove this bead's verify-run logs (`verifyLogDir`, bw-fgum); a bead with none is fine. */
  removeVerifyLogs(id: string): Promise<void>;
  /**
   * Land recovery (bw-hvjk, AC2/AC3): rebase `branch`'s own worktree (`dir`, must be clean) onto freshly fetched
   * origin main, in place -- the branch's tip moves to carry its commits replayed on current main. Called when
   * `land` failed because the squash itself conflicted (a plain sequential rebase can succeed where a single
   * whole-diff squash merge does not): the next `land` call sees the rebased tip.
   */
  rebaseOntoMain(branch: string, dir: string): Promise<RebaseResult>;
  /** Whether `dir` is still paused mid-rebase (unresolved conflicts left by `rebaseOntoMain`, or a resolution session that did not finish). */
  rebaseInProgress(dir: string): Promise<boolean>;
  /** Abort a rebase paused in `dir`, restoring its branch to the tip it had before `rebaseOntoMain`; a no-op if none is in progress. */
  abortRebase(dir: string): Promise<void>;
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
  branchStats(branch: string): Promise<{ firstCommitAt: string; commitCount: number } | undefined>;
  /**
   * Origin's just-fetched main sha when the repo has an origin, else local main's own (bw-eptd.9): the same
   * fresh-main base every other read in this file uses. Keys a park decision's baseline lookup and the
   * `parked_on` metadata a parked bead carries.
   */
  mainSha(): Promise<string>;
}

export interface MergeQueueDeps {
  backend: QueueBackend;
  git: QueueGit;
  /**
   * The checkout the refinery check runs in; undefined when the bead records no worktree. `tag` is what the
   * test runs it starts record about who started them (bw-eawb: `source: 'queue'` and this bead's id;
   * `verifyWorkspace.ts` `runLogEnv`).
   */
  workspaceFor(issue: Issue, tag?: RunTag): VerifyWorkspace | undefined;
  commands: readonly string[];
  /** Called with a line for each bead that merged, went stuck, or could not be cleaned up. */
  report?(message: string): void;
  /** The cockpit event log (bw-vayz.3): a `state` event when a bead is merged or stuck, `conflict` when a rebase conflict is found (bw-vzhd.12), and `conflict-resolved` for AC5. */
  events?: EventSink;
  /**
   * How many times a land rejected because `main` moved is retried (bw-hvjk, AC1); default 3
   * (`preferences.ts` `DEFAULT_MERGE_LAND_RETRIES`). Read fresh at each land attempt.
   */
  landRetries?(): number;
  /**
   * Launch one resolution session scoped to `conflicts`, in `dir`, and wait for it to exit (bw-hvjk, AC3): it
   * investigates both sides (the bead's own description and handoff summary are its intent; `git log`/`git
   * show` on main covers the other side), resolves the conflicting files, `git add`s them and runs `git rebase
   * --continue` itself -- repeating if a later commit then conflicts too. Never pushes, merges or closes (its
   * own narrower permission set, independent of the bead session's). Never throws (best effort): the queue
   * decides whether it worked by re-checking `git.rebaseInProgress` afterward, not this call's return.
   * Undefined: a rebase conflict always goes straight to Stuck (no auto-resolution configured).
   */
  resolveConflict?(issue: Issue, conflicts: readonly string[], dir: string): Promise<ResolutionReport | void>;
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
}

export type QueueOutcome =
  | { kind: 'merged'; id: string; commit: string; warning?: string }
  | { kind: 'cleanup-pending'; id: string; commit: string; message: string }
  | { kind: 'stuck'; id: string; reason: string }
  | { kind: 'parked'; id: string; mainSha: string }
  | { kind: 'error'; id: string; message: string };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Matches `QueueGit.land`'s own `push of <mainRef> failed: ...` reason (mergeGit.ts, and the fake's equivalent): a land whose squash reached a fresh fetch cleanly but whose push was then rejected -- main moved again between this land's own fetch and its push (bw-hvjk, AC1). */
const PUSH_RACE_FAILURE = /^push of .+ failed:/;
/** Matches `QueueGit.land`'s own `squash of <branch> onto <mainRef> failed: ...<conflict>...` reason: the squash itself conflicted against the freshly fetched base (bw-hvjk, AC2/AC3), as opposed to an unrelated squash failure (an unknown branch, a fetch error surfaced the same way). */
const SQUASH_CONFLICT_FAILURE = /^squash of .+ failed:.*conflict/i;

const DEFAULT_LAND_RETRIES = 3; // keep in sync with preferences.ts DEFAULT_MERGE_LAND_RETRIES

export class MergeQueue {
  private running: Promise<QueueOutcome[]> | undefined;
  private trailing: readonly Issue[] | undefined;

  constructor(private readonly deps: MergeQueueDeps) {}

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
  async cleanupFacts(issue: Issue): Promise<{ mergedOnMain: boolean; worktreeDirty: boolean }> {
    const { git } = this.deps;
    const commit = text(issue.metadata?.[META_MERGED_COMMIT]);
    const dir = text(issue.metadata?.git_worktree_path);
    return {
      mergedOnMain: commit !== '' && (await git.isOnMain(commit)),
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
    await backend.removeLabel(id, LABEL_CLEANUP_PENDING);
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
  async unlabeledCleanupFacts(issue: Issue): Promise<{ hasLeftover: boolean; commit?: string; worktreeDirty: boolean }> {
    const { git } = this.deps;
    const dir = text(issue.metadata?.git_worktree_path);
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    const hasLeftover = (dir !== '' && (await git.worktreeExists(dir))) || (await git.branchExists(branch));
    if (!hasLeftover) {
      return { hasLeftover: false, worktreeDirty: false };
    }
    const recorded = text(issue.metadata?.[META_MERGED_COMMIT]);
    const commit = recorded !== '' && (await git.isOnMain(recorded)) ? recorded : await git.branchMergedTip(branch);
    const worktreeDirty = dir !== '' && (await git.worktreeDirty(dir));
    return { hasLeftover, commit, worktreeDirty };
  }

  /**
   * Finishes what the reconciler's `mark-cleanup-pending` proposal decided (bw-ftbk): re-reads the
   * bead and re-derives `unlabeledCleanupFacts` itself rather than trusting the caller's possibly
   * stale snapshot (the same idiom `retryCleanup` already uses). Silently does nothing when the
   * bead is no longer closed-and-unlabeled (something else already handled it) or no longer has a
   * leftover to clean up; throws -- so the reconciler backs off and retries -- when it still has
   * one but is not (or no longer) safely markable.
   */
  async markUnlabeledCleanupPending(id: string): Promise<void> {
    const { backend } = this.deps;
    const issue = await backend.show(id);
    if (issue.status !== 'closed' || (issue.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
      return;
    }
    const facts = await this.unlabeledCleanupFacts(issue);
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
  private async cleanup(issue: Issue): Promise<void> {
    const { git } = this.deps;
    const dir = text(issue.metadata?.git_worktree_path);
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    if (dir !== '') {
      await git.removeWorktree(dir);
    }
    await git.removeBranch(branch);
    await git.removeVerifyLogs(issue.id);
  }

  private async pass(issues: readonly Issue[], done: ReadonlySet<string>): Promise<QueueOutcome[]> {
    // Hold (bw-eptd.5): a held dispatch-merging bead is skipped, same as the reconciler, the wait queue and the
    // stall monitor; Release re-derives whether it still belongs in the queue.
    const queued = issues
      .filter((i) => !done.has(i.id) && i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING) && !isHeld(i))
      .sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '￿'));
    const outcomes: QueueOutcome[] = [];
    for (const issue of queued) {
      let outcome: QueueOutcome;
      try {
        outcome = await this.one(issue.id);
      } catch (e) {
        outcome = { kind: 'error', id: issue.id, message: e instanceof Error ? e.message : String(e) };
      }
      outcomes.push(outcome);
      this.deps.report?.(describe(outcome));
    }
    return outcomes;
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

    const ws = this.deps.workspaceFor(issue, { source: 'queue', beads: [id] });
    if (!ws) {
      return this.stuck(issue, `${id} records no git_worktree_path, so there is no checkout to verify`);
    }

    const branch = text(meta.git_branch) || `bead/${id}`;
    const summary = text(meta.summary);
    const subject = `${issue.title} (${id})`;
    const message = `${subject}${summary === '' ? '' : `\n\n${summary}`}`;
    const dir = text(meta.git_worktree_path);

    const result = await this.reverify(issue, ws);
    let preLandAutoResolved: string[] | undefined;
    if (!result.passed) {
      // bw-vwgq.3: this check already rebases onto main (in a temporary checkout) before anything else runs, so a
      // conflicting branch usually fails right here rather than at the squash below -- give it the same rebase/
      // resolve/reverify recovery `landWithRecovery` gives a squash conflict, but only when a rebase conflict is
      // the *only* thing that failed; any other failure (acceptance, rerun, ...) goes straight to Stuck as before.
      const failed = result.checks.filter((c) => !c.ok);
      if (failed.length !== 1 || failed[0].name !== 'rebase' || dir === '') {
        const parked = await this.tryPark(issue, failed);
        if (parked) {
          return parked;
        }
        return this.stuck(issue, `merge queue check failed: ${result.reason ?? result.label}`, JSON.stringify({ ...result, at: new Date().toISOString() }), result.waitingReason);
      }
      const resolved = await this.rebaseAndResolve(issue, branch, dir, ws);
      if (!resolved.ok) {
        return this.stuck(issue, `merge queue check failed: ${resolved.reason}`, JSON.stringify({ ...result, at: new Date().toISOString() }), 'conflict');
      }
      preLandAutoResolved = resolved.autoResolvedConflicts;
    }

    const landing = await this.landWithRecovery(issue, branch, message, ws, dir);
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
      return this.stuck(issue, `merge queue could not land ${id}: ${landing.reason}`);
    }
    // Stamped before the reachability check below: land() already pushed this commit to origin, so this is
    // the source of truth a retried pass can self-heal from even if that check itself throws (bw-vwgq.1).
    // Mirrored onto the in-memory `issue` so `finish` below sees it is already set and does not write it twice.
    await backend.setMetadata(id, META_MERGED_COMMIT, landing.commit);
    issue.metadata = { ...issue.metadata, [META_MERGED_COMMIT]: landing.commit };
    if (!(await git.isOnMain(landing.commit))) {
      throw new Error(`${id}: squash commit ${landing.commit} is not on main after landing; branch and worktree kept`);
    }
    const autoResolvedConflicts = [...(preLandAutoResolved ?? []), ...(landing.autoResolvedConflicts ?? [])];
    if (autoResolvedConflicts.length > 0) {
      await backend.setMetadata(id, META_AUTO_RESOLVED_CONFLICT, JSON.stringify({ files: autoResolvedConflicts, at: new Date().toISOString() }));
      await this.deps.events?.record(id, { kind: 'conflict-resolved', files: autoResolvedConflicts });
    }
    return this.finish(issue, landing.commit, landing.warning);
  }

  /**
   * `checkBead`, wrapped in a `re-verify` step started/ended pair (bw-ajwn.3, docs/design/progress.md): the one
   * place every refinery check in this file goes through, so the bead's timeline shows an observed entry for
   * each one -- the first check in `one()` and the two re-checks `rebaseAndResolve` runs after a rebase.
   */
  private async reverify(issue: Issue, ws: VerifyWorkspace) {
    const id = issue.id;
    await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'started' });
    // Merge with override (bw-eptd.4): the checks the human overrode are skipped; the rebase and every other check run.
    const overridden = overriddenChecks(issue);
    const result = withOverride(await checkBead(issue, ws, { commands: this.deps.commands, skipRerun: overridden.includes('rerun') }), overridden);
    await this.deps.events?.record(id, { kind: 'step', step: 're-verify', edge: 'ended', outcome: result.passed ? 'passed' : 'failed', ...(result.reason ? { detail: boundReason(result.reason) } : {}) });
    return result;
  }

  /**
   * Rebase `branch` onto main in its own worktree (`dir`) and, if that itself conflicts, hand it to one
   * resolution session (bw-hvjk's land-recovery step 2/3, bw-vwgq.3's pre-land step reuse it the same way): `ok:
   * true` means `dir`'s branch tip is now rebased cleanly and re-verified (`autoResolvedConflicts` set only when a
   * resolution session, not a plain rebase, did the work); `ok: false` means `main` is untouched and any paused
   * rebase in `dir` has been aborted.
   */
  private async rebaseAndResolve(
    issue: Issue,
    branch: string,
    dir: string,
    ws: VerifyWorkspace,
  ): Promise<{ ok: true; autoResolvedConflicts?: string[] } | { ok: false; reason: string }> {
    const { git } = this.deps;
    const id = issue.id;
    await this.deps.events?.record(id, { kind: 'step', step: 'rebase', edge: 'started' });
    const rebase = await git.rebaseOntoMain(branch, dir);
    await this.deps.events?.record(id, { kind: 'step', step: 'rebase', edge: 'ended', outcome: rebase.ok ? 'passed' : 'failed', ...(rebase.ok ? {} : { detail: boundReason(rebase.reason) }) });
    if (rebase.ok) {
      const reverify = await this.reverify(issue, ws);
      if (!reverify.passed) {
        return { ok: false, reason: `rebased onto main but verify failed: ${reverify.reason ?? reverify.label}` };
      }
      return { ok: true };
    }
    if (rebase.conflicts.length === 0) {
      return { ok: false, reason: rebase.reason };
    }
    await this.deps.events?.record(id, { kind: 'conflict', files: [...rebase.conflicts] });
    if (!this.deps.resolveConflict) {
      await git.abortRebase(dir);
      return { ok: false, reason: `rebase conflicts in: ${rebase.conflicts.join(', ')}` };
    }
    await this.deps.events?.record(id, { kind: 'step', step: 'resolve-conflict', edge: 'started' });
    const report = await this.deps.resolveConflict(issue, rebase.conflicts, dir);
    const stillRebasing = await git.rebaseInProgress(dir);
    await this.deps.events?.record(id, { kind: 'step', step: 'resolve-conflict', edge: 'ended', outcome: stillRebasing ? 'failed' : 'passed' });
    if (stillRebasing) {
      await git.abortRebase(dir);
      return { ok: false, reason: `rebase conflicts in: ${rebase.conflicts.join(', ')}; auto-resolution attempted${report ? `: ${describeResolution(report)}` : ''}` };
    }
    const reverify = await this.reverify(issue, ws);
    if (!reverify.passed) {
      return { ok: false, reason: `auto-resolved rebase conflicts in: ${rebase.conflicts.join(', ')}, but verify failed afterward: ${reverify.reason ?? reverify.label}` };
    }
    return { ok: true, autoResolvedConflicts: [...rebase.conflicts] };
  }

  /**
   * `git.land`, retried and recovered from, up to the point the bead actually merges or is given up on (bw-hvjk):
   *
   * - A push rejected because `main` moved (AC1): retried -- a fresh `land` call re-fetches, re-squashes and
   *   re-pushes from scratch -- up to `landRetries` (default 3) attempts total, in this call.
   * - A squash that conflicted against the freshly fetched base (AC2/AC3): the bead's real branch is rebased in
   *   its own worktree (at most once per call) and, on success, re-verified before `land` is tried again -- the
   *   rebased tip is what verify checks, not the pre-rebase one. A rebase that itself conflicts launches one
   *   resolution session (`resolveConflict`, if configured); if that finishes the rebase (no longer
   *   `rebaseInProgress`), the result is re-verified the same way and `autoResolvedConflicts` names the files.
   * - Anything else (a fetch failure, an empty squash, no `resolveConflict` configured, a rebase or resolution
   *   that did not finish, or a post-rebase/-resolution reverify failing): `landed: false` with the reason: `main`
   *   untouched, and a paused rebase is aborted first so the worktree and branch are left clean.
   */
  private async landWithRecovery(
    issue: Issue,
    branch: string,
    message: string,
    ws: VerifyWorkspace,
    dir: string,
  ): Promise<{ landed: true; commit: string; warning?: string; autoResolvedConflicts?: string[] } | { landed: false; reason: string }> {
    const { git } = this.deps;
    const id = issue.id;
    const cap = Math.max(1, this.deps.landRetries?.() ?? DEFAULT_LAND_RETRIES);
    let rebaseAttempted = false; // at most one real-worktree rebase (and one resolution session) per call
    let autoResolvedConflicts: string[] | undefined;

    for (let attempt = 1; ; attempt++) {
      // `land` does the squash and the push in one call (mergeGit.ts); reported as two steps here since that is
      // how a human reasons about a landing attempt (bw-ajwn.3) -- `squash` is the whole call's outcome except
      // when it is specifically a push failure, in which case the squash itself is known to have gone through.
      await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'started' });
      const land = await git.land(branch, message);
      if (!land.ok && SQUASH_CONFLICT_FAILURE.test(land.reason)) {
        await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'failed', detail: boundReason(land.reason) });
        if (dir === '' || rebaseAttempted) {
          return { landed: false, reason: land.reason };
        }
        rebaseAttempted = true;
        const resolved = await this.rebaseAndResolve(issue, branch, dir, ws);
        if (!resolved.ok) {
          return { landed: false, reason: resolved.reason };
        }
        if (resolved.autoResolvedConflicts) {
          autoResolvedConflicts = resolved.autoResolvedConflicts;
        }
        continue; // land again on the rebased tip
      }
      await this.deps.events?.record(id, { kind: 'step', step: 'squash', edge: 'ended', outcome: 'passed' });
      await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'started' });
      if (land.ok) {
        await this.deps.events?.record(id, { kind: 'step', step: 'push', edge: 'ended', outcome: 'passed' });
        return { landed: true, commit: land.commit, warning: land.warning, ...(autoResolvedConflicts ? { autoResolvedConflicts } : {}) };
      }
      const pushRace = PUSH_RACE_FAILURE.test(land.reason);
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

  /**
   * The commit is on main and recorded: close, then clean up. Cleanup failure only labels the closed bead. A
   * `close` rejection (e.g. the bead is still blocked by an open dependency) leaves the land on main untouched
   * but must not leave the bead silently `dispatch-merging` (bw-tugd): it goes to Needs You instead, same as
   * any other stuck bead, with the close error as the failure reason.
   */
  private async finish(issue: Issue, commit: string, warning?: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    const id = issue.id;
    if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {
      await backend.setMetadata(id, META_MERGED_COMMIT, commit);
    }
    await this.recordBranchStats(issue);
    await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'started' });
    try {
      await backend.close(id, `Merged to main in ${commit} by the merge queue (squash).`);
    } catch (e) {
      await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'ended', outcome: 'failed' });
      return this.stuck(issue, `${id}: merged to main in ${commit}, but bd close failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.deps.events?.record(id, { kind: 'step', step: 'close', edge: 'ended', outcome: 'passed' });
    await backend.removeLabel(id, LABEL_MERGING);
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
    await this.deps.closeSession?.(id).catch(() => undefined);
    try {
      await this.cleanup(issue);
    } catch (e) {
      await backend.addLabel(id, LABEL_CLEANUP_PENDING);
      return { kind: 'cleanup-pending', id, commit, message: e instanceof Error ? e.message : String(e) };
    }
    return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }) };
  }

  /**
   * `first_commit_at` / `branch_commit_count` (bw-bnak): read off the bead's own branch while it still exists --
   * called from `finish()`, before `cleanup()` deletes it. A failure to compute them (`git.branchStats` returning
   * `undefined`, or throwing) is recorded as absent and never blocks the merge.
   */
  private async recordBranchStats(issue: Issue): Promise<void> {
    const { backend, git } = this.deps;
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    let stats: { firstCommitAt: string; commitCount: number } | undefined;
    try {
      stats = await git.branchStats(branch);
    } catch {
      stats = undefined;
    }
    if (!stats) {
      return;
    }
    await backend.setMetadata(issue.id, META_FIRST_COMMIT_AT, stats.firstCommitAt);
    await backend.setMetadata(issue.id, META_BRANCH_COMMIT_COUNT, String(stats.commitCount));
  }

  /**
   * Whether `failed` (the re-check's own failed checks) is tests already failing on `main` itself, not this
   * bead's own doing (bw-eptd.9 AC1/AC3): only when the sole failure is `rerun` (handoff, acceptance, rebase,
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
    await backend.setMetadata(issue.id, META_PARKED_ON, sha);
    await backend.relabel(issue.id, LABEL_PARKED, [LABEL_MERGING]);
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'parked' });
    return { kind: 'parked', id: issue.id, mainSha: sha };
  }

  /** Needs-you: main is untouched; the reason is recorded, `dispatch-waiting` (`why`, bw-eptd.3) replaces `dispatch-merging`. */
  private async stuck(issue: Issue, reason: string, verify?: string, why: WaitingReason = 'checks-failed'): Promise<QueueOutcome> {
    const { backend } = this.deps;
    if (verify !== undefined) {
      await backend.setMetadata(issue.id, META_VERIFY, verify);
    }
    await backend.setMetadata(issue.id, META_FAILURE_REASON, reason);
    await markWaiting(backend, issue.id, why, [LABEL_MERGING]);
    const bounded = boundReason(reason);
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'failed', ...(bounded ? { reason: bounded } : {}) });
    return { kind: 'stuck', id: issue.id, reason };
  }
}

/** Why a resolution session left the rebase unfinished (bw-jbnb.5): its exit code, its closing words, and where its full log is. */
function describeResolution(r: ResolutionReport): string {
  const log = r.logPath === undefined ? '' : ` (full log: ${r.logPath})`;
  return `resolver exited ${r.exitCode} without finishing the rebase${log}; its output ended: ${r.outputTail === '' ? '(no output)' : r.outputTail}`;
}

function describe(o: QueueOutcome): string {
  switch (o.kind) {
    case 'merged':
      return `${o.id}: merged to main in ${o.commit}.${o.warning === undefined ? '' : ` Warning: ${o.warning}`}`;
    case 'cleanup-pending':
      return `${o.id}: merged in ${o.commit}, but cleanup did not finish: ${o.message}`;
    case 'stuck':
      return `${o.id}: stuck, not merged. ${o.reason}`;
    case 'parked':
      return `${o.id}: parked, main (${o.mainSha}) is already failing the same tests.`;
    case 'error':
      return `Merge queue: ${o.id} failed: ${o.message}`;
  }
}
