#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the trust-base remote warning in
 * bd-session-recover.js (machineTranslate-3cmn.5): a SessionStart hook that
 * warns, without blocking, when the git remote or the Dolt remote is
 * missing. Builds its own throwaway git+bd sandbox, drives the real script
 * over stdin the way Claude Code does, and tears the sandbox down.
 * Re-runnable:
 *
 *   node kit/test/test-session-recover-remotes.js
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

function runRecover(cwd, sessionId) {
  const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-session-recover.js')], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: sessionId, cwd }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return out;
}

function additionalContext(stdout) {
  if (stdout === '') return '';
  return JSON.parse(stdout).hookSpecificOutput.additionalContext;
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-recover-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'sr'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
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
    record('1. neither remote configured: warning names both repair commands', () => {
      const out = runRecover(sandbox, 'session-none');
      const ctx = additionalContext(out);
      assert.ok(ctx.includes('no git remote'), 'must warn about the missing git remote');
      assert.ok(ctx.includes('git remote add origin'), 'must name the git repair command');
      assert.ok(ctx.includes('no Dolt remote'), 'must warn about the missing Dolt remote');
      assert.ok(ctx.includes('bd dolt remote add'), 'must name the Dolt repair command');
    });

    record('2. git remote present, Dolt remote absent: warns about Dolt only', () => {
      git(['-C', sandbox, 'remote', 'add', 'origin', 'https://example.invalid/repo.git']);
      const out = runRecover(sandbox, 'session-none');
      const ctx = additionalContext(out);
      assert.ok(!ctx.includes('no git remote'), 'git remote is present, must not be flagged');
      assert.ok(ctx.includes('no Dolt remote'), 'Dolt remote is still absent');
    });

    record('3. both remotes present: no warning injected', () => {
      runBd(['dolt', 'remote', 'add', 'origin', 'https://example.invalid/dolt'], { cwd: sandbox });
      const out = runRecover(sandbox, 'session-none');
      assert.strictEqual(out, '', 'both remotes present and no owned Bead: hook must be silent');
    });

    record('4. non-Beads directory: hook is a no-op regardless of remotes', () => {
      const outside = fs.realpathSync(os.tmpdir());
      const out = runRecover(outside, 'session-none');
      assert.strictEqual(out, '');
    });

    record('5. remote warning and owned-Bead context both appear together', () => {
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      const created = runBd(['create', '--title=Bead one', '--type=task', '--json'], { cwd: sandbox }).out;
      const beadId = JSON.parse(created).id;
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), beadId], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-owns-a-bead' },
      });

      const out = runRecover(sandbox, 'session-owns-a-bead');
      const ctx = additionalContext(out);
      assert.ok(ctx.includes('no git remote'), 'remote warning must still appear');
      assert.ok(ctx.includes(`You own Bead ${beadId}`), 'owned-Bead context must still appear');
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
