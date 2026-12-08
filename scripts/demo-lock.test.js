'use strict';
// Run: node --test scripts/demo-lock.test.js
// The bw-demo lock (bw-vhyy), now an OS lock (bw-wntg, scripts/os-lock.js): one process at a time may reseed or drive bw-demo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { acquire, lockName, ENV } = require('./demo-lock.js');

const SCRIPT = path.join(__dirname, 'demo-lock.js');

function makeDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-locktest-'));
  fs.mkdirSync(path.join(dir, '.git'));
  return dir;
}

/** A child that takes the lock through the module and says "held"; it then stays alive for `ms` (or until killed). */
function holderProcess(dir, label, ms = 60000) {
  const code = `require(${JSON.stringify(SCRIPT)}).acquire(${JSON.stringify(dir)}, ${JSON.stringify(label)}, { waitMs: 0 }).then(() => { process.stdout.write('held'); setTimeout(() => {}, ${ms}); })`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, [ENV]: '' } });
  const held = new Promise((resolve, reject) => {
    child.stdout.once('data', () => resolve());
    child.once('exit', () => reject(new Error('the holder exited before it held the lock')));
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  return { child, held, exited };
}

const withoutEnv = () => {
  const saved = process.env[ENV];
  delete process.env[ENV];
  return () => (saved === undefined ? delete process.env[ENV] : (process.env[ENV] = saved));
};

const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });

test('acquire holds the lock for this process, writes no file in .git, and release frees it', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    const release = await acquire(dir, 'unit test', { waitMs: 0 });
    assert.strictEqual(process.env[ENV], path.resolve(dir));
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.git')), [], 'the old .git/bw-demo.lock file is no longer written');
    delete process.env[ENV]; // a process that is not a child of the holder
    await assert.rejects(() => acquire(dir, 'second', { waitMs: 0, log: () => {} }), /in use by unit test/);
    process.env[ENV] = path.resolve(dir);
    await release();
    assert.strictEqual(process.env[ENV], undefined);
    const again = await acquire(dir, 'after release', { waitMs: 0 });
    await again();
  } finally {
    restore();
    rm(dir);
  }
});

test('the lock name comes from the resolved demo path, so two workspaces never share one', () => {
  const a = makeDemo();
  const b = makeDemo();
  try {
    assert.strictEqual(lockName(a), lockName(path.join(a, '..', path.basename(a))));
    assert.notStrictEqual(lockName(a), lockName(b));
    assert.match(lockName(a), /^[A-Za-z0-9._-]+$/);
  } finally {
    rm(a);
    rm(b);
  }
});

test('a lock held by another live process is not taken: acquire gives up after waitMs, naming the holder', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = holderProcess(dir, 'demo:beads-ui');
  try {
    await holder.held;
    await assert.rejects(
      () => acquire(dir, 'mine', { waitMs: 300, pollMs: 50, log: () => {} }),
      (e) => /demo:beads-ui/.test(e.message) && e.message.includes(String(holder.child.pid)),
    );
  } finally {
    holder.child.kill();
    await holder.exited;
    restore();
    rm(dir);
  }
});

test('a second run waits while the first holds bw-demo, names it, and starts the moment it exits', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = holderProcess(dir, 'slow holder', 700);
  try {
    await holder.held;
    const lines = [];
    const start = Date.now();
    const release = await acquire(dir, 'mine', { waitMs: 10000, pollMs: 25, log: (m) => lines.push(m) });
    const waited = Date.now() - start;
    assert.ok(waited >= 300, `it waited for the holder (${waited} ms)`);
    assert.ok(waited < 3000, `and started soon after the holder exited (${waited} ms)`);
    assert.ok(lines.some((l) => /slow holder/.test(l) && /waiting/.test(l)), `it named the holder: ${JSON.stringify(lines)}`);
    await release();
  } finally {
    holder.child.kill();
    restore();
    rm(dir);
  }
});

test('killed holder: a run killed partway through leaves bw-demo free for the next run', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = holderProcess(dir, 'doomed run');
  try {
    await holder.held;
    holder.child.kill('SIGKILL');
    await holder.exited;
    const release = await acquire(dir, 'next run', { waitMs: 0, log: () => {} });
    await release();
  } finally {
    holder.child.kill();
    restore();
    rm(dir);
  }
});

test('a child of the holder (the env names this demo) passes straight through without touching the lock', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = holderProcess(dir, 'parent runner');
  try {
    await holder.held;
    process.env[ENV] = path.resolve(dir);
    const release = await acquire(dir, 'child seed', { waitMs: 0 });
    await release();
    delete process.env[ENV];
    await assert.rejects(() => acquire(dir, 'someone else', { waitMs: 0, log: () => {} }), /in use by parent runner/);
  } finally {
    holder.child.kill();
    await holder.exited;
    restore();
    rm(dir);
  }
});

test('every runner that reseeds or drives a workspace takes the lock when given an explicit path (bw-vhyy, bw-evtx)', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
  // Node runners go through createDemoRun, which locks an explicit path and builds a private workspace otherwise.
  for (const rel of ['demo/run-beads-ui-demo.js', 'demo/run-lite-v0.js', 'demo/run-unattended-demo.js', 'demo/run-review-demo.js', 'demo/run-extest.js']) {
    assert.match(read(rel), /require\(['"]\.\.\/demo-workspace(\.js)?['"]\)/, `${rel} uses demo-workspace`);
    assert.match(read(rel), /\bcreateDemoRun\(/, `${rel} builds its run with createDemoRun`);
  }
  assert.match(read('demo-workspace.js'), /\bawait acquire\(workspace,/, 'createDemoRun locks an explicit workspace');
  assert.match(read('seed-bw-demo.js'), /\bawait acquire\(/, 'seed() takes it');
  // Scripts that reseed a named path directly still take the lock themselves.
  for (const rel of ['demo/setup-demo-state.js', 'clean-install/run.js']) {
    const src = read(rel);
    assert.match(src, /require\(['"]\.\.\/demo-lock(\.js)?['"]\)/, `${rel} loads the lock`);
    assert.match(src, /\bawait acquire\(/, `${rel} takes it`);
  }
});

test('the run command, refused by a live holder, exits 1 naming the holder without a stack trace and never runs the command', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = holderProcess(dir, 'session A');
  try {
    await holder.held;
    const r = spawnSync(process.execPath, [SCRIPT, 'run', '--demo', dir, '--', 'node', '-e', 'process.exit(9)'], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '', BW_DEMO_LOCK_WAIT_MS: '200' },
    });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /in use by session A/);
    assert.doesNotMatch(r.stderr, /at acquire|node:internal/);
  } finally {
    holder.child.kill();
    await holder.exited;
    restore();
    rm(dir);
  }
});

test('the run command passes each argument through intact, spaces and quotes included', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    const check = `process.exit(process.argv[1] === 'a b' && process.argv[2] === 'say "hi"' ? 5 : 6)`;
    const r = spawnSync(process.execPath, [SCRIPT, 'run', '--demo', dir, '--', 'node', '-e', check, 'a b', 'say "hi"'], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '' },
    });
    assert.strictEqual(r.status, 5, r.stderr);
  } finally {
    restore();
    rm(dir);
  }
});

test('the run command holds the lock around a command, passes the env to it, answers who holds it, and returns its exit code', async () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    const probe = `const { acquire } = require(${JSON.stringify(SCRIPT)}); const e = process.env.${ENV}; delete process.env.${ENV}; acquire(process.env.BW_PROBE_DIR, 'probe', { waitMs: 100, pollMs: 20, log() {} }).then(() => process.exit(7), (err) => process.exit(/in use by held run/.test(err.message) && e ? 3 : 4))`;
    const r = spawnSync(process.execPath, [SCRIPT, 'run', '--demo', dir, '--label', 'held run', '--', 'node', '-e', probe], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '', BW_PROBE_DIR: dir },
    });
    assert.strictEqual(r.status, 3, r.stderr);
    const after = await acquire(dir, 'afterwards', { waitMs: 0, log: () => {} });
    await after();
  } finally {
    restore();
    rm(dir);
  }
});
