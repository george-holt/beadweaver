/**
 * Real git adapter for the merge watcher's `MergeGit` port.
 *
 * "Merged" must mean the branch's own work reached `main`. A fresh bead branch's tip is
 * trivially an ancestor of `main`, so reachability alone false-flags running beads; and an
 * fast-forward-merged branch is indistinguishable from a fresh one by graph shape alone. The
 * discriminator is the branch's reflog: a branch that carries its own work has a `commit...`
 * entry there (a rebase onto a moved `main` appends only `rebase...` entries). Reflogs are local
 * and expire, so a fast-forward-merged branch whose reflog is gone reads as "not merged" — the
 * safe direction, since a false "merged" closes a bead.
 */

import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import { realpathSync } from 'fs';
import * as path from 'path';
import type { RevertGit } from './autoRevert';
import { BatchGit, BatchStaging, ChainLandResult, SquashResult } from './mergeBatch';
import { localHolds, originTip, reaches } from './branchPush';
import { bootstrapLandedRef, catchUpLandedRef, GitResult, GitRunner, landedRefName, pushLandedRef, readLandedRef, updateLandedRef } from './landedRef';
import { resolveMainRefAsync, targetProblemAsync } from './mainBranch';
import { checkedOutInMainMessage, mainCheckoutHolding } from './branchCheckout';
import { traceAsync } from '../metrics/trace';
import { watchCommand } from '../metrics/commandStalls';
import { recordGitNetworkCall } from '../metrics/gitNetwork';
import { LandHooks, LandResult, OriginBranchState, QueueGit, MergeRefResult } from './mergeQueue';
import { CleanupTerminalError } from './conventions';
import { MergeGit } from './mergeWatcher';
import { uniqueBranch } from './prLanding';
import { withoutAsar } from './noAsarFs';
import { dependencyDir, GIT_IDENTITY, runCommand, runsDir, unlinkCheckoutLinks, verifyLogDir } from './verifyWorkspace';
import { pruneRunsQuietly, RunHandle } from './runRecord';
import type { LandStrategy } from '../settings/settingsLayers';
import { isSpecPage, resolveConflictedText } from './specPageMerge';
import { stagingBranch, waitForChecks, type ChecksGate } from './landChecks';

/** The test-integrity rule's parsing, shared with verify and handoff.js (kit/hooks/lib/test-integrity.js). */
const testIntegrity = require('../../kit/hooks/lib/test-integrity.js') as {
  parseDiff(out: string): { added: { path: string; text: string }[]; removed: { path: string; text: string }[] };
  testNameOf(line: string): string | undefined;
  TEST_FILE: RegExp;
};

/**
 * Settle the conflicted spec pages (docs/design/*.md) whose hunks only add or only remove lines on each side
 * (specPageMerge.ts), staging each. Others are put back exactly as the merge left them. True when any page was resolved.
 */
async function resolveSpecPages(dir: string, conflicts: string[]): Promise<boolean> {
  let any = false;
  for (const file of conflicts.filter(isSpecPage)) {
    if ((await run(dir, ['checkout', '--conflict=diff3', '--', file])).code !== 0) {
      continue;
    }
    const full = path.join(dir, file);
    const resolved = resolveConflictedText(await fs.readFile(full, 'utf8'));
    if (resolved === undefined) {
      await run(dir, ['checkout', '-m', '--', file]); // back to the merge's own markers
      continue;
    }
    await fs.writeFile(full, resolved, 'utf8');
    any = (await run(dir, ['add', '--', file])).code === 0 || any;
  }
  return any;
}

/** Runs git (no shell, so a branch name is never interpreted) and resolves with the exit code. */
function run(cwd: string, args: string[], keepLeading = false): Promise<GitResult> {
  return traceAsync(`git ${args[0]}`, 'git', { args, cwd }, () => runGit(cwd, args, keepLeading));
}

/**
 * `keepLeading`: trim only the end of stdout. `git status --porcelain` lines start with a status
 * column that may be a space (` M path`), so trimming the start would corrupt the first line (bw-band).
 */
export function runGit(cwd: string, args: string[], keepLeading = false): Promise<GitResult> {
  recordGitNetworkCall(args, cwd);
  const out = (s: string): string => (keepLeading ? s.trimEnd() : s.trim());
  return watchCommand('git', args, () => new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout: out(stdout), stderr: stderr.trim() });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout: out(stdout), stderr: stderr.trim() });
      } else {
        reject(err); // git missing or not spawnable: a real failure, not "not merged"
      }
    });
  }));
}

async function must(cwd: string, args: string[]): Promise<string> {
  const r = await run(cwd, args);
  if (r.code !== 0) {
    throw new Error(`git ${args[0]} failed: ${r.stderr || `exit ${r.code}`}`);
  }
  return r.stdout;
}

const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false);

/** How many times one land re-squashes after losing the compare-and-swap on the integration ref before giving up. */
const MAX_SWAPS = 5;

/** The kit's installer, relative to a checkout (bw-jbnb.4): `land` runs the squashed tree's own copy. */
const KIT_INSTALL_SCRIPT = 'scripts/kit/install.js';
const KIT_INSTALL_TIMEOUT_MS = 120000;

/** Runs a node script with the host's own binary (Electron in node mode inside the extension host); never rejects. */
function runNode(cwd: string, args: string[]): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 16 * 1024 * 1024, timeout: KIT_INSTALL_TIMEOUT_MS, windowsHide: true },
      (err, stdout, stderr) => {
        const output = `${stderr}${stdout}`.trim();
        if (!err) {
          resolve({ code: 0, output });
        } else {
          resolve({ code: typeof err.code === 'number' ? err.code : -1, output: output || err.message });
        }
      },
    );
  });
}

/*
 * Tracked tool-config paths a local agent/tool (e.g. the Codex CLI) rewrites in place on every
 * run without ever committing the change (bw-ftbk: every worktree's .codex/config.toml carries
 * the same uncommitted diff, stamping a shell_environment_policy block). Left unfiltered, that
 * makes `worktreeDirty` report every such worktree as dirty forever, which left closed,
 * fully-merged beads' worktrees stuck behind R3's "worktree is dirty" skip
 * (docs/design/conventions.md#reconcile-lite-bw-rzuv1) with no retry that could ever clear it. A
 * porcelain line that is a plain modification (not an add, delete, rename or untracked file --
 * exactly ` M`) to one of these exact, repo-relative paths is not unowned work-in-progress:
 * discarding that one file's local edit on removal (removeWorktree is `--force`) is safe and
 * expected, since the tool rewrites it again next run.
 */
export const ALLOWED_DIRTY_PATHS = new Set(['.codex/config.toml']);
/** Where demo scripts write their (gitignored) recordings; `removeWorktree` carries these over to the main checkout. */
export const DEMO_OUTPUT_DIR = 'docs/demos/';
const isAllowedDirtyLine =(line: string): boolean => line.slice(0, 2) === ' M' && ALLOWED_DIRTY_PATHS.has(line.slice(3).replace(/\\/g, '/'));

/** How a bead appears on main (docs/design/main-authority.md 4.9): the `landStrategy` setting, read by whoever builds the git port. */
export type LandStrategyReader = () => LandStrategy;
const squashStrategy: LandStrategyReader = () => 'squash';

/**
 * The one place the two strategies differ (design 4.9): the commit step of a land, a batch stage or nothing else. Starts
 * from `dir` checked out at the base. `squash` stages the branch and commits it with `message`; `merge` makes a
 * `merge --no-ff` commit with the same message, the branch's own commits underneath. A failed merge is left for the
 * caller to reset (every caller resets `dir` or discards it). `empty`: the branch adds nothing to the base.
 */
async function commitBranch(
  dir: string,
  branch: string,
  message: string,
  strategy: LandStrategy,
): Promise<{ ok: true } | { ok: false; kind: 'failed' | 'empty'; output: string }> {
  if (strategy === 'merge') {
    if ((await run(dir, ['merge-base', '--is-ancestor', branch, 'HEAD'])).code === 0) {
      return { ok: false, kind: 'empty', output: '' };
    }
    const merged = await run(dir, ['merge', '--no-ff', '--no-edit', '-m', message, branch]);
    return merged.code === 0 ? { ok: true } : { ok: false, kind: 'failed', output: merged.stderr || merged.stdout };
  }
  const merge = await run(dir, ['merge', '--squash', branch]);
  if (merge.code !== 0) {
    return { ok: false, kind: 'failed', output: merge.stderr || merge.stdout };
  }
  if ((await run(dir, ['diff', '--cached', '--quiet'])).code === 0) {
    return { ok: false, kind: 'empty', output: '' };
  }
  await must(dir, ['commit', '-q', '-m', message]);
  return { ok: true };
}

/** Test seam (bw-wjdd): runs between `mergeCommit`'s tip read and its later reads, to land a commit in that window. */
export interface MergeGitHooks {
  afterTipRead?: () => void | Promise<void>;
}

/**
 * `ops` with every method waiting for `ready` first, except those named in `sync`. The git sides below look the main
 * branch up this way (bw-ntkg): building one starts no process, and no method blocks the thread for the lookup.
 */
function afterMain<T extends object>(ready: () => Promise<void>, ops: T, sync: readonly (keyof T)[] = []): T {
  return Object.fromEntries(
    Object.entries(ops).map(([name, op]) => [
      name,
      sync.includes(name as keyof T)
        ? op
        : async (...args: unknown[]) => {
            await ready();
            return (op as (...a: unknown[]) => unknown)(...args);
          },
    ]),
  ) as T;
}

/**
 * @param cwd any directory in the repository (the main checkout or a bead worktree)
 * @param mainRef the main branch; looked up on first use when not given (as in each git side below)
 */
export function gitMergeGit(cwd: string, mainRef = '', hooks: MergeGitHooks = {}): MergeGit {
  const ready = async () => void (mainRef ||= await resolveMainRefAsync(cwd));
  const isAncestor = async (a: string, b: string) => (await run(cwd, ['merge-base', '--is-ancestor', a, b])).code === 0;

  return afterMain<MergeGit>(ready, {
    isOnMain: (commit) => isAncestor(commit, mainRef),

    // bw-hkwc: one for-each-ref gives every bead branch's tip (was one rev-parse per held bead per pass).
    async branchTips() {
      const r = await run(cwd, ['for-each-ref', '--format=%(objectname) %(refname:short)', 'refs/heads/bead/']);
      if (r.code !== 0) {
        throw new Error(`for-each-ref refs/heads/bead/ failed: ${r.stderr || r.stdout}`);
      }
      const tips = new Map<string, string>();
      for (const line of r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) {
        const space = line.indexOf(' ');
        tips.set(line.slice(space + 1), line.slice(0, space));
      }
      return tips;
    },

    async mergeCommit(branch, knownTip) {
      const ref = `refs/heads/${branch}`;
      const tip = knownTip !== undefined ? { code: 0, stdout: knownTip } : await run(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
      if (tip.code !== 0 || tip.stdout === '') {
        return undefined;
      }
      await hooks.afterTipRead?.();
      if (!(await isAncestor(tip.stdout, mainRef))) {
        return undefined;
      }

      // Merge-commit merge: the earliest first-parent merge on main that pulls the tip in
      // through a non-first parent.
      const path = await run(cwd, ['rev-list', '--merges', '--first-parent', '--ancestry-path', '--reverse', '--parents', `${tip.stdout}..${mainRef}`]);
      for (const line of path.stdout.split('\n').filter(Boolean)) {
        const [merge, first, ...others] = line.split(' ');
        if (await isAncestor(tip.stdout, first)) {
          continue; // already on main before this merge
        }
        for (const parent of others) {
          if (await isAncestor(tip.stdout, parent)) {
            return merge;
          }
        }
      }

      // Fast-forward merge: the tip sits on main itself, so only the reflog says whether the
      // branch ever carried commits of its own. The tip and the reflog are separate reads, so the
      // reflog's newest entry must be the tip itself: otherwise the branch moved in between (bw-wjdd:
      // a fresh branch's first commit landing there flagged its pre-commit tip, already on main).
      const log = await run(cwd, ['reflog', 'show', '--format=%H%x1f%gs', ref, '--']);
      const entries = log.stdout.split('\n').filter(Boolean).map((line) => line.split('\x1f'));
      if (entries.length === 0 || entries[0][0] !== tip.stdout) {
        return undefined;
      }
      return entries.some(([, subject]) => subject.startsWith('commit')) ? tip.stdout : undefined;
    },
  });
}

/**
 * The merge queue's git side (docs/design/conventions.md#merge-mode). `repo` is the main checkout.
 * `main` only moves when the squash commit is already on `origin`: the squash is built in a
 * temporary detached worktree, pushed from there, and only then does local `main` follow, so a
 * conflict or a rejected push leaves `main` (local and remote) exactly as it was. A repository
 * with no `origin` remote skips the push.
 *
 * @param removeTempDir deletes `land`'s temporary worktree folder once git has let go of it; injectable so a
 * test can make it fail the way a locked folder does on Windows (EBUSY, bw-vwgq.6).
 */
export function gitQueueGit(
  repo: string,
  mainRef = '',
  removeTempDir: (dir: string) => Promise<void> = (dir) => withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })),
  runner: GitRunner = run,
  strategy: LandStrategyReader = squashStrategy,
  /** bw-perw: whether this repo lands locally (Stealth), so a commit on the local target branch counts as landed. */
  localLanding: () => boolean = () => false,
  /** bw-vbsy.11: set when the project requires GitHub's checks (`requireChecks`), read fresh at each land; unset, a land pushes `main` straight. */
  checks: () => ChecksGate | undefined = () => undefined,
): QueueGit {
  const ready = async () => void (mainRef ||= await resolveMainRefAsync(repo));
  const hasOrigin = async () => (await run(repo, ['remote', 'get-url', 'origin'])).code === 0;

  const sameDir = (a: string, b: string): boolean => {
    // bw-bygh: git lists worktrees by real path; on macOS /var/folders is /private/var/folders, so compare real paths.
    const real = (p: string): string => {
      try {
        return realpathSync.native(p);
      } catch {
        return path.resolve(p);
      }
    };
    const norm = (p: string) => (process.platform === 'win32' ? real(p).toLowerCase() : real(p));
    return norm(a) === norm(b);
  };

  /**
   * The local target branch for a local land (bw-perw): its tip, and whether the main checkout holds it. A `problem` is
   * a reason to refuse before anything moves: the branch is missing, held by another worktree, or the checkout is dirty.
   */
  const localTarget = async (): Promise<{ problem?: string; checkedOutHere: boolean; tip: string }> => {
    const refuse = (problem: string) => ({ problem, checkedOutHere: false, tip: '' });
    const missing = await targetProblemAsync(repo);
    if (missing !== undefined) {
      return refuse(missing);
    }
    const tip = await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${mainRef}^{commit}`]);
    if (tip.code !== 0 || tip.stdout === '') {
      return refuse(`the local branch ${mainRef} does not exist, so there is nothing to land onto`);
    }
    const listed = await run(repo, ['worktree', 'list', '--porcelain']);
    if (listed.code !== 0) {
      return refuse(`could not list worktrees: ${listed.stderr || `exit ${listed.code}`}`);
    }
    let holder: string | undefined;
    let current: string | undefined;
    for (const line of listed.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        current = line.slice('worktree '.length).trim();
      } else if (line.trim() === `branch refs/heads/${mainRef}`) {
        holder = current;
      }
    }
    if (holder === undefined) {
      return { checkedOutHere: false, tip: tip.stdout };
    }
    if (!sameDir(holder, repo)) {
      return refuse(`${mainRef} is checked out in another worktree (${holder}), not the main checkout; check out something else there, then Merge again. Nothing was changed`);
    }
    const status = await run(repo, ['status', '--porcelain', '--untracked-files=all'], true);
    if (status.code !== 0 || status.stdout.split('\n').filter((l) => l !== '').some((l) => !isAllowedDirtyLine(l))) {
      return refuse(`the main checkout has uncommitted changes on ${mainRef}; commit or stash them, then Merge again. Nothing was changed`);
    }
    return { checkedOutHere: true, tip: tip.stdout };
  };

  /** Whether `commit` is on the local target branch (only meaningful when this repo lands locally). */
  const onLocalTarget = async (commit: string): Promise<boolean> =>
    localLanding() && (await runner(repo, ['merge-base', '--is-ancestor', commit, `refs/heads/${mainRef}`])).code === 0;

  /**
   * What has landed (docs/design/main-authority.md 4.1): the queue's own ref, `refs/beadweaver/<mainRef>`, read
   * with one local git call. The ref is bootstrapped (the one fetch) only when it does not exist yet; it moves by
   * lands, never by a read. Local `main` and `origin/main` can lag or lead it and are not consulted.
   */
  const landedRef = async (): Promise<string> => {
    const missing = await targetProblemAsync(repo); // bw-rjqy: a recorded target that is gone refuses the merge, never lands on a default
    if (missing !== undefined) {
      throw new Error(missing);
    }
    await bootstrapLandedRef(runner, repo, mainRef, { localOnly: localLanding() }); // bw-aakf: a local land never reads origin/<target>
    return landedRefName(mainRef);
  };

  /**
   * Commits the squash of `branch` onto `base` would carry that are on local `<mainRef>` but not in `base`: the user's
   * own unpushed commits under the branch (bw-kfph). Empty when local main has none, or the branch does not hold them.
   */
  const unpushedUnderBranch = async (base: string, branch: string): Promise<string[]> => {
    const local = await run(repo, ['rev-list', `refs/heads/${mainRef}`, `^${base}`]);
    if (local.code !== 0 || local.stdout === '') {
      return [];
    }
    const own = await run(repo, ['rev-list', branch, `^${base}`]);
    if (own.code !== 0) {
      return [];
    }
    const held = new Set(own.stdout.split('\n').filter(Boolean));
    return local.stdout.split('\n').filter((c) => c !== '' && held.has(c));
  };

  /** `QueueGit.originBranch` (bw-rkyk): origin's tip read with ls-remote, fetched only when this clone lacks it. */
  const originBranch = async (branch: string): Promise<OriginBranchState> => {
    if (!(await hasOrigin())) {
      return { kind: 'absent' };
    }
    const remote = await originTip(repo, branch);
    if (remote === undefined) {
      return { kind: 'absent' };
    }
    const local = await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    const localTip = local.code === 0 ? local.stdout : '';
    if (localTip !== '' && (await localHolds(repo, branch, localTip, remote))) {
      return { kind: 'contained', originTip: remote };
    }
    return { kind: 'diverged', originTip: remote, localTip };
  };

  /**
   * Demo output (recordings, takes, renders) is gitignored under docs/demos/, so a worktree holding it reads
   * clean and `removeWorktree`'s `--force` would delete it: twice a film was lost that way (bw-zsvy, bw-vybd).
   * Each such file moves to the same path in the main checkout first. A path the main checkout already has with
   * different bytes is never overwritten: the worktree's copy lands beside it as `<name>.from-<worktree><ext>`,
   * which sits in the same ignored folder. An identical file is left as it is.
   */
  async function keepIgnoredDemoOutput(dir: string): Promise<void> {
    const listed = await run(dir, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', DEMO_OUTPUT_DIR]);
    if (listed.code !== 0) {
      throw new Error(`listing ignored demo output in ${dir} failed (${listed.stderr || `exit ${listed.code}`}); not removing it`);
    }
    for (const rel of listed.stdout.split('\0').filter(Boolean)) {
      const from = path.join(dir, rel);
      let to = path.join(repo, rel);
      if (await exists(to)) {
        const same = (await fs.stat(to)).size === (await fs.stat(from)).size && (await fs.readFile(to)).equals(await fs.readFile(from));
        if (same) {
          continue;
        }
        const ext = path.extname(to);
        to = path.join(path.dirname(to), `${path.basename(to, ext)}.from-${path.basename(dir)}${ext}`);
      }
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to);
    }
  }

  return afterMain<QueueGit>(ready, {
    async land(branch, message, hooks): Promise<LandResult> {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bw-land-'));
      const landing = strategy(); // read once per land: a flip applies from the next one
      let result: LandResult;
      let leftover: string | undefined;
      try {
        result = await squashAndPush();
      } finally {
        await run(repo, ['worktree', 'remove', '--force', dir]);
        // Deleting the temp folder is best effort: on Windows a process still holding it fails the delete
        // (EBUSY) after the push already reached origin, and a throw here would discard that land -- the queue
        // would record no merged_commit and then fail the bead on its own landed changes (bw-vwgq.6). A
        // leftover %TEMP%\bw-land-* folder is harmless next to that, so it is reported as a warning instead.
        try {
          await removeTempDir(dir);
        } catch (e) {
          leftover = `temporary land folder ${dir} could not be removed (${e instanceof Error ? e.message : String(e)})`;
        }
        await run(repo, ['worktree', 'prune']);
      }
      if (leftover === undefined || !result.ok) {
        return result;
      }
      return { ...result, warning: result.warning === undefined ? leftover : `${result.warning}; ${leftover}` };

      async function squashAndPush(): Promise<LandResult> {
        // Design 4.3: the base is the integration ref (a local read, no fetch once bootstrapped), the squash is built
        // in this temporary detached worktree, and the ref moves by compare-and-swap. A lost swap (another land moved
        // the ref first) re-reads it and squashes again on the new base. Local main and its checkout are never touched.
        await landedRef();
        const gate = !localLanding() && (await hasOrigin()) ? checks() : undefined;
        if (gate) {
          // The checks run on the commit this land pushes, so the push of main must carry exactly that commit: no catch-up
          // replay may rewrite it afterwards. Catching the ref up to origin first makes the squash's base origin's own tip.
          const caught = await catchUpLandedRef(runner, repo, mainRef);
          if (caught.kind === 'unreachable') {
            return { ok: false, reason: `fetch of origin ${mainRef} failed: ${caught.reason}` };
          }
          if (caught.kind === 'refused' || caught.kind === 'conflict') {
            return { ok: false, reason: caught.reason };
          }
        }
        let base = '';
        let commit = '';
        let kitCommit: string | undefined;
        for (let attempt = 0; ; attempt++) {
          if (attempt >= MAX_SWAPS) {
            return { ok: false, reason: `update of ${landedRefName(mainRef)} failed: it kept moving or stayed locked under this land (${MAX_SWAPS} attempts)` };
          }
          base = (await readLandedRef(runner, repo, mainRef)) ?? '';
          if (base === '') {
            return { ok: false, reason: `the integration ref ${landedRefName(mainRef)} disappeared during the land` };
          }
          // bw-kfph: a branch cut from a local main that holds commits never pushed would publish them inside its squash.
          const unpushed = !localLanding() && (await hasOrigin()) ? await unpushedUnderBranch(base, branch) : [];
          if (unpushed.length > 0) {
            return {
              ok: false,
              reason: `${branch} is built on ${unpushed.length} commit(s) on local ${mainRef} that were never pushed (${unpushed.slice(0, 3).map((c) => c.slice(0, 9)).join(', ')}), so the merge would publish them; push ${mainRef} yourself if they should go out, or recut ${branch} from origin's ${mainRef}. Nothing was pushed`,
            };
          }
          if (attempt === 0) {
            await must(repo, ['worktree', 'add', '--detach', dir, base]);
          } else {
            await must(dir, ['reset', '--hard', base]);
            await must(dir, ['clean', '-fdx']);
          }
          // The one switch at the commit step (design 4.9); everything after it is strategy-blind.
          const committed = await commitBranch(dir, branch, message, landing);
          if (!committed.ok) {
            return committed.kind === 'empty'
              ? { ok: false, reason: `${branch} adds nothing to ${mainRef}` }
              : { ok: false, reason: `${landing} of ${branch} onto ${mainRef} failed: ${committed.output}` };
          }
          commit = await must(dir, ['rev-parse', 'HEAD']);
          const kit = await reinstallKit(commit, message.split('\n')[0]);
          if (!kit.ok) {
            return { ok: false, kitInstall: true, reason: kit.reason };
          }
          kitCommit = kit.kitCommit;
          const swapped = await updateLandedRef(runner, repo, mainRef, kitCommit ?? commit, base);
          if (swapped.ok) {
            break;
          }
        }
        const tip = kitCommit ?? commit;
        if (gate) {
          return pushBehindChecks(gate, { base, tip, commit, kitCommit }, hooks);
        }
        const pushed = await pushLandedRef(runner, repo, mainRef, { base, tip });
        if (pushed.kind === 'rejected') {
          return { ok: false, reason: pushed.reason };
        }
        // A catch-up replay (design 4.4) re-made the squash on origin's tip: the recorded shas are the replayed ones.
        let landed: { commit: string; kitCommit?: string } = kitCommit === undefined ? { commit } : { commit, kitCommit };
        // A catch-up that merged origin in (the ref held a `merge` land) rewrote nothing: the land's own shas still stand.
        if ((pushed.kind === 'pushed' || pushed.kind === 'pending') && pushed.tip !== undefined && (await run(repo, ['merge-base', '--is-ancestor', tip, pushed.tip])).code !== 0) {
          landed = kitCommit === undefined ? { commit: pushed.tip } : { commit: await must(repo, ['rev-parse', `${pushed.tip}^`]), kitCommit: pushed.tip };
        }
        switch (pushed.kind) {
          case 'pending':
            return { ok: true, ...landed, pushPending: true, warning: `origin could not be reached; the land stands locally and is pushed by the next land (${pushed.reason})` };
          case 'pushed':
            return { ok: true, ...landed, pushed: true };
          case 'no-origin':
            return { ok: true, ...landed };
        }
      }

      /**
       * The land with `requireChecks` (bw-vbsy.11): the tip goes to its own staging branch on origin, GitHub's checks on it are
       * waited for, and only a pass pushes the ref to `main` -- a plain push, never forced, never replayed (a catch-up would
       * make a commit the checks never saw). Anything else takes the land back off the ref and deletes the staging branch, so
       * `main`, the ref and origin's `main` are exactly as they were.
       */
      async function pushBehindChecks(gate: ChecksGate, land: { base: string; tip: string; commit: string; kitCommit?: string }, hooks?: LandHooks): Promise<LandResult> {
        const staging = stagingBranch(land.tip);
        const takeBack = async (): Promise<void> => {
          if ((await readLandedRef(runner, repo, mainRef)) === land.tip) {
            await updateLandedRef(runner, repo, mainRef, land.base, land.tip);
          }
          await run(repo, ['push', 'origin', '--delete', staging]); // best effort: a branch that never got there is no error to report
        };
        const staged = await run(repo, ['push', 'origin', `${land.tip}:refs/heads/${staging}`]);
        if (staged.code !== 0) {
          await takeBack();
          return { ok: false, checks: 'unreadable', reason: `could not push the staging branch ${staging}, so GitHub's checks could not run: ${staged.stderr || staged.stdout}` };
        }
        await hooks?.checks?.({ edge: 'started', detail: `waiting for GitHub's checks on ${land.tip.slice(0, 12)} (${staging})` });
        const outcome = await waitForChecks(gate.host, land.tip, { timeoutMs: gate.timeoutMs, pollMs: gate.pollMs });
        await hooks?.checks?.({ edge: 'ended', outcome: outcome.ok ? 'passed' : 'failed', detail: outcome.ok ? outcome.detail : outcome.reason });
        if (!outcome.ok) {
          await takeBack();
          return { ok: false, checks: outcome.kind, reason: outcome.reason };
        }
        const push = await run(repo, ['push', 'origin', `${landedRefName(mainRef)}:refs/heads/${mainRef}`]);
        if (push.code !== 0) {
          await takeBack();
          return { ok: false, reason: `push of ${mainRef} failed: ${push.stderr || push.stdout}` };
        }
        await run(repo, ['push', 'origin', '--delete', staging]); // main holds it now; the staging branch has done its job
        return { ok: true, commit: land.commit, ...(land.kitCommit === undefined ? {} : { kitCommit: land.kitCommit }), pushed: true };
      }

      function reinstallKit(commit: string, subject: string): Promise<KitReinstall> {
        return reinstallKitIn(dir, commit, subject);
      }
    },

    /** The catch-up (design 4.4, bw-mjzh.3): the one place origin is read after bootstrap. */
    catchUp: async () => (localLanding() ? ({ kind: 'local-landing' } as const) : catchUpLandedRef(runner, repo, mainRef)),

    async isOnMain(commit, pass) {
      if (await onLocalTarget(commit)) {
        return true; // bw-perw: a local land never reaches the integration ref; the local target branch is where it lives
      }
      const ref = pass ? await (pass.landed ??= landedRef()) : await landedRef();
      return (await runner(repo, ['merge-base', '--is-ancestor', commit, ref])).code === 0;
    },

    async originUrl() {
      const r = await run(repo, ['remote', 'get-url', 'origin']);
      return r.code === 0 && r.stdout !== '' ? r.stdout : undefined;
    },

    // bw-dfsv.6: a slug of the title that origin has no branch of.
    async pickPrBranch(title) {
      const heads = await run(repo, ['ls-remote', '--heads', 'origin']);
      if (heads.code !== 0) {
        throw new Error(`fetch of origin failed: ${heads.stderr || heads.stdout}`);
      }
      const taken = new Set(heads.stdout.split('\n').map((l) => l.split('\t')[1]?.replace(/^refs\/heads\//, '')).filter((b): b is string => b !== undefined));
      const local = await run(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']);
      for (const b of local.stdout.split('\n').filter(Boolean)) {
        taken.add(b);
      }
      return uniqueBranch(title, (b) => taken.has(b));
    },

    // bw-dfsv.6: squash onto a fresh origin main in a temporary worktree and push the result as `prBranch`, never as main.
    async pushPrBranch(branch, prBranch, message) {
      if (!(await hasOrigin())) {
        return { ok: false, reason: 'this repository has no origin remote, so there is nowhere to push a pull request branch' };
      }
      const existing = await run(repo, ['ls-remote', '--heads', 'origin', `refs/heads/${prBranch}`]);
      if (existing.code !== 0) {
        return { ok: false, reason: `fetch of origin failed: ${existing.stderr || existing.stdout}` };
      }
      if (existing.stdout !== '') {
        return { ok: true, reused: true }; // an interrupted earlier land already pushed it
      }
      const fetch = await run(repo, ['fetch', 'origin', mainRef]);
      if (fetch.code !== 0) {
        return { ok: false, reason: `fetch of origin failed: ${fetch.stderr || fetch.stdout}` };
      }
      const base = await must(repo, ['rev-parse', 'FETCH_HEAD']);
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bw-land-'));
      try {
        await must(repo, ['worktree', 'add', '--detach', dir, base]);
        const merge = await run(dir, ['merge', '--squash', branch]);
        if (merge.code !== 0) {
          return { ok: false, reason: `squash of ${branch} onto ${mainRef} failed: ${merge.stderr || merge.stdout}` };
        }
        if ((await run(dir, ['diff', '--cached', '--quiet'])).code === 0) {
          return { ok: false, reason: `${branch} adds nothing to ${mainRef}` };
        }
        await must(dir, ['commit', '-q', '-m', message]);
        const push = await run(dir, ['push', 'origin', `HEAD:refs/heads/${prBranch}`]);
        if (push.code !== 0) {
          return { ok: false, reason: `push of ${prBranch} failed: ${push.stderr}` };
        }
        return { ok: true, reused: false };
      } finally {
        await run(repo, ['worktree', 'remove', '--force', dir]);
        await removeTempDir(dir).catch(() => undefined);
        await run(repo, ['worktree', 'prune']);
      }
    },

    localLandProblem: async () => (await localTarget()).problem,

    // bw-unfa: the tip a local land would squash onto, read without moving anything.
    async localTargetTip() {
      const t = await localTarget();
      return t.problem === undefined && t.tip !== '' ? t.tip : undefined;
    },

    // bw-perw: squash onto the local target branch; nothing is fetched or pushed.
    async landLocal(branch, message) {
      const t = await localTarget();
      if (t.problem !== undefined) {
        return { ok: false, reason: t.problem };
      }
      const ref = `refs/heads/${mainRef}`;
      const dir = t.checkedOutHere ? repo : await fs.mkdtemp(path.join(os.tmpdir(), 'bw-land-'));
      try {
        if (!t.checkedOutHere) {
          await must(repo, ['worktree', 'add', '--detach', dir, t.tip]);
        }
        let committed: Awaited<ReturnType<typeof commitBranch>>;
        try {
          committed = await commitBranch(dir, branch, message, 'squash');
        } catch (e) {
          committed = { ok: false, kind: 'failed', output: e instanceof Error ? e.message : String(e) };
        }
        if (!committed.ok) {
          if (t.checkedOutHere) {
            await run(repo, ['reset', '--hard', t.tip]); // the checkout was clean: this only drops the squash's own staged state
          }
          if (committed.kind === 'empty') {
            return { ok: false, reason: `${branch} adds nothing to ${mainRef}` };
          }
          const conflict = /conflict/i.test(committed.output);
          return { ok: false, reason: `squash of ${branch} onto ${mainRef} failed: ${committed.output}`, ...(conflict ? { conflict: true as const } : {}) };
        }
        const commit = await must(dir, ['rev-parse', 'HEAD']);
        if (!t.checkedOutHere) {
          const swapped = await run(repo, ['update-ref', ref, commit, t.tip]);
          if (swapped.code !== 0) {
            return { ok: false, reason: `update of ${ref} failed: it moved or is locked since the squash was built (${swapped.stderr || `exit ${swapped.code}`})` };
          }
        }
        return { ok: true, commit };
      } finally {
        if (!t.checkedOutHere) {
          await run(repo, ['worktree', 'remove', '--force', dir]);
          await removeTempDir(dir).catch(() => undefined);
          await run(repo, ['worktree', 'prune']);
        }
      }
    },

    // Cheap, local, no-fetch existence checks (bw-ftbk): the reconciler's pre-filter for whether a closed
    // bead not already dispatch-cleanup-pending has anything left worth the more expensive checks below.
    async worktreeExists(dir) {
      return exists(path.join(dir, '.git'));
    },
    async branchExists(branch) {
      return (await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0;
    },

    // bw-zfmf: one for-each-ref answers branchExists for every bead at once (was one rev-parse per closed bead per pass).
    async localBeadBranches() {
      const r = await run(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/bead/']);
      if (r.code !== 0) {
        throw new Error(`for-each-ref refs/heads/bead/ failed: ${r.stderr || r.stdout}`);
      }
      return new Set(r.stdout.split('\n').map((l) => l.trim()).filter(Boolean));
    },

    /**
     * `branch`'s own tip when it is reachable from `main` (bw-ftbk), else undefined: `isOnMain`'s
     * counterpart for a bead that was closed WITHOUT the queue's own squash ever recording
     * `merged_commit` for it (a raw `bd close`, or any close path this file does not control) -- a
     * fast-forward merge, or a bead with no commits of its own, leaves the branch tip itself on main.
     * A squash-merged branch's tip is never an ancestor of main (see this file's own header comment),
     * so this never double-counts what `isOnMain(merged_commit)` already proves.
     */
    async branchMergedTip(branch, pass) {
      const tip = await runner(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
      if (tip.code !== 0 || tip.stdout === '') {
        return undefined;
      }
      // bw-ygrr: within a pass the landed ref is resolved once (a land moves it only through this queue, not
      // during a read-only reconcile pass; a stale answer is re-derived on the next pass).
      if (await onLocalTarget(tip.stdout)) {
        return tip.stdout;
      }
      const ref = pass ? await (pass.landed ??= landedRef()) : await landedRef();
      return (await runner(repo, ['merge-base', '--is-ancestor', tip.stdout, ref])).code === 0 ? tip.stdout : undefined;
    },

    // A folder without its own `.git` link is not a worktree but what a failed removal left behind (git
    // dropped the worktree, a locked file kept the rest, bw-ezvg). git run there would walk up to the main
    // checkout, so it is neither dirty nor removable by git: it is deleted as plain files.
    async worktreeDirty(dir) {
      if (!(await exists(path.join(dir, '.git')))) {
        return false;
      }
      const status = await run(dir, ['status', '--porcelain', '--untracked-files=all'], true);
      if (status.code !== 0) {
        return true; // unreadable counts as dirty: removal is --force
      }
      return status.stdout.split('\n').filter((line) => line !== '').some((line) => !isAllowedDirtyLine(line));
    },

    async removeWorktree(dir) {
      if (await exists(path.join(dir, '.git'))) {
        await keepIgnoredDemoOutput(dir);
      }
      // bw-dzgy: a bead worktree's node_modules is a junction into the main checkout (bw-esxq); `git worktree remove
      // --force` and the recursive remove below can follow it and empty the main checkout's. Unlink the links first.
      await unlinkCheckoutLinks(dir);
      if (await exists(path.join(dir, '.git'))) {
        await must(repo, ['worktree', 'remove', '--force', dir]);
      }
      if (await exists(dir)) {
        await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
      }
      await run(repo, ['worktree', 'prune']);
    },

    // bw-rkyk: origin first, and only a copy that holds nothing the local branch never had (or, with no local branch
    // left, one already on main); the delete is leased on the tip just judged, so a push landing in between survives.
    async removeBranch(branch, opts) {
      // bw-axzc.3: checked out in the main checkout, git would refuse the local delete with its own text, after origin's was
      // already gone. Say so first, plainly; the cleanup retry succeeds once the human has switched the checkout.
      const inMain = mainCheckoutHolding(await must(repo, ['worktree', 'list', '--porcelain']), branch, repo);
      if (inMain !== undefined) {
        throw new Error(checkedOutInMainMessage(branch, inMain));
      }
      const origin = await originBranch(branch);
      if (origin.kind === 'diverged' && opts?.anyway !== true) {
        // Under `merge` the branch's whole history is on main, so origin's tip being there answers it with a local branch
        // too (design 4.9: the "contained" check is unnecessary); under `squash` only a branch already gone can be judged so.
        const onMain = (origin.localTip === '' || strategy() === 'merge') && (await reaches(repo, await landedRef(), origin.originTip, branch));
        if (!onMain) {
          const local = origin.localTip === '' ? 'no local branch is left to compare it with, and it is not on main' : `the local branch (${origin.localTip.slice(0, 12)}) never held it`;
          // bw-mjzh.5 (R9): nothing a retry does changes this, so it is terminal, not a failure to back off from.
          throw new CleanupTerminalError(`origin's ${branch} is at ${origin.originTip.slice(0, 12)}, and ${local}; neither copy was deleted`);
        }
      }
      if (origin.kind !== 'absent') {
        await must(repo, ['push', `--force-with-lease=refs/heads/${branch}:${origin.originTip}`, 'origin', '--delete', branch]);
      }
      if ((await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0) {
        await must(repo, ['branch', '-D', branch]);
      }
    },

    originBranch,

    landStrategy: () => strategy(),

    async removeVerifyLogs(id) {
      const dir = await verifyLogDir(repo, id);
      await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    },

    async mergeRefInto(branch, dir): Promise<MergeRefResult> {
      const status = await run(dir, ['status', '--porcelain', '--untracked-files=all']);
      if (status.code !== 0 || status.stdout !== '') {
        return { ok: false, reason: `${dir} is not clean: cannot merge ${mainRef} into it there`, conflicts: [] };
      }
      // The integration ref, the same base a land squashes on (a local read; a land not yet pushed is on it).
      let ref: string;
      try {
        ref = await landedRef();
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e), conflicts: [] };
      }
      // bw-mjzh.6 (design 4.8): the branch is append-only, so it takes the ref by a merge commit, never a rebase. The ref
      // already in the branch's history is nothing to do; otherwise `--no-ff` gives a visible merge commit even when the
      // branch could fast-forward (a branch with no commits of its own).
      if ((await run(dir, ['merge-base', '--is-ancestor', ref, 'HEAD'])).code === 0) {
        return { ok: true };
      }
      const merge = await run(dir, [...GIT_IDENTITY, 'merge', '--no-ff', '--no-edit', '-m', `Merge ${ref} into ${branch}`, ref]);
      if (merge.code === 0) {
        return { ok: true };
      }
      // Left exactly as the failed merge leaves it (paused, conflict markers in place) when it is a real content
      // conflict, so a resolution session can finish it with `git merge --continue`; aborted and reported for anything else.
      const listConflicts = async (): Promise<string[]> => (await run(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout.split('\0').filter(Boolean);
      let conflicts = await listConflicts();
      // bw-zkmw: a spec page whose conflict is only additions and removals on both sides is settled here, not by the agent.
      if (conflicts.length > 0 && (await resolveSpecPages(dir, conflicts))) {
        conflicts = await listConflicts();
        if (conflicts.length === 0) {
          const done = await run(dir, [...GIT_IDENTITY, 'commit', '--no-edit']);
          if (done.code === 0) {
            return { ok: true };
          }
          await run(dir, ['merge', '--abort']);
          return { ok: false, reason: `git merge ${ref} failed in ${dir}: ${done.stderr || done.stdout || `exit ${done.code}`}`, conflicts: [] };
        }
      }
      if (conflicts.length === 0) {
        await run(dir, ['merge', '--abort']);
        return { ok: false, reason: `git merge ${ref} failed in ${dir}: ${merge.stderr.trim() || merge.stdout.trim() || `exit ${merge.code}`}`, conflicts: [] };
      }
      return { ok: false, reason: `merge conflicts in: ${conflicts.join(', ')}`, conflicts };
    },

    async targetTip() {
      // bw-xgua: where a merge fix's conflict was measured against; a local land's target is the local branch.
      const tip = localLanding() ? (await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${mainRef}^{commit}`])).stdout : await readLandedRef(runner, repo, mainRef);
      return tip === undefined || tip === '' ? undefined : tip;
    },
    async mergeInProgress(dir) {
      // MERGE_HEAD exists exactly while a merge is paused (git removes it on commit, `--continue` and `--abort`).
      return (await run(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;
    },

    async abortMerge(dir) {
      await run(dir, ['merge', '--abort']);
    },

    async findCommitsByMessage(subject) {
      const ref = await landedRef();
      const log = await runner(repo, ['log', ref, '--format=%H%x1f%s']);
      if (log.code !== 0) {
        return [];
      }
      return log.stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split('\x1f'))
        .filter(([, s]) => s === subject)
        .map(([h]) => h);
    },

    async mainSha() {
      const r = await runner(repo, ['rev-parse', '--verify', await landedRef()]);
      if (r.code !== 0) {
        throw new Error(`git rev-parse failed: ${r.stderr || `exit ${r.code}`}`);
      }
      return r.stdout;
    },

    async branchStats(branch, landedCommit) {
      try {
        const ref = await landedRef();
        // `merge` (design 4.9): the branch is on main, so its own commits are the merge's second-parent side, those the
        // first parent (what main held) does not have. `squash`: the branch's commits not yet on the ref, as before.
        const range = strategy() === 'merge' && landedCommit !== undefined ? `${landedCommit}^1..${landedCommit}^2` : `${ref}..refs/heads/${branch}`;
        const log = await runner(repo, ['log', range, '--format=%aI', '--reverse']);
        if (log.code !== 0 || log.stdout === '') {
          return undefined;
        }
        const authorDates = log.stdout.split('\n').filter(Boolean);
        return { firstCommitAt: new Date(authorDates[0]).toISOString(), commitCount: authorDates.length };
      } catch {
        return undefined;
      }
    },
  }, ['landStrategy']);
}

/**
 * The automatic revert's git side (bw-zwmx.3; autoRevert.ts's `RevertGit`). `repo` is the main checkout. Both calls
 * start from the integration ref (bw-mjzh.4, docs/design/main-authority.md 4.5; just local `mainRef` before the ref
 * exists), so the revert is cut from what the queue would squash onto, with no fetch. Nothing is pushed: the queue
 * squash-merges the local branch.
 */
export function gitRevertGit(repo: string, mainRef = '', runner: GitRunner = run): RevertGit {
  const ready = async () => void (mainRef ||= await resolveMainRefAsync(repo));
  const base = async (): Promise<string> => (await readLandedRef(runner, repo, mainRef)) ?? mainRef;

  /** `git revert <flags> sha` in `dir`; a failure is aborted, so `dir` is left clean on the base it started from. */
  async function revertIn(dir: string, onto: string, sha: string, flags: string[]): Promise<{ ok: true } | { ok: false; reason: string }> {
    if ((await run(repo, ['merge-base', '--is-ancestor', sha, onto])).code !== 0) {
      return { ok: false, reason: `${sha} is not on ${mainRef}` };
    }
    const parents = (await must(repo, ['rev-list', '--parents', '-n', '1', sha])).split(' ').length - 1;
    const revert = await run(dir, [...GIT_IDENTITY, 'revert', ...flags, ...(parents > 1 ? ['-m', '1'] : []), sha]);
    if (revert.code === 0) {
      return { ok: true };
    }
    await run(dir, ['revert', '--abort']);
    return { ok: false, reason: `git revert ${sha} failed: ${revert.stderr || revert.stdout || `exit ${revert.code}`}` };
  }

  return afterMain<RevertGit>(ready, {
    async check(sha) {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bw-revert-'));
      try {
        const onto = await base();
        await must(repo, ['worktree', 'add', '--detach', dir, onto]);
        return await revertIn(dir, onto, sha, ['--no-commit']);
      } finally {
        await run(repo, ['worktree', 'remove', '--force', dir]);
        await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })).catch(() => undefined);
        await run(repo, ['worktree', 'prune']);
      }
    },

    async addedTests(sha) {
      const status = (await must(repo, ['diff', '--name-status', '--no-renames', '-z', `${sha}^`, sha])).split('\0').filter(Boolean);
      const newFiles = new Set<string>();
      for (let i = 0; i + 1 < status.length; i += 2) {
        if (status[i][0] === 'A') {
          newFiles.add(status[i + 1]);
        }
      }
      const { added } = testIntegrity.parseDiff(await must(repo, ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-renames', '--no-color', `${sha}^`, sha]));
      const out = new Set<string>([...newFiles].filter((p) => testIntegrity.TEST_FILE.test(p)));
      for (const l of added) {
        const name = testIntegrity.TEST_FILE.test(l.path) && !newFiles.has(l.path) ? testIntegrity.testNameOf(l.text) : undefined;
        if (name !== undefined) {
          out.add(name);
        }
      }
      return [...out];
    },

    async createBranch(branch, dir, sha) {
      const onto = await base();
      await must(repo, ['worktree', 'add', '-b', branch, dir, onto]);
      const reverted = await revertIn(dir, onto, sha, ['--no-edit']);
      if (!reverted.ok) {
        await run(repo, ['worktree', 'remove', '--force', dir]);
        await run(repo, ['branch', '-D', branch]);
        return reverted;
      }
      return { ok: true, commit: await must(dir, ['rev-parse', 'HEAD']) };
    },
  });
}

type KitReinstall = { ok: true; kitCommit?: string } | { ok: false; reason: string };

/**
 * bw-jbnb.4 (QueueGit.land's own doc), shared with the batch staging squash (bw-wnaz): a squash `commit` at HEAD of
 * `dir` that changed `kit/`, in a tree that has the kit's installer, gets the kit installed and committed on top,
 * then must pass `--check`. Run with the host's own binary in node mode, so it needs no `node` on PATH.
 * `kitCommit` is undefined when nothing needed installing.
 */
async function reinstallKitIn(dir: string, commit: string, subject: string): Promise<KitReinstall> {
  const changed = await run(dir, ['diff', '--name-only', `${commit}^`, commit, '--', 'kit/']);
  if (changed.code !== 0) {
    return { ok: false, reason: `listing the squash's kit/ changes failed: ${changed.stderr || `exit ${changed.code}`}` };
  }
  if (changed.stdout === '' || !(await exists(path.join(dir, KIT_INSTALL_SCRIPT)))) {
    return { ok: true };
  }
  const install = await runNode(dir, [KIT_INSTALL_SCRIPT, '.']);
  if (install.code !== 0) {
    return { ok: false, reason: `node ${KIT_INSTALL_SCRIPT} exited ${install.code}: ${install.output}` };
  }
  await must(dir, ['add', '-A']);
  if ((await run(dir, ['diff', '--cached', '--quiet'])).code !== 0) {
    await must(dir, ['commit', '-q', '-m', `Reinstall the kit after ${subject}`]);
  }
  const check = await runNode(dir, [KIT_INSTALL_SCRIPT, '.', '--check']);
  if (check.code !== 0) {
    return { ok: false, reason: `node ${KIT_INSTALL_SCRIPT} --check still reports drift after the reinstall: ${check.output}` };
  }
  const head = await must(dir, ['rev-parse', 'HEAD']);
  return head === commit ? { ok: true } : { ok: true, kitCommit: head };
}

/** A detached staging worktree at `base` under `tmpDir` (bw-bqxx): squashes chain onto its HEAD, checks run in it. */
async function gitStaging(repo: string, tmpDir: string, base: string, strategy: LandStrategy): Promise<BatchStaging> {
  const dir = await fs.mkdtemp(path.join(tmpDir, 'bw-batch-'));
  const dispose = async (): Promise<void> => {
    await unlinkCheckoutLinks(dir); // a run() cut short leaves its junction; never let removal follow it (bw-dzgy)
    await run(repo, ['worktree', 'remove', '--force', dir]);
    await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    await run(repo, ['worktree', 'prune']);
  };
  try {
    await must(repo, ['worktree', 'add', '--detach', dir, base]);
  } catch (e) {
    await dispose();
    throw e;
  }
  return {
    // Leaves `dir` clean (reset+clean) on either failure, so the next squash starts from the same tip.
    async squash(branch, message): Promise<SquashResult> {
      const head = await must(dir, ['rev-parse', 'HEAD']);
      const committed = await commitBranch(dir, branch, message, strategy);
      if (!committed.ok) {
        await run(dir, ['reset', '--hard', head]);
        await run(dir, ['clean', '-fdx']);
        return committed.kind === 'failed'
          ? { ok: false, reason: `${strategy} of ${branch} onto the batch conflicts: ${committed.output}` }
          : { ok: false, reason: `${branch} adds nothing on top of the current batch` };
      }
      const commit = await must(dir, ['rev-parse', 'HEAD']);
      // bw-wnaz: as the single land does, a kit/ change is installed and committed on top of its own squash, so the
      // chain tip (what the checks run on, and what lands) carries the installed kit and a promote finds it in place.
      const kit = await reinstallKitIn(dir, commit, message.split('\n')[0]);
      if (!kit.ok) {
        await run(dir, ['reset', '--hard', head]);
        await run(dir, ['clean', '-fdx']);
        return { ok: false, reason: kit.reason };
      }
      return kit.kitCommit === undefined ? { ok: true, commit } : { ok: true, commit, kitCommit: kit.kitCommit };
    },

    async run(commands, env, timeoutMs) {
      const source = await dependencyDir(dir);
      let linked = false;
      if (source !== undefined) {
        try {
          await fs.symlink(source, path.join(dir, 'node_modules'), 'junction');
          linked = true;
        } catch {
          // commands must provide what they need
        }
      } else if (await exists(path.join(dir, 'package-lock.json'))) {
        await runCommand('npm ci', dir, timeoutMs).catch(() => undefined);
      }
      const runs: { command: string; exitCode: number }[] = [];
      // bw-tbws: the batch's once-per-batch check keeps a record and its full log like every other run.
      const keep = await runsDir(repo).catch(() => undefined);
      const record = keep
        ? new RunHandle(keep, {
            check: 'batch',
            source: env?.BW_RUN_SOURCE ?? 'queue',
            beads: (env?.BW_RUN_BEADS ?? '').split(',').filter(Boolean),
            commit: (await run(dir, ['rev-parse', 'HEAD']).then((r) => r.stdout.trim(), () => '')) || undefined,
          })
        : undefined;
      record?.plan(commands); // bw-gtzc: the steps still to come are listed
      try {
        for (const command of commands) {
          const go = (onOutput?: (chunk: string) => void) => runCommand(command, dir, timeoutMs, env, undefined, undefined, onOutput);
          const { exitCode } = await (record ? record.command(command, go) : go());
          runs.push({ command, exitCode });
        }
        record?.finishFromCommands();
      } finally {
        record?.finish('failed'); // only a throw reaches this still running
        if (keep) {
          await pruneRunsQuietly(keep);
        }
      }
      if (linked) {
        await fs.rmdir(path.join(dir, 'node_modules')).catch(() => fs.unlink(path.join(dir, 'node_modules')).catch(() => undefined));
      }
      return runs;
    },

    dispose,
  };
}

/**
 * The batch merge queue's git side (bw-nnwt; mergeBatch.ts's `BatchGit`). `repo` is the main checkout. The
 * already-landed check and cleanup are `gitQueueGit`'s own; the chain is built in temporary detached worktrees
 * under `tmpDir`, and `main` moves only in `landChain`, after the push.
 */
export function gitBatchGit(repo: string, mainRef = '', tmpDir = os.tmpdir(), strategy: LandStrategyReader = squashStrategy): BatchGit {
  const ready = async () => void (mainRef ||= await resolveMainRefAsync(repo));
  const queue = gitQueueGit(repo, mainRef, undefined, undefined, strategy);
  /** The integration ref (design 4.1), bootstrapped on first use: the batch's base and the tree it must land on. */
  const landedRef = async (): Promise<string> => {
    await bootstrapLandedRef(run, repo, mainRef);
    return landedRefName(mainRef);
  };

  return afterMain<BatchGit>(ready, {
    isOnMain: queue.isOnMain,
    removeWorktree: queue.removeWorktree,
    removeBranch: queue.removeBranch,
    originBranch: queue.originBranch,

    // The base is the integration ref, a local read; only a first-ever bootstrap fetches (design 4.3).
    async mainBase() {
      try {
        return { ok: true, sha: await must(repo, ['rev-parse', '--verify', `${await landedRef()}^{commit}`]) };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },

    stage: (base) => gitStaging(repo, tmpDir, base, strategy()),

    // The chain was built on the ref, so the ref moves to its tip by compare-and-swap from the value the chain started
    // on (found as the ref's current value, which the tip must descend from), then is pushed. Local main is not touched.
    async landChain(tip): Promise<ChainLandResult> {
      await landedRef();
      const base = (await readLandedRef(run, repo, mainRef)) as string;
      if ((await run(repo, ['merge-base', '--is-ancestor', base, tip])).code !== 0) {
        return { ok: false, reason: `update of ${landedRefName(mainRef)} failed: it moved or is locked since the batch was built` };
      }
      const swapped = await updateLandedRef(run, repo, mainRef, tip, base);
      if (!swapped.ok) {
        return { ok: false, reason: `update of ${landedRefName(mainRef)} failed: it moved or is locked since the batch was built` };
      }
      const pushed = await pushLandedRef(run, repo, mainRef, { base, tip });
      switch (pushed.kind) {
        case 'rejected':
          return { ok: false, reason: pushed.reason };
        case 'pending':
          return { ok: true, pushPending: true, warning: `origin could not be reached; the land stands locally and is pushed by the next land (${pushed.reason})` };
        case 'pushed':
          return { ok: true, pushed: true };
        case 'no-origin':
          return { ok: true };
      }
    },

    async treeOf(commit) {
      return must(repo, ['rev-parse', `${commit}^{tree}`]);
    },

    async landedTree() {
      return must(repo, ['rev-parse', `${await landedRef()}^{tree}`]);
    },
  }, ['stage']);
}
