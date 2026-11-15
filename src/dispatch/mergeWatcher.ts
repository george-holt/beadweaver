/**
 * Merge watcher (docs/design/conventions.md#lifecycle): when a held bead's branch has reached
 * `main`, close it citing the merge commit if it was `dispatch-needs-merge` (verify passed);
 * otherwise flag it "merged, acceptance criteria not confirmed" for the attention inbox.
 * Git and bd are injected; the real git adapter is separate.
 */

import { Issue, IssueBackend } from '../backend/types';
import type { EventSink } from './events';
import { isDispatchLabel, LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_PR_OPEN, META_FAILURE_REASON, META_MERGED_COMMIT, META_MERGED_UNVERIFIED, META_PR_URL } from './conventions';
import { markCleanupPending, markWaiting, transition } from './lifecycle';
import type { PrHost } from './prLanding';

export interface MergeGit {
  /**
   * The commit on `main` that carries the branch's own work, or undefined when the branch is
   * missing or has not reached `main`. A branch with no commits of its own has not "merged".
   */
  mergeCommit(branch: string, knownTip?: string): Promise<string | undefined>;
  /**
   * Every local `bead/*` branch with its tip, in one spawn (bw-hkwc): a pass over many beads reads tips from this snapshot
   * and hands each to `mergeCommit` instead of one `rev-parse` per bead. Absent or throwing: per-branch reads.
   */
  branchTips?(): Promise<ReadonlyMap<string, string>>;
  /**
   * Whether `commit` is reachable from `main`. The merge queue squashes, so its work is on main
   * under a commit the branch never reaches; the bead's `merged_commit` is what ties them.
   */
  isOnMain?(commit: string): Promise<boolean>;
}

/** `show`, when given, re-reads a bead before the watcher finishes a queue-landed close (bw-qyfp). */
export type MergeBackend = Pick<IssueBackend, 'close' | 'removeLabel' | 'addLabel' | 'relabel' | 'setMetadata'> & Partial<Pick<IssueBackend, 'show'>>;

/** The merge queue, as far as the watcher needs it: while it runs a pass it owns every `dispatch-merging` bead. */
export interface MergeQueueOwner {
  busy(): boolean;
}

export type MergeOutcome =
  | { kind: 'closed'; id: string; commit: string }
  | { kind: 'flagged'; id: string; commit: string; message: string }
  | { kind: 'stuck'; id: string; commit: string; reason: string }
  | { kind: 'error'; id: string; message: string };

/** The worktree hooks stamp `git_branch`; `bead/<id>` is their deterministic default. */
function branchOf(issue: Issue): string {
  const stamped = issue.metadata?.git_branch;
  return typeof stamped === 'string' && stamped !== '' ? stamped : `bead/${issue.id}`;
}

/** The slice of the PR host the watcher follows a PR with (`PrHost.state`). */
export type PrFollower = Pick<PrHost, 'state'>;

/**
 * One PR-open bead (bw-dfsv.7). OPEN: nothing. MERGED: close with `merged_commit` = the PR's merge commit and mark the
 * worktree/branch cleanup, as after a queue merge. CLOSED unmerged: Waiting on you, naming the PR. A gh failure, or a
 * MERGED answer with no merge commit, changes nothing (the next pass asks again).
 */
async function followPullRequest(issue: Issue, backend: MergeBackend, prs: PrFollower, events?: EventSink): Promise<MergeOutcome | undefined> {
  const url = issue.metadata?.[META_PR_URL];
  if (typeof url !== 'string' || url === '') {
    return undefined;
  }
  const pr = await prs.state(url);
  if (pr.state === 'MERGED' && pr.mergeCommit) {
    await backend.setMetadata(issue.id, META_MERGED_COMMIT, pr.mergeCommit);
    await backend.close(issue.id, `Merged to main in ${pr.mergeCommit} through pull request ${url}.`);
    await transition(backend, issue.id, { from: LABEL_PR_OPEN, to: null });
    await markCleanupPending(backend, issue.id, pr.mergeCommit, pr.mergeCommit);
    await events?.record(issue.id, { kind: 'state', to: 'merged' });
    return { kind: 'closed', id: issue.id, commit: pr.mergeCommit };
  }
  if (pr.state === 'CLOSED') {
    const reason = `${issue.id}: pull request ${url} was closed without being merged. Reopen it on GitHub, or Retry to open a new one.`;
    await markWaiting(backend, issue.id, 'checks-failed', [LABEL_PR_OPEN], { [META_FAILURE_REASON]: reason });
    await events?.record(issue.id, { kind: 'state', to: 'failed', reason });
    return { kind: 'stuck', id: issue.id, commit: '', reason };
  }
  return undefined;
}

/** @param held beads in a held state; those without a `dispatch-*` label are ignored */
export async function watchMerges(held: readonly Issue[], backend: MergeBackend, git: MergeGit, events?: EventSink, queue?: MergeQueueOwner, prs?: PrFollower): Promise<MergeOutcome[]> {
  const outcomes: MergeOutcome[] = [];
  let tips: ReadonlyMap<string, string> | null | undefined; // loaded lazily, once per pass; null = the snapshot failed
  for (const issue of held) {
    const labels = issue.labels ?? [];
    if (!labels.some(isDispatchLabel)) {
      continue;
    }
    try {
      // bw-dfsv.7: a Stealth bead whose PR is open follows the PR, not its branch (the PR landed a squash under another name).
      if (labels.includes(LABEL_PR_OPEN)) {
        const followed = prs ? await followPullRequest(issue, backend, prs, events) : undefined;
        if (followed) {
          outcomes.push(followed);
        }
        continue;
      }
      // The queue landed it (merged_commit on main) but did not get to close the bead: finish the close.
      // Guarded on LABEL_MERGING so a close failure below (which swaps it for dispatch-waiting) is not retried
      // forever on every later pass (bw-tugd).
      const queued = issue.metadata?.[META_MERGED_COMMIT];
      if (labels.includes(LABEL_MERGING) && typeof queued === 'string' && queued !== '' && (await git.isOnMain?.(queued))) {
        // bw-qyfp: the queue's own `merged_commit` write changes the snapshot, so this pass can run while the queue
        // is mid-`finish()` (or after it, on a snapshot read before its close): both then stamped `merged`. While
        // the queue runs it owns the bead -- its own recovery finishes a landed one -- and a fresh read must still
        // show it open and merging. Residual: a queue pass starting during this close's own await.
        const fresh = backend.show ? await backend.show(issue.id) : issue;
        if (fresh.status === 'closed' || !(fresh.labels ?? []).includes(LABEL_MERGING) || queue?.busy()) {
          continue;
        }
        try {
          await backend.close(issue.id, `Merged to main in ${queued} by the merge queue.`);
        } catch (e) {
          const reason = `${issue.id}: merged to main in ${queued}, but bd close failed: ${e instanceof Error ? e.message : String(e)}`;
          await markWaiting(backend, issue.id, 'checks-failed', [LABEL_MERGING], { [META_FAILURE_REASON]: reason });
          await events?.record(issue.id, { kind: 'state', to: 'failed' });
          outcomes.push({ kind: 'stuck', id: issue.id, commit: queued, reason });
          continue;
        }
        await transition(backend, issue.id, { from: LABEL_MERGING, to: null });
        // This close bypasses the merge queue's own `finish()`, so nothing has removed the bead's
        // worktree/branch yet (bw-ftbk): mark it for the reconciler's R3 to pick up.
        await markCleanupPending(backend, issue.id, queued, queued);
        await events?.record(issue.id, { kind: 'state', to: 'merged' });
        outcomes.push({ kind: 'closed', id: issue.id, commit: queued });
        continue;
      }
      const branch = branchOf(issue);
      let tip: string | undefined;
      if (branch.startsWith('bead/') && git.branchTips) {
        tips ??= await git.branchTips().catch(() => null);
        if (tips) {
          tip = tips.get(branch);
          if (tip === undefined) {
            continue; // not a local branch: nothing to have merged
          }
        }
      }
      const commit = await git.mergeCommit(branch, tip);
      if (commit === undefined) {
        continue;
      }
      // bw-avaq: the queue's squash reaches main before it records `merged_commit`. While it runs a pass it owns
      // every dispatch-merging bead and will record the commit and close it, so this is not a merge made outside
      // the queue: flagging it "acceptance criteria not confirmed" would be a false alarm on a verified bead.
      if (labels.includes(LABEL_MERGING) && queue?.busy()) {
        continue;
      }
      if (labels.includes(LABEL_NEEDS_MERGE)) {
        // Closing leaves the held state (held = in_progress + dispatch label); drop the label after.
        await backend.close(issue.id, `Merged to main in ${commit}; verified before handoff (dispatch-needs-merge).`);
        await transition(backend, issue.id, { from: LABEL_NEEDS_MERGE, to: null });
        // This close bypasses the merge queue's own `finish()`, so nothing has removed the bead's
        // worktree/branch yet (bw-ftbk): mark it for the reconciler's R3 to pick up.
        const recorded = issue.metadata?.[META_MERGED_COMMIT];
        await markCleanupPending(backend, issue.id, commit, typeof recorded === 'string' ? recorded : undefined);
        await events?.record(issue.id, { kind: 'state', to: 'merged' });
        outcomes.push({ kind: 'closed', id: issue.id, commit });
      } else {
        if (issue.metadata?.[META_MERGED_UNVERIFIED] === commit) {
          continue; // already flagged: stamping again would only re-trigger every watcher
        }
        await backend.setMetadata(issue.id, META_MERGED_UNVERIFIED, commit);
        outcomes.push({
          kind: 'flagged',
          id: issue.id,
          commit,
          message: `${issue.id}: merged, acceptance criteria not confirmed (in ${commit}).`,
        });
      }
    } catch (e) {
      outcomes.push({ kind: 'error', id: issue.id, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return outcomes;
}

/**
 * Runs `watchMerges` over the held beads of each snapshot. Passes never overlap (a change during
 * a pass queues one trailing pass), and a flagged or error outcome is reported once: a flagged bead
 * is stamped so the next pass skips it, an error is remembered until it changes or goes away.
 */
export interface MergeWatchTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const defaultTimers: MergeWatchTimers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
};

export class MergeWatch {
  private running: Promise<void> | undefined;
  private trailing: readonly Issue[] | undefined;
  private reportedErrors = new Map<string, string>();
  private pollHandle: unknown;

  /** @param report called with a human-readable line for each new flagged or error outcome */
  constructor(
    private readonly getBackend: () => MergeBackend | undefined,
    private readonly git: MergeGit,
    private readonly report: (message: string) => void,
    private readonly timers: MergeWatchTimers = defaultTimers,
    /** The cockpit event log (bw-vayz.3): a `merged` state event when the watcher closes a merged bead. */
    private readonly events?: EventSink,
    /** The merge queue (bw-qyfp): a queue-landed bead is left to the queue while it runs a pass. */
    private readonly queue?: MergeQueueOwner,
    /** bw-dfsv.7: follows PR-open beads' pull requests; absent where nothing lands by PR. */
    private readonly prs?: PrFollower,
  ) {}

  /**
   * Re-checks on an interval regardless of whether the bead snapshot changed (bw-gtnn): a plain
   * `git merge` of a held bead's branch writes no bead, so it never changes the snapshot's hash
   * and never fires the change event `check` is normally driven from. This is the safety net that
   * still catches it, within one interval.
   */
  startPoll(ms: number, getIssues: () => Promise<readonly Issue[]>): void {
    if (this.pollHandle === undefined) {
      this.pollHandle = this.timers.setInterval(() => void this.poll(getIssues), ms);
    }
  }

  /** One poll tick: read `getIssues` fresh and run a pass over it. Exposed for the scheduler and for tests. */
  async poll(getIssues: () => Promise<readonly Issue[]>): Promise<void> {
    try {
      await this.check(await getIssues());
    } catch {
      // an unreadable snapshot is the views' error to show, not the merge watcher's
    }
  }

  stopPoll(): void {
    if (this.pollHandle !== undefined) {
      this.timers.clearInterval(this.pollHandle);
      this.pollHandle = undefined;
    }
  }

  /** Resolves when the pass for `issues` (and any pass queued behind it) is done. */
  check(issues: readonly Issue[]): Promise<void> {
    if (this.running) {
      this.trailing = issues;
      return this.running;
    }
    const run = (async () => {
      try {
        let next: readonly Issue[] | undefined = issues;
        while (next) {
          this.trailing = undefined;
          await this.pass(next);
          next = this.trailing;
        }
      } finally {
        this.running = undefined;
      }
    })();
    this.running = run;
    return run;
  }

  private async pass(issues: readonly Issue[]): Promise<void> {
    const backend = this.getBackend();
    if (!backend) {
      return;
    }
    const held = issues.filter((i) => i.status !== 'closed');
    const outcomes = await watchMerges(held, backend, this.git, this.events, this.queue, this.prs);
    const stillFailing = new Map<string, string>();
    for (const o of outcomes) {
      if (o.kind === 'flagged') {
        this.report(o.message);
      } else if (o.kind === 'stuck') {
        this.report(`${o.id}: stuck, not merged. ${o.reason}`);
      } else if (o.kind === 'error') {
        stillFailing.set(o.id, o.message);
        if (this.reportedErrors.get(o.id) !== o.message) {
          this.report(`Merge check of ${o.id} failed: ${o.message}`);
        }
      }
    }
    this.reportedErrors = stillFailing;
  }
}
