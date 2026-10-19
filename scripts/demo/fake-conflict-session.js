#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the merge queue's conflict-resolution session (bw-hvjk AC3,
 * src/dispatch/conflictResolution.ts's `resolveConflictWithAgent`), for the promo capture scenarios
 * (bw-vzhd.13, scripts/demo/promo/). `resolveConflictWithAgent` spawns `claude -p <flags> "<prompt>"`
 * with no `--session-id`/`--resume` in a bead's own worktree while a rebase it started is paused on a
 * conflict; scripts/demo/fake-claude.js recognises that shape (no `/bw-dispatch` prompt, no `--resume`)
 * and runs this instead of fake-session.js's dispatch flow.
 *
 * Mid `git rebase`, `ours` is the base the branch is being replayed onto (main) and `theirs` is the
 * commit being replayed (the bead's own change) -- see git-rebase(1), "the meaning of ours and theirs
 * has been swapped" for rebase. Keeping `--theirs` preserves the bead's own intent, which is what the
 * real resolution session's prompt asks for, without needing to understand either side's actual diff.
 * Never aborts: a rebase this cannot finish is left exactly as it is, same as the real session's prompt
 * instructs, so the merge queue's own re-check decides whether it was resolved.
 *
 * `rebaseInProgress` here checks the `.git/rebase-merge`/`.git/rebase-apply` directory, NOT (only)
 * `git rev-parse --verify REBASE_HEAD` the way `gitQueueGit.rebaseInProgress` (src/dispatch/mergeGit.ts)
 * does: real git (confirmed 2.51.0, Windows) leaves the loose `REBASE_HEAD` ref in place even after a
 * rebase finishes cleanly -- only the rebase-merge/rebase-apply directory is actually removed -- so that
 * check alone would make this resolver (and the production code it stands in for) loop needlessly, or
 * think a successful resolution never finished. See fake-conflict-session.test.js and promoShot5.demo.ts
 * for the full finding; this file works around it locally rather than changing the production check.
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
