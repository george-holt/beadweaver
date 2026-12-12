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
const { initStore } = require('./prepared-store');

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

/* Wait until the state file satisfies `done`; returns that state. */
function waitForState(done, what, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const s = readState();
      if (done(s)) return s;
    } catch {
      /* not written yet, or mid-rename */
    }
    sleep(250);
  }
  throw new Error(what);
}

/* Wait for the detached worker to record an outcome. */
function waitForFinish(timeoutMs = 20000) {
  return waitForState((s) => s.last_result === 'ok' || s.last_result === 'error', 'background worker never recorded an outcome', timeoutMs);
}

/*
 * The debounce window scenario 3 runs under. Short, so the trailing push it schedules runs and its worker
 * exits inside this test: at the hook's default 15 minutes the worker outlived the test and the whole kit
 * run, and kept the run's output pipe open, so verify saw every `npm run test:kit` time out at 600 s and
 * finish 15 minutes after this file started (verify logs of bw-sreq and bw-qmry, 2026-11-30 and 2026-12-03).
 */
// Each hook run makes several bd calls before it reads the state, and on a Linux CI runner those took longer than 4 s,
// so the second Stop landed after the window ended and scheduled its own push. 20 s covers two such runs.
const WINDOW_MS = process.platform === 'win32' ? 4000 : 20000;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-push-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ap'],{ cwd: sandbox });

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

    record('3. inside the debounce window: no attempt now, one trailing push at the window\'s end (bw-tcdq)', () => {
      const env = { BD_EXE_OVERRIDE: okCmd, BD_DOLT_AUTOPUSH_DEBOUNCE_MS: String(WINDOW_MS) };
      // The window opens now, so the hook's Stop below lands inside it whatever scenario 2 took.
      const before = new Date().toISOString();
      fs.writeFileSync(stateFile, JSON.stringify({ ...readState(), last_attempt_at: before }));
      const r = runHook(HOOK, sandbox, env);
      assert.strictEqual(r.status, 0);
      const scheduled = readState();
      assert.strictEqual(scheduled.last_attempt_at, before, 'debounce must suppress an immediate attempt');
      assert.ok(scheduled.trailing_push_at, 'a Stop inside the window must schedule a trailing push');
      runHook(HOOK, sandbox, env);
      assert.strictEqual(readState().trailing_push_at, scheduled.trailing_push_at, 'a second Stop must not schedule another trailing push');
      // Wait the push out, so its worker has exited before the next scenario (and long before the kit run ends).
      const done = waitForState(
        (s) => s.last_attempt_at !== before && s.trailing_push_at === null && s.last_result === 'ok' && s.finished_at && s.finished_at >= s.last_attempt_at,
        'the trailing push never ran',
      );
      assert.ok(Date.parse(done.last_attempt_at) >= Date.parse(scheduled.trailing_push_at) - 100, 'the trailing push must wait for the window to end');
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

    // bw-usxe: bd's pre-push integrity check (dolt fsck) has its own timeout, BEADS_FSCK_TIMEOUT, a Go duration
    // ("15m" worked on 2026-11-05). The hook must raise it, and the raised value must fit inside the push's own 10 min.
    const PUSH_TIMEOUT_MIN = 10;
    function pushWithFake(body, env = {}) {
      const echoCmd = process.platform === 'win32' ? path.join(sandbox, 'fake-bd-env.cmd') : path.join(sandbox, 'fake-bd-env.sh');
      const seen = path.join(sandbox, 'seen-fsck-timeout.txt').replace(/\\/g, '/');
      fs.rmSync(seen, { force: true });
      if (process.platform === 'win32') {
        fs.writeFileSync(echoCmd, `@echo %BEADS_FSCK_TIMEOUT%> "${seen}"\r\n${body.win}\r\n`);
      } else {
        fs.writeFileSync(echoCmd, `#!/bin/sh\necho "$BEADS_FSCK_TIMEOUT" > "${seen}"\n${body.sh}\n`);
        fs.chmodSync(echoCmd, 0o755);
      }
      const s = fs.existsSync(stateFile) ? readState() : {};
      s.last_attempt_at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
      delete s.finished_at;
      fs.writeFileSync(stateFile, JSON.stringify(s));
      runHook(HOOK, sandbox, { BD_EXE_OVERRIDE: echoCmd, BEADS_FSCK_TIMEOUT: '', ...env });
      const done = waitForFinish();
      return { done, seen: fs.readFileSync(seen, 'utf8').trim() };
    }

    record('10. the push runs with a raised BEADS_FSCK_TIMEOUT that fits inside the push timeout (bw-usxe)', () => {
      const { seen } = pushWithFake({ win: '@exit /b 0', sh: 'exit 0' });
      const m = /^(\d+)m$/.exec(seen);
      assert.ok(m, `BEADS_FSCK_TIMEOUT must be a whole-minutes Go duration like 8m, got: "${seen}"`);
      assert.ok(Number(m[1]) > 5, `must be raised above bd's default, got ${seen}`);
      assert.ok(Number(m[1]) < PUSH_TIMEOUT_MIN, `must leave room inside the ${PUSH_TIMEOUT_MIN} min push timeout, got ${seen}`);
    });

    record('11. a BEADS_FSCK_TIMEOUT the user already set is kept (bw-usxe)', () => {
      const { seen } = pushWithFake({ win: '@exit /b 0', sh: 'exit 0' }, { BEADS_FSCK_TIMEOUT: '3m' });
      assert.strictEqual(seen, '3m');
    });

    record('12. an fsck-timeout failure is recorded as such, and SessionStart names the case and the runbook (bw-usxe)', () => {
      const { done } = pushWithFake({
        win: '@echo Error: pre-push integrity check timed out 1>&2\r\n@exit /b 1',
        sh: 'echo "Error: pre-push integrity check timed out" >&2\nexit 1',
      });
      assert.strictEqual(done.last_result, 'error');
      assert.strictEqual(done.last_failure, 'fsck-timeout', 'the state must name the failure case');
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(/integrity check/i.test(ctx) && /fsck/i.test(ctx), `must name the fsck-timeout case, got: ${ctx}`);
      assert.ok(/docs\/runbooks\/bead-store-recovery\.md/.test(ctx), 'must point to the runbook');
    });

    record('13. any other push failure is not labelled fsck-timeout and keeps the generic hint (bw-usxe)', () => {
      const { done } = pushWithFake({
        win: '@echo remote unreachable 1>&2\r\n@exit /b 1',
        sh: 'echo "remote unreachable" >&2\nexit 1',
      });
      assert.ok(!done.last_failure, `got ${done.last_failure}`);
      const ctx = additionalContext(runHook(RECOVER, sandbox).stdout);
      assert.ok(!/fsck/i.test(ctx), `generic failure must not mention fsck, got: ${ctx}`);
      assert.ok(/bd dolt push/.test(ctx));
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
