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
import { MergeGit } from './mergeWatcher';

interface GitResult {
  code: number;
  stdout: string;
}

/** Runs git (no shell, so a branch name is never interpreted) and resolves with the exit code. */
function run(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (!err) {
        resolve({ code: 0, stdout: stdout.trim() });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout: stdout.trim() });
      } else {
        reject(err); // git missing or not spawnable: a real failure, not "not merged"
      }
    });
  });
}

/** @param cwd any directory in the repository (the main checkout or a bead worktree) */
export function gitMergeGit(cwd: string, mainRef = 'main'): MergeGit {
  const isAncestor = async (a: string, b: string) => (await run(cwd, ['merge-base', '--is-ancestor', a, b])).code === 0;

  return {
    async mergeCommit(branch) {
      const ref = `refs/heads/${branch}`;
      const tip = await run(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
      if (tip.code !== 0 || tip.stdout === '') {
        return undefined;
      }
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
      // branch ever carried commits of its own.
      const log = await run(cwd, ['reflog', 'show', '--format=%gs', ref, '--']);
      return log.stdout.split('\n').some((subject) => subject.startsWith('commit')) ? tip.stdout : undefined;
    },
  };
}
