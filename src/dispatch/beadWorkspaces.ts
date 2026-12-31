/**
 * Real git adapter for the launcher's `BeadWorkspaces` port: the bead's own branch and worktree,
 * created by the dispatcher (bw-rdcs.2) with the same deterministic names the global claim hooks
 * use (`.claude/kit/hooks/lib/git-workspace.js`): branch `bead/<id>`, worktree
 * `<repo>/.beads/worktrees/<id>`, cut from `master` if the repo has one, else `main`.
 * No `vscode` import.
 */

import { execFile } from 'child_process';
import { watchCommand } from '../metrics/commandStalls';
import { recordGitNetworkCall } from '../metrics/gitNetwork';
import { traceAsync } from '../metrics/trace';
import { promises as fs, realpathSync } from 'fs';
import * as path from 'path';
import { BranchCheckedOutError, mainCheckoutHolding } from './branchCheckout';
import { pushBeadBranch } from './branchPush';
import { GitRunner, landedRefName, readLandedRef } from './landedRef';
import { resolveMainRefAsync, targetProblemAsync } from './mainBranch';
import { unlinkNodeModules } from './sharedDependencies';
import type { BeadWorkspace, BeadWorkspaces } from './launcher';

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell; resolves with the exit code, rejects only when git cannot be spawned. */
function run(cwd: string, args: string[]): Promise<Exec> {
  recordGitNetworkCall(args, cwd);
  return traceAsync(`git ${args[0]}`, 'git', { args, cwd }, () => watchCommand('git', args, () => spawnGit(cwd, args)));
}

function spawnGit(cwd: string, args: string[]): Promise<Exec> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout: stdout.trim(), stderr });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout: stdout.trim(), stderr });
      } else {
        reject(err);
      }
    });
  });
}

async function git(cwd: string, args: string[]): Promise<string> {
  const r = await run(cwd, args);
  if (r.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return r.stdout;
}

const forward = (p: string) => p.split(path.sep).join('/');
// bw-bygh: git lists worktrees by real path; macOS temp folders sit behind a symlink (/var -> /private/var), so use the real path when there is one.
const normal = (p: string) => {
  let resolved = path.resolve(p);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
    // not on disk yet: the resolved path is all there is
  }
  return forward(resolved).toLowerCase();
};

/**
 * bw-rggx: the dispatcher's own copy of the claim hook's ensureWorktreesIgnored (bw-efzs), so a repo without the
 * kit doesn't list its bead worktrees as untracked. Appends `.beads/worktrees/` to the common git dir's
 * info/exclude unless git already ignores it (a tracked .gitignore, an earlier call).
 */
async function ensureWorktreesIgnored(repoRoot: string): Promise<void> {
  const probe = await run(repoRoot, ['check-ignore', '-q', '.beads/worktrees/.probe/f']);
  if (probe.code === 0) {
    return;
  }
  if (probe.code !== 1) {
    throw new Error(`git check-ignore failed in ${repoRoot}: ${probe.stderr.trim() || `exit ${probe.code}`}`);
  }
  const common = await git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const file = path.join(common, 'info', 'exclude');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const current = await fs.readFile(file, 'utf8').catch(() => '');
  const sep = current === '' || current.endsWith('\n') ? '' : '\n';
  await fs.appendFile(file, `${sep}.beads/worktrees/\n`);
}

/**
 * bw-nakg: a bead worktree used to have its own tracked `.beads/metadata.json` + `config.yaml` (untracked since bw-vbsy.6,
 * so a worktree made now has none and the redirect is the only way bd finds the store). When `bd` there cannot ask git
 * for the main checkout, it falls back to that copy and auto-starts a Dolt server from the worktree's own config, which
 * has no database ("database ... not found"), so the session cannot write its handoff. An absolute `.beads/redirect`
 * (gitignored by bd's own .beads/.gitignore) makes bd use the main store without consulting git. Idempotent; skipped
 * in a repo with no bd store (nothing to point at). Absolute on purpose: bd ignores a relative target that does not resolve to a `.beads`.
 */
export async function pinWorktreeStore(repoRoot: string, worktree: string, outsideStore?: string): Promise<void> {
  // A Stealth repo whose store is under the home folder (bw-dfsv.2) points the worktree there instead.
  const store = outsideStore ?? path.join(repoRoot, '.beads');
  // `.beads/` alone proves nothing: `git worktree add` creates `.beads/worktrees/<id>` itself. metadata.json is bd's marker.
  if (!(await fs.stat(path.join(store, 'metadata.json')).then((s) => s.isFile(), () => false))) {
    return;
  }
  const dir = path.join(worktree, '.beads');
  await fs.mkdir(dir, { recursive: true });
  const want = `${forward(store)}\n`;
  const file = path.join(dir, 'redirect');
  if ((await fs.readFile(file, 'utf8').catch(() => undefined)) !== want) {
    await fs.writeFile(file, want);
  }
}

/** @param repoRoot the main checkout (not a bead worktree) */
export function gitBeadWorkspaces(
  repoRoot: string,
  outsideStore: () => string | undefined = () => undefined,
  /** bw-dfsv.5: true in a Stealth repo, where nothing of ours reaches the team's remote (docs/design/stealth.md). Read at each push, so a mode change applies. */
  stealth: () => boolean = () => false,
  /** bw-mjzh.4: how the start point reads git; a test hands in one that throws on `fetch`. Default: real git. */
  runner: GitRunner = run,
): BeadWorkspaces {
  const exists = async (ref: string) => (await runner(repoRoot, ['rev-parse', '--verify', '--quiet', ref])).code === 0;
  const hasOrigin = async () => (await run(repoRoot, ['remote', 'get-url', 'origin'])).code === 0;

  /**
   * bw-mjzh.4 (docs/design/main-authority.md 4.5): where a NEW bead branch is cut from -- the integration ref
   * `refs/beadweaver/<base>`, one local read, no fetch (the catch-up keeps it close to origin). Absent (never
   * bootstrapped): local base, with a `note` saying so when there is an origin local could lag; no origin: local, no
   * note. Mirrors kit/hooks/lib/git-workspace.js resolveStartPoint.
   */
  const startPoint = async (): Promise<{ ref: string; note?: string }> => {
    const missing = await targetProblemAsync(repoRoot); // bw-rjqy: a recorded target that is gone refuses the launch
    if (missing !== undefined) {
      throw new Error(missing);
    }
    const base = await resolveMainRefAsync(repoRoot);
    const tip = await readLandedRef(runner, repoRoot, base);
    if (tip === undefined && !(await exists(`refs/heads/${base}`)) && (await exists(`refs/remotes/origin/${base}`))) {
      return { ref: `origin/${base}`, note: `cut from origin/${base}: the target branch ${base} is not a local branch` };
    }
    if (tip === undefined) {
      return (await hasOrigin())
        ? { ref: base, note: `${landedRefName(base)} does not exist yet; cut from local ${base}, which may lag origin` }
        : { ref: base };
    }
    const localTip = (await runner(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`])).stdout;
    if (tip === localTip) {
      return { ref: base };
    }
    // bw-fegj: local base strictly ahead of a lagging ref (merges made outside the queue) -- the ref is the stale one.
    if (localTip !== '' && (await runner(repoRoot, ['merge-base', '--is-ancestor', tip, localTip])).code === 0) {
      return { ref: base };
    }
    return { ref: tip, note: `cut from ${landedRefName(base)} (${tip.slice(0, 8)}); local ${base} differs` };
  };

  return {
    async ensure(id): Promise<BeadWorkspace> {
      const branch = `bead/${id}`;
      const wt = forward(path.join(repoRoot, '.beads', 'worktrees', id));
      const listing = await git(repoRoot, ['worktree', 'list', '--porcelain']);
      const here = listing
        .split(/\r?\n\r?\n/)
        .map((block) => ({
          path: /^worktree (.+)$/m.exec(block)?.[1]?.trim(),
          branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim(),
        }))
        .find((w) => w.path !== undefined && normal(w.path) === normal(wt));
      if (here) {
        if (here.branch !== branch) {
          throw new Error(`Worktree at ${wt} is on "${here.branch ?? 'detached HEAD'}", not ${branch}; reconcile manually`);
        }
        await pinWorktreeStore(repoRoot, wt, outsideStore()); // also repairs a worktree made before the pin existed
        return { branch, path: wt, created: { branch: false, worktree: false } };
      }
      const inMain = mainCheckoutHolding(listing, branch, repoRoot); // bw-axzc.3: git's "already checked out" says nothing useful
      if (inMain !== undefined) {
        throw new BranchCheckedOutError(branch, inMain);
      }
      await ensureWorktreesIgnored(repoRoot);
      if (await exists(`refs/heads/${branch}`)) {
        await git(repoRoot, ['worktree', 'add', wt, branch]);
        await pinWorktreeStore(repoRoot, wt, outsideStore());
        return { branch, path: wt, created: { branch: false, worktree: true } };
      }
      const start = await startPoint();
      await git(repoRoot, ['worktree', 'add', '-b', branch, wt, start.ref]);
      await pinWorktreeStore(repoRoot, wt, outsideStore());
      return { branch, path: wt, created: { branch: true, worktree: true }, ...(start.note ? { startNote: start.note } : {}) };
    },

    async discard(w) {
      if (w.created?.worktree) {
        await unlinkNodeModules(path.join(w.path, 'node_modules')); // the launch may have linked dependencies: git would follow the links (bw-ncrj)
        await git(repoRoot, ['worktree', 'remove', '--force', w.path]);
      }
      if (w.created?.branch) {
        await git(repoRoot, ['branch', '-D', w.branch]);
      }
    },

    /**
     * A plain push: the branch is append-only (bw-mjzh.6), so origin's copy is always an ancestor of it (branchPush.ts).
     * A repo with no `origin` skips it, as the merge queue's own push does.
     */
    async push(branch, cwd) {
      if (stealth()) {
        return undefined; // Stealth: the bead branch stays local; the PR branch is the only thing pushed (mergeGit.ts)
      }
      if (!(await hasOrigin())) {
        return undefined;
      }
      return pushBeadBranch(cwd, branch);
    },
  };
}
