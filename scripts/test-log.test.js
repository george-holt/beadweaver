'use strict';
// Run: node --test scripts/test-log.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { appendRun, beginRun, sharedLogFile, beadFromBranch, trackMochaRun } = require('./test-log.js');

// bw-atnb: a shadow run of this tier (src/dispatch/shadowRuns.ts) hands BW_RUN_SCOPE to this process; the lines these
// tests write to their own fixture logs assert the scope they were given, not the run's.
delete process.env.BW_RUN_SCOPE;

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-'));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'test-results/\n'); // as in this repo: the log is not part of the tree it describes
  sh(dir, 'git', ['add', '.']);
  sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'baseline']);
  return dir;
}

test('beadFromBranch: bead/<id> -> <id>; undefined off a bare or missing branch', () => {
  assert.strictEqual(beadFromBranch('bead/bw-auda.5'), 'bw-auda.5');
  assert.strictEqual(beadFromBranch('main'), undefined);
  assert.strictEqual(beadFromBranch(undefined), undefined);
});

test('sharedLogFile resolves to <repo>/test-results/runs.jsonl for a plain repo', () => {
  const dir = makeRepo();
  try {
    assert.strictEqual(sharedLogFile(dir), path.join(fs.realpathSync(dir), 'test-results', 'runs.jsonl'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bw-btnm: sharedLogFile spawns git once per cwd; the extension host calls it on every refresh', () => {
  const dir = makeRepo();
  try {
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    const first = sharedLogFile(sub);
    assert.strictEqual(first, path.join(fs.realpathSync(dir), 'test-results', 'runs.jsonl'));
    // Once `sub` is its own repo a fresh git call answers differently; the memo answers without asking git.
    sh(sub, 'git', ['init', '-q', '-b', 'main']);
    assert.strictEqual(sharedLogFile(sub), first);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun writes one JSON line with commit, branch, bead and the given counts', () => {
  const dir = makeRepo();
  try {
    sh(dir, 'git', ['checkout', '-q', '-b', 'bead/bw-zzzz']);
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const line = appendRun(
      { tier: 'unit', command: 'npm test', passed: 5, failed: 1, skipped: 2, failingTests: ['a bad test'], durationMs: 1234 },
      { cwd: dir, logFile },
    );
    const written = JSON.parse(fs.readFileSync(logFile, 'utf8').trim());
    assert.deepStrictEqual(written, line);
    assert.strictEqual(line.tier, 'unit');
    assert.strictEqual(line.command, 'npm test');
    assert.strictEqual(line.branch, 'bead/bw-zzzz');
    assert.strictEqual(line.bead, 'bw-zzzz');
    assert.strictEqual(line.commit, sh(dir, 'git', ['rev-parse', 'HEAD']));
    assert.strictEqual(line.passed, 5);
    assert.strictEqual(line.failed, 1);
    assert.strictEqual(line.skipped, 2);
    assert.deepStrictEqual(line.failingTests, ['a bad test']);
    assert.strictEqual(line.durationMs, 1234);
    assert.strictEqual(line.host, os.hostname());
    assert.ok(!Number.isNaN(Date.parse(line.at)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun appends, rather than overwriting, a second run', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: dir, logFile });
    appendRun({ tier: 'integration', command: 'npm run test:integration', passed: 2, failed: 0, skipped: 0, failingTests: [], durationMs: 2 }, { cwd: dir, logFile });
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(lines.length, 2);
    assert.deepStrictEqual(lines.map((l) => l.tier), ['unit', 'integration']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun is a no-op when BW_TEST_LOG_DISABLE is set (a meta-test of a runner script, not a real run)', () => {
  const dir = makeRepo();
  const prev = process.env.BW_TEST_LOG_DISABLE;
  try {
    process.env.BW_TEST_LOG_DISABLE = '1';
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: dir, logFile });
    assert.ok(!fs.existsSync(logFile));
  } finally {
    if (prev === undefined) delete process.env.BW_TEST_LOG_DISABLE;
    else process.env.BW_TEST_LOG_DISABLE = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun warns, but does not throw, when the log file cannot be written', () => {
  const dir = makeRepo();
  try {
    // A file where appendRun expects a directory: mkdirSync(path.dirname(file)) fails.
    const blocker = path.join(dir, 'blocked');
    fs.writeFileSync(blocker, 'x');
    const logFile = path.join(blocker, 'runs.jsonl');
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (msg) => warnings.push(msg);
    try {
      assert.doesNotThrow(() => appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: dir, logFile }));
    } finally {
      console.warn = originalWarn;
    }
    assert.ok(warnings.some((w) => w.includes(logFile)), warnings.join('\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-ajwn.4, reshaped by bw-eawb AC1: a narrowed run records scope "narrowed" and the filter it was narrowed to.
test('appendRun records scope "narrowed" with its filter when given', () => {
  const dir = makeRepo();
  try {
    sh(dir, 'git', ['checkout', '-q', '-b', 'bead/bw-zzzz']);
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const scope = { grep: 'testRuns', files: ['a.test.js', 'b.test.js'] };
    const line = appendRun(
      { tier: 'unit', command: 'npm test', scope, passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 },
      { cwd: dir, logFile },
    );
    const written = JSON.parse(fs.readFileSync(logFile, 'utf8').trim());
    assert.deepStrictEqual(written, line);
    assert.strictEqual(line.scope, 'narrowed');
    assert.deepStrictEqual(line.filter, scope);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-hfwc: an e2e run that failed in setup says so; any other run carries no setupFailed at all.
test('appendRun records setupFailed only when the entry says the run failed in setup', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const setup = appendRun({ tier: 'e2e', command: 'demo:x', passed: 0, failed: 1, skipped: 0, failingTests: ['demo:x: setup: VS Code did not start'], setupFailed: true, durationMs: 1 }, { cwd: dir, logFile });
    const failing = appendRun({ tier: 'e2e', command: 'demo:x', passed: 3, failed: 1, skipped: 0, failingTests: ['demo:x: suite a test'], durationMs: 1 }, { cwd: dir, logFile });
    assert.strictEqual(setup.setupFailed, true);
    assert.ok(!('setupFailed' in failing), JSON.stringify(failing));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-ajwn.4, reshaped by bw-eawb AC1: a run that was not narrowed records scope "full" and no filter.
test('appendRun records scope "full" when no scope is given', () => {
  const dir = makeRepo();
  try {
    sh(dir, 'git', ['checkout', '-q', '-b', 'bead/bw-zzzz']);
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const line = appendRun(
      { tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 },
      { cwd: dir, logFile },
    );
    const written = JSON.parse(fs.readFileSync(logFile, 'utf8').trim());
    assert.deepStrictEqual(written, line);
    assert.strictEqual(written.scope, 'full');
    assert.ok(!('filter' in written), JSON.stringify(written));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const RUN = { tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 };

/** Sets env vars for the duration of `fn`, restoring them after. */
function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

// bw-eawb AC1: treeId is a hash of HEAD plus the uncommitted diff -- identical trees share it, any edit changes it.
test('treeId: two runs on an identical tree share it; editing a tracked file or adding an untracked one changes it', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const a = appendRun(RUN, { cwd: dir, logFile }).treeId;
    const b = appendRun(RUN, { cwd: dir, logFile }).treeId;
    assert.match(a, /^[0-9a-f]{16}$/);
    assert.strictEqual(a, b, 'same tree, same id');

    fs.writeFileSync(path.join(dir, 'file.txt'), 'edited');
    const edited = appendRun(RUN, { cwd: dir, logFile }).treeId;
    assert.notStrictEqual(edited, a, 'an uncommitted edit changes the id');

    fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
    assert.strictEqual(appendRun(RUN, { cwd: dir, logFile }).treeId, a, 'reverting the edit gives the original id back');

    fs.writeFileSync(path.join(dir, 'new.txt'), 'new');
    const added = appendRun(RUN, { cwd: dir, logFile }).treeId;
    assert.notStrictEqual(added, a, 'an untracked file changes the id');
    fs.writeFileSync(path.join(dir, 'new.txt'), 'new, edited');
    assert.notStrictEqual(appendRun(RUN, { cwd: dir, logFile }).treeId, added, 'editing the untracked file changes it again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('treeId is taken when the run starts (beginRun), not when it ends', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const handle = beginRun({ cwd: dir, logFile, tier: 'unit' });
    const before = handle.tree.treeId;
    fs.writeFileSync(path.join(dir, 'file.txt'), 'edited mid-run');
    assert.strictEqual(appendRun(RUN, { cwd: dir, logFile, measure: handle }).treeId, before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('treeId is null with a reason outside a git work tree, and the run is still logged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-nogit-'));
  try {
    const logFile = path.join(dir, 'runs.jsonl');
    const line = appendRun(RUN, { cwd: dir, logFile });
    assert.strictEqual(line.treeId, null);
    assert.match(line.treeIdReason, /git/);
    assert.strictEqual(fs.readFileSync(logFile, 'utf8').trim().split('\n').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-eawb AC1: a run started with BW_EXPECT_RED=1 (a red-first test) is marked, other runs carry no flag.
test('expectRed is true when BW_EXPECT_RED=1, absent otherwise', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const red = withEnv({ BW_EXPECT_RED: '1' }, () => appendRun(RUN, { cwd: dir, logFile }));
    const plain = withEnv({ BW_EXPECT_RED: undefined }, () => appendRun(RUN, { cwd: dir, logFile }));
    assert.strictEqual(red.expectRed, true);
    assert.ok(!('expectRed' in plain), JSON.stringify(plain));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-eawb AC4 (script side): the merge queue's env tag reaches the line as source and beads.
test('source and beads come from BW_RUN_SOURCE / BW_RUN_BEADS; absent when unset', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const queued = withEnv({ BW_RUN_SOURCE: 'queue', BW_RUN_BEADS: 'bw-aaaa,bw-bbbb' }, () => appendRun(RUN, { cwd: dir, logFile }));
    assert.strictEqual(queued.source, 'queue');
    assert.deepStrictEqual(queued.beads, ['bw-aaaa', 'bw-bbbb']);
    const plain = withEnv({ BW_RUN_SOURCE: undefined, BW_RUN_BEADS: undefined }, () => appendRun(RUN, { cwd: dir, logFile }));
    assert.ok(!('source' in plain) && !('beads' in plain), JSON.stringify(plain));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-atnb AC1: a shadow run after merge (src/dispatch/shadowRuns.ts) records scope "shadow" and its bead; a narrowed
// shadow run keeps its filter. Without BW_RUN_SCOPE the scope is "full" or "narrowed" as before.
test('scope comes from BW_RUN_SCOPE when set: "shadow" with the bead id in beads; the filter is still recorded', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const shadow = withEnv({ BW_RUN_SCOPE: 'shadow', BW_RUN_SOURCE: 'shadow', BW_RUN_BEADS: 'bw-aaaa' }, () => appendRun(RUN, { cwd: dir, logFile }));
    assert.strictEqual(shadow.scope, 'shadow');
    assert.strictEqual(shadow.source, 'shadow');
    assert.deepStrictEqual(shadow.beads, ['bw-aaaa']);
    const narrowed = withEnv({ BW_RUN_SCOPE: 'shadow' }, () => appendRun({ ...RUN, scope: { grep: 'x' } }, { cwd: dir, logFile }));
    assert.strictEqual(narrowed.scope, 'shadow');
    assert.deepStrictEqual(narrowed.filter, { grep: 'x' });
    const plain = withEnv({ BW_RUN_SCOPE: undefined }, () => appendRun(RUN, { cwd: dir, logFile }));
    assert.strictEqual(plain.scope, 'full');
    const logged = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(logged[0].scope, 'shadow', 'the shared log line itself carries it, not only the return value');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Deterministic probes (kit/scripts/run-measure.js): 2 logical CPUs whose counters move only when the
 * test says so; a 200 ms busy sample sees them 25% busy.
 */
function fakeProbes(over = {}) {
  const s = { busy: 0, idle: 0 };
  return {
    state: s,
    probes: {
      cpus: () => [0, 1].map(() => ({ times: { user: s.busy, nice: 0, sys: 0, irq: 0, idle: s.idle } })),
      cpuUsage: (prev) => (prev ? { user: 1500000, system: 500000 } : { user: 0, system: 0 }),
      processNames: () => ['claude.exe', 'Code.exe', 'Code.exe', 'code', 'node.exe', 'claude'],
      cgroupUsageUsec: (() => {
        let n = 0;
        return () => ({ usec: n++ === 0 ? 1000000 : 4500000 });
      })(),
      sleep: (ms) => {
        s.busy += ms * 0.25;
        s.idle += ms * 0.75;
      },
      ...over,
    },
  };
}

// bw-eawb AC2: the load and cpu records, from the probes.
test('a measured run carries load (cpus, busy %, other runs, claude/Code processes) and cpu (machine, runner, process tree)', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const { state, probes } = fakeProbes();
    // Another run in progress: a marker naming a live pid (this process's parent).
    const markers = path.join(dir, 'test-results', 'in-progress');
    fs.mkdirSync(markers, { recursive: true });
    fs.writeFileSync(path.join(markers, 'other.json'), JSON.stringify({ pid: process.ppid, tier: 'kit' }));

    const handle = beginRun({ cwd: dir, logFile, tier: 'unit', probes });
    assert.strictEqual(fs.readdirSync(markers).length, 2, 'this run left its own marker while in progress');
    state.busy += 3000; // 3 busy seconds on each of the 2 CPUs during the run
    const line = appendRun(RUN, { cwd: dir, logFile, measure: handle });

    assert.deepStrictEqual(line.load, { cpuCount: 2, busyPctStart: 25, busyPctEnd: 25, otherRunsStart: 1, otherRunsEnd: 1, claudeProcs: 2, codeProcs: 3, reasons: {} });
    // 6 s of run + the 0.1 s the start-of-run busy sample spent on 2 CPUs at 25%.
    assert.deepStrictEqual(line.cpu, { machineBusyS: 6.1, runnerS: 2, treeS: 3.5, reasons: {} });
    assert.deepStrictEqual(fs.readdirSync(markers), ['other.json'], 'its own marker is removed when the run ends');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-eawb AC2: a probe that is missing or throws records null with a reason and never fails the run.
test('a failing or unavailable probe records null with a reason, and appendRun still writes the line', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const { probes } = fakeProbes({
      processNames: () => {
        throw new Error('tasklist is not on PATH');
      },
      cgroupUsageUsec: () => ({ usec: null, reason: 'process-tree CPU is measured exactly only in the Linux lane' }),
      cpuUsage: () => {
        throw new Error('no cpuUsage here');
      },
    });
    const handle = beginRun({ cwd: dir, logFile, tier: 'unit', probes });
    const line = appendRun(RUN, { cwd: dir, logFile, measure: handle });
    assert.strictEqual(line.load.claudeProcs, null);
    assert.strictEqual(line.load.codeProcs, null);
    assert.match(line.load.reasons.claudeProcs, /tasklist is not on PATH/);
    assert.match(line.load.reasons.codeProcs, /tasklist is not on PATH/);
    assert.strictEqual(line.cpu.treeS, null);
    assert.match(line.cpu.reasons.treeS, /Linux lane/);
    assert.strictEqual(line.cpu.runnerS, null);
    assert.match(line.cpu.reasons.runnerS, /no cpuUsage here/);
    assert.strictEqual(typeof line.cpu.machineBusyS, 'number', 'the other probes still ran');
    assert.strictEqual(fs.readFileSync(logFile, 'utf8').trim().split('\n').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a runner that never called beginRun still gets load and cpu records: run-spanning fields null with that reason', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const { probes } = fakeProbes();
    const line = appendRun(RUN, { cwd: dir, logFile, probes });
    assert.strictEqual(line.cpu.machineBusyS, null);
    assert.match(line.cpu.reasons.machineBusyS, /did not measure the start/);
    assert.strictEqual(line.load.busyPctStart, null);
    assert.strictEqual(line.load.busyPctEnd, 25);
    assert.strictEqual(line.load.claudeProcs, 2);
    assert.match(line.treeId, /^[0-9a-f]{16}$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a crashed run\'s marker (its pid is gone) is not counted, and is removed', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const markers = path.join(dir, 'test-results', 'in-progress');
    fs.mkdirSync(markers, { recursive: true });
    // A pid that is not running: a finished child's.
    const deadPid = require('node:child_process').spawnSync(process.execPath, ['-e', '0']).pid;
    fs.writeFileSync(path.join(markers, 'dead.json'), JSON.stringify({ pid: deadPid, tier: 'kit' }));
    const { probes } = fakeProbes();
    const line = appendRun(RUN, { cwd: dir, logFile, measure: beginRun({ cwd: dir, logFile, tier: 'unit', probes }) });
    assert.strictEqual(line.load.otherRunsStart, 0);
    assert.ok(!fs.existsSync(path.join(markers, 'dead.json')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-eawb AC3: per-file durations in kit's shape, from mocha runner events.
test('trackMochaRun tallies counts, failing titles and per-file durations with timedOut', () => {
  const { EventEmitter } = require('node:events');
  const runner = new EventEmitter();
  const root = path.join(os.tmpdir(), 'repo');
  const t = (title, file, duration) => ({ file: path.join(root, file), duration, fullTitle: () => title });
  const tracked = trackMochaRun(runner, root);
  runner.emit('pass', t('a1', 'out/a.test.js', 10));
  runner.emit('pass', t('a2', 'out/a.test.js', 15));
  runner.emit('fail', t('b1', 'out/b.test.js', 30000), Object.assign(new Error('Timeout of 30000ms exceeded. For async tests...'), { code: 'ERR_MOCHA_TIMEOUT' }));
  runner.emit('fail', t('c1', 'out/c.test.js', 5), new Error('expected 1 to equal 2'));
  runner.emit('pending', t('d1', 'out/a.test.js', 0));
  assert.deepStrictEqual(tracked.counts, { passed: 2, failed: 2, skipped: 1 });
  assert.deepStrictEqual(tracked.failingTests, ['b1', 'c1']);
  assert.deepStrictEqual(tracked.perFile(), [
    { file: 'out/a.test.js', durationMs: 25, timedOut: false },
    { file: 'out/b.test.js', durationMs: 30000, timedOut: true },
    { file: 'out/c.test.js', durationMs: 5, timedOut: false },
  ]);
});

// bw-xscq AC1: each failure keeps its message and the first lines of its stack, bounded.
test('trackMochaRun keeps each failure\'s message and stack frames, including mocha\'s "Uncaught error outside test suite"', () => {
  const { EventEmitter } = require('node:events');
  const runner = new EventEmitter();
  const tracked = trackMochaRun(runner);
  runner.emit('fail', { fullTitle: () => 'a1', duration: 1 }, new Error('expected 1 to equal 2'));
  // As relayed from a --parallel worker: the phony Runnable carries its title, no fullTitle().
  runner.emit('fail', { title: 'Uncaught error outside test suite' }, new Error('stray timer threw'));
  assert.deepStrictEqual(tracked.failingTests, ['a1', 'Uncaught error outside test suite']);
  assert.deepStrictEqual(tracked.failures.map((f) => [f.test, f.message]), [['a1', 'expected 1 to equal 2'], ['Uncaught error outside test suite', 'stray timer threw']]);
  for (const f of tracked.failures) {
    assert.match(f.stack, /^\s+at /, 'the stack keeps frames, not the repeated message line');
    assert.match(f.stack, /test-log\.test\.js/);
  }
});

test('failureDetail bounds a failure to FAILURE_DETAIL_MAX characters and the first STACK_FRAMES frames', () => {
  const { failureDetail, FAILURE_DETAIL_MAX, STACK_FRAMES } = require('./test-log.js');
  const big = new Error('m'.repeat(5000));
  big.stack = `Error: ${big.message}\n${Array.from({ length: 50 }, (_, i) => `    at frame${i} (${'x'.repeat(200)}.js:1:1)`).join('\n')}`;
  const d = failureDetail('t', big);
  assert.ok(d.message.length + d.stack.length <= FAILURE_DETAIL_MAX, `${d.message.length} + ${d.stack.length}`);
  assert.match(d.message, /…$/);
  assert.ok(d.stack.split('\n').length <= STACK_FRAMES);
  assert.match(d.stack, /^ {4}at frame0 /);

  assert.deepStrictEqual(failureDetail('t', 'a thrown string'), { test: 't', message: 'a thrown string' }, 'a non-Error has no stack');
  assert.deepStrictEqual(failureDetail('t', undefined), { test: 't', message: '' });
});

test('failureDetail records expected and actual from an assertion error, clipped, and not for an error without them (bw-hxaa)', () => {
  const { failureDetail } = require('./test-log.js');
  const assertion = Object.assign(new Error('not equal'), { expected: 'landed', actual: { state: 'parked' } });
  const d = failureDetail('t', assertion);
  assert.strictEqual(d.expected, 'landed');
  assert.strictEqual(d.actual, JSON.stringify({ state: 'parked' }, null, 2));
  const huge = Object.assign(new Error('x'), { expected: 'e'.repeat(5000), actual: 'a' });
  assert.ok(failureDetail('t', huge).expected.length <= 512);
  assert.strictEqual('expected' in failureDetail('t', new Error('plain')), false);
});

test('appendRun writes failures when the entry gives them, and no failures field otherwise', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const failures = [{ test: 'a bad test', message: 'boom', stack: '    at x (a.js:1:1)' }];
    const line = appendRun({ ...RUN, failed: 1, failingTests: ['a bad test'], failures }, { cwd: dir, logFile, quarantine: [] });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(logFile, 'utf8').trim()).failures, failures);
    assert.deepStrictEqual(line.failures, failures);
    assert.ok(!('failures' in appendRun(RUN, { cwd: dir, logFile, quarantine: [] })));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the script tier reporter records each failure\'s message and stack', () => {
  const { pathToFileURL } = require('node:url');
  const dir = makeRepo();
  try {
    fs.writeFileSync(path.join(dir, 'bad.test.js'), "require('node:test')('breaks', () => { throw new Error('script boom'); });\n");
    const reporter = pathToFileURL(path.join(__dirname, 'test-run-log-reporter.js')).href;
    const env = { ...process.env, BW_RUN_LOG_TIER: 'script', BW_RUN_LOG_COMMAND: 'fixture', BW_QUARANTINE_FILE: path.join(dir, 'no-quarantine.json') };
    for (const k of ['BW_TEST_LOG_DISABLE', 'BW_RUN_SOURCE', 'BW_RUN_BEADS', 'BW_EXPECT_RED', 'NODE_TEST_CONTEXT', 'BW_RUN_RESULT_FILE']) delete env[k];
    require('node:child_process').spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout', 'bad.test.js'], { cwd: dir, env, encoding: 'utf8' });
    const line = JSON.parse(fs.readFileSync(path.join(dir, 'test-results', 'runs.jsonl'), 'utf8').trim());
    assert.strictEqual(line.failures.length, 1, JSON.stringify(line.failures));
    assert.strictEqual(line.failures[0].test, line.failingTests[0]);
    assert.strictEqual(line.failures[0].message, 'script boom');
    assert.match(line.failures[0].stack, /bad\.test\.js/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-xfat AC1: a failing test marked todo (a known gap) is recorded under knownGaps, not as a failure.
test('the script tier reporter records a failing todo test as a known gap, not in failingTests', () => {
  const { pathToFileURL } = require('node:url');
  const dir = makeRepo();
  try {
    fs.writeFileSync(
      path.join(dir, 'gap.test.js'),
      "const t = require('node:test');\nt('fine', () => {});\nt('acknowledged gap', { todo: true }, () => { throw new Error('gap boom'); });\nt('real failure', () => { throw new Error('real boom'); });\n",
    );
    const reporter = pathToFileURL(path.join(__dirname, 'test-run-log-reporter.js')).href;
    const env = { ...process.env, BW_RUN_LOG_TIER: 'script', BW_RUN_LOG_COMMAND: 'fixture', BW_QUARANTINE_FILE: path.join(dir, 'no-quarantine.json') };
    for (const k of ['BW_TEST_LOG_DISABLE', 'BW_RUN_SOURCE', 'BW_RUN_BEADS', 'BW_EXPECT_RED', 'NODE_TEST_CONTEXT', 'BW_RUN_RESULT_FILE']) delete env[k];
    require('node:child_process').spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout', 'gap.test.js'], { cwd: dir, env, encoding: 'utf8' });
    const line = JSON.parse(fs.readFileSync(path.join(dir, 'test-results', 'runs.jsonl'), 'utf8').trim());
    assert.strictEqual(line.failingTests.length, 1, JSON.stringify(line.failingTests));
    assert.match(line.failingTests[0], /real failure/);
    assert.strictEqual(line.failed, 1);
    assert.strictEqual(line.failures.length, 1);
    assert.strictEqual(line.knownGaps.length, 1, JSON.stringify(line.knownGaps));
    assert.match(line.knownGaps[0], /acknowledged gap/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun passes perFile through to the line', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const perFile = [{ file: 'a.test.js', durationMs: 12, timedOut: false }];
    assert.deepStrictEqual(appendRun({ ...RUN, perFile }, { cwd: dir, logFile }).perFile, perFile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-eawb AC3: the script tier's node:test reporter records per-file durations, flagging a file whose test timed out.
test('the script tier reporter (test-run-log-reporter.js) records perFile with durationMs and timedOut', () => {
  const { pathToFileURL } = require('node:url');
  const dir = makeRepo();
  try {
    fs.writeFileSync(path.join(dir, 'ok.test.js'), "require('node:test')('fine', () => {});\n");
    fs.writeFileSync(path.join(dir, 'slow.test.js'), "require('node:test')('too slow', { timeout: 50 }, () => new Promise((r) => setTimeout(r, 2000)));\n");
    const reporter = pathToFileURL(path.join(__dirname, 'test-run-log-reporter.js')).href;
    const env = { ...process.env, BW_RUN_LOG_TIER: 'script', BW_RUN_LOG_COMMAND: 'fixture' };
    for (const k of ['BW_TEST_LOG_DISABLE', 'BW_RUN_SOURCE', 'BW_RUN_BEADS', 'BW_RUN_SCOPE', 'BW_EXPECT_RED', 'NODE_TEST_CONTEXT']) delete env[k];
    require('node:child_process').spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout', 'ok.test.js', 'slow.test.js'], { cwd: dir, env, encoding: 'utf8' });
    const line = JSON.parse(fs.readFileSync(path.join(dir, 'test-results', 'runs.jsonl'), 'utf8').trim());
    assert.strictEqual(line.tier, 'script');
    assert.strictEqual(line.scope, 'full');
    const byFile = Object.fromEntries(line.perFile.map((p) => [p.file, p]));
    assert.deepStrictEqual(Object.keys(byFile).sort(), ['ok.test.js', 'slow.test.js']);
    assert.strictEqual(byFile['ok.test.js'].timedOut, false);
    assert.strictEqual(byFile['slow.test.js'].timedOut, true);
    for (const p of line.perFile) assert.strictEqual(typeof p.durationMs, 'number');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC3 (bw-hgax): a quarantined failure is recorded under `quarantined`, not in failed/failingTests.
test('appendRun records quarantined failures separately, with their beads, and leaves them out of failed/failingTests', () => {
  const dir = makeRepo();
  try {
    sh(dir, 'git', ['checkout', '-q', '-b', 'bead/bw-zzzz']);
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const quarantine = [{ test: 'known flake', tier: 'unit', bead: 'bw-qqqq' }];
    const line = appendRun(
      { tier: 'unit', command: 'npm test', passed: 3, failed: 2, skipped: 0, failingTests: ['known flake in suite x', 'a real regression'], durationMs: 1 },
      { cwd: dir, logFile, quarantine },
    );
    const written = JSON.parse(fs.readFileSync(logFile, 'utf8').trim());
    assert.deepStrictEqual(written, line);
    assert.deepStrictEqual(line.quarantined, [{ test: 'known flake in suite x', bead: 'bw-qqqq' }]);
    assert.deepStrictEqual(line.failingTests, ['a real regression']);
    assert.strictEqual(line.failed, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun always writes quarantined, [] when nothing was quarantined', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const line = appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: dir, logFile, quarantine: [] });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(logFile, 'utf8').trim()).quarantined, []);
    assert.deepStrictEqual(line.quarantined, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun also writes the line to BW_RUN_RESULT_FILE, even when the shared log is disabled', () => {
  const dir = makeRepo();
  const prev = { r: process.env.BW_RUN_RESULT_FILE, d: process.env.BW_TEST_LOG_DISABLE };
  try {
    sh(dir, 'git', ['checkout', '-q', '-b', 'bead/bw-zzzz']);
    const resultFile = path.join(dir, 'result.json');
    process.env.BW_RUN_RESULT_FILE = resultFile;
    process.env.BW_TEST_LOG_DISABLE = '1';
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const line = appendRun(
      { tier: 'unit', command: 'npm test', passed: 0, failed: 1, skipped: 0, failingTests: ['known flake'], durationMs: 1 },
      { cwd: dir, logFile, quarantine: [{ test: 'known flake', tier: 'unit', bead: 'bw-qqqq' }] },
    );
    assert.ok(!fs.existsSync(logFile));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(resultFile, 'utf8')), line);
    assert.strictEqual(line.failed, 0);
  } finally {
    for (const [k, v] of [['BW_RUN_RESULT_FILE', prev.r], ['BW_TEST_LOG_DISABLE', prev.d]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC2: a run from a linked worktree lands in the SAME log file as a run from the main checkout.
test('a run from a linked worktree lands in the same shared log as the main checkout', () => {
  const dir = makeRepo();
  try {
    sh(dir, 'git', ['branch', 'topic']);
    const worktree = path.join(dir, 'wt');
    sh(dir, 'git', ['worktree', 'add', '-q', worktree, 'topic']);
    const mainLog = sharedLogFile(dir);
    const worktreeLog = sharedLogFile(worktree);
    assert.strictEqual(mainLog, worktreeLog);
    assert.strictEqual(path.dirname(mainLog), path.join(fs.realpathSync(dir), 'test-results'));

    appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: dir });
    appendRun({ tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 }, { cwd: worktree });
    const lines = fs.readFileSync(mainLog, 'utf8').trim().split('\n');
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(JSON.parse(lines[1]).branch, 'topic');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-szyr.4 AC2: the live log stays small; older runs move to dated files the timeline still reads.
const quick = { tier: 'unit', command: 'npm test', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 };

test('rotation (bw-szyr.4): a log at the size limit moves to a dated file and the next run starts a fresh runs.jsonl', () => {
  const { isRotatedLogName } = require('./test-log.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-rot-'));
  const logFile = path.join(dir, 'runs.jsonl');
  try {
    fs.writeFileSync(logFile, `${'x'.repeat(2000)}\n`);
    appendRun(quick, { cwd: dir, logFile, maxLogBytes: 1000 });
    const names = fs.readdirSync(dir).sort();
    const dated = names.filter(isRotatedLogName);
    assert.strictEqual(dated.length, 1, names.join(','));
    assert.match(dated[0], /^runs-\d{4}-\d{2}-\d{2}\.jsonl$/);
    assert.strictEqual(fs.readFileSync(path.join(dir, dated[0]), 'utf8'), `${'x'.repeat(2000)}\n`);
    const live = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    assert.strictEqual(live.length, 1);
    assert.strictEqual(JSON.parse(live[0]).command, 'npm test');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rotation (bw-szyr.4): repeated rotations the same day each get their own file; no run is lost', () => {
  const { isRotatedLogName } = require('./test-log.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-rot-'));
  const logFile = path.join(dir, 'runs.jsonl');
  try {
    for (let i = 0; i < 6; i++) appendRun({ ...quick, durationMs: i }, { cwd: dir, logFile, maxLogBytes: 1500 });
    const files = fs.readdirSync(dir).filter((n) => n === 'runs.jsonl' || isRotatedLogName(n));
    assert.ok(files.length >= 3, files.join(','));
    const all = files.flatMap((n) => fs.readFileSync(path.join(dir, n), 'utf8').trim().split('\n')).map((l) => JSON.parse(l).durationMs).sort();
    assert.deepStrictEqual(all, [0, 1, 2, 3, 4, 5]);
    assert.ok(fs.statSync(logFile).size < 1500 + 4096, 'the live log stays near the limit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rotation (bw-szyr.4): a small log is left alone, and the default limit is under 10 MB', () => {
  const { rotateLogIfLarge, DEFAULT_MAX_LOG_BYTES } = require('./test-log.js');
  assert.ok(DEFAULT_MAX_LOG_BYTES < 10 * 1024 * 1024);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-rot-'));
  const logFile = path.join(dir, 'runs.jsonl');
  try {
    fs.writeFileSync(logFile, 'small\n');
    assert.strictEqual(rotateLogIfLarge(logFile), undefined);
    assert.strictEqual(rotateLogIfLarge(path.join(dir, 'missing.jsonl')), undefined);
    assert.deepStrictEqual(fs.readdirSync(dir), ['runs.jsonl']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
