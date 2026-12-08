'use strict';
// Run: node --test scripts/os-lock.test.js
// The OS-owned lock (bw-kmnp): taken across real processes, freed by the OS when the holder exits.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn, spawnSync } = require('node:child_process');
const { take, holder, SILENT_HOLDER } = require('./os-lock.js');

const MODULE = path.join(__dirname, 'os-lock.js');
const unique = () => `test-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A child process that takes `name`, prints "held" and then waits for stdin to close. Resolves once it holds. */
async function holderProcess(name, record, { cwd, env } = {}) {
  const code = `const { take } = require(${JSON.stringify(MODULE)});
take(${JSON.stringify(name)}, ${JSON.stringify(record)}).then((got) => {
  console.log(got.held ? 'held' : 'busy');
  if (got.held) { process.stdin.resume(); process.stdin.on('end', () => got.release().then(() => process.exit(0))); }
});`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'inherit'], cwd, env: { ...process.env, ...env } });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const [line] = await new Promise((resolve) => readline.createInterface({ input: child.stdout }).once('line', (l) => resolve([l])));
  assert.strictEqual(line, 'held');
  return { child, exited };
}

function kill(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/PID', String(child.pid)]);
  else child.kill('SIGKILL');
}

test('busy names the holder', async () => {
  const name = unique();
  const record = { pid: 4242, label: 'demo:beads-ui', startedAt: '2026-12-08T00:00:00Z' };
  const { child, exited } = await holderProcess(name, record);
  try {
    const got = await take(name, { pid: process.pid });
    assert.strictEqual(got.held, false);
    assert.deepStrictEqual(got.holder, record);
    assert.deepStrictEqual(await holder(name), record);
  } finally {
    child.stdin.end();
    await exited;
  }
  assert.strictEqual(await holder(name), undefined, 'nobody holds it once the holder released');
});

/** A child that takes `name`, prints "held", then blocks its event loop in spawnSync for `blockMs`, then exits. */
async function blockedHolder(name, blockMs) {
  const code = `const { take } = require(${JSON.stringify(MODULE)});
take(${JSON.stringify(name)}, { pid: 1 }).then((got) => {
  console.log(got.held ? 'held' : 'busy');
  setTimeout(() => { require('node:child_process').spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},${blockMs})']); process.exit(0); }, 50);
});`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const [line] = await new Promise((resolve) => readline.createInterface({ input: child.stdout }).once('line', (l) => resolve([l])));
  assert.strictEqual(line, 'held');
  await sleep(300); // let it enter spawnSync
  return { child, exited };
}

test('busy holder: a holder blocked in spawnSync does not delay a waiter', async () => {
  const name = unique();
  const { child, exited } = await blockedHolder(name, 3000);
  try {
    const t0 = Date.now();
    const got = await take(name, { pid: process.pid });
    const ms = Date.now() - t0;
    assert.strictEqual(got.held, false, 'the address is in use, so the lock is held');
    assert.strictEqual(got.holder, undefined, 'a silent holder has no record');
    assert.ok(ms < 500, `take returned in ${ms} ms, under 500`);
  } finally {
    kill(child);
    await exited;
  }
});

test('held but silent: holder() tells a silent holder from a free lock', async () => {
  const name = unique();
  assert.strictEqual(await holder(name), undefined, 'free before anyone takes it');
  const { child, exited } = await blockedHolder(name, 3000);
  try {
    const got = await holder(name);
    assert.deepStrictEqual(got, SILENT_HOLDER);
    assert.notStrictEqual(got, undefined);
  } finally {
    kill(child);
    await exited;
  }
  assert.strictEqual(await holder(name), undefined, 'free once the holder is gone');
});

test('a killed holder frees the lock at once', async () => {
  const name = unique();
  const { child, exited } = await holderProcess(name, { pid: 1 });
  kill(child);
  await exited;
  const got = await take(name, { pid: process.pid });
  assert.strictEqual(got.held, true, 'the very next take succeeds, with no stale-lock wait');
  await got.release();
});

test('200 handovers', async () => {
  const name = unique();
  const each = 100;
  // The child and this process each take and release the lock `each` times, retrying while the other holds it. Any
  // error other than busy (EPERM on Windows was the bug) makes the child exit non-zero or this test throw.
  const code = `const { take } = require(${JSON.stringify(MODULE)});
(async () => {
  for (let i = 0; i < ${each}; ) {
    const got = await take(${JSON.stringify(name)}, { who: 'child' });
    if (got.held) { await got.release(); i++; } else await new Promise((r) => setTimeout(r, 1));
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'inherit', 'inherit'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  for (let i = 0; i < each; ) {
    const got = await take(name, { who: 'parent' });
    if (got.held) {
      await got.release();
      i++;
    } else await sleep(1);
  }
  assert.strictEqual(await exited, 0, 'the child took the lock 100 times without an error');
});

test('no file', async () => {
  const name = unique();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-os-lock-cwd-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-os-lock-tmp-'));
  try {
    const { child, exited } = await holderProcess(name, { pid: 1 }, { cwd, env: { TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
    assert.deepStrictEqual(fs.readdirSync(cwd), [], 'holding left nothing in the working directory');
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'holding left nothing in the temp directory');
    child.stdin.end();
    await exited;
    assert.deepStrictEqual(fs.readdirSync(cwd), [], 'exiting left nothing in the working directory');
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'exiting left nothing in the temp directory');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an unreleased lock does not keep node running', () => {
  const name = unique();
  const code = `require(${JSON.stringify(MODULE)}).take(${JSON.stringify(name)}, { pid: process.pid }).then((got) => console.log(got.held));`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 10000 });
  assert.strictEqual(r.error, undefined, 'the process ended by itself, not by the timeout');
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout.trim(), 'true');
});

test('a name that is not a plain word is refused, and the lock is per name', async () => {
  await assert.rejects(take('..\\x', {}), /invalid lock name/);
  const a = await take(unique(), { n: 'a' });
  const b = await take(unique(), { n: 'b' });
  assert.ok(a.held && b.held, 'two names are two locks');
  await a.release();
  await b.release();
});
