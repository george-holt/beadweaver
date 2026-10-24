#!/usr/bin/env node
'use strict';

/*
 * What a scripted bead session does when the merge queue sends it a rebase conflict (bw-eptd.8, for the promo
 * capture scenarios, bw-vzhd.13, scripts/demo/promo/): the queue leaves the rebase paused in the bead's own
 * worktree and resumes the bead's session (`claude --resume <id> "<the conflict>"`); scripts/demo/fake-claude.js
 * sees a resume in a worktree that is mid-rebase and runs this first, then hands off again as fake-session.js does.
 *
 * Mid `git rebase`, `ours` is the base the branch is being replayed onto (main) and `theirs` is the
 * commit being replayed (the bead's own change) -- see git-rebase(1), "the meaning of ours and theirs
 * has been swapped" for rebase. Keeping `--theirs` preserves the bead's own intent, without needing to
 * understand either side's actual diff (the real session is asked to keep both sides' intent).
 * Never aborts: a rebase this cannot finish is left exactly as it is, and the session's handoff then
 * fails (handoff.js refuses an unclean worktree), so verify, not this, decides.
 *
 * `rebaseInProgress` here checks the `.git/rebase-merge`/`.git/rebase-apply` directory, NOT
 * `git rev-parse --verify REBASE_HEAD`: real git (confirmed 2.51.0, Windows) leaves the loose `REBASE_HEAD`
 * ref in place even after a rebase finishes cleanly -- only the rebase-merge/rebase-apply directory is
 * actually removed. `gitQueueGit.rebaseInProgress` (src/dispatch/mergeGit.ts) checks the directory too.
 */

const { spawnSync } = require('node:child_process');

const GIT_ENV = { ...process.env, GIT_EDITOR: 'true' };

function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });
}

/** Files `git` currently reports as unmerged (conflict markers in place), in `cwd`. */
function conflictedFiles(cwd) {
  const r = git(cwd, ['diff', '--name-only', '--diff-filter=U']);
  return r.stdout
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Whether `cwd` is still mid-rebase: the `rebase-merge`/`rebase-apply` state directory exists (see module header
 * for why this checks the directory, not `REBASE_HEAD`). */
function rebaseInProgress(cwd) {
  for (const kind of ['rebase-merge', 'rebase-apply']) {
    const r = git(cwd, ['rev-parse', '--git-path', kind]);
    const dir = r.stdout.trim();
    if (dir && require('node:fs').existsSync(require('node:path').resolve(cwd, dir))) {
      return true;
    }
  }
  return false;
}

/** Resolves every currently-conflicted file in `cwd` by keeping the bead's own side, then continues the rebase one step. */
function resolveStep(cwd) {
  for (const file of conflictedFiles(cwd)) {
    git(cwd, ['checkout', '--theirs', '--', file]);
    git(cwd, ['add', '--', file]);
  }
  git(cwd, ['rebase', '--continue']);
}

/** Finishes a paused rebase in `cwd`, one step per conflicting commit; gives up (leaving it paused) after `maxSteps`. */
function resolveConflictSession(cwd, maxSteps = 10) {
  console.log(`[scripted conflict session] resolving the paused rebase in ${cwd}`);
  for (let i = 0; i < maxSteps && rebaseInProgress(cwd); i++) {
    resolveStep(cwd);
  }
  console.log(rebaseInProgress(cwd) ? `[scripted conflict session] gave up: still mid-rebase after ${maxSteps} step(s)` : '[scripted conflict session] done: rebase finished');
}

module.exports = { conflictedFiles, rebaseInProgress, resolveStep, resolveConflictSession };

if (require.main === module) {
  try {
    resolveConflictSession(process.argv[2] || process.cwd());
  } catch (err) {
    console.error(`[scripted conflict session] ${err.message}`);
    process.exitCode = 1;
  }
}
