'use strict';
/**
 * Shared JSONL test-run log (bw-auda.5): every tier/runner appends one line per run here, so
 * "where are our tests finding issues, and how much value do the integration/e2e tiers give" is
 * answerable from this file instead of being invisible in console scrollback. See docs/testing.md,
 * "Test reporter".
 *
 * Lives at the MAIN checkout's test-results/runs.jsonl, not the invoking bead worktree's own
 * (gitignored) test-results/ -- `git rev-parse --git-common-dir` resolves to the same absolute
 * path from any linked worktree, so every bead's own run lands beside main's and beside every
 * other bead's, in one file (AC2).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadEntries, partition } = require('./quarantine.js');

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
}

/** The shared log file's absolute path, resolved from `cwd` (any worktree of this repo, or any repo at all). */
function sharedLogFile(cwd = process.cwd()) {
  const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  const repoRoot = commonDir ? path.dirname(commonDir) : path.resolve(cwd);
  return path.join(repoRoot, 'test-results', 'runs.jsonl');
}

/** `bead/<id>` -> `<id>`; undefined off a branch with no `bead/` prefix (main, a manual topic branch). */
function beadFromBranch(branch) {
  const m = /^bead\/(.+)$/.exec(branch || '');
  return m ? m[1] : undefined;
}

/**
 * Appends one JSON line recording a test run. `entry`: tier, command (the npm script a human would
 * type), passed/failed/skipped counts, failingTests (title strings, [] if none) and durationMs.
 * `scope` (bw-ajwn.4) is the grep/filter and file list a run was narrowed to -- omitted from the
 * written line entirely when the run was not narrowed, rather than recorded as `null`/`undefined`,
 * so `src/dispatch/testRuns.ts` can tell "whole suite" from "narrowed, filter unknown".
 * commit, branch, bead, host and the timestamp are filled in here so every call site stays short.
 * `cwd` (whose git state to record; defaults to process.cwd()) and `logFile` are overridable for
 * scripts/test-log.test.js and for callers whose cwd is not where the run's own git state lives
 * (e.g. an extension host whose process.cwd() is not the repo).
 *
 * bw-hgax: failing titles test/quarantine.json covers (scripts/quarantine.js; `quarantine` overrides
 * the list) move out of failingTests/failed into `quarantined: [{ test, bead }]`, always present.
 * Returns the line; with BW_RUN_RESULT_FILE set it is also written there (overwriting), so a runner
 * whose tests ran in a child process (node --test, mocha) can settle its exit status from it.
 */
function appendRun(entry, { cwd = process.cwd(), logFile, quarantine } = {}) {
  let entries = quarantine;
  if (!entries) {
    try {
      entries = loadEntries();
    } catch (e) {
      // The runner's own settle() reports a malformed list and fails the run; here it only means nothing is quarantined.
      console.warn(`test-log: ${e.message}`);
      entries = [];
    }
  }
  const { failing, quarantined } = partition(entry.tier, entry.failingTests ?? [], entries);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const line = {
    at: new Date().toISOString(),
    tier: entry.tier,
    command: entry.command,
    commit: git(['rev-parse', 'HEAD'], cwd),
    branch,
    bead: beadFromBranch(branch),
    host: os.hostname(),
    passed: entry.passed ?? 0,
    // A count the runner tallied may exceed its titles (a node:test suite fails beside its test), so only the quarantined titles come off it.
    failed: Math.max(failing.length, (entry.failed ?? 0) - quarantined.length),
    skipped: entry.skipped ?? 0,
    failingTests: failing,
    quarantined,
    durationMs: entry.durationMs,
    ...(entry.scope !== undefined ? { scope: entry.scope } : {}),
  };
  if (process.env.BW_RUN_RESULT_FILE) {
    try {
      fs.writeFileSync(process.env.BW_RUN_RESULT_FILE, JSON.stringify(line));
    } catch (e) {
      console.warn(`test-log: could not write ${process.env.BW_RUN_RESULT_FILE}: ${e.message}`);
    }
  }
  // Set by a meta-test that spawns a runner script against a tiny synthetic fixture to test the
  // runner's OWN mechanics (scripts/run-integration.test.js, scripts/clean-install/run.test.js) --
  // that is not a real validation run of this repo's suite, so it must not pollute the shared log.
  if (process.env.BW_TEST_LOG_DISABLE) return line;
  const file = logFile ?? sharedLogFile(cwd);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch (e) {
    // A logging failure (disk full, permissions) must never be mistaken for the test run's own
    // result, nor mask it by throwing from a caller's `finally`: warn and move on.
    console.warn(`test-log: could not append to ${file}: ${e.message}`);
  }
  return line;
}

module.exports = { appendRun, sharedLogFile, beadFromBranch };
