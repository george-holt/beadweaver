'use strict';

/*
 * Shared helpers for the bead-workspace kit test suite, split across test-bead-workspace.js
 * (claim/confinement, scenarios that build on each other through one shared sandbox) and
 * test-bead-workspace-retire.js (retirement/sweep and placement scenarios, each self-contained) so
 * the two can run as independent processes -- and so in parallel -- instead of one long serial file
 * (bw-jkmb). Deliberately not named test-*.js: kit/test/run-all.js's file selection would otherwise
 * try to run this as its own (empty) suite.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runScriptStdin(script, stdinObj, env) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, script)], {
      encoding: 'utf8',
      input: JSON.stringify(stdinObj),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function showBead(sandbox, id) {
  const out = runBd(['show', id, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out)[0];
}

/*
 * Claim `title`/`issueType` as a fresh bead, make one commit in its worktree, and (unless
 * skipMerge) fast-forward-merge that branch into master in the main sandbox checkout. Returns the
 * bead id, its branch and worktree path -- the common setup every retirement scenario starts from.
 */
function claimCommitMerge(sandbox, sessionId, title, { skipMerge = false } = {}) {
  const id = createBead(sandbox, title, 'task');
  execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
  const bead = showBead(sandbox, id);
  const worktreePath = bead.metadata.git_worktree_path;
  const branch = bead.metadata.git_branch;

  fs.writeFileSync(path.join(worktreePath, 'work.txt'), `${title}\n`);
  git(['-C', worktreePath, 'add', 'work.txt']);
  git(['-C', worktreePath, 'commit', '-q', '-m', `work for ${id}`]);

  if (!skipMerge) {
    git(['-C', sandbox, 'checkout', '-q', 'master']);
    git(['-C', sandbox, 'merge', '-q', '--ff-only', branch]);
  }

  return { id, branch, worktreePath };
}

function release(sandbox, id, sessionId) {
  execFileSync(
    'node',
    [
      path.join(HOOKS_DIR, 'bd-session-release.js'),
      id,
      '--done=x',
      '--remaining=y',
      '--verification=z',
      '--blocker=w',
    ],
    { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId } }
  );
}

function close(sandbox, id) {
  runBd(['close', id, '--reason=test'], { cwd: sandbox });
}

function makeRecorder() {
  const results = [];
  function record(name, fn) {
    try {
      fn();
      results.push({ name, ok: true });
      console.log(`PASS: ${name}`);
    } catch (e) {
      results.push({ name, ok: false, error: e.stack || e.message });
      console.log(`FAIL: ${name}\n  ${e.message}`);
    }
  }
  return { record, results };
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

/*
 * retireWorkspaces() (called in-process, never spawned) reads this process's OWN
 * CLAUDE_CODE_SESSION_ID to decide whether IT is the bead's closer -- real when run inside a live
 * Claude Code session, unset when run directly (e.g. CI's `npm run test:kit`). Some scenarios need
 * some value here to be meaningful; every spawned child sets its own explicit
 * CLAUDE_CODE_SESSION_ID regardless, so this fallback never leaks into any of them (bw-qbea).
 */
function setup(tmpPrefix) {
  if (!process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = `kit-test-${process.pid}`;
  const sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), tmpPrefix)).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  // bw-uqpg: a real bd workspace has beads.role set (this repo's own .git/config does); an
  // unset-role sandbox is the one way this suite's throwaway repo differs from every real one bd
  // runs against, so set it rather than leave that gap for a future bd version to start minding.
  git(['-C', sandbox, 'config', 'beads.role', 'contributor']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: sandbox });
  return sandbox;
}

/*
 * Best-effort only: the embedded Dolt server (and, on Windows, transient AV/search-indexer scans of
 * a just-written temp tree) can hold a file lock for a bit after the last query even once stopped.
 * Failing to remove the OS temp directory is a hygiene issue, not a correctness one -- it must never
 * be conflated with a test-scenario failure, so this never throws.
 */
function teardown(sandbox) {
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750); // give the server process time to actually exit and release its files
  } catch {
    /* best effort -- embedded Dolt server may already be down */
  }
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === 8) {
        console.warn(`(cleanup) could not remove sandbox ${sandbox}: ${e.message} -- leaving it behind`);
        return;
      }
      sleep(500);
    }
  }
}

/** Prints the pass/fail tally and returns the process exit code. */
function finish(results) {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  return failed.length > 0 ? 1 : 0;
}

module.exports = {
  HOOKS_DIR,
  runBd,
  git,
  runScriptStdin,
  createBead,
  showBead,
  claimCommitMerge,
  release,
  close,
  makeRecorder,
  sleep,
  setup,
  teardown,
  finish,
};
