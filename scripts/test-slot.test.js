'use strict';
// Run: node --test scripts/test-slot.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { acquire, slotCount, slotDir } = require('./test-slot.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const RUN_INTEGRATION = path.join(__dirname, 'run-integration.js');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-test-slot-'));
}

/** A pid no process has any more: a child that has already exited. */
function deadPid() {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

function waitFor(cond, ms, what) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() > until) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 50);
    };
    tick();
  });
}

test('the slot count comes from BW_TEST_SLOTS, default 2', () => {
  assert.strictEqual(slotCount({}), 2);
  assert.strictEqual(slotCount({ BW_TEST_SLOTS: '5' }), 5);
  assert.strictEqual(slotCount({ BW_TEST_SLOTS: '0' }), 2);
  assert.strictEqual(slotCount({ BW_TEST_SLOTS: 'many' }), 2);
});

test('the slot directory lives in the git common dir, so every worktree of a clone shares it', () => {
  const common = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: REPO_ROOT, encoding: 'utf8' }).stdout.trim();
  assert.strictEqual(slotDir({ env: {}, cwd: REPO_ROOT }), path.join(path.resolve(REPO_ROOT, common), 'bw-test-slots'));
  assert.strictEqual(slotDir({ env: { BW_TEST_SLOT_DIR: '/x/y' }, cwd: REPO_ROOT }), '/x/y');
});

test('with every slot held, the next run waits, says so at least every 30 s, and gets the slot once one is released', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BW_TEST_SLOTS: '2' };
    const a = await acquire({ env, log: () => {} });
    const b = await acquire({ env, log: () => {} });
    const lines = [];
    let got = false;
    // reportMs scaled down for the test; the default is checked below to be under 30 s.
    const c = acquire({ env, log: (m) => lines.push(m), pollMs: 20, reportMs: 100 }).then((s) => { got = true; return s; });
    await waitFor(() => lines.length >= 3, 5000, 'three wait messages');
    assert.strictEqual(got, false, 'the third run must not get a slot while two are held');
    for (const l of lines) assert.match(l, /^waiting for a test slot \(position 1\)/);
    a.release();
    const s = await c;
    assert.strictEqual(got, true);
    // bw-cbqz.3: the wait ends with a line that tells a reader of the output the slot was in the end taken.
    assert.strictEqual(lines[lines.length - 1], 'got a test slot');
    b.release();
    s.release();
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'released slots and the wait entry leave nothing behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second waiter reports position 2', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BW_TEST_SLOTS: '1' };
    const held = await acquire({ env, log: () => {} });
    const first = [];
    const second = [];
    const w1 = acquire({ env, log: (m) => first.push(m), pollMs: 20, reportMs: 100 });
    await waitFor(() => first.length >= 1, 5000, 'the first waiter');
    const w2 = acquire({ env, log: (m) => second.push(m), pollMs: 20, reportMs: 100 });
    await waitFor(() => second.length >= 1, 5000, 'the second waiter');
    assert.match(second[0], /\(position 2\)/);
    held.release();
    (await w1).release();
    (await w2).release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the default report interval is under 30 s', () => {
  assert.ok(require('./test-slot.js').REPORT_MS <= 30_000);
});

test('a slot held by a dead pid is reclaimed', async () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify({ pid: deadPid(), token: 'gone', at: new Date().toISOString() }));
    const lines = [];
    const s = await acquire({ env: { BW_TEST_SLOT_DIR: dir, BW_TEST_SLOTS: '1' }, log: (m) => lines.push(m), pollMs: 20, reportMs: 100 });
    assert.strictEqual(s.file, path.join(dir, 'slot-0.lock'));
    assert.strictEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')).pid, process.pid);
    assert.ok(!lines.some((l) => /waiting/.test(l)), lines.join('\n'));
    s.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC3: npm run test:integration takes a slot before running, so a second concurrent run waits.
test('a second concurrent test:integration run waits for the slot the first holds', async () => {
  const dir = tempDir();
  const fx = tempDir();
  try {
    const slow = path.join(fx, 'slow.test.js');
    fs.writeFileSync(slow, "suite('slow', function () { test('takes a while', function (done) { this.timeout(20000); setTimeout(done, 2500); }); });\n");
    const env = {
      ...process.env,
      BW_TEST_SLOT_DIR: dir,
      BW_TEST_SLOTS: '1',
      BW_TEST_SLOT_POLL_MS: '50',
      BW_INTEGRATION_FILES: slow,
      BW_INTEGRATION_JOBS: '2',
      BW_TEST_LOG_DISABLE: '1',
      BW_QUARANTINE_FILE: path.join(fx, 'no-quarantine.json'),
      BW_QUARANTINE_BEAD_STATUS: '{}',
    };
    const run = () => {
      const child = spawn(process.execPath, [RUN_INTEGRATION], { env, cwd: REPO_ROOT });
      const out = { text: '' };
      child.stdout.on('data', (d) => { out.text += d; });
      child.stderr.on('data', (d) => { out.text += d; });
      const done = new Promise((resolve) => child.on('close', (code) => resolve(code)));
      return { out, done };
    };
    const first = run();
    await waitFor(() => fs.existsSync(path.join(dir, 'slot-0.lock')), 15000, 'the first run to take the slot');
    const second = run();
    const [c1, c2] = await Promise.all([first.done, second.done]);
    assert.strictEqual(c1, 0, first.out.text);
    assert.strictEqual(c2, 0, second.out.text);
    assert.doesNotMatch(first.out.text, /waiting for a test slot/);
    assert.match(second.out.text, /waiting for a test slot \(position 1\)/);
    assert.ok(second.out.text.indexOf('waiting for a test slot') < second.out.text.indexOf('integration tests:'), 'it waits before running');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(fx, { recursive: true, force: true });
  }
});

// AC3: npm test's runner (launches VS Code, so not run here) takes its slot before runTests and releases it after.
test('npm test runner takes a slot before launching VS Code', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'test', 'runTest.ts'), 'utf8');
  const acquireAt = src.indexOf('testSlot.acquire(');
  assert.ok(acquireAt > 0, 'runTest.ts calls testSlot.acquire');
  assert.ok(acquireAt < src.indexOf('await runTests('), 'the slot is taken before runTests');
  assert.ok(src.indexOf('slot.release()') > src.indexOf('await runTests('), 'and released after');
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /out\/test\/runTest\.js/);
  assert.match(pkg.scripts['test:integration'], /scripts\/run-integration\.js/);
});
