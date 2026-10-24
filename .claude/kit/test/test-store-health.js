#!/usr/bin/env node
'use strict';

/*
 * Bead store resilience (bw-tcdq): the 2026-10-19 incident, in scratch stores.
 *
 *   node kit/test/test-store-health.js
 *
 * Real `bd init` sandboxes in the OS temp dir (embedded, and a per-repo Dolt
 * server), never the live store: each scenario removes the sandbox's own
 * database directory and drives the real hooks over stdin the way Claude Code
 * does. The server-log and trailing-push scenarios use files and a fake bd
 * (BD_EXE_OVERRIDE) only. Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const RECOVER = path.join(HOOKS_DIR, 'bd-session-recover.js');
const STOP_GUARD = path.join(HOOKS_DIR, 'bd-stop-guard.js');
const AUTOPUSH = path.join(HOOKS_DIR, 'bd-dolt-autopush.js');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { keepServerLog, databaseCheck, classifyStoreError } = require(path.join(HOOKS_DIR, 'lib', 'store-health'));

// Never let a developer's global shared-server setting route a scratch store onto the shared server.
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function runHook(script, cwd, env = {}, sessionId = 'store-health-session') {
  try {
    const stdout = execFileSync('node', [script], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: sessionId, cwd }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...ENV, CLAUDE_CODE_SESSION_ID: sessionId, ...env },
    });
    return { status: 0, stdout };
  } catch (e) {
    return { status: e.status, stdout: e.stdout || '' };
  }
}

function additionalContext(stdout) {
  return stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '';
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

const sandboxes = [];
function sandbox(prefix, initArgs = []) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `bd-health-${prefix}-`)).replace(/\\/g, '/');
  sandboxes.push(dir);
  git(['init', '-q', '-b', 'master', dir]);
  git(['-C', dir, 'config', 'user.email', 'test@example.com']);
  git(['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'sandbox\n');
  git(['-C', dir, 'add', '.']);
  git(['-C', dir, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'sh', ...initArgs], { cwd: dir, env: { ...process.env, ...ENV } });
  return dir;
}

/* Own a bead in `dir` the way bd-claim.js records it, so the Stop guard has something to query. */
function ownBead(dir, sessionId) {
  const id = JSON.parse(runBd(['create', '--title=owned', '--type=task', '--json'], { cwd: dir, env: { ...process.env, ...ENV } }).out).id;
  runBd(['update', id, '--status=in_progress', `--set-metadata=claude_session_id=${sessionId}`], { cwd: dir, env: { ...process.env, ...ENV } });
  return id;
}

function removeDatabase(dir, dataDir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, '.beads', 'metadata.json'), 'utf8'));
  fs.rmSync(path.join(dir, '.beads', dataDir, meta.dolt_database), { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}

function stateFile(prefix, workspace) {
  const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(HOOKS_DIR, 'state', `${prefix}-${key}`);
}

function teardown() {
  for (const dir of sandboxes) {
    try {
      runBd(['dolt', 'stop'], { cwd: dir, env: { ...process.env, ...ENV } });
      sleep(750);
    } catch {
      /* embedded, or already stopped */
    }
    try {
      const ws = runBd(['where', '-C', dir]).out.split(/\r?\n/)[0].trim();
      fs.rmSync(`${stateFile('dolt-push', ws)}.json`, { force: true });
      fs.rmSync(stateFile('dolt-logs', ws), { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 8) console.warn(`(cleanup) could not remove sandbox ${dir}: ${e.message} -- leaving it behind`);
        else sleep(500);
      }
    }
  }
}

function main() {
  try {
    record('1. classifyStoreError tells a missing database from a down server (bd 1.3.1 wording)', () => {
      assert.strictEqual(classifyStoreError('Error: failed to open database: database "zz" not found on Dolt server at 127.0.0.1:51636'), 'database-missing');
      assert.strictEqual(classifyStoreError('Dolt server unreachable at 127.0.0.1:3308: connection refused'), 'unreachable');
      assert.strictEqual(classifyStoreError('some other failure'), null);
    });

    record('2. databaseCheck: unknown is never "missing" (no data-dir line, no metadata)', () => {
      assert.strictEqual(databaseCheck(''), null);
      assert.strictEqual(databaseCheck('C:/nowhere/.beads'), null);
      assert.strictEqual(databaseCheck('C:/nowhere/.beads\n  database: C:/nowhere/.beads/dolt'), null);
    });

    const embedded = sandbox('emb');
    record('3. embedded store, healthy: SessionStart says nothing about a missing database', () => {
      const ctx = additionalContext(runHook(RECOVER, embedded).stdout);
      assert.ok(!/MISSING/.test(ctx), `a healthy store must not warn, got: ${ctx}`);
    });

    record('4. embedded store, database directory removed: SessionStart warns MISSING with the recovery command', () => {
      runBd(['create', '--title=one', '--type=task', '--json'], { cwd: embedded, env: { ...process.env, ...ENV } });
      // What export.auto keeps beside this repo's store; the sandbox has to write it itself.
      runBd(['export', '-o', path.join(embedded, '.beads', 'issues.jsonl')], { cwd: embedded, env: { ...process.env, ...ENV } });
      removeDatabase(embedded, 'embeddeddolt');
      const r = runHook(RECOVER, embedded);
      assert.strictEqual(r.status, 0, 'SessionStart never blocks');
      const ctx = additionalContext(r.stdout);
      assert.match(ctx, /database "sh" is MISSING/);
      assert.match(ctx, /bd bootstrap --dry-run/);
      assert.match(ctx, /bd bootstrap --yes/);
      assert.match(ctx, /bd import/);
    });

    record('4b. ...and after any bd call has silently re-created it EMPTY (exit 0): SessionStart warns EMPTY and copies the export aside', () => {
      const listed = JSON.parse(runBd(['list', '--json'], { cwd: embedded, env: { ...process.env, ...ENV } }).out || '[]');
      assert.deepStrictEqual(listed, [], 'precondition: bd reads the removed database back as an empty store');
      assert.ok(fs.existsSync(path.join(embedded, '.beads', 'embeddeddolt', 'sh')), 'precondition: bd re-created the directory');
      const ctx = additionalContext(runHook(RECOVER, embedded).stdout);
      assert.match(ctx, /EMPTY \(0 issues\) while \.beads\/issues\.jsonl still holds 1 rows/);
      assert.match(ctx, /bd bootstrap --yes/);
      const copy = /copied to (\S+?\.jsonl)/.exec(ctx);
      assert.ok(copy && fs.existsSync(copy[1]), `the export must be copied aside, got: ${ctx}`);
      assert.match(fs.readFileSync(copy[1], 'utf8'), /"title":"one"/);
    });

    const server = sandbox('srv', ['--server']);
    const session = 'store-health-owner';
    ownBead(server, session);
    runBd(['dolt', 'stop'], { cwd: server, env: { ...process.env, ...ENV } });
    sleep(750);
    removeDatabase(server, 'dolt');

    record('5. per-repo server, database directory removed (the 2026-10-19 shape): bd fails "not found", SessionStart warns MISSING, not "server down"', () => {
      let failure = '';
      try {
        runBd(['list', '--json'], { cwd: server, env: { ...process.env, ...ENV } });
      } catch (e) {
        failure = `${e.stderr || ''}${e.message || ''}`;
      }
      assert.strictEqual(classifyStoreError(failure), 'database-missing', `precondition: bd's own failure, got: ${failure}`);
      const ctx = additionalContext(runHook(RECOVER, server, {}, session).stdout);
      assert.match(ctx, /database "sh" is MISSING/);
      assert.match(ctx, /bd bootstrap --yes/);
      assert.ok(!/unreachable/i.test(ctx), `missing must not read as server down, got: ${ctx}`);
    });

    record('6. Stop guard with the store missing: allows the stop with a warning instead of blocking every turn', () => {
      for (let turn = 1; turn <= 2; turn++) {
        const r = runHook(STOP_GUARD, server, {}, session);
        assert.strictEqual(r.status, 0);
        const out = r.stdout ? JSON.parse(r.stdout) : {};
        assert.notStrictEqual(out.decision, 'block', `turn ${turn} must not block, got: ${r.stdout}`);
        assert.match(out.systemMessage || '', /database "sh" .*not found|MISSING/i);
        assert.match(out.systemMessage || '', /bd bootstrap/);
      }
    });

    record('7. keepServerLog: a truncating restart keeps the pre-restart generation intact', () => {
      const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-health-log-'));
      sandboxes.push(dir);
      const log = path.join(dir, 'dolt-server.log');
      const archive = path.join(dir, 'archive');
      const start = 'Starting server with Config HP="127.0.0.1:3308"\n';
      fs.writeFileSync(log, `${start}t=08:50 before-the-incident\n`);
      assert.ok(keepServerLog(log, archive));
      fs.appendFileSync(log, 't=08:54 last write before the database vanished\n');
      assert.ok(keepServerLog(log, archive));
      fs.writeFileSync(log, `${start}t=09:18 after restart\n`); // a truncating restart, same port, same first line
      assert.ok(keepServerLog(log, archive));
      const gens = fs.readdirSync(archive).filter((f) => f.endsWith('.log')).sort();
      assert.strictEqual(gens.length, 2, `two generations, got ${gens}`);
      const before = fs.readFileSync(path.join(archive, gens[0]), 'utf8');
      assert.strictEqual(before, `${start}t=08:50 before-the-incident\nt=08:54 last write before the database vanished\n`);
      assert.strictEqual(fs.readFileSync(path.join(archive, gens[1]), 'utf8'), `${start}t=09:18 after restart\n`);
    });

    record('8. keepServerLog: only the newest N generations are kept', () => {
      const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-health-keep-'));
      sandboxes.push(dir);
      const log = path.join(dir, 'dolt-server.log');
      const archive = path.join(dir, 'archive');
      for (let i = 0; i < 5; i++) {
        fs.writeFileSync(log, `gen ${i}\n`);
        keepServerLog(log, archive, 3);
        sleep(5);
      }
      const gens = fs.readdirSync(archive).filter((f) => f.endsWith('.log')).sort();
      assert.strictEqual(gens.length, 3);
      assert.strictEqual(fs.readFileSync(path.join(archive, gens[2]), 'utf8'), 'gen 4\n');
    });

    record('9. the Stop hook archives the workspace\'s server log into kit state', () => {
      const ws = runBd(['where', '-C', server]).out.split(/\r?\n/)[0].trim();
      const archive = stateFile('dolt-logs', ws);
      fs.rmSync(archive, { recursive: true, force: true });
      const okCmd = path.join(server, process.platform === 'win32' ? 'bd-ok.cmd' : 'bd-ok.sh');
      fs.writeFileSync(okCmd, process.platform === 'win32' ? '@echo ok\r\n@exit /b 0\r\n' : '#!/bin/sh\necho ok\nexit 0\n');
      if (process.platform !== 'win32') fs.chmodSync(okCmd, 0o755);
      runHook(AUTOPUSH, server, { BD_EXE_OVERRIDE: okCmd });
      const gens = fs.existsSync(archive) ? fs.readdirSync(archive).filter((f) => f.endsWith('.log')) : [];
      assert.strictEqual(gens.length, 1, `expected the live log archived under ${archive}`);
      assert.match(fs.readFileSync(path.join(archive, gens[0]), 'utf8'), /Starting server/);
    });

    record('10. a Stop inside the debounce window schedules ONE trailing push, so the last writes reach the remote', () => {
      const ws = runBd(['where', '-C', embedded]).out.split(/\r?\n/)[0].trim();
      const file = `${stateFile('dolt-push', ws)}.json`;
      const okCmd = path.join(embedded, process.platform === 'win32' ? 'bd-ok.cmd' : 'bd-ok.sh');
      fs.writeFileSync(okCmd, process.platform === 'win32' ? '@echo ok\r\n@exit /b 0\r\n' : '#!/bin/sh\necho ok\nexit 0\n');
      if (process.platform !== 'win32') fs.chmodSync(okCmd, 0o755);
      const recent = new Date(Date.now() - 500).toISOString();
      fs.writeFileSync(file, JSON.stringify({ last_attempt_at: recent, last_result: 'ok', last_success_at: recent }));
      // Long enough that two hook runs (each a couple of bd calls) finish inside the window.
      const env = { BD_EXE_OVERRIDE: okCmd, BD_DOLT_AUTOPUSH_DEBOUNCE_MS: '10000' };
      runHook(AUTOPUSH, embedded, env);
      const scheduled = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.ok(scheduled.trailing_push_at, 'a trailing push must be scheduled');
      assert.strictEqual(scheduled.last_attempt_at, recent, 'no immediate push inside the window');
      runHook(AUTOPUSH, embedded, env);
      assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).trailing_push_at, scheduled.trailing_push_at, 'a second Stop does not schedule another');
      const deadline = Date.now() + 30000;
      let s;
      do {
        sleep(250);
        s = JSON.parse(fs.readFileSync(file, 'utf8'));
      } while (!(s.last_success_at > recent && !s.trailing_push_at) && Date.now() < deadline);
      assert.ok(s.last_success_at > recent, `the trailing push must run and succeed, state: ${JSON.stringify(s)}`);
      assert.ok(!s.trailing_push_at, 'the schedule is cleared once it fires');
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
