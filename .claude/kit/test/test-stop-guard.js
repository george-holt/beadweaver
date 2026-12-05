#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-stop-guard.js, including the
 * dirty-worktree exception added for machineTranslate-0pdg.8 (a bead whose
 * worktree still has uncommitted/untracked changes is live work, not
 * abandonment, and the stop is allowed rather than forcing a release).
 * Builds its own throwaway git+bd sandbox, drives the real script over
 * stdin the way Claude Code's Stop hook does, and tears the sandbox down.
 * Re-runnable:
 *
 *   node kit/test/test-stop-guard.js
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
const { initStore } = require('./prepared-store');

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runGuard(sessionId, cwd) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-stop-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: sessionId, cwd }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function assertAllowed(result, why) {
  assert.strictEqual(result.stdout, '', `expected stop allowed (${why}), got: ${result.stdout}`);
}

function assertBlocked(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a block, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.decision, 'block');
  return parsed.reason;
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function claim(sandbox, id, sessionId, { withWorkspace = false } = {}) {
  const args = [path.join(HOOKS_DIR, 'bd-claim.js'), id];
  if (withWorkspace) args.push('--with-workspace');
  return execFileSync('node', args, {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-stop-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'sg'],{ cwd: sandbox });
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
    record('1. no session id: allowed without querying bd', () => {
      assertAllowed(runGuard('', sandbox), 'no session id to check ownership against');
    });

    record('2. non-Beads directory: allowed', () => {
      const outside = fs.realpathSync(os.tmpdir());
      assertAllowed(runGuard('session-outside', outside), 'no Beads workspace here');
    });

    record('3. session owns nothing: allowed', () => {
      assertAllowed(runGuard('session-idle', sandbox), 'zero owned open Beads');
    });

    let cleanBead;
    record('4. owned Bead, clean untouched worktree: blocked (original protection intact)', () => {
      cleanBead = createBead(sandbox, 'Clean and untouched', 'task');
      const sessionId = `session-${cleanBead}`;
      claim(sandbox, cleanBead, sessionId, { withWorkspace: true });

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(cleanBead), 'block reason must name the Bead');
      assert.ok(reason.includes('bd-session-release.js'), 'block reason must point at release as the escape hatch');
    });

    let dirtyBead, dirtyWt;
    record('5. owned Bead, dirty worktree (uncommitted file): allowed -- live work, not abandonment', () => {
      dirtyBead = createBead(sandbox, 'Live work in progress', 'task');
      const sessionId = `session-${dirtyBead}`;
      claim(sandbox, dirtyBead, sessionId, { withWorkspace: true });
      dirtyWt = path.join(sandbox, '.beads', 'worktrees', dirtyBead);
      fs.writeFileSync(path.join(dirtyWt, 'wip.txt'), 'still working\n');

      assertAllowed(runGuard(sessionId, sandbox), 'worktree has uncommitted changes -- session may resume');
    });

    record('6. same Bead, untracked-only file: still allowed (untracked counts as dirty)', () => {
      const sessionId = `session-${dirtyBead}`;
      fs.writeFileSync(path.join(dirtyWt, 'another-new-file.txt'), 'also new, never added\n');
      assertAllowed(runGuard(sessionId, sandbox), 'untracked file is still live work');
    });

    record('7. same Bead, committed back to clean: blocked again (abandonment case restored)', () => {
      const sessionId = `session-${dirtyBead}`;
      git(['-C', dirtyWt, 'add', '.']);
      git(['-C', dirtyWt, 'commit', '-q', '-m', `wip for ${dirtyBead}`]);

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(dirtyBead), 'block reason must name the Bead once clean again');
    });

    record('8. non-implementation type (epic): no worktree recorded, falls through to block', () => {
      const epicBead = createBead(sandbox, 'An epic', 'epic');
      const sessionId = `session-${epicBead}`;
      claim(sandbox, epicBead, sessionId); // epic type gets no workspace

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(epicBead), 'block reason must name the Bead');
    });

    record('9. recorded worktree missing from disk: cleanliness check fails, blocked (fail-closed)', () => {
      const goneBead = createBead(sandbox, 'Worktree vanished', 'task');
      const sessionId = `session-${goneBead}`;
      claim(sandbox, goneBead, sessionId, { withWorkspace: true });
      const wt = path.join(sandbox, '.beads', 'worktrees', goneBead);
      fs.rmSync(wt, { recursive: true, force: true }); // remove the directory without going through `git worktree remove`

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(goneBead), 'block reason must name the Bead');
      assert.ok(reason.toLowerCase().includes('could not be checked'), 'block reason must say the check itself failed');
    });

    record('10. two owned Beads, both parked (clean worktree): blocked, names both', () => {
      // bw-exbx: a session may own many Beads; the stop guard blocks on each owned Bead that is not
      // live work, and lists them all instead of calling the count itself a violation.
      const sessionId = 'session-multi';
      const a = createBead(sandbox, 'First of two', 'task');
      const b = createBead(sandbox, 'Second of two', 'task');
      claim(sandbox, a, sessionId, { withWorkspace: true });
      claim(sandbox, b, sessionId, { withWorkspace: true }); // second claim succeeds (no one-bead rule)

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(a) && reason.includes(b), 'block reason must name both Beads');
      assert.ok(!/invariant/i.test(reason), 'owning two Beads is not itself a violation');
      assert.ok(reason.includes('bd-session-release.js'), 'block reason must point at release');
    });

    record('11. two owned Beads, one dirty and one clean: blocked, names only the parked one', () => {
      const sessionId = 'session-multi';
      const [a, b] = ['First of two', 'Second of two'].map((t) => {
        const issues = JSON.parse(runBd(['list', '--json', '--status=in_progress'], { cwd: sandbox }).out);
        return issues.find((i) => i.title === t).id;
      });
      fs.writeFileSync(path.join(sandbox, '.beads', 'worktrees', a, 'wip.txt'), 'live\n');

      const reason = assertBlocked(runGuard(sessionId, sandbox));
      assert.ok(reason.includes(b), 'block reason must name the parked Bead');
      assert.ok(!reason.includes(a), 'block reason must not name the live Bead');
    });

    record('12. two owned Beads, both dirty: allowed -- both are live work', () => {
      const sessionId = 'session-multi';
      const issues = JSON.parse(runBd(['list', '--json', '--status=in_progress'], { cwd: sandbox }).out);
      const b = issues.find((i) => i.title === 'Second of two').id;
      fs.writeFileSync(path.join(sandbox, '.beads', 'worktrees', b, 'wip.txt'), 'live\n');

      assertAllowed(runGuard(sessionId, sandbox), 'every owned Bead has uncommitted changes');
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
