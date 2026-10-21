'use strict';
// Run: node --test scripts/test-log.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { appendRun, sharedLogFile, beadFromBranch } = require('./test-log.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testlog-'));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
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

// AC1 (bw-ajwn.4): scope (the grep/filter and file list a run was narrowed to) is recorded when given.
test('appendRun records scope when given', () => {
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
    assert.deepStrictEqual(line.scope, scope);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC1 (bw-ajwn.4): scope is omitted (not written as null/undefined) when the run was not narrowed.
test('appendRun omits scope when not given', () => {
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
    assert.ok(!('scope' in written), JSON.stringify(written));
    assert.ok(!('scope' in line), JSON.stringify(line));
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
