#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-dolt-autopush.js (machineTranslate-qrp6.5):
 * the Stop hook that keeps the Dolt backup current by pushing in the
 * background, and the SessionStart warning in bd-session-recover.js that
 * surfaces a failed or long-stale push.
 *
 *   node kit/test/test-dolt-autopush.js
 *
 * No real push happens: BD_EXE_OVERRIDE points at a generated .cmd that
 * succeeds or fails on demand, so the suite is offline and fast. Exits
 * non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const HOOK = path.join(HOOKS_DIR, 'bd-dolt-autopush.js');
const RECOVER = path.join(HOOKS_DIR, 'bd-session-recover.js');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

/* Drive a hook over stdin the way Claude Code does. Returns {status, stdout}. */
function runHook(script, cwd, env = {}) {
  try {
    const stdout = execFileSync('node', [script], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: 'test-session', cwd }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { status: 0, stdout };
  } catch (e) {
    return { status: e.status, stdout: e.stdout || '' };
  }
}

function additionalContext(stdout) {
  if (!stdout) return '';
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
let stateFile;
let okCmd;
let failCmd;

function stateFileFor(workspace) {
  const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(HOOKS_DIR, 'state', `dolt-push-${key}.json`);
}

function readState() {
  return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
}

/* Wait for the detached worker to record an outcome. */
function waitForFinish(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const s = readState();
      if (s.last_result === 'ok' || s.last_result === 'error') return s;
    } catch {
      /* not written yet */
    }
    sleep(250);
  }
  throw new Error('background worker never recorded an outcome');
}

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-push-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ap'], { cwd: sandbox });

  // The fake bd the hook shells out to (BD_EXE_OVERRIDE) has to be a real
  // executable on whichever platform the suite runs on: a .cmd batch file on
  // Windows, a shebang'd, +x shell script everywhere else -- a .cmd is just
  // text to /bin/sh, and without the exec bit it fails before that even
  // matters (bw-qbea).
  if (process.platform === 'win32') {
    okCmd = path.join(sandbox, 'fake-bd-ok.cmd');
    failCmd = path.join(sandbox, 'fake-bd-fail.cmd');
    fs.writeFileSync(okCmd, '@echo Push complete.\r\n@exit /b 0\r\n');
    fs.writeFileSync(failCmd, '@echo remote unreachable 1>&2\r\n@exit /b 1\r\n');
  } else {
    okCmd = path.join(sandbox, 'fake-bd-ok.sh');
    failCmd = path.join(sandbox, 'fake-bd-fail.sh');
    fs.writeFileSync(okCmd, '#!/bin/sh\necho "Push complete."\nexit 0\n');
    fs.writeFileSync(failCmd, '#!/bin/sh\necho "remote unreachable" >&2\nexit 1\n');
    fs.chmodSync(okCmd, 0o755);
    fs.chmodSync(failCmd, 0o755);
  }

  const { out } = runBd(['where', '-C', sandbox]);
  stateFile = stateFileFor((out || '').split(/\r?\n/)[0].trim());
  try {
    fs.rmSync(stateFile, { force: true });
  } catch {
    /* fine */
  }
}

function teardown() {
  try {
    fs.rmSync(stateFile, { force: true });
  } catch {
    /* fine */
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
    record('1. non-workspace directory: exits 0, writes no state', () => {
      const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-push-nows-'));
      const before = fs.existsSync(stateFile);
      const r = runHook(HOOK, tmp.replace(/\\/g, '/'));
      assert.strictEqual(r.status, 0, 'must never block a stop');
      assert.strictEqual(fs.existsSync(stateFile), before, 'must not write state for a non-workspace');
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    record('2. first run in a workspace: records an attempt and pushes in background', () => {
      const r = runHook(HOOK, sandbox, { BD_EXE_OVERRIDE: okCmd });
      assert.strictEqual(r.status, 0, 'must never block a stop');
      assert.strictEqual(r.stdout, '', 'Stop hook must stay silent when allowing');
      const attempted = readState();
      assert.ok(attempted.last_attempt_at, 'attempt timestamp must be recorded before spawning');
      const done = waitForFinish();
      assert.strictEqual(done.last_result, 'ok', 'successful push must be recorded as ok');
      assert.ok(done.last_success_at, 'a success timestamp must be recorded');
    });

    record('3. inside the debounce window: does not attempt again', () => {
      const before = readState().last_attempt_at;
      const r = runHook(HOOK, sandbox, { BD_EXE_OVERRIDE: okCmd });
      assert.strictEqual(r.status, 0);
      assert.strictEqual(readState().last_attempt_at, before, 'debounce must suppress a second attempt');
    });

    record('4. outside the debounce window: attempts again', () => {
      const s = readState();
      const before = s.last_attempt_at;
      s.last_attempt_at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
      fs.writeFileSync(stateFile, JSON.stringify(s));
      const r = runHook(HOOK, sandbox, { BD_EXE_OVERRIDE: okCmd });
      assert.strictEqual(r.status, 0);
      assert.notStrictEqual(readState().last_attempt_at, before, 'a stale attempt must not hold the debounce');
      waitForFinish();
    });

    record('5. a failing push is recorded as an error with its output', () => {
      const s = readState();
      s.last_attempt_at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
      fs.writeFileSync(stateFile, JSON.stringify(s));
      runHook(HOOK, sandbox, { BD_EXE_OVERRIDE: failCmd });
      const done = waitForFinish();
      assert.strictEqual(done.last_result, 'error', 'a failed push must be recorded as an error');
      assert.ok(/unreachable/i.test(done.last_error || ''), `error detail must be kept, got: ${done.last_error}`);
    });

    record('6. SessionStart surfaces the failed push (the silent-failure net)', () => {
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(/last automatic Dolt push FAILED/.test(ctx), 'must warn that the push failed');
      assert.ok(/unreachable/i.test(ctx), 'must include the recorded error detail');
      assert.ok(/bd dolt push/.test(ctx), 'must name the repair command');
    });

    record('7. SessionStart warns when the last success is over 24h old', () => {
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          last_attempt_at: new Date().toISOString(),
          last_result: 'ok',
          last_success_at: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
        })
      );
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(/not been pushed successfully for 30h/.test(ctx), `expected a 30h staleness warning, got: ${ctx}`);
    });

    record('8. SessionStart stays quiet after a recent successful push', () => {
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          last_attempt_at: new Date().toISOString(),
          last_result: 'ok',
          last_success_at: new Date().toISOString(),
        })
      );
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(!/Dolt push/.test(ctx), `a healthy push must inject no push warning, got: ${ctx}`);
    });

    record('9. no state file at all: SessionStart claims nothing about pushes', () => {
      fs.rmSync(stateFile, { force: true });
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(!/Dolt push/.test(ctx), `absent state must not produce a push claim, got: ${ctx}`);
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
  if (failed.length) {
    for (const f of failed) console.log(`\n--- ${f.name}\n${f.error}`);
    process.exit(1);
  }
}

main();
