/**
 * The merge queue (docs/design/conventions.md#merge-mode, bw-rdcs.6): the only thing that lands
 * work on `main`. Beads the human merged (`dispatch-merging`) are processed one at a time: the
 * refinery check reruns against current main, the branch is squash-merged with the handoff summary
 * as the message and pushed, `merged_commit` is recorded, the bead closed, and its branch and
 * worktree removed. Any failure leaves `main` untouched and the bead `dispatch-failed` (retries
 * are bw-rdcs.5). Git, bd and the checkout are injected.
 */

import { Issue, IssueBackend } from '../backend/types';
import { LABEL_CLEANUP_PENDING, LABEL_FAILED, LABEL_MERGING, META_FAILURE_REASON, META_MERGED_COMMIT, META_REVIEW_APPROVAL, META_VERIFY, unapprovedReviewCriteria } from './conventions';
import type { EventSink } from './events';
import { checkBead, reviewCriteriaOf, VerifyWorkspace } from './verify';

export type QueueBackend = Pick<IssueBackend, 'show' | 'addLabel' | 'removeLabel' | 'setMetadata' | 'close'>;

export type LandResult = { ok: true; commit: string; warning?: string } | { ok: false; reason: string };

export interface QueueGit {
  /**
   * Squash `branch` onto main with `message`, push main, and move local main; on `ok: false` main is
   * untouched everywhere. A push that reaches origin is already a land: if moving the local main checkout
   * then fails (e.g. a dirty file the commit touches refuses a fast-forward), that is `ok: true` with a
   * `warning` describing it, never `ok: false` — the bead is not reverted by a local-only failure.
   */
  land(branch: string, message: string): Promise<LandResult>;
  isOnMain(commit: string): Promise<boolean>;
  /** The checkout at `dir` has uncommitted or untracked changes (removeWorktree would discard them); false when `dir` is gone. */
  worktreeDirty(dir: string): Promise<boolean>;
  removeWorktree(dir: string): Promise<void>;
  /** Delete the branch locally and on origin; absent branches are fine. */
  removeBranch(branch: string): Promise<void>;
  /** Remove this bead's verify-run logs (`verifyLogDir`, bw-fgum); a bead with none is fine. */
  removeVerifyLogs(id: string): Promise<void>;
}

export interface MergeQueueDeps {
  backend: QueueBackend;
  git: QueueGit;
  /** The checkout the refinery check runs in; undefined when the bead records no worktree. */
  workspaceFor(issue: Issue): VerifyWorkspace | undefined;
  commands: readonly string[];
  /** Called with a line for each bead that merged, went stuck, or could not be cleaned up. */
  report?(message: string): void;
  /** The cockpit event log (bw-vayz.3): a `state` event when a bead is merged or stuck. */
  events?: EventSink;
}

export type QueueOutcome =
  | { kind: 'merged'; id: string; commit: string; warning?: string }
  | { kind: 'cleanup-pending'; id: string; commit: string; message: string }
  | { kind: 'stuck'; id: string; reason: string }
  | { kind: 'error'; id: string; message: string };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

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
    const queued = issues
      .filter((i) => !done.has(i.id) && i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING))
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

    const ws = this.deps.workspaceFor(issue);
    if (!ws) {
      return this.stuck(issue, `${id} records no git_worktree_path, so there is no checkout to verify`);
    }
    const result = await checkBead(issue, ws, { commands: this.deps.commands });
    if (!result.passed) {
      return this.stuck(issue, `merge queue check failed: ${result.reason ?? result.label}`, JSON.stringify({ ...result, at: new Date().toISOString() }));
    }

    const branch = text(meta.git_branch) || `bead/${id}`;
    const summary = text(meta.summary);
    const land = await git.land(branch, `${issue.title} (${id})${summary === '' ? '' : `\n\n${summary}`}`);
    if (!land.ok) {
      return this.stuck(issue, `merge queue could not land ${id}: ${land.reason}`);
    }
    if (!(await git.isOnMain(land.commit))) {
      throw new Error(`${id}: squash commit ${land.commit} is not on main after landing; branch and worktree kept`);
    }
    await backend.setMetadata(id, META_MERGED_COMMIT, land.commit);
    return this.finish(issue, land.commit, land.warning);
  }

  /** The commit is on main and recorded: close, then clean up. Cleanup failure only labels the closed bead. */
  private async finish(issue: Issue, commit: string, warning?: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    const id = issue.id;
    if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {
      await backend.setMetadata(id, META_MERGED_COMMIT, commit);
    }
    await backend.close(id, `Merged to main in ${commit} by the merge queue (squash).`);
    await backend.removeLabel(id, LABEL_MERGING);
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
    try {
      await this.cleanup(issue);
    } catch (e) {
      await backend.addLabel(id, LABEL_CLEANUP_PENDING);
      return { kind: 'cleanup-pending', id, commit, message: e instanceof Error ? e.message : String(e) };
    }
    return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }) };
  }

  /** Needs-you: main is untouched; the reason is recorded, `dispatch-failed` replaces `dispatch-merging`. */
  private async stuck(issue: Issue, reason: string, verify?: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    if (verify !== undefined) {
      await backend.setMetadata(issue.id, META_VERIFY, verify);
    }
    await backend.setMetadata(issue.id, META_FAILURE_REASON, reason);
    await backend.addLabel(issue.id, LABEL_FAILED);
    await backend.removeLabel(issue.id, LABEL_MERGING);
    await this.deps.events?.record(issue.id, { kind: 'state', to: 'failed' });
    return { kind: 'stuck', id: issue.id, reason };
  }
}

function describe(o: QueueOutcome): string {
  switch (o.kind) {
    case 'merged':
      return `${o.id}: merged to main in ${o.commit}.${o.warning === undefined ? '' : ` Warning: ${o.warning}`}`;
    case 'cleanup-pending':
      return `${o.id}: merged in ${o.commit}, but cleanup did not finish: ${o.message}`;
    case 'stuck':
      return `${o.id}: stuck, not merged. ${o.reason}`;
    case 'error':
      return `Merge queue: ${o.id} failed: ${o.message}`;
  }
}
