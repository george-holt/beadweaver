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

/** @param repoRoot the main checkout (not a bead worktree) */
export function gitBeadWorkspaces(repoRoot: string): BeadWorkspaces {
  const exists = async (ref: string) => (await run(repoRoot, ['rev-parse', '--verify', '--quiet', ref])).code === 0;
  const hasOrigin = async () => (await run(repoRoot, ['remote', 'get-url', 'origin'])).code === 0;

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
        return { branch, path: wt, created: { branch: false, worktree: false } };
      }
      await ensureWorktreesIgnored(repoRoot);
      if (await exists(`refs/heads/${branch}`)) {
        await git(repoRoot, ['worktree', 'add', wt, branch]);
        return { branch, path: wt, created: { branch: false, worktree: true } };
      }
      const base = (await exists('refs/heads/master')) ? 'master' : 'main';
      await git(repoRoot, ['worktree', 'add', '-b', branch, wt, base]);
      return { branch, path: wt, created: { branch: true, worktree: true } };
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
      if (!(await hasOrigin())) {
        return undefined;
      }
      return pushBeadBranch(cwd, branch, lease);
    },
  };
}
