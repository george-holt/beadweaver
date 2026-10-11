/**
 * Real git adapter for the launcher's `BeadWorkspaces` port: the bead's own branch and worktree,
 * created by the dispatcher (bw-rdcs.2) with the same deterministic names the global claim hooks
 * use (`.claude/kit/hooks/lib/git-workspace.js`): branch `bead/<id>`, worktree
 * `<repo>/.beads/worktrees/<id>`, cut from `master` if the repo has one, else `main`.
 * No `vscode` import.
 */

import { execFile } from 'child_process';
import * as path from 'path';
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

    /** A plain push (never forced): later pushes of the same branch fast-forward. A repo with no `origin` skips it, as the merge queue's own push does. */
    async push(branch, cwd) {
      if (!(await hasOrigin())) {
        return;
      }
      await git(cwd, ['push', '-u', 'origin', branch]);
    },
  };
}
