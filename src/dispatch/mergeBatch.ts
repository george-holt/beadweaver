/**
 * Batch merge queue (bw-bqxx, Bors-style): several `dispatch-merging` beads checked together on
 * one temporary staging branch instead of one rerun per bead. Each candidate first passes the
 * cheap per-bead checks (handoff, acceptance, rebase onto main, test-integrity — `checkBead` with
 * `skipRerun`); the survivors are squashed onto one chain and the configured build/test commands
 * run ONCE against its tip. On pass the whole chain lands as separate squash commits and `main`
 * advances only then. On failure, bisection narrows to the bead(s) whose inclusion makes the batch
 * fail: it retests shrinking sub-chains (a passing sub-chain becomes the base for the next). A
 * subset with no bad bead in it always passes on its first check, so one bad bead among `n` costs
 * about `2*log2(n)+1` checks total (worse than `n` separate per-bead reruns for a very small
 * batch, far fewer once the batch is large) and ends up isolated while everyone else lands.
 *
 * Not wired into the live queue (`mergeQueue.ts`) yet: nothing today needs it, since beads are
 * merged one at a time (docs/decisions/product.md#merge-queue-lands-work-from-a-temporary-worktree...).
 * Wiring this in is a later bead, once the live queue actually needs to batch (same file's "Revisit
 * if" note).
 */

import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../backend/types';
import { LABEL_CLEANUP_PENDING, LABEL_FAILED, LABEL_MERGING, META_FAILURE_REASON, META_MERGED_COMMIT, META_REVIEW_APPROVAL, unapprovedReviewCriteria } from './conventions';
import { QueueBackend, QueueOutcome } from './mergeQueue';
import { withoutAsar } from './noAsarFs';
import { checkBead, reviewCriteriaOf, VerifyWorkspace } from './verify';
import { dependencyDir, RunTag, runCommand, runLogEnv } from './verifyWorkspace';

export interface BatchDeps {
  backend: QueueBackend;
  /** The main checkout; the git side here is real (no port), same choice as `mergeGit.ts`. */
  repo: string;
  mainRef?: string;
  /** The per-bead cheap-check workspace (handoff/acceptance/rebase/integrity); same shape the live queue uses. */
  workspaceFor(issue: Issue): VerifyWorkspace | undefined;
  commands: readonly string[];
  tmpDir?: string;
  timeoutMs?: number;
  /** Called with a line per batch attempt and per bead that merged, went stuck, or could not be cleaned up. */
  report?(message: string): void;
}

interface Candidate {
  id: string;
  branch: string;
  message: string;
}

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout: stdout.trim(), stderr: stderr.trim() });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout: stdout.trim(), stderr: stderr.trim() });
      } else {
        reject(err); // git missing or not spawnable: a real failure
      }
    });
  });
}

async function must(cwd: string, args: string[]): Promise<string> {
  const r = await run(cwd, args);
  if (r.code !== 0) {
    throw new Error(`git ${args[0]} failed: ${r.stderr || `exit ${r.code}`}`);
  }
  return r.stdout;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Squash `branch` onto `dir`'s current HEAD; leaves `dir` clean (reset+clean) on either failure. */
async function squashOnto(dir: string, branch: string, message: string): Promise<{ ok: true; commit: string } | { ok: false; reason: string }> {
  const head = (await must(dir, ['rev-parse', 'HEAD'])).trim();
  const merge = await run(dir, ['merge', '--squash', branch]);
  if (merge.code !== 0) {
    await run(dir, ['reset', '--hard', head]);
    await run(dir, ['clean', '-fdx']);
    return { ok: false, reason: `squash of ${branch} onto the batch conflicts: ${merge.stderr || merge.stdout}` };
  }
  if ((await run(dir, ['diff', '--cached', '--quiet'])).code === 0) {
    await run(dir, ['reset', '--hard', head]);
    await run(dir, ['clean', '-fdx']);
    return { ok: false, reason: `${branch} adds nothing on top of the current batch` };
  }
  await must(dir, ['commit', '-q', '-m', message]);
  return { ok: true, commit: (await must(dir, ['rev-parse', 'HEAD'])).trim() };
}

interface BuildResult {
  tip: string;
  landed: { id: string; commit: string }[];
  excluded: { id: string; reason: string }[];
  passed: boolean;
  detail: string;
}

interface BuildCtx {
  repo: string;
  tmpDir: string;
  timeoutMs: number;
  commands: readonly string[];
}

/** The test-run tag of a batch check (bw-eawb): source `queue`, every bead squashed into the batch, in batch order. */
export function batchRunTag(landed: readonly { id: string }[]): RunTag {
  return { source: 'queue', beads: landed.map((l) => l.id) };
}

/** One staging worktree at `base`: squash every candidate onto it in order, then run the configured commands once against the tip. */
async function buildAndCheck(ctx: BuildCtx, base: string, candidates: readonly Candidate[]): Promise<BuildResult> {
  const dir = await fs.mkdtemp(path.join(ctx.tmpDir, 'bw-batch-'));
  try {
    await must(ctx.repo, ['worktree', 'add', '--detach', dir, base]);
    const landed: { id: string; commit: string }[] = [];
    const excluded: { id: string; reason: string }[] = [];
    for (const c of candidates) {
      const r = await squashOnto(dir, c.branch, c.message);
      if (r.ok) {
        landed.push({ id: c.id, commit: r.commit });
      } else {
        excluded.push({ id: c.id, reason: r.reason });
      }
    }
    if (landed.length === 0) {
      return { tip: base, landed, excluded, passed: true, detail: 'nothing to check: every candidate was excluded before the batch check' };
    }
    if (ctx.commands.length === 0) {
      return { tip: landed[landed.length - 1].commit, landed, excluded, passed: false, detail: 'no build/test commands configured (beadweaver.lite.verifyCommands): nothing to rerun, so nothing is verified' };
    }
    const source = await dependencyDir(dir);
    let linked = false;
    if (source !== undefined) {
      try {
        await fs.symlink(source, path.join(dir, 'node_modules'), 'junction');
        linked = true;
      } catch {
        // commands must provide what they need
      }
    } else if (await fs.stat(path.join(dir, 'package-lock.json')).then(() => true, () => false)) {
      await runCommand('npm ci', dir, ctx.timeoutMs).catch(() => undefined);
    }
    const runs: { command: string; exitCode: number }[] = [];
    // bw-eawb: the run lines these commands append name every bead in this (sub-)batch, so a failure is attributable.
    const env = runLogEnv(batchRunTag(landed));
    for (const command of ctx.commands) {
      const { exitCode } = await runCommand(command, dir, ctx.timeoutMs, env);
      runs.push({ command, exitCode });
    }
    if (linked) {
      await fs.rmdir(path.join(dir, 'node_modules')).catch(() => fs.unlink(path.join(dir, 'node_modules')).catch(() => undefined));
    }
    const failed = runs.filter((r) => r.exitCode !== 0);
    return {
      tip: landed[landed.length - 1].commit,
      landed,
      excluded,
      passed: failed.length === 0,
      detail: (failed.length === 0 ? runs : failed).map((r) => `\`${r.command}\` exit ${r.exitCode}`).join('; '),
    };
  } finally {
    await run(ctx.repo, ['worktree', 'remove', '--force', dir]);
    await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    await run(ctx.repo, ['worktree', 'prune']);
  }
}

interface Resolved {
  tip: string;
  landed: { id: string; commit: string }[];
  failed: { id: string; reason: string }[];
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

/**
 * A push that reaches origin is already a land: moving local main is best effort from there, so a refused
 * fast-forward (e.g. a dirty file the commit touches) is a warning, not a failure (bw-upxw).
 */
async function landChain(repo: string, mainRef: string, tip: string): Promise<{ ok: true; warning?: string } | { ok: false; reason: string }> {
  const hasOrigin = (await run(repo, ['remote', 'get-url', 'origin'])).code === 0;
  if (hasOrigin) {
    const push = await run(repo, ['push', 'origin', `${tip}:refs/heads/${mainRef}`]);
    if (push.code !== 0) {
      return { ok: false, reason: `push of ${mainRef} failed: ${push.stderr}` };
    }
  }
  const head = await run(repo, ['symbolic-ref', '-q', 'HEAD']);
  if (head.stdout === `refs/heads/${mainRef}`) {
    const ff = await run(repo, ['merge', '--ff-only', tip]);
    if (ff.code !== 0) {
      return { ok: true, warning: `origin is ahead; local main checkout has local changes (${ff.stderr || ff.stdout})` };
    }
  } else {
    await must(repo, ['update-ref', `refs/heads/${mainRef}`, tip]);
  }
  return { ok: true };
}

export class MergeBatch {
  constructor(private readonly deps: BatchDeps) {}

  /** Processes every `dispatch-merging` bead in `issues` as one batch. */
  async process(issues: readonly Issue[]): Promise<QueueOutcome[]> {
    const { backend } = this.deps;
    const mainRef = this.deps.mainRef ?? 'main';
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
        if (landedAlready !== '' && (await run(this.deps.repo, ['merge-base', '--is-ancestor', landedAlready, mainRef])).code === 0) {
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
        const result = await checkBead(issue, ws, { commands: this.deps.commands, skipRerun: true });
        if (!result.passed) {
          outcomes.push(await this.stuck(issue, `merge queue check failed: ${result.reason ?? result.label}`));
          continue;
        }
        const branch = text(meta.git_branch) || `bead/${id}`;
        const summary = text(meta.summary);
        candidates.push({ id, branch, message: `${issue.title} (${id})${summary === '' ? '' : `\n\n${summary}`}` });
      } catch (e) {
        outcomes.push({ kind: 'error', id, message: e instanceof Error ? e.message : String(e) });
      }
    }

    if (candidates.length === 0) {
      return outcomes;
    }

    const hasOrigin = (await run(this.deps.repo, ['remote', 'get-url', 'origin'])).code === 0;
    let base: string;
    if (hasOrigin) {
      const fetch = await run(this.deps.repo, ['fetch', 'origin', mainRef]);
      if (fetch.code !== 0) {
        const reason = `merge queue could not fetch origin: ${fetch.stderr || fetch.stdout}`;
        for (const c of candidates) {
          outcomes.push(await this.stuck(byId.get(c.id) as Issue, reason));
        }
        return outcomes;
      }
      base = (await must(this.deps.repo, ['rev-parse', 'FETCH_HEAD'])).trim();
    } else {
      base = (await must(this.deps.repo, ['rev-parse', mainRef])).trim();
    }
    const ctx: BuildCtx & { report?(message: string): void } = {
      repo: this.deps.repo,
      tmpDir: this.deps.tmpDir ?? os.tmpdir(),
      timeoutMs: this.deps.timeoutMs ?? 10 * 60 * 1000,
      commands: this.deps.commands,
      report: this.deps.report,
    };
    const { tip, landed, failed } = await resolve(ctx, base, candidates);

    if (landed.length > 0) {
      const land = await landChain(this.deps.repo, mainRef, tip);
      if (!land.ok) {
        for (const { id } of landed) {
          outcomes.push(await this.stuck(byId.get(id) as Issue, `merge queue could not land the batch: ${land.reason}`));
        }
      } else {
        for (const { id, commit } of landed) {
          await backend.setMetadata(id, META_MERGED_COMMIT, commit);
          outcomes.push(await this.finish(byId.get(id) as Issue, commit, land.warning));
        }
      }
    }
    for (const { id, reason } of failed) {
      outcomes.push(await this.stuck(byId.get(id) as Issue, `merge queue batch check failed: ${reason}`));
    }

    return outcomes;
  }

  private async cleanup(issue: Issue): Promise<void> {
    const dir = text(issue.metadata?.git_worktree_path);
    const branch = text(issue.metadata?.git_branch) || `bead/${issue.id}`;
    if (dir !== '' && (await fs.stat(dir).then(() => true, () => false))) {
      await must(this.deps.repo, ['worktree', 'remove', '--force', dir]);
    }
    await run(this.deps.repo, ['worktree', 'prune']);
    if ((await run(this.deps.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0) {
      await must(this.deps.repo, ['branch', '-D', branch]);
    }
    if ((await run(this.deps.repo, ['remote', 'get-url', 'origin'])).code === 0 && (await run(this.deps.repo, ['ls-remote', '--exit-code', '--heads', 'origin', branch])).code === 0) {
      await must(this.deps.repo, ['push', 'origin', '--delete', branch]);
    }
  }

  private async finish(issue: Issue, commit: string, warning?: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    const id = issue.id;
    if (text(issue.metadata?.[META_MERGED_COMMIT]) !== commit) {
      await backend.setMetadata(id, META_MERGED_COMMIT, commit);
    }
    await backend.close(id, `Merged to main in ${commit} by the batch merge queue (squash).`);
    await backend.removeLabel(id, LABEL_MERGING);
    try {
      await this.cleanup(issue);
    } catch (e) {
      await backend.addLabel(id, LABEL_CLEANUP_PENDING);
      return { kind: 'cleanup-pending', id, commit, message: e instanceof Error ? e.message : String(e) };
    }
    return { kind: 'merged', id, commit, ...(warning === undefined ? {} : { warning }) };
  }

  private async stuck(issue: Issue, reason: string): Promise<QueueOutcome> {
    const { backend } = this.deps;
    await backend.setMetadata(issue.id, META_FAILURE_REASON, reason);
    await backend.addLabel(issue.id, LABEL_FAILED);
    await backend.removeLabel(issue.id, LABEL_MERGING);
    return { kind: 'stuck', id: issue.id, reason };
  }
}
