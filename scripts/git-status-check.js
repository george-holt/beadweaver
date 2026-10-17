'use strict';
/**
 * Detects files a test run leaves behind in its own working directory -- untracked or modified
 * paths that were not there before the run (bw-gdkz: a stray empty file named `{}` was once found
 * in the repo root after a run, origin never pinned down). Compares two `git status --porcelain`
 * snapshots of the same repo.
 */
const { execFileSync } = require('node:child_process');

function gitStatusLines(cwd) {
  const out = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean);
}

/** Lines present in `after` but not in `before` -- paths the run itself added or changed. */
function newGitStatusLines(before, after) {
  const seen = new Set(before);
  return after.filter((line) => !seen.has(line));
}

module.exports = { gitStatusLines, newGitStatusLines };
