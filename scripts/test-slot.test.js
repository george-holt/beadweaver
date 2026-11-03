'use strict';
// Run: node --test scripts/test-slot.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { acquire, slotCount, projectSlotLimit, slotDir, projectOf, runClass, WAITS_LOG } = require('./test-slot.js');

function readLog(dir) {
  return fs.readFileSync(path.join(dir, WAITS_LOG), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
}

const REPO_ROOT = path.resolve(__dirname, '..');
const RUN_INTEGRATION = path.join(__dirname, 'run-integration.js');

/** A fixture ~/.beadweaver: machine.json with `testSlots`, and a projects/<name>.json per entry of `limits` (bw-unfy.6). */
function homeWith(testSlots, limits = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-slot-home-'));
  if (testSlots !== undefined) fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots }));
  fs.mkdirSync(path.join(home, 'projects'));
  for (const [name, testSlotLimit] of Object.entries(limits)) fs.writeFileSync(path.join(home, 'projects', name + '.json'), JSON.stringify({ testSlotLimit }));
  return home;
}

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

test('the machine total comes from machine.json testSlots, default 2', () => {
  assert.strictEqual(slotCount({ BEADWEAVER_HOME: homeWith() }), 2, 'no machine.json');
  assert.strictEqual(slotCount({ BEADWEAVER_HOME: homeWith(5) }), 5);
  assert.strictEqual(slotCount({ BEADWEAVER_HOME: homeWith(0) }), 2);
  assert.strictEqual(slotCount({ BEADWEAVER_HOME: homeWith('many') }), 2);
  assert.strictEqual(slotCount({ BEADWEAVER_HOME: homeWith(5), BW_TEST_SLOTS: '9' }), 5, 'BW_TEST_SLOTS is gone');
});

test('a project limit is a ceiling: default 2, capped to the machine total', () => {
  assert.strictEqual(projectSlotLimit({ BEADWEAVER_HOME: homeWith(4) }, 'p'), 2);
  assert.strictEqual(projectSlotLimit({ BEADWEAVER_HOME: homeWith(4, { p: 1 }) }, 'p'), 1);
  assert.strictEqual(projectSlotLimit({ BEADWEAVER_HOME: homeWith(2, { p: 3 }) }, 'p'), 2, 'capped by the machine');
  assert.strictEqual(projectSlotLimit({ BEADWEAVER_HOME: homeWith(1) }, 'p'), 1, 'the default 2 is capped too');
});

test('the slot directory is ~/.beadweaver/test-slots, and the project is the main checkout name, from any worktree', () => {
  const home = homeWith(2);
  assert.strictEqual(slotDir({ env: { BEADWEAVER_HOME: home }, cwd: REPO_ROOT }), path.join(home, 'test-slots'));
  assert.strictEqual(slotDir({ env: { BW_TEST_SLOT_DIR: '/x/y' }, cwd: REPO_ROOT }), '/x/y');
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: REPO_ROOT, encoding: 'utf8' }).stdout.trim();
  assert.strictEqual(projectOf({ env: {}, cwd: REPO_ROOT }), path.basename(path.dirname(common)));
  assert.strictEqual(projectOf({ env: { BW_TEST_SLOT_PROJECT: 'zed' }, cwd: REPO_ROOT }), 'zed');
});

// bw-unfy.6 AC1
test('two projects limited to 1 on a 2-slot machine each hold one slot; a third run from either waits', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(2, { a: 1, b: 1 }) };
    const a1 = await acquire({ env, project: 'a', log: () => {} });
    const b1 = await acquire({ env, project: 'b', log: () => {} });
    assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.lock')).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')).project).sort(), ['a', 'b']);
    const got = [];
    const la = [];
    const lb = [];
    const a2 = acquire({ env, project: 'a', log: (m) => la.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got.push('a'); return s; });
    const b2 = acquire({ env, project: 'b', log: (m) => lb.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got.push('b'); return s; });
    await waitFor(() => la.length >= 2 && lb.length >= 2, 5000, 'both third runs to report waiting');
    assert.deepStrictEqual(got, []);
    a1.release();
    const sa = await a2;
    assert.deepStrictEqual(got, ['a'], 'a freed slot goes to the project that is under its limit');
    sa.release();
    b1.release();
    (await b2).release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function waiterOf(env, got) {
  return (project) => {
    const lines = [];
    const p = acquire({ env, project, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got.push(project); return s; });
    return { p, lines, ready: () => waitFor(() => lines.length >= 1, 5000, project + ' to wait') };
  };
}

// bw-unfy.6 AC2
test('with both projects waiting, the freed slot goes to the one holding fewer, even if it arrived later', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(3, { a: 3, b: 3 }) };
    const a1 = await acquire({ env, project: 'a', log: () => {} });
    const a2 = await acquire({ env, project: 'a', log: () => {} });
    const b1 = await acquire({ env, project: 'b', log: () => {} });
    const got = [];
    const waiter = waiterOf(env, got);
    const wa = waiter('a'); // arrives first
    await wa.ready();
    const wb = waiter('b');
    await wb.ready();
    b1.release(); // a holds 2, b holds 0
    const sb = await wb.p;
    assert.deepStrictEqual(got, ['b']);
    sb.release();
    a1.release();
    a2.release();
    (await wa.p).release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('with equal holdings, the freed slot goes to the longest waiter', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(2, { c: 1, d: 1 }) };
    const c1 = await acquire({ env, project: 'c', log: () => {} });
    const d1 = await acquire({ env, project: 'd', log: () => {} });
    const got = [];
    const waiter = waiterOf(env, got);
    const wb = waiter('b');
    await wb.ready();
    const wa = waiter('a');
    await wa.ready();
    c1.release(); // a and b both hold nothing
    const sb = await wb.p;
    assert.deepStrictEqual(got, ['b']);
    sb.release();
    d1.release();
    (await wa.p).release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('with every slot held, the next run waits, says so at least every 30 s, and gets the slot once one is released', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(2) };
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
    assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n !== WAITS_LOG), [], 'released slots and the wait entry leave nothing behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second waiter reports position 2', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) };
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

// bw-unfy.5 AC1: contention is measured before slot handout changes.
test('a wait records its duration, its class and the queue depth at grant; the release records the hold', async () => {
  const dir = tempDir();
  try {
    const base = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) };
    const bg = await acquire({ env: { ...base, BW_RUN_SOURCE: 'queue', BW_RUN_SCOPE: 'shadow' }, log: () => {} });
    const lines = [];
    const w1 = acquire({ env: { ...base, BW_RUN_SOURCE: 'queue' }, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 });
    await waitFor(() => lines.length >= 1, 5000, 'the first waiter');
    const w2 = acquire({ env: { ...base, BW_RUN_SOURCE: 'verify' }, log: () => {}, pollMs: 20, reportMs: 50 });
    await new Promise((r) => setTimeout(r, 150));
    bg.release();
    const s1 = await w1;
    await new Promise((r) => setTimeout(r, 150)); // long enough for the second waiter to see who holds the slot
    s1.release();
    (await w2).release();
    const recs = readLog(dir);
    const grants = recs.filter((r) => r.kind === 'grant');
    assert.deepStrictEqual(grants.map((g) => g.class), ['shadow', 'queue', 'verify']);
    assert.strictEqual(grants[0].waitMs < 100, true);
    assert.strictEqual(grants[1].class, 'queue');
    assert.ok(grants[1].waitMs >= 100, `waited ${grants[1].waitMs}`);
    assert.strictEqual(grants[1].depth, 1, 'one other run was still queued when the queue run got the slot');
    assert.strictEqual(grants[2].depth, 0);
    assert.deepStrictEqual(grants[1].behind, ['shadow'], 'what held the slots while it waited');
    assert.deepStrictEqual(grants[2].behind, ['shadow', 'queue']);
    const releases = recs.filter((r) => r.kind === 'release');
    assert.strictEqual(releases.length, 3);
    assert.ok(releases.every((r) => typeof r.heldMs === 'number' && grants.some((g) => g.token === r.token)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the class is inferred from the caller: scope shadow, then the run source, else a session run', () => {
  assert.strictEqual(runClass({ BW_RUN_SOURCE: 'queue', BW_RUN_SCOPE: 'shadow' }), 'shadow');
  assert.strictEqual(runClass({ BW_RUN_SOURCE: 'verify' }), 'verify');
  assert.strictEqual(runClass({ BW_RUN_SOURCE: 'queue' }), 'queue');
  assert.strictEqual(runClass({ BW_RUN_SOURCE: 'interval' }), 'interval');
  assert.strictEqual(runClass({ BW_RUN_SOURCE: 'baseline' }), 'baseline');
  assert.strictEqual(runClass({}), 'session');
  assert.strictEqual(runClass({ BW_TEST_SLOT_CLASS: 'custom', BW_RUN_SOURCE: 'queue' }), 'custom');
});

test('the default report interval is under 30 s', () => {
  assert.ok(require('./test-slot.js').REPORT_MS <= 30_000);
});

test('a slot held by a dead pid is reclaimed', async () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify({ pid: deadPid(), token: 'gone', at: new Date().toISOString() }));
    const lines = [];
    const s = await acquire({ env: { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) }, log: (m) => lines.push(m), pollMs: 20, reportMs: 100 });
    assert.strictEqual(s.file, path.join(dir, 'slot-0.lock'));
    assert.strictEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')).pid, process.pid);
    assert.ok(!lines.some((l) => /waiting/.test(l)), lines.join('\n'));
    s.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-zphx: dead holders of the waiter's own project must not count toward its limit, or nobody ever gets a turn.
test('every slot held by dead pids of the waiter\'s own project is reclaimed, not waited on forever', async () => {
  const dir = tempDir();
  try {
    const project = 'p';
    for (const i of [0, 1]) fs.writeFileSync(path.join(dir, `slot-${i}.lock`), JSON.stringify({ pid: deadPid(), token: `gone${i}`, at: new Date().toISOString(), class: 'session', project }));
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(2, { p: 2 }) };
    const s = await Promise.race([
      acquire({ env, project, log: () => {}, pollMs: 20, reportMs: 100 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('acquire() still waiting on dead holders')), 3000)),
    ]);
    assert.strictEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')).pid, process.pid);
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
      BEADWEAVER_HOME: homeWith(1),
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
