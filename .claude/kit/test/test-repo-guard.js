#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-repo-guard.js: the edit-requires-a-repo
 * invariant from machineTranslate-0pdg.19. Drives the real script over
 * stdin, using a throwaway git repo, a throwaway out-of-repo directory, and
 * a faked scratchpad directory (os.tmpdir()/claude/<something>) as fixtures.
 *
 *   node kit/test/test-repo-guard.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runGuard(filePath, env = {}) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-repo-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: filePath } }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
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

let repo, outside, scratchpad, stateFile;

function setup() {
  repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'repo-guard-repo-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', repo]);

  outside = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'repo-guard-outside-')).replace(/\\/g, '/');

  // Mirrors the real scratchpad convention: <os tmpdir>/claude/<session-ish>/...
  scratchpad = path.join(fs.realpathSync(os.tmpdir()), 'claude', 'repo-guard-test-session');
  fs.mkdirSync(scratchpad, { recursive: true });

  stateFile = path.join(HOOKS_DIR, 'state', 'repo-guard-confirmed.json');
  if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
}

function teardown() {
  try {
    fs.rmSync(repo, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  try {
    fs.rmSync(outside, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  try {
    // Only the fixture's own directory -- never its parent, <tmpdir>/claude,
    // which holds every live Claude Code session's scratchpad and tool output
    // (removing it deleted them mid-run, beadweaver-6wh).
    fs.rmSync(scratchpad, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
}

function main() {
  setup();
  try {
    record('1. edit inside a git repo: allowed, no confirmation needed', () => {
      assertAllowed(runGuard(path.join(repo, 'file.txt')), 'inside a repo');
    });

    record('2. edit inside the scratchpad directory: allowed unconditionally', () => {
      assertAllowed(runGuard(path.join(scratchpad, 'notes.txt')), 'scratchpad exemption');
    });

    record('3. edit outside any repo, not scratchpad, unconfirmed: denied with instructions', () => {
      const reason = assertDenied(runGuard(path.join(outside, 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-X' }));
      assert.ok(reason.includes('not inside any git repository'), reason);
      assert.ok(reason.includes('bd-repo-guard-confirm.js'), 'must name the confirm wrapper');
      assert.ok(reason.toLowerCase().includes(outside.toLowerCase()), 'must name the directory to confirm');
    });

    record('4. after confirming the directory, the same session\'s edit there is allowed', () => {
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-repo-guard-confirm.js'), outside], {
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-X' },
      });
      assertAllowed(runGuard(path.join(outside, 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-X' }), 'confirmed directory');
      // A nested file under the confirmed directory is also covered.
      fs.mkdirSync(path.join(outside, 'nested'), { recursive: true });
      assertAllowed(
        runGuard(path.join(outside, 'nested', 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-X' }),
        'nested under confirmed directory'
      );
    });

    record('5. a DIFFERENT session must still confirm for itself', () => {
      const reason = assertDenied(runGuard(path.join(outside, 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-Y' }));
      assert.ok(reason.includes('bd-repo-guard-confirm.js'));
    });

    record('6. a sibling out-of-repo directory is unaffected by an unrelated confirmation', () => {
      const otherOutside = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'repo-guard-outside2-')).replace(/\\/g, '/');
      try {
        const reason = assertDenied(runGuard(path.join(otherOutside, 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-X' }));
        assert.ok(reason.includes('not inside any git repository'));
      } finally {
        fs.rmSync(otherOutside, { recursive: true, force: true });
      }
    });

    record('6b. edit into a not-yet-existing subdirectory of a git repo: allowed (beadweaver-6wh)', () => {
      assertAllowed(runGuard(path.join(repo, 'new-dir', 'deeper', 'file.txt')), 'missing subdirectory inside a repo');
    });

    record('6c. edit into a not-yet-existing subdirectory outside any repo: still denied', () => {
      const reason = assertDenied(
        runGuard(path.join(outside, 'missing-dir', 'file.txt'), { CLAUDE_CODE_SESSION_ID: 'session-Z' })
      );
      assert.ok(reason.includes('not inside any git repository'), reason);
    });

    record('7. non-Edit/Write tool calls are never evaluated', () => {
      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-repo-guard.js')], {
        encoding: 'utf8',
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo hi' } }),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      assert.strictEqual(out, '');
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

main();
