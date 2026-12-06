'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isWrite, planFor, delayFor, installSlowBd } = require('./slow-bd.js');

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-slow-bd-'));
}

test('only a write is slowed, and only while the flag file exists', () => {
  const dir = scratch();
  const flag = path.join(dir, 'flag');
  assert.strictEqual(delayFor(['update', 'x'], flag), 0, 'no flag, no delay');
  fs.writeFileSync(flag, '1500');
  assert.strictEqual(delayFor(['update', 'x'], flag), 1500);
  assert.strictEqual(delayFor(['label', 'add', 'x'], flag), 1500);
  assert.strictEqual(delayFor(['show', 'x', '--json'], flag), 0, 'a read answers at once');
  assert.strictEqual(delayFor(['ready'], flag), 0);
  fs.writeFileSync(flag, 'soon');
  assert.strictEqual(delayFor(['update', 'x'], flag), 0, 'a flag that holds no number delays nothing');
  fs.writeFileSync(flag, 'fail:700');
  assert.deepStrictEqual(planFor(['update', 'x'], flag), { ms: 700, fail: true });
  assert.deepStrictEqual(planFor(['show', 'x'], flag), { ms: 0, fail: false });
  assert.ok(isWrite(['close', 'x']) && !isWrite(['list']) && !isWrite([]));
});

test('the shim runs the real bd with the same arguments and exit code, after the delay', () => {
  const dir = scratch();
  // A stand-in for bd: prints its arguments and exits with the code its first argument names.
  const script = path.join(dir, 'real-bd.js');
  fs.writeFileSync(script, "console.log(JSON.stringify(process.argv.slice(2))); process.exit(Number(process.argv[3] ?? 0));");
  // Run directly (no shell), so the real bd is an executable: node itself, with the stand-in script as a fixed leading argument.
  const real = path.join(dir, process.platform === 'win32' ? 'real-bd.cmd' : 'real-bd');
  fs.writeFileSync(real, process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  fs.chmodSync(real, 0o755);
  const flag = path.join(dir, 'flag');
  // The delay is far larger than any process-spawn time a busy machine adds (spawn node, then a .cmd, then node again on Windows):
  // load can only lengthen the write's wait, never shorten it, so the lower bound cannot flake; and a read has to miss the
  // upper bound by seconds, not milliseconds (bw-zffp).
  const DELAY = 4000;
  fs.writeFileSync(flag, String(DELAY));
  const shimDir = installSlowBd(path.join(dir, 'shim'));
  const env = { ...process.env, BW_SLOW_BD_FLAG: flag, BW_REAL_BD: real };
  const slow = path.join(__dirname, 'slow-bd.js');

  const since = (t) => Number(process.hrtime.bigint() - t) / 1e6;

  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [slow, 'update'], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(JSON.parse(r.stdout), ['update']);
  assert.ok(since(t0) >= DELAY - 50, 'a write waited for the delay');

  const t1 = process.hrtime.bigint();
  const read = spawnSync(process.execPath, [slow, 'show'], { env, encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(read.stdout), ['show']);
  assert.ok(since(t1) < DELAY - 50, 'a read did not wait');

  const bad = spawnSync(process.execPath, [slow, 'show', '3'], { env, encoding: 'utf8' });
  assert.strictEqual(bad.status, 3, "the real bd's exit code is the shim's");

  const installed = fs.readdirSync(shimDir);
  assert.deepStrictEqual(installed, [process.platform === 'win32' ? 'bd.cmd' : 'bd']);
});
