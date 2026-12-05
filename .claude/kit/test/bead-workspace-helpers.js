'use strict';

/*
 * Shared helpers for the bead-workspace kit test suite, split across test-bead-workspace.js
 * (claim/confinement, scenarios that build on each other through one shared sandbox) and
 * test-bead-workspace-retire.js, test-bead-workspace-retire-edges.js and
 * test-bead-workspace-placement.js (retirement/sweep and placement scenarios, each self-contained) so
 * they can run as independent processes -- and so in parallel -- instead of one long serial file
 * (bw-jkmb, bw-cbqz.1). Deliberately not named test-*.js: kit/test/run-all.js's file selection would otherwise
 * try to run this as its own (empty) suite.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd, resolveWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { locateWorkspace, createWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));
const { initStore } = require('./prepared-store'); // a copied prepared store, not a bd init per sandbox (bw-jnuc)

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
 * Claim `title` as a fresh bead with a workspace, WITHOUT spawning bd-claim.js (bw-zary):
 * bd-claim.js unconditionally runs the workspace retirement sweep on every call (see
 * lib/git-workspace's retireWorkspaces), which is production behaviour worth exercising when a
 * scenario is testing bd-claim.js itself -- its own sweep-triggering output, or its cwd-dependent
 * placement rules -- but is pure setup overhead for a scenario that only wants a claimed bead with
 * a workspace in place before testing something else entirely (retireWorkspaces() directly, or a
 * different script such as bd-claim-guard.js via runScriptStdin). Replicates bd-claim.js's
 * --with-workspace metadata exactly (claude_session_id, git_worktree_path, git_branch) AND its
 * guard-cache invalidation side effect (bd-claim-guard.js's Edit/Write and Bash/PowerShell paths
 * both cache ownership/worktree data per workspaceDir, invalidated only by a stamp bd-claim.js,
 * bd-session-release.js and bd-abandon.js each bump on every write that changes this metadata --
 * skipping that bump here would risk a scenario reading a stale cross-session worktreeIndex
 * snapshot taken before this claim existed), so the resulting bead and cache state are
 * indistinguishable from what bd-claim.js would have produced. Call bd-claim.js directly instead
 * when a scenario's own assertions are about bd-claim.js's behavior.
 */
function claimWithWorkspace(sandbox, sessionId, title) {
  const id = createBead(sandbox, title, 'task');
  const loc = locateWorkspace(id, sandbox);
  const created = createWorkspace(loc);
  runBd(
    [
      'update',
      id,
      '--claim',
      '--set-metadata',
      `claude_session_id=${sessionId}`,
      '--set-metadata',
      `git_worktree_path=${created.worktreePath}`,
      '--set-metadata',
      `git_branch=${created.branch}`,
    ],
    { cwd: sandbox }
  );
  const resolved = resolveWorkspace(sandbox);
  if (resolved.status === 'workspace') guardCache.bumpInvalidation(resolved.workspaceDir);
  return { id, branch: created.branch, worktreePath: created.worktreePath };
}

/*
 * claimWithWorkspace(), then one commit in the worktree, then (unless skipMerge)
 * fast-forward-merge that branch into master in the main sandbox checkout. Returns the bead id,
 * its branch and worktree path -- the common setup every retirement scenario starts from.
 */
function claimCommitMerge(sandbox, sessionId, title, { skipMerge = false } = {}) {
  const { id, branch, worktreePath } = claimWithWorkspace(sandbox, sessionId, title);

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

/*
 * Test-only cleanup for a worktree/branch a scenario deliberately left in a state
 * retireWorkspaces() will never retire (dirty, unmerged, wrong session, no merged_commit) --
 * bypasses retireWorkspaces entirely via plain git, since that's the point. Without this, such
 * leftovers accumulate as candidates every later scenario's claim-triggered sweep (bd-claim.js
 * calls retireWorkspaces() on every claim) has to re-walk, each candidate costing its own `bd
 * show` call -- the real driver of this file's runtime before bw-zary (one shared sandbox across
 * ~15 scenarios, several of which left permanent sweep debris). Best-effort: a scenario's own
 * assertions already ran by the time this is called, so a cleanup failure must not fail it.
 */
function discardWorkspace(sandbox, worktreePath, branch) {
  try {
    git(['-C', sandbox, 'worktree', 'remove', '--force', worktreePath]);
  } catch {
    /* best effort */
  }
  try {
    git(['-C', sandbox, 'branch', '-D', branch]);
  } catch {
    /* best effort */
  }
}

function makeRecorder() {
  const results = [];
  function record(name, fn) {
    const start = Date.now();
    try {
      fn();
      const elapsedS = (Date.now() - start) / 1000;
      results.push({ name, ok: true, elapsedS });
      console.log(`PASS: ${name}  (${elapsedS.toFixed(1)}s)`);
    } catch (e) {
      const elapsedS = (Date.now() - start) / 1000;
      results.push({ name, ok: false, error: e.stack || e.message, elapsedS });
      console.log(`FAIL: ${name}  (${elapsedS.toFixed(1)}s)\n  ${e.message}`);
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
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: sandbox });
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
  claimWithWorkspace,
  claimCommitMerge,
  release,
  close,
  discardWorkspace,
  makeRecorder,
  sleep,
  setup,
  teardown,
  finish,
};
