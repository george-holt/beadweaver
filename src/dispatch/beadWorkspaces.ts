/**
 * Real git adapter for the launcher's `BeadWorkspaces` port: the bead's own branch and worktree,
 * created by the dispatcher (bw-rdcs.2) with the same deterministic names the global claim hooks
 * use (`.claude/kit/hooks/lib/git-workspace.js`): branch `bead/<id>`, worktree
 * `<repo>/.beads/worktrees/<id>`, cut from `master` if the repo has one, else `main`.
 * No `vscode` import.
 */

import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';
import { BranchCheckedOutError, mainCheckoutHolding } from './branchCheckout';
import { pushBeadBranch } from './branchPush';
import type { BeadWorkspace, BeadWorkspaces } from './launcher';

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell; resolves with the exit code, rejects only when git cannot be spawned. */
function run(cwd: string, args: string[]): Promise<Exec> {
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
const normal = (p: string) => forward(path.resolve(p)).toLowerCase();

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
 * bw-nakg: a bead worktree has its own tracked `.beads/metadata.json` + `config.yaml`. When `bd` there cannot ask git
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
): BeadWorkspaces {
  const exists = async (ref: string) => (await run(repoRoot, ['rev-parse', '--verify', '--quiet', ref])).code === 0;
  const hasOrigin = async () => (await run(repoRoot, ['remote', 'get-url', 'origin'])).code === 0;

  /**
   * bw-vftd: where a NEW bead branch is cut from. Local main lags origin whenever the merge queue's post-push
   * `merge --ff-only` is refused (mergeGit.ts, bw-upxw), so with an origin fetch the base branch and cut from the
   * fetched tip. Falls back to the local base, with a `note` saying why, when the fetch fails or local carries commits
   * origin lacks. No origin: local, no note. Mirrors kit/hooks/lib/git-workspace.js resolveStartPoint.
   */
  const startPoint = async (): Promise<{ ref: string; note?: string }> => {
    const base = (await exists('refs/heads/master')) ? 'master' : 'main';
    if (!(await hasOrigin())) {
      return { ref: base };
    }
    const tracking = `refs/remotes/origin/${base}`;
    const fetched = await run(repoRoot, ['fetch', '--quiet', 'origin', `refs/heads/${base}:${tracking}`]);
    if (fetched.code !== 0) {
      const why = fetched.stderr.trim().split(/\r?\n/)[0] || `exit ${fetched.code}`;
      return { ref: base, note: `could not fetch origin ${base} (${why}); cut from local ${base}, which may lag origin` };
    }
    const tip = await git(repoRoot, ['rev-parse', '--verify', `${tracking}^{commit}`]);
    const localTip = await git(repoRoot, ['rev-parse', '--verify', `refs/heads/${base}^{commit}`]);
    if (tip === localTip) {
      return { ref: base };
    }
    if ((await run(repoRoot, ['merge-base', '--is-ancestor', localTip, tip])).code !== 0) {
      return { ref: base, note: `local ${base} has commits origin/${base} lacks; cut from local ${base}` };
    }
    const behind = await git(repoRoot, ['rev-list', '--count', `${localTip}..${tip}`]);
    return { ref: tip, note: `cut from origin/${base} (${tip.slice(0, 8)}); local ${base} was ${behind} commit(s) behind` };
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
        await git(repoRoot, ['worktree', 'remove', '--force', w.path]);
      }
      if (w.created?.branch) {
        await git(repoRoot, ['branch', '-D', w.branch]);
      }
    },

    /**
     * Leased on the tip last pushed, so a rebased branch reaches origin and someone else's push is never overwritten
     * (branchPush.ts, bw-rkyk). A repo with no `origin` skips it, as the merge queue's own push does.
     */
    async push(branch, cwd, lease) {
      if (stealth()) {
        return undefined; // Stealth: the bead branch stays local; the PR branch is the only thing pushed (mergeGit.ts)
      }
      if (!(await hasOrigin())) {
        return undefined;
      }
      return pushBeadBranch(cwd, branch, lease);
    },
  };
}
