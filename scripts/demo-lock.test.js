'use strict';
// Run: node --test scripts/demo-lock.test.js
// The bw-demo lock (bw-vhyy): one process at a time may reseed or drive bw-demo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { acquire, lockPath, ENV } = require('./demo-lock.js');

const SCRIPT = path.join(__dirname, 'demo-lock.js');

function makeDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-locktest-'));
  fs.mkdirSync(path.join(dir, '.git'));
  return dir;
}

/** A process that stays alive until killed: a live holder that is not this test. */
function liveProcess() {
  return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
}

/** The pid of a process that has already exited. */
function deadPid() {
  return spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout.trim() * 1;
}

const writeLock = (dir, pid, label) => fs.writeFileSync(lockPath(dir), JSON.stringify({ pid, label, startedAt: new Date().toISOString() }));
const withoutEnv = () => {
  const saved = process.env[ENV];
  delete process.env[ENV];
  return () => (saved === undefined ? delete process.env[ENV] : (process.env[ENV] = saved));
};

test('acquire writes a lock naming this process and its label; release removes it', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    const release = acquire(dir, 'unit test', { waitMs: 0 });
    const held = JSON.parse(fs.readFileSync(lockPath(dir), 'utf8'));
    assert.strictEqual(held.pid, process.pid);
    assert.strictEqual(held.label, 'unit test');
    assert.strictEqual(lockPath(dir), path.join(dir, '.git', 'bw-demo.lock'));
    release();
    assert.ok(!fs.existsSync(lockPath(dir)));
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a lock held by another live process is not taken: acquire gives up after waitMs, naming the holder', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = liveProcess();
  try {
    writeLock(dir, holder.pid, 'demo:beads-ui');
    assert.throws(() => acquire(dir, 'mine', { waitMs: 300, pollMs: 50, log: () => {} }), (e) => /demo:beads-ui/.test(e.message) && e.message.includes(String(holder.pid)));
    assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid, holder.pid, 'the holder keeps its lock');
  } finally {
    holder.kill();
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a lock whose process is gone is stale: acquire takes it over', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    writeLock(dir, deadPid(), 'crashed run');
    const release = acquire(dir, 'mine', { waitMs: 0, log: () => {} });
    assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).label, 'mine');
    release();
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('acquire waits for a live holder that finishes, and a holder that exits releases its lock', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    // The holder takes the lock through the module and exits 600 ms later without calling release.
    const holder = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(SCRIPT)}).acquire(${JSON.stringify(dir)}, 'holder', { waitMs: 0 }); process.stdout.write('held')`], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '' },
    });
    assert.strictEqual(holder.stdout, 'held');
    assert.ok(!fs.existsSync(lockPath(dir)), 'a holder that exits leaves no lock behind');

    const waiter = spawn(process.execPath, ['-e', `const { acquire } = require(${JSON.stringify(SCRIPT)}); acquire(${JSON.stringify(dir)}, 'slow holder', { waitMs: 0 }); setTimeout(() => {}, 600)`], {
      stdio: 'ignore',
      env: { ...process.env, [ENV]: '' },
    });
    const start = Date.now();
    while (!fs.existsSync(lockPath(dir)) && Date.now() - start < 5000);
    assert.ok(fs.existsSync(lockPath(dir)), 'the slow holder took the lock');
    const release = acquire(dir, 'mine', { waitMs: 10000, pollMs: 50, log: () => {} });
    assert.ok(Date.now() - start >= 300, 'it waited for the holder');
    assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).label, 'mine');
    release();
    waiter.kill();
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a child of the holder (the env names this demo) passes straight through without touching the lock', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = liveProcess();
  try {
    writeLock(dir, holder.pid, 'parent runner');
    process.env[ENV] = path.resolve(dir);
    const release = acquire(dir, 'child seed', { waitMs: 0 });
    release();
    assert.strictEqual(JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).label, 'parent runner');
  } finally {
    holder.kill();
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every runner that reseeds or drives bw-demo holds the lock for its whole run', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
  // Node runners: they take the lock before they reseed (their seed-bw-demo.js child then passes through).
  for (const rel of ['demo/run-beads-ui-demo.js', 'demo/run-lite-v0.js', 'demo/run-unattended-demo.js', 'demo/run-ask-demo.js', 'demo/setup-demo-state.js', 'clean-install/run.js']) {
    const src = read(rel);
    assert.match(src, /require\(['"]\.\.\/demo-lock(\.js)?['"]\)/, `${rel} loads the lock`);
    assert.match(src, /\bacquire\(/, `${rel} takes it`);
  }
  // npm scripts that open bw-demo in a test VS Code: wrapped in `demo-lock.js run`.
  const scripts = JSON.parse(read('../package.json')).scripts;
  const opening = Object.entries(scripts).filter(([, cmd]) => /--open_resource\s+\S*bw-demo/.test(cmd));
  assert.ok(opening.length >= 2, `found ${opening.map(([k]) => k)}`);
  for (const [name, cmd] of opening) {
    assert.match(cmd, /node scripts\/demo-lock\.js run (--label \S+ )?-- extest /, `${name} runs extest under the lock`);
  }
});

test('the run command, refused by a live holder, exits 1 naming the holder without a stack trace and never runs the command', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  const holder = liveProcess();
  try {
    writeLock(dir, holder.pid, 'session A');
    const r = spawnSync(process.execPath, [SCRIPT, 'run', '--demo', dir, '--', 'node', '-e', 'process.exit(9)'], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '', BW_DEMO_LOCK_WAIT_MS: '200' },
    });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /in use by session A/);
    assert.doesNotMatch(r.stderr, /at acquire|node:internal/);
  } finally {
    holder.kill();
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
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
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the run command holds the lock around a command, passes the env to it, and returns its exit code', () => {
  const restore = withoutEnv();
  const dir = makeDemo();
  try {
    const r = spawnSync(process.execPath, [SCRIPT, 'run', '--demo', dir, '--', 'node', '-e', `process.exit(process.env.${ENV} ? 3 : 4)`], {
      encoding: 'utf8',
      env: { ...process.env, [ENV]: '' },
    });
    assert.strictEqual(r.status, 3, r.stderr);
    assert.ok(!fs.existsSync(lockPath(dir)), 'released afterwards');
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
