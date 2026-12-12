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

/** A fixture ~/.beadweaver: machine.json with `testSlots`, and a projects/<name>/settings.json per entry of `limits` (bw-unfy.6). */
function homeWith(testSlots, limits = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-slot-home-'));
  if (testSlots !== undefined) fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots }));
  fs.mkdirSync(path.join(home, 'projects'));
  for (const [name, testSlotLimit] of Object.entries(limits)) {
    fs.mkdirSync(path.join(home, 'projects', name), { recursive: true });
    fs.writeFileSync(path.join(home, 'projects', name, 'settings.json'), JSON.stringify({ testSlotLimit }));
  }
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
  assert.strictEqual(projectOf({ env: {}, cwd: REPO_ROOT }), require('../kit/hooks/lib/project-key.js').projectKey(path.dirname(common)));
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

// bw-unfy.7: three slot classes and testPriority.
test('a run belongs to one of three classes: sessions, merging or background', () => {
  const { classGroup } = require('./test-slot.js');
  for (const c of ['session', 'verify']) assert.strictEqual(classGroup(c), 'sessions', c);
  for (const c of ['queue', 'baseline']) assert.strictEqual(classGroup(c), 'merging', c);
  for (const c of ['shadow', 'interval', 'pass']) assert.strictEqual(classGroup(c), 'background', c); // bw-hmmn: the full pass
});

// bw-unfy.7 AC1
for (const [label, bgProject] of [['the same project', 'a'], ['another project', 'z']]) {
  test(`with a background and a sessions run both waiting, the sessions run gets the freed slot (background from ${label})`, async () => {
    const dir = tempDir();
    try {
      const base = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1, { a: 1, z: 1 }) };
      const held = await acquire({ env: { ...base, BW_RUN_SOURCE: 'verify' }, project: 'a', log: () => {} });
      const got = [];
      const mk = (env, project) => {
        const lines = [];
        const p = acquire({ env: { ...base, ...env }, project, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got.push(env.BW_RUN_SOURCE); return s; });
        return { p, ready: () => waitFor(() => lines.length >= 1, 5000, 'a waiter') };
      };
      const bg = mk({ BW_RUN_SOURCE: 'interval' }, bgProject); // arrives first
      await bg.ready();
      const ses = mk({ BW_RUN_SOURCE: 'verify' }, 'a');
      await ses.ready();
      held.release();
      const s = await ses.p;
      await new Promise((r) => setTimeout(r, 150));
      assert.deepStrictEqual(got, ['verify'], 'background waits while a sessions run is waiting');
      s.release();
      (await bg.p).release();
      assert.deepStrictEqual(got, ['verify', 'interval']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// bw-unfy.7 AC2
test('under "sessions", a merging waiter older than the bound beats a newer sessions waiter; under "merging", the classes swap', () => {
  const { nextWaiter, PRIORITY_BOUND_MS } = require('./test-slot.js');
  const now = 10_000_000;
  const limitOf = () => 2;
  const w = (name, cls, ageMs) => ({ name, project: 'p', group: cls, since: now - ageMs });
  const pick = (priority, waiters) => nextWaiter(waiters, [], limitOf, { priorityOf: () => priority, now })?.name;
  // sessions priority: merges wait up to the bound
  const mergeOld = w('m', 'merging', PRIORITY_BOUND_MS.sessions + 1000);
  const mergeNew = w('m', 'merging', 1000);
  const sesNew = w('s', 'sessions', 500);
  assert.strictEqual(pick('sessions', [mergeNew, sesNew]), 's', 'a young merge yields to sessions');
  assert.strictEqual(pick('sessions', [mergeOld, sesNew]), 'm', 'a merge past the bound goes first');
  // merging priority: sessions wait up to the bound
  const sesOld = w('s', 'sessions', PRIORITY_BOUND_MS.merging + 1000);
  const sesYoung = w('s', 'sessions', 1000);
  const mergeNew2 = w('m', 'merging', 500);
  assert.strictEqual(pick('merging', [sesYoung, mergeNew2]), 'm');
  assert.strictEqual(pick('merging', [sesOld, mergeNew2]), 's');
  // balanced: first come, first served
  assert.strictEqual(pick('balanced', [mergeNew, sesNew]), 'm');
  assert.strictEqual(pick('balanced', [w('s', 'sessions', 2000), mergeNew]), 's');
  // the bounds are the placeholders: 15 min for merges, 5 min for sessions
  assert.strictEqual(PRIORITY_BOUND_MS.sessions, 15 * 60_000);
  assert.strictEqual(PRIORITY_BOUND_MS.merging, 5 * 60_000);
});

// bw-hmmn AC2: merge > session > background when no priority is set; a session past the bound still goes first.
test('with no testPriority set, a freed slot goes to a merge run, then a session run, then a background run', () => {
  const { nextWaiter, PRIORITY_BOUND_MS } = require('./test-slot.js');
  const now = 10_000_000;
  const w = (name, group, ageMs) => ({ name, project: 'p', group, since: now - ageMs });
  const pick = (waiters) => nextWaiter(waiters, [], () => 2, { now })?.name;
  assert.strictEqual(pick([w('bg', 'background', 9000), w('s', 'sessions', 5000), w('m', 'merging', 1000)]), 'm');
  assert.strictEqual(pick([w('bg', 'background', 9000), w('s', 'sessions', 5000)]), 's');
  assert.strictEqual(pick([w('s', 'sessions', PRIORITY_BOUND_MS.merging + 1000), w('m', 'merging', 1000)]), 's', 'a session past the bound goes first');
});

test('a project reads testPriority from its settings file: sessions, balanced or merging (the default, bw-hmmn)', () => {
  const { projectPriority } = require('./test-slot.js');
  const homeP = (v) => {
    const home = homeWith(2);
    if (v !== undefined) {
      fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
      fs.writeFileSync(path.join(home, 'projects', 'p', 'settings.json'), JSON.stringify({ testPriority: v }));
    }
    return { BEADWEAVER_HOME: home };
  };
  assert.strictEqual(projectPriority(homeP(), 'p'), 'merging');
  assert.strictEqual(projectPriority(homeP('sessions'), 'p'), 'sessions');
  assert.strictEqual(projectPriority(homeP('balanced'), 'p'), 'balanced');
  assert.strictEqual(projectPriority(homeP('nope'), 'p'), 'merging');
});

test('a started run is never killed: a lock held by a live run stays when a higher-priority waiter arrives', async () => {
  const dir = tempDir();
  try {
    const base = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) };
    const bg = await acquire({ env: { ...base, BW_RUN_SOURCE: 'interval' }, log: () => {} });
    const lines = [];
    const w = acquire({ env: base, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 });
    await waitFor(() => lines.length >= 1, 5000, 'the sessions waiter');
    assert.ok(fs.existsSync(bg.file));
    bg.release();
    (await w).release();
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

// bw-unfy.8 AC4: the merge queue holds a slot and passes it down; the gate command it starts must not queue for a second one.
test('a run started with an inherited slot does not take a second one', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) };
    const parent = await acquire({ env, log: () => {}, pollMs: 20, reportMs: 100 });
    assert.deepStrictEqual(parent.env, { BW_TEST_SLOT_HELD: parent.token }, 'a held slot says how to pass it down');
    const lines = [];
    const child = await Promise.race([
      acquire({ env: { ...env, ...parent.env }, log: (m) => lines.push(m), pollMs: 20, reportMs: 100 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('the child queued for a second slot')), 2000)),
    ]);
    assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.startsWith('slot-')), ['slot-0.lock'], 'still one lock');
    assert.ok(!lines.some((l) => /waiting/.test(l)), lines.join('\n'));
    child.release();
    assert.ok(fs.existsSync(parent.file), 'the child releasing does not free the parent\'s slot');
    assert.ok(!fs.readdirSync(dir).some((n) => n.startsWith('wait-')), 'and left no wait file');
    parent.release();
    assert.ok(!fs.existsSync(parent.file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an inherited slot that nobody holds any more is not honoured: the run queues for its own', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1) };
    const parent = await acquire({ env, log: () => {}, pollMs: 20, reportMs: 100 });
    const stale = { ...env, BW_TEST_SLOT_HELD: 'no-such-token' };
    const lines = [];
    const child = acquire({ env: stale, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 });
    await waitFor(() => lines.some((l) => /waiting for a test slot/.test(l)), 3000, 'the child to wait');
    parent.release();
    (await child).release();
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
  // `runTests({` is awaited through untilDone(...) (bw-fuyk), so match the call, not the `await runTests(` spelling.
  const launchAt = src.indexOf('runTests({');
  assert.ok(launchAt > 0, 'runTest.ts calls runTests');
  assert.ok(acquireAt < launchAt, 'the slot is taken before runTests');
  assert.ok(src.indexOf('slot.release()') > launchAt, 'and released after');
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  // bw-qhkb.2: `npm test` (scripts/run-unit.js) is plain node and launches no VS Code; the host half is
  // `npm run test:integration-host`, which launches out/test/runTest.js (the slot-taking runner).
  assert.match(pkg.scripts.test, /scripts\/run-unit\.js/);
  const unitRunner = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'run-unit.js'), 'utf8');
  assert.doesNotMatch(unitRunner, /runTest\.js/, 'run-unit.js launches no VS Code, so it takes no slot');
  assert.match(pkg.scripts['test:integration-host'], /out\/test\/runTest\.js/, 'the host half launches the runTest.js that takes the slot');
  assert.match(pkg.scripts['test:integration'], /scripts\/run-integration\.js/);
});

// bw-qtcj: slot n is an OS lock (scripts/os-lock.js), so the slot frees the moment its holder exits.
const HOLDER_CODE = "const {acquire}=require(process.argv[1]);acquire({env:{BW_TEST_SLOT_DIR:process.argv[2],BEADWEAVER_HOME:process.argv[3]},log(){}}).then(()=>{console.log('held');setInterval(()=>{},1000);});";

// AC1
test('killed holder frees its slot', async () => {
  const dir = tempDir();
  const home = homeWith(1);
  let child;
  try {
    child = spawn(process.execPath, ['-e', HOLDER_CODE, path.join(__dirname, 'test-slot.js'), dir, home]);
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (d) => /held/.test(String(d)) && resolve());
      child.on('exit', () => reject(new Error('holder exited before holding')));
    });
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: home };
    const lines = [];
    let got;
    const waiter = acquire({ env, log: (m) => lines.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got = Date.now(); return s; });
    await waitFor(() => lines.length >= 1, 5000, 'the waiter to wait');
    assert.strictEqual(got, undefined, 'a live holder keeps the slot');
    const killedAt = Date.now();
    child.kill('SIGKILL');
    const s = await Promise.race([waiter, new Promise((_, reject) => setTimeout(() => reject(new Error('the killed holder still holds the slot')), 5000))]);
    assert.ok(got - killedAt < 2000, `took ${got - killedAt} ms`);
    s.release();
  } finally {
    child?.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC2
test('handover stress', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1, { p: 1 }) };
    let inside = 0;
    let max = 0;
    let runs = 0;
    const worker = async () => {
      for (let i = 0; i < 12; i++) {
        const s = await acquire({ env, project: 'p', log: () => {}, pollMs: 2 });
        max = Math.max(max, ++inside);
        runs++;
        await new Promise((r) => setImmediate(r));
        inside--;
        s.release();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]); // a rejection here is a permission or busy error
    assert.strictEqual(runs, 48);
    assert.strictEqual(max, 1, 'one slot, one holder at a time');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC3
test('old and new slots never overlap', async () => {
  const dir = tempDir();
  try {
    const env = { BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: homeWith(1, { p: 1 }) };
    const file = path.join(dir, 'slot-0.lock');
    // 1. A live old-style lock file counts as held: the new run waits until its holder is gone.
    const oldHolder = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)']);
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: oldHolder.pid, token: 'old', at: new Date().toISOString(), class: 'session', project: 'p' }));
      const lines = [];
      let got = false;
      const w = acquire({ env, project: 'p', log: (m) => lines.push(m), pollMs: 20, reportMs: 50 }).then((s) => { got = true; return s; });
      await waitFor(() => lines.length >= 1, 5000, 'the new run to wait on the old lock');
      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(got, false, 'the old holder is alive, so the slot is held');
      oldHolder.kill('SIGKILL');
      (await w).release();
    } finally {
      oldHolder.kill('SIGKILL');
    }
    // 2. An old-style taker (a wx lock file, as the pinned install does) and new runs, interleaved: never two inside.
    let inside = 0;
    let max = 0;
    const oldWorker = async () => {
      for (let i = 0; i < 25; i++) {
        for (;;) {
          try {
            fs.writeFileSync(file, JSON.stringify({ pid: process.pid, token: `old${i}`, at: new Date().toISOString() }), { flag: 'wx' });
            break;
          } catch (e) {
            if (!['EEXIST', 'EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
            await new Promise((r) => setTimeout(r, 1));
          }
        }
        max = Math.max(max, ++inside);
        await new Promise((r) => setImmediate(r));
        inside--;
        fs.unlinkSync(file);
      }
    };
    const newWorker = async () => {
      for (let i = 0; i < 25; i++) {
        const s = await acquire({ env, project: 'p', log: () => {}, pollMs: 1 });
        max = Math.max(max, ++inside);
        await new Promise((r) => setImmediate(r));
        inside--;
        s.release();
      }
    };
    await Promise.all([oldWorker(), newWorker(), newWorker()]);
    assert.strictEqual(max, 1, 'old and new never both hold slot 0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
