#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-close-cleanup.js: the PostToolUse hook that
 * clears a Bead's claude_session_id metadata once `bd close` actually lands
 * (machineTranslate-0pdg.24 -- bd close itself never clears the tag, so
 * retireWorkspaces's "no session's metadata on the bead" precondition was
 * never satisfied by the normal claim->work->merge->close path).
 *
 * Builds its own throwaway git+bd sandbox, drives the real hook over stdin
 * the way Claude Code does (as a PostToolUse hook, fired after the `bd
 * close` command already ran for real), and tears the sandbox down.
 * Re-runnable:
 *
 *   node kit/test/test-close-cleanup.js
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
const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runCleanupHook(command, cwd) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-close-cleanup.js')], {
    encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command } }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function claim(sandbox, id, sessionId) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
}

function metadataOf(sandbox, id) {
  return JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0].metadata || {};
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-cleanup-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cc'],{ cwd: sandbox });
}

function labelsOf(sandbox, id) {
  return JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0].labels || [];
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
    record('1. a real close clears the closed Bead\'s claude_session_id', () => {
      const id = createBead(sandbox, 'Simple task', 'task');
      claim(sandbox, id, 'session-a');
      assert.strictEqual(metadataOf(sandbox, id).claude_session_id, 'session-a', 'precondition: tag set by claim');

      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      const out = runCleanupHook(`bd close ${id} --reason=done`, sandbox);
      assert.strictEqual(out, '', 'hook produces no output on success');

      assert.strictEqual(
        metadataOf(sandbox, id).claude_session_id,
        undefined,
        'claude_session_id must be cleared once the close actually landed'
      );
    });

    record('2. a close that did NOT actually happen leaves the tag alone', () => {
      const id = createBead(sandbox, 'Still open', 'task');
      claim(sandbox, id, 'session-b');
      // Do NOT run `bd close` for real -- simulate a close attempt that was
      // denied upstream (e.g. by bd-close-guard.js) or otherwise failed.
      runCleanupHook(`bd close ${id}`, sandbox);

      assert.strictEqual(
        metadataOf(sandbox, id).claude_session_id,
        'session-b',
        'the tag must survive when the Bead is not actually closed'
      );
    });

    record('3. a command that is not a close is ignored', () => {
      const id = createBead(sandbox, 'Untouched', 'task');
      claim(sandbox, id, 'session-c');
      runCleanupHook(`bd show ${id}`, sandbox);
      runCleanupHook(`bd update ${id} --notes="mentions bd close in prose"`, sandbox);

      assert.strictEqual(metadataOf(sandbox, id).claude_session_id, 'session-c', 'unrelated commands must not clear the tag');
    });

    record('4. a closed Bead with no claude_session_id metadata is a no-op, not a crash', () => {
      const id = createBead(sandbox, 'A task', 'task');
      // Never claimed -- no claude_session_id was ever set.
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      const out = runCleanupHook(`bd close ${id}`, sandbox);
      assert.strictEqual(out, '');
      assert.strictEqual(metadataOf(sandbox, id).claude_session_id, undefined);
    });

    record('5. non-Beads directory: hook is a no-op, not a crash', () => {
      const outside = fs.realpathSync(os.tmpdir());
      const out = runCleanupHook('bd close some-id', outside);
      assert.strictEqual(out, '');
    });

    record('6. multi-Bead close in one command clears every actually-closed Bead', () => {
      const first = createBead(sandbox, 'First', 'task');
      const second = createBead(sandbox, 'Second', 'task');
      claim(sandbox, first, 'session-d');
      claim(sandbox, second, 'session-e');
      runBd(['close', first, '--reason=done'], { cwd: sandbox });
      runBd(['close', second, '--reason=done'], { cwd: sandbox });

      runCleanupHook(`bd close ${first} ${second}`, sandbox);

      assert.strictEqual(metadataOf(sandbox, first).claude_session_id, undefined);
      assert.strictEqual(metadataOf(sandbox, second).claude_session_id, undefined);
    });

    record('7. clearing the tag bumps the guard cache invalidation stamp', () => {
      const id = createBead(sandbox, 'Cache bump', 'task');
      claim(sandbox, id, 'session-f');
      const resolved = require(path.join(HOOKS_DIR, 'lib', 'bd-common')).resolveWorkspace(sandbox);
      const before = guardCache.currentStamp(resolved.workspaceDir);

      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);

      const after = guardCache.currentStamp(resolved.workspaceDir);
      assert.ok(after > before, 'invalidation stamp must advance so a cached "owned" answer is not served stale');
    });

    record('8. retirement: closed-by-a-different-session-tag Bead becomes retirable once the tag is cleared', () => {
      const id = createBead(sandbox, 'Retirement demo', 'task');
      claim(sandbox, id, 'session-g');
      // Merge the (empty) bead branch into master so it's an ancestor.
      git(['-C', sandbox, 'merge', '--no-edit', '-q', `bead/${id}`]);
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);
      assert.strictEqual(metadataOf(sandbox, id).claude_session_id, undefined);

      // Sweep from a DIFFERENT session than the one that claimed/closed it --
      // this is exactly the case that was permanently stuck before the fix.
      const { retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
      const oldEnv = process.env.CLAUDE_CODE_SESSION_ID;
      process.env.CLAUDE_CODE_SESSION_ID = 'a-totally-different-session';
      let result;
      try {
        result = retireWorkspaces(sandbox, { execute: true });
      } finally {
        process.env.CLAUDE_CODE_SESSION_ID = oldEnv;
      }
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
    });

    record('9. closing drops every dispatch-* label except dispatch-cleanup-pending, and leaves other labels', () => {
      const id = createBead(sandbox, 'Labelled', 'task');
      claim(sandbox, id, 'session-h');
      runBd(['update', id, '--add-label', 'dispatch-running', '--add-label', 'dispatch-needs-merge',
        '--add-label', 'dispatch-cleanup-pending', '--add-label', 'keep-me'], { cwd: sandbox });
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);

      assert.deepStrictEqual(labelsOf(sandbox, id).sort(), ['dispatch-cleanup-pending', 'keep-me']);
    });

    record('10. label cleanup also runs for a closed Bead that carries no session tag', () => {
      const id = createBead(sandbox, 'Untagged labelled', 'task');
      runBd(['update', id, '--add-label', 'dispatch-running'], { cwd: sandbox });
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);
      assert.deepStrictEqual(labelsOf(sandbox, id), []);
    });

    record('11. a close that did NOT happen leaves dispatch-* labels alone', () => {
      const id = createBead(sandbox, 'Open labelled', 'task');
      runBd(['update', id, '--add-label', 'dispatch-running'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);
      assert.deepStrictEqual(labelsOf(sandbox, id), ['dispatch-running']);
    });

    record("12. retiring a closed Bead's workspace clears its git_* metadata", () => {
      const id = createBead(sandbox, 'Retire clears metadata', 'task');
      claim(sandbox, id, 'session-i');
      assert.ok(metadataOf(sandbox, id).git_worktree_path, 'precondition: claim recorded the worktree');
      git(['-C', sandbox, 'merge', '--no-edit', '-q', `bead/${id}`]);
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runCleanupHook(`bd close ${id}`, sandbox);

      const { retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
      const result = retireWorkspaces(sandbox, { execute: true });
      assert.ok(result.retired.find((r) => r.beadId === id), JSON.stringify(result.skipped));
      const gitKeys = Object.keys(metadataOf(sandbox, id)).filter((k) => k.startsWith('git_'));
      assert.deepStrictEqual(gitKeys, []);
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
