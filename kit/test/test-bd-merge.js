#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-merge.js and its exemption in
 * bd-claim-guard.js (machineTranslate-0pdg.23): the documented merge step
 * ("git checkout master && git merge --ff-only bead/<id>") is denied by the
 * confinement guard when run as its own tool call with cwd in the main
 * checkout while a Bead is claimed -- the only reason it had ever worked was
 * a session chaining `cd` into the same command, the guard's own documented
 * "known limitation". bd-merge.js is the sanctioned replacement: every git
 * operation it runs is path-explicit (`git -C <repo>`), so its own cwd never
 * matters, and bd-claim-guard.js exempts invocations of exactly this script
 * for exactly the Bead the invoking session owns.
 *
 *   node kit/test/test-bd-merge.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { beadBranch, isAncestorStrict } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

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

function runMerge(id, sessionId, cwd) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-merge.js'), id], {
      encoding: 'utf8',
      cwd: cwd || sandbox,
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

function assertAllowed(result, why) {
  assert.strictEqual(result.stdout, '', `expected no denial (${why}), got: ${result.stdout}`);
}

function assertDenied(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a denial, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'deny');
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

function createBead(title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType || 'task'}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function claim(id, sessionId, opts = []) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, ...opts], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
}

function commitOnBeadBranch(id, filename, content) {
  const wt = path.join(sandbox, '.beads', 'worktrees', id);
  fs.writeFileSync(path.join(wt, filename), content || 'work\n');
  git(['-C', wt, 'add', '.']);
  git(['-C', wt, 'commit', '-q', '-m', `work for ${id}`]);
  return wt;
}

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

let sandbox;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-merge-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  // Real Beads repos gitignore .beads/worktrees/ (see jastudy's own
  // .gitignore) so that a `git add .`/`git status` at the repo root never
  // picks up a nested Bead worktree's own files as if they belonged to the
  // main checkout's tree. Scenario 5 below commits a file directly at the
  // sandbox root after a Bead is claimed, so the sandbox needs this too, or
  // it would mis-track the worktree the same way an unignored real repo would.
  fs.writeFileSync(path.join(sandbox, '.gitignore'), '.beads/worktrees/\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'bm'], { cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750);
  } catch {
    /* best effort */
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

function main() {
  setup();
  try {
    record('1. guard denies the documented raw merge command from the main checkout while owned', () => {
      const id = createBead('Raw merge attempt');
      claim(id, `session-${id}`, ['--with-workspace']);
      commitOnBeadBranch(id, 'work.txt');

      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: `session-${id}`,
          cwd: sandbox,
          tool_input: { command: `git checkout master && git merge --ff-only ${beadBranch(id)}` },
        })
      );
      assert.ok(denied.length > 0);
    });

    record('2. guard exempts bd-merge.js for the Bead the session owns, cwd in main checkout', () => {
      const id = createBead('Exempted invocation');
      claim(id, `session-${id}`, ['--with-workspace']);
      commitOnBeadBranch(id, 'work.txt');

      assertAllowed(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: `session-${id}`,
          cwd: sandbox,
          tool_input: { command: `node ${path.join(HOOKS_DIR, 'bd-merge.js')} ${id}` },
        }),
        'bd-merge.js invocation for the owned Bead'
      );
    });

    record('3. guard still denies bd-merge.js for a Bead this session does NOT own', () => {
      const mine = createBead('Mine');
      const theirs = createBead('Not mine');
      claim(mine, 'session-mine', ['--with-workspace']);
      claim(theirs, 'session-theirs', ['--with-workspace']);

      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-mine',
          cwd: sandbox,
          tool_input: { command: `node ${path.join(HOOKS_DIR, 'bd-merge.js')} ${theirs}` },
        })
      );
      assert.ok(denied.length > 0);
    });

    record('4. guard still denies ordinary implementation commands in the main checkout', () => {
      const id = createBead('Ordinary command');
      claim(id, `session-${id}`, ['--with-workspace']);

      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: `session-${id}`,
          cwd: sandbox,
          tool_input: { command: 'npm test' },
        })
      );
      assert.ok(denied.length > 0);
    });

    record('5. bd-merge.js rebases and fast-forwards master, and close-guard then allows close', () => {
      const id = createBead('Real merge');
      const sessionId = `session-${id}`;
      claim(id, sessionId, ['--with-workspace']);
      commitOnBeadBranch(id, 'feature.txt', 'feature work\n');

      // Advance master independently first, so the rebase is a REAL rebase,
      // not a no-op fast-forward that would pass even with rebase broken.
      fs.writeFileSync(path.join(sandbox, 'unrelated.txt'), 'unrelated master work\n');
      git(['-C', sandbox, 'add', '.']);
      git(['-C', sandbox, 'commit', '-q', '-m', 'unrelated master commit']);

      const result = runMerge(id, sessionId);
      assert.strictEqual(result.code, 0, `expected bd-merge.js to succeed, got: ${result.stderr}`);
      assert.ok(result.stdout.includes(id), 'success message should name the Bead');

      assert.ok(
        isAncestorStrict(sandbox, beadBranch(id), 'master'),
        "bead's branch must be an ancestor of master after merge"
      );
      assert.ok(fs.existsSync(path.join(sandbox, 'unrelated.txt')), 'master\'s own prior commit must survive');
      assert.ok(fs.existsSync(path.join(sandbox, 'feature.txt')), "bead's work must now be on master");

      assertAllowed(
        runScriptStdin('bd-close-guard.js', {
          tool_name: 'Bash',
          cwd: sandbox,
          tool_input: { command: `bd close ${id} --reason="done"` },
        }),
        'branch is now an ancestor of master'
      );
    });

    record('6. bd-merge.js refuses when invoked by a session that does not own the Bead', () => {
      const id = createBead('Foreign session attempt');
      claim(id, `session-${id}`, ['--with-workspace']);
      commitOnBeadBranch(id, 'work.txt');

      const result = runMerge(id, 'some-other-session');
      assert.notStrictEqual(result.code, 0, 'must fail for a non-owning session');
      assert.ok(/does not own/.test(result.stderr), `expected an ownership refusal, got: ${result.stderr}`);
    });

    record('7. bd-merge.js aborts and reports a genuine rebase conflict, leaving the worktree clean', () => {
      const id = createBead('Conflicting merge');
      const sessionId = `session-${id}`;
      claim(id, sessionId, ['--with-workspace']);
      const wt = commitOnBeadBranch(id, 'clash.txt', 'bead version\n');

      fs.writeFileSync(path.join(sandbox, 'clash.txt'), 'master version\n');
      git(['-C', sandbox, 'add', '.']);
      git(['-C', sandbox, 'commit', '-q', '-m', 'conflicting master commit']);

      const result = runMerge(id, sessionId);
      assert.notStrictEqual(result.code, 0, 'must fail on a real conflict');
      assert.ok(/[Rr]ebase/.test(result.stderr), `expected a rebase failure message, got: ${result.stderr}`);

      const status = git(['-C', wt, 'status', '--porcelain']);
      assert.strictEqual(status.trim(), '', 'the aborted rebase must leave the worktree clean');
      const rebaseInProgress = fs.existsSync(path.join(sandbox, '.git', 'worktrees', id, 'rebase-merge'));
      assert.ok(!rebaseInProgress, 'the rebase must have been aborted, not left in progress');
    });

    // bw-ugmk: this scenario failed intermittently in a full `kit/test/run-all.js` pass
    // (once 2026-10-13, reproduced again 2026-10-18) but passed 50/50 when run in
    // isolation, repeated (its own standalone harness, not this file -- the merge-gate
    // hook's textual match on "bd-merge.js" denies invoking this file directly from a
    // Claude session's Bash tool, catching its own filename as a false positive). Both
    // real failures coincided with genuine system memory pressure during the run: the
    // 2026-10-18 occurrence hit the same `npm run test:kit` that an unrelated,
    // explicitly timing-sensitive test (test-claim-guard-cache.js scenario 2, "warm call
    // ... is fast") also failed in, and Claude Code's own background-task reaper killed
    // that same run moments later for being "critically low on memory" -- unrelated to
    // this repo's own processes (the only lingering dolt.exe instances found were the
    // user's real, persistent bd servers, not test sandboxes). bd-merge.js's bw-fxl fix
    // (the sync commit landing before the rebase) was re-read and is correct; this reads
    // as resource-contention flakiness in the environment, not a gap in that fix. Left
    // running rather than quarantined, per docs/testing.md's convention for this class of
    // flake (its demo-lock.test.js note). No stderr from either real occurrence was
    // captured, so the exact failing step (an uncommitted-changes report, or an uncaught
    // exception from a transient `git status` failure -- none of isClean/
    // isCleanOfTrackedChanges/trackedChangedPaths in bd-merge.js is wrapped in try/catch)
    // remains unconfirmed; a future occurrence should capture full stdout/stderr before
    // deciding whether bd-merge.js's git calls need retrying.
    record('8. bd-merge.js succeeds first time when a lone interactions.jsonl diff is uncommitted in the main checkout (bw-fxl)', () => {
      const id = createBead('Lone interactions diff');
      const sessionId = `session-${id}`;
      const exportPath = path.join(sandbox, '.beads', 'interactions.jsonl');
      fs.writeFileSync(exportPath, '{"n":1}\n');
      git(['-C', sandbox, 'add', '-f', '--', '.beads/interactions.jsonl']);
      git(['-C', sandbox, 'commit', '-q', '-m', 'track interactions export']);
      claim(id, sessionId, ['--with-workspace']);
      commitOnBeadBranch(id, 'interactions-feature.txt', 'feature\n');
      fs.writeFileSync(exportPath, '{"n":1}\n{"n":2}\n');

      const result = runMerge(id, sessionId);
      assert.strictEqual(result.code, 0, `expected first-run success, got: ${result.stderr}`);
      assert.ok(
        isAncestorStrict(sandbox, beadBranch(id), 'master'),
        "bead's branch must be an ancestor of master after a single run"
      );
      assert.ok(fs.existsSync(path.join(sandbox, 'interactions-feature.txt')), "bead's work must be on master");
    });
  } finally {
    teardown();
  }

  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  if (results.some((r) => !r.ok)) process.exit(1);
}

main();
