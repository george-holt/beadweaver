'use strict';
/**
 * The list of files git tracks in this repo, for a unit tooling test that needs it without starting a process (bw-fmsy).
 *
 * The unit run starts no process under the guard (scripts/script-test-guard.js), but three repo rules compare a folder against
 * `git ls-files`. The runner (scripts/run-script-tests.js, `--unit`) asks git once, writes the list to a file in its sealed run
 * folder and names that file in BW_TRACKED_FILES_FILE; the tests read the file. Decision: hand the list in rather than walk the
 * tree and re-implement .gitignore (nested ignore files, the global one, `!` rules, ignored-but-tracked files), because a walk
 * that disagrees with git would make the rule pass or fail for a reason that is not the rule's.
 *
 * Run alone (`node --test scripts/repo-rules.test.js`, no runner), the variable is absent and `git ls-files` runs here.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const ENV_VAR = 'BW_TRACKED_FILES_FILE';

/** `git ls-files -z` for `repo`, split. Throws when git fails. */
function askGit(repo = REPO_ROOT) {
  const r = spawnSync('git', ['-C', repo, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${repo}: ${r.stderr}`);
  return r.stdout.split('\0').filter(Boolean);
}

/** The runner's side: write the list to `file` (NUL-separated, as git prints it) and return the env entry that names it. */
function handIn(file, repo = REPO_ROOT) {
  fs.writeFileSync(file, askGit(repo).join('\0'));
  return { [ENV_VAR]: file };
}

/** This repo's tracked files, repo-relative with forward slashes: the handed-in list when there is one, else git's. */
function trackedFilesOfThisRepo() {
  const file = process.env[ENV_VAR];
  if (file) return fs.readFileSync(file, 'utf8').split('\0').filter(Boolean);
  return askGit(REPO_ROOT);
}

module.exports = { trackedFilesOfThisRepo, handIn, ENV_VAR, REPO_ROOT };
