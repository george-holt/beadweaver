/**
 * Batch merge queue (bw-bqxx, Bors-style): several `dispatch-merging` beads checked together on
 * one temporary staging branch instead of one rerun per bead. Each candidate first passes the
 * cheap per-bead checks (handoff, acceptance, merge onto the ref, test-integrity — `checkBead` with
 * `skipRerun`); the survivors are squashed onto one chain and the configured build/test commands
 * run ONCE against its tip. On pass the whole chain lands as separate squash commits and `main`
 * advances only then. On failure, bisection narrows to the bead(s) whose inclusion makes the batch
 * fail: it retests shrinking sub-chains (a passing sub-chain becomes the base for the next). A
 * subset with no bad bead in it always passes on its first check, so one bad bead among `n` costs
 * about `2*log2(n)+1` checks total (worse than `n` separate per-bead reruns for a very small
 * batch, far fewer once the batch is large) and ends up isolated while everyone else lands.
 *
 * Wired into the live queue (bw-vvke, B3): `MergeQueue` hands it groups of up to
 * `beadweaver.lite.mergeBatchSize` ready beads (default 1: off, every bead merges alone). Path-conditional
 * gate commands (`commandPaths`, bw-zgdn) apply per attempt: a command runs only when a bead in that
 * (sub-)batch touches its paths. `bw land --batch` uses it too.
 */

import { Issue } from '../backend/types';
import { LABEL_CLEANUP_PENDING, LABEL_MERGING, META_FAILURE_REASON, META_MERGED_COMMIT, META_PUSH_PENDING, META_REVIEW_APPROVAL, unapprovedReviewCriteria } from './conventions';
import { markWaiting, transition } from './lifecycle';
import { divergedReason, QueueBackend, QueueGit, QueueOutcome } from './mergeQueue';
import { touchesPaths } from './shadowRuns';
import { checkBead, CommandPaths, NO_VERIFY_COMMANDS_DETAIL, reviewCriteriaOf, VerifyWorkspace } from './verify';
import type { RemovalJudge } from './removalJudge';
import { CommandLimit, commandLimit, CommandTimeouts, RunTag, runLogEnv } from './verifyWorkspace';

/** `commit` is the squash itself; `kitCommit` (bw-wnaz) is the kit reinstall commit on top of it, present exactly when the squash touched `kit/`: the chain's tip is then `kitCommit`. */
export type SquashResult = { ok: true; commit: string; kitCommit?: string } | { ok: false; reason: string };

/** One temporary staging chain (bw-nnwt): candidates squashed onto it in turn, the checks run once against its tip. */
export interface BatchStaging {
  /** Squashes `branch` onto the chain's tip as one new commit; a conflict or an empty squash leaves the tip where it was. */
  squash(branch: string, message: string): Promise<SquashResult>;
  /** Runs each command once, in order, against the chain's current tip, with `env` added to its environment. */
  /** `timedOut`: the command was killed by its time limit with no test seen failing (bw-sxng). */
  run(commands: readonly string[], env: Record<string, string>, limit: number | ((command: string) => CommandLimit)): Promise<{ command: string; exitCode: number; timedOut?: true }[]>;
  /** Discards the staging checkout; the commits it made stay addressable by sha, so `landChain` can still take the tip. */
  dispose(): Promise<void>;
}

export type ChainLandResult = { ok: true; warning?: string; pushPending?: true; pushed?: true } | { ok: false; reason: string };

/**
 * The batch queue's git side (bw-nnwt), a port so its logic can run against an in-memory repository
 * (src/test/fakes/fakeRepo.ts) held to the real adapter (`gitBatchGit`, mergeGit.ts) by
 * src/test/contracts/batchGit.contract.ts. Cleanup and the already-landed check are the live queue's own.
 */
export interface BatchGit extends Pick<QueueGit, 'isOnMain' | 'removeWorktree' | 'removeBranch' | 'originBranch'> {
  /** origin's main tip, freshly fetched (local main when there is no origin); ok:false naming the fetch when it fails. */
  mainBase(): Promise<{ ok: true; sha: string } | { ok: false; reason: string }>;
  /** A staging chain starting at `base`. */
  stage(base: string): Promise<BatchStaging>;
  /** Pushes `tip` to origin's main (when there is an origin), then moves local main to it; a refused local fast-forward after the push is a warning. */
  landChain(tip: string): Promise<ChainLandResult>;
  /** The tree of `commit` (bw-unfy.3): what the chain tip's tree is, to compare with `landedTree`. */
  treeOf(commit: string): Promise<string>;
  /** The tree of main's tip as it now stands after `landChain` (origin's, freshly fetched, when there is an origin). */
  landedTree(): Promise<string>;
}

export interface BatchDeps {
  backend: QueueBackend;
  git: BatchGit;
  /** The per-bead cheap-check workspace (handoff/acceptance/merge/integrity); same shape the live queue uses. */
  workspaceFor(issue: Issue): VerifyWorkspace | undefined;
  commands: readonly string[];
  /** Per-command path filters (bw-zgdn): a command named here runs in an attempt only when a bead in it changed one of its paths. */
  commandPaths?: CommandPaths;
  /** The independent check for an unexplained removed test (bw-xrxu), used by the per-bead cheap checks (bw-ksjc). */
  judgeRemoval?: RemovalJudge;
  /** One limit for every command, overriding `commandTimeouts`. */
  timeoutMs?: number;
  /** The project's `gateTimeouts` (bw-nfrt): the batch check limits each command as verify does (`commandLimit`). */
  commandTimeouts?: CommandTimeouts;
  /** Called with a line per batch attempt and per bead that merged, went stuck, or could not be cleaned up. */
  report?(message: string): void;
}

interface Candidate {
  id: string;
  branch: string;
  message: string;
  /** Repo-relative paths the bead changes; read only when `commandPaths` is set. */
  changed: readonly string[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

interface BuildResult {
  tip: string;
  landed: { id: string; commit: string }[];
  excluded: { id: string; reason: string }[];
  passed: boolean;
  detail: string;
  /** Every failed command only ran out of time (bw-sxng). */
  timedOut?: true;
}

interface BuildCtx {
  git: BatchGit;
  limit: number | ((command: string) => CommandLimit);
  commands: readonly string[];
  commandPaths?: CommandPaths;
  /** The test slot the queue holds, passed to every command (bw-unfy.8). */
  env?: Readonly<Record<string, string>>;
}

/** The commands an attempt runs: every configured one, minus a path-filtered one no bead in `touched` reaches. */
function selectCommands(commands: readonly string[], commandPaths: CommandPaths | undefined, touched: readonly string[]): string[] {
  return commands.filter((c) => !commandPaths?.[c] || touchesPaths([...touched], commandPaths[c]));
}

/** The test-run tag of a batch check (bw-eawb): source `queue`, every bead squashed into the batch, in batch order. */
export function batchRunTag(landed: readonly { id: string }[], env?: Readonly<Record<string, string>>): RunTag {
  return { source: 'queue', beads: landed.map((l) => l.id), ...(env && Object.keys(env).length > 0 ? { env } : {}) };
}

/** One staging chain at `base`: squash every candidate onto it in order, then run the configured commands once against the tip. */
async function buildAndCheck(ctx: BuildCtx, base: string, candidates: readonly Candidate[]): Promise<BuildResult> {
  const staging = await ctx.git.stage(base);
  try {
    const landed: { id: string; commit: string; tip: string }[] = [];
    const excluded: { id: string; reason: string }[] = [];
    for (const c of candidates) {
      const r = await staging.squash(c.branch, c.message);
      if (r.ok) {
        landed.push({ id: c.id, commit: r.commit, tip: r.kitCommit ?? r.commit });
      } else {
        excluded.push({ id: c.id, reason: r.reason });
      }
    }
    if (landed.length === 0) {
      return { tip: base, landed, excluded, passed: true, detail: 'nothing to check: every candidate was excluded before the batch check' };
    }
    if (ctx.commands.length === 0) {
      return { tip: landed[landed.length - 1].tip, landed, excluded, passed: false, detail: NO_VERIFY_COMMANDS_DETAIL };
    }
    const landedIds = new Set(landed.map((l) => l.id));
    const selected = selectCommands(ctx.commands, ctx.commandPaths, candidates.filter((c) => landedIds.has(c.id)).flatMap((c) => c.changed));
    if (selected.length === 0) {
      return { tip: landed[landed.length - 1].tip, landed, excluded, passed: true, detail: 'no command selected by the changed paths' };
    }
    // bw-eawb: the run lines these commands append name every bead in this (sub-)batch, so a failure is attributable.
    const runs = await staging.run(selected, runLogEnv(batchRunTag(landed, ctx.env)), ctx.limit);
    const failed = runs.filter((r) => r.exitCode !== 0);
    return {
      tip: landed[landed.length - 1].tip,
      landed,
      excluded,
      passed: failed.length === 0,
      detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.command}\` exit ${r.exitCode}`).join('; '),
      ...(failed.length > 0 && failed.every((r) => r.timedOut) ? { timedOut: true as const } : {}),
    };
  } finally {
    await staging.dispose();
  }
}

interface Resolved {
  tip: string;
  landed: { id: string; commit: string }[];
  failed: { id: string; reason: string; timedOut?: true }[];
}

/**
 * Bisect `candidates` against `base`: build and test the whole set first; on failure split in
 * half, resolve the left half against `base`, then the right half against whatever the left half
 * actually landed. A set of one that fails is the culprit. Recursion bottoms out in O(n) worst
 * case but O(log n) batch checks for a single bad bead among many good ones.
 */
async function resolve(ctx: BuildCtx & { report?(message: string): void }, base: string, candidates: readonly Candidate[]): Promise<Resolved> {
  if (candidates.length === 0) {
    return { tip: base, landed: [], failed: [] };
  }
  const built = await buildAndCheck(ctx, base, candidates);
  ctx.report?.(`batch of ${candidates.length} (${candidates.map((c) => c.id).join(', ')}): ${built.passed ? 'passed' : 'failed'}`);
  if (built.passed) {
    return { tip: built.tip, landed: built.landed, failed: built.excluded };
  }
  if (built.timedOut) {
    // bw-sxng: a timeout points at no bead, so splitting the batch would only run into it again.
    return { tip: base, landed: [], failed: [...built.excluded, ...built.landed.map((l) => ({ id: l.id, reason: built.detail, timedOut: true as const }))] };
  }
  if (built.landed.length === 1) {
    return { tip: base, landed: [], failed: [...built.excluded, { id: built.landed[0].id, reason: built.detail }] };
  }
  const mid = Math.floor(built.landed.length / 2);
  const leftIds = new Set(built.landed.slice(0, mid).map((c) => c.id));
  const rightIds = new Set(built.landed.slice(mid).map((c) => c.id));
  const left = candidates.filter((c) => leftIds.has(c.id));
  const right = candidates.filter((c) => rightIds.has(c.id));
  const L = await resolve(ctx, base, left);
  const R = await resolve(ctx, L.tip, right);
  return { tip: R.tip, landed: [...L.landed, ...R.landed], failed: [...built.excluded, ...L.failed, ...R.failed] };
}

export class MergeBatch {
  constructor(private readonly deps: BatchDeps) {}

  /** Processes every `dispatch-merging` bead in `issues` as one batch. `env`: the test slot the queue holds (bw-unfy.8), handed to the gate commands. */
  async process(issues: readonly Issue[], env?: Readonly<Record<string, string>>): Promise<QueueOutcome[]> {
    const { backend, git } = this.deps;
    const outcomes: QueueOutcome[] = [];
    const candidates: Candidate[] = [];
    const byId = new Map<string, Issue>();

    const queued = issues
      .filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING))
      .sort((a, b) => (a.updatedAt ?? '￿').localeCompare(b.updatedAt ?? '￿'));

    for (const issue of queued) {
      const id = issue.id;
      byId.set(id, issue);
      try {
        const meta = issue.metadata ?? {};
        const landedAlready = text(meta[META_MERGED_COMMIT]);
        if (landedAlready !== '' && (await git.isOnMain(landedAlready))) {
          outcomes.push(await this.finish(issue, landedAlready));
          continue;
        }
        const unapproved = unapprovedReviewCriteria(reviewCriteriaOf(issue.acceptanceCriteria), meta[META_REVIEW_APPROVAL]);
        if (unapproved.length > 0) {
          outcomes.push(await this.stuck(issue, `${id} has [review] criteria not approved at Merge (no ${META_REVIEW_APPROVAL} for criterion ${unapproved.join(', ')}); nothing was merged`));
          continue;
        }
        const ws = this.deps.workspaceFor(issue);
        if (!ws) {
          outcomes.push(await this.stuck(issue, `${id} records no git_worktree_path, so there is no checkout to verify`));
          continue;
        }
        const result = await checkBead(issue, ws, { commands: this.deps.commands, skipRerun: true, ...(this.deps.judgeRemoval ? { judgeRemoval: this.deps.judgeRemoval } : {}) });
        if (!result.passed) {
          outcomes.push(await this.stuck(issue, `merge queue check failed: ${result.reason ?? result.label}`));
          continue;
        }
        const branch = text(meta.git_branch) || `bead/${id}`;
        const origin = await git.originBranch(branch); // bw-rkyk: never squash over someone else's push
        if (origin.kind === 'diverged') {
          outcomes.push(await this.stuck(issue, divergedReason(id, branch, origin)));
          continue;
        }
        const summary = text(meta.summary);
        const changed = this.deps.commandPaths ? (await ws.changedFiles()).map((f) => f.path) : [];
        candidates.push({ id, branch, message: `${issue.title} (${id})${summary === '' ? '' : `\n\n${summary}`}`, changed });
      } catch (e) {
        outcomes.push({ kind: 'error', id, message: e instanceof Error ? e.message : String(e) });
      }
    }

    if (candidates.length === 0) {
      return outcomes;
    }

    const base = await git.mainBase();
    if (!base.ok) {
      const reason = `merge queue could not start the batch: ${base.reason}`;
      for (const c of candidates) {
        outcomes.push(await this.stuck(byId.get(c.id) as Issue, reason));
      }
      return outcomes;
    }
    const ctx: BuildCtx & { report?(message: string): void } = {
      git,
      limit: this.deps.timeoutMs ?? ((command) => commandLimit(command, this.deps.commandTimeouts)),
      commands: this.deps.commands,
      commandPaths: this.deps.commandPaths,
      report: this.deps.report,
      env,
    };
    const { tip, landed, failed } = await resolve(ctx, base.sha, candidates);

    if (landed.length > 0) {
      const land = await git.landChain(tip);
      if (!land.ok) {
        for (const { id } of landed) {
          outcomes.push(await this.stuck(byId.get(id) as Issue, `merge queue could not land the batch: ${land.reason}`));
        }
      } else if (!(await this.landedTreeMatches(tip, outcomes, landed, byId))) {
        // parked above: the tree that landed is not the tree the batch tested (bw-unfy.3, bw-fpmn extended to batches)
      } else {
        for (const { id, commit } of landed) {
          await backend.setMetadata(id, META_MERGED_COMMIT, commit);
          outcomes.push(await this.finish(byId.get(id) as Issue, commit, land.warning, land.pushPending === true));
        }
      }
    }
    for (const { id, reason, timedOut } of failed) {
      const issue = byId.get(id) as Issue;
      outcomes.push(timedOut ? await this.stuck(issue, `merge queue batch check timed out, so nothing is known to be wrong with the bead; Merge again: ${reason}`, 'timed-out') : await this.stuck(issue, `merge queue batch check failed: ${reason}`));
    }

    return outcomes;
  }

  /** After a land: main's tip tree must equal the tested chain tip's tree; otherwise every bead of the batch is parked, none closed. */
  private async landedTreeMatches(tip: string, outcomes: QueueOutcome[], landed: readonly { id: string }[], byId: ReadonlyMap<string, Issue>): Promise<boolean> {
    const { git } = this.deps;
    let detail: string | undefined;
    try {
      const [tested, onMain] = [await git.treeOf(tip), await git.landedTree()];
      if (tested !== onMain) {
        detail = `main's tip tree ${onMain} is not the tree the batch tested ${tested} (main moved after the check, or the chain landed differently)`;
      }
    } catch (e) {
      detail = `could not compare the landed tree with the tested one: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (detail === undefined) {
      return true;
    }
    for (const { id } of landed) {
      outcomes.push(await this.stuck(byId.get(id) as Issue, `the batch was not verified as landed: ${detail}`));
    }
    return false;
  }

  private async cleanup(issue: Issue): Promise<void> {
    const dir = text(issue.metadata?.git_worktree_path);
    if (dir !== '') {
      await this.deps.git.removeWorktree(dir);
    }
    await this.deps.git.removeBranch(text(issue.metadata?.git_branch) || `bead/${issue.id}`);
  }

  private async finish(issue: Issue, commit: string, warning?: string, pushPending = false): Promise<QueueOutcome> {
    const { backend } = this.deps;
    const id = issue.id;
    if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {
      await backend.setMetadata(id, META_MERGED_COMMIT, commit);
    }
    if (pushPending) {
      await backend.setMetadata(id, META_PUSH_PENDING, commit);
    }
    await backend.close(id, `Merged to main in ${commit} by the batch merge queue (squash).`);
    await transition(backend, id, { from: LABEL_MERGING, to: null });
    if (pushPending) {
      return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }) }; // cleanup waits for the push
    }
    try {
      await this.cleanup(issue);
    } catch (e) {
      await transition(backend, id, { from: null, to: LABEL_CLEANUP_PENDING });
      return { kind: 'cleanup-pending', id, commit, message: e instanceof Error ? e.message : String(e) };
    }
    return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }) };
  }

  private async stuck(issue: Issue, reason: string, why: 'checks-failed' | 'timed-out' = 'checks-failed'): Promise<QueueOutcome> {
    const { backend } = this.deps;
    await markWaiting(backend, issue.id, why, [LABEL_MERGING], { [META_FAILURE_REASON]: reason });
    return { kind: 'stuck', id: issue.id, reason };
  }
}
