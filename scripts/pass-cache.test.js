'use strict';
// Run: node --test scripts/pass-cache.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { appendRun, inputsHash } = require('./test-log.js');
const { findPass, checkCache, vetoFailedPass, bypassed } = require('./pass-cache.js');

const SLOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-slots-'));
test.after(() => fs.rmSync(SLOT_DIR, { recursive: true, force: true }));

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-'));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'test-results/\nignored.txt\n');
  sh(dir, 'git', ['add', '.']);
  sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'baseline']);
  return dir;
}

const quiet = { log() {}, error() {} };
const row = (over) => ({ at: '2026-10-21T00:00:00.000Z', tier: 'script', command: 'npm run test:scripts', commit: 'c1', inputsHash: 'h1', passed: 3, failed: 0, skipped: 0, durationMs: 1000, ...over });

// AC1: every row test-log.js writes carries an inputs hash, and it moves with any tracked or untracked, non-ignored file.
test('appendRun records inputsHash; a tracked edit or a new untracked file changes it, an ignored file does not', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const entry = { tier: 'script', command: 'npm run test:scripts', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1 };
    const first = appendRun(entry, { cwd: dir, logFile }).inputsHash;
    assert.match(first, /^[0-9a-f]{16}$/);
    assert.strictEqual(JSON.parse(fs.readFileSync(logFile, 'utf8').trim()).inputsHash, first);
    assert.strictEqual(appendRun(entry, { cwd: dir, logFile }).inputsHash, first, 'same tree, same hash');

    fs.writeFileSync(path.join(dir, 'ignored.txt'), 'noise');
    assert.strictEqual(appendRun(entry, { cwd: dir, logFile }).inputsHash, first, 'an ignored file is not an input');

    fs.writeFileSync(path.join(dir, 'file.txt'), 'y');
    const tracked = appendRun(entry, { cwd: dir, logFile }).inputsHash;
    assert.notStrictEqual(tracked, first, 'an uncommitted edit to a tracked file');

    fs.writeFileSync(path.join(dir, 'new.txt'), 'z');
    const untracked = appendRun(entry, { cwd: dir, logFile }).inputsHash;
    assert.notStrictEqual(untracked, tracked, 'a new untracked file');
    fs.writeFileSync(path.join(dir, 'new.txt'), 'zz');
    assert.notStrictEqual(appendRun(entry, { cwd: dir, logFile }).inputsHash, untracked, 'an untracked file\'s content');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('appendRun keeps an inputsHash the runner computed at the start of the run', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const line = appendRun({ tier: 'script', command: 'x', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: 1, inputsHash: 'abcdabcdabcdabcd' }, { cwd: dir, logFile });
    assert.strictEqual(line.inputsHash, 'abcdabcdabcdabcd');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC3: a different command, a changed lockfile or another node version is a different key.
test('inputsHash differs by command, filter, lockfile content and node version', () => {
  const dir = makeRepo();
  try {
    const base = inputsHash({ cwd: dir, command: 'npm run test:scripts' });
    assert.strictEqual(inputsHash({ cwd: dir, command: 'npm run test:scripts' }), base);
    assert.notStrictEqual(inputsHash({ cwd: dir, command: 'npm run test:integration' }), base);
    assert.notStrictEqual(inputsHash({ cwd: dir, command: 'npm run test:scripts', filter: { grep: 'x' } }), base);
    assert.notStrictEqual(inputsHash({ cwd: dir, command: 'npm run test:scripts', nodeVersion: 'v0.0.0' }), base);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
    assert.notStrictEqual(inputsHash({ cwd: dir, command: 'npm run test:scripts' }), base);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('inputsHash is null outside a git work tree, so nothing is ever cached there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-nogit-'));
  try {
    assert.strictEqual(inputsHash({ cwd: dir, command: 'x' }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC3: a failed prior run never produces a hit.
test('findPass: the latest real run on the key decides; a failure, a setup failure or another tier is never a hit', () => {
  const key = { tier: 'script', inputsHash: 'h1' };
  assert.strictEqual(findPass([row()], key).at, row().at);
  assert.strictEqual(findPass([row({ failed: 1 })], key), null);
  assert.strictEqual(findPass([row({ setupFailed: true })], key), null);
  assert.strictEqual(findPass([row({ passed: 0 })], key), null, 'a run that ran nothing proves nothing');
  assert.strictEqual(findPass([row({ tier: 'integration' })], key), null);
  assert.strictEqual(findPass([row({ inputsHash: 'h2' })], key), null);
  assert.strictEqual(findPass([row(), row({ at: '2026-10-21T01:00:00.000Z', failed: 1 })], key), null, 'a later failure on the same inputs (a flake) wins');
  assert.strictEqual(findPass([row({ failed: 1 }), row({ at: '2026-10-21T01:00:00.000Z' })], key).at, '2026-10-21T01:00:00.000Z');
  // A cached row is not itself evidence: the lookup skips it and finds the run it cites.
  assert.strictEqual(findPass([row(), row({ at: '2026-10-21T02:00:00.000Z', cached: { at: row().at } })], key).at, row().at);
  assert.strictEqual(findPass([row()], key, [{ at: row().at, inputsHash: 'h1' }]), null, 'a vetoed pass');
});

test('vetoFailedPass: a run whose tests passed but whose runner failed (a leak, stray files) is never a hit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-veto-'));
  try {
    const logFile = path.join(dir, 'runs.jsonl');
    fs.writeFileSync(logFile, `${JSON.stringify(row())}\n`);
    vetoFailedPass({ logFile, line: row(), status: 1, env: { BW_TEST_LOG_DISABLE: '1' } });
    assert.ok(!fs.existsSync(require('./pass-cache.js').vetoFile(logFile)), 'a meta-test fixture run writes no veto');
    vetoFailedPass({ logFile, line: row(), status: 0 });
    assert.strictEqual(findPass([row()], { tier: 'script', inputsHash: 'h1' }, require('./pass-cache.js').readVetoes(logFile)).at, row().at);
    vetoFailedPass({ logFile, line: row(), status: 1 });
    assert.strictEqual(findPass([row()], { tier: 'script', inputsHash: 'h1' }, require('./pass-cache.js').readVetoes(logFile)), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// AC4: an env var or a flag forces a real run.
test('bypassed: BW_NO_CACHE=1 or --no-cache', () => {
  assert.strictEqual(bypassed([], {}), false);
  assert.strictEqual(bypassed(['--no-cache'], {}), true);
  assert.strictEqual(bypassed([], { BW_NO_CACHE: '1' }), true);
});

test('checkCache: a hit appends a cached row citing the source run; a bypass or BW_TEST_LOG_DISABLE does not', () => {
  const dir = makeRepo();
  try {
    const logFile = path.join(dir, 'test-results', 'runs.jsonl');
    const command = 'npm run test:scripts';
    const real = appendRun({ tier: 'script', command, passed: 4, failed: 0, skipped: 1, failingTests: [], durationMs: 5000 }, { cwd: dir, logFile });
    assert.strictEqual(checkCache({ tier: 'script', command, cwd: dir, logFile, argv: ['--no-cache'], env: {}, log: quiet }).hit, null);
    assert.strictEqual(checkCache({ tier: 'script', command, cwd: dir, logFile, argv: [], env: { BW_TEST_LOG_DISABLE: '1' }, log: quiet }).hit, null);
    const { hit, inputsHash: key } = checkCache({ tier: 'script', command, cwd: dir, logFile, argv: [], env: {}, log: quiet });
    assert.strictEqual(key, real.inputsHash);
    assert.deepStrictEqual(hit.cached, { at: real.at, commit: real.commit, durationMs: 5000 });
    assert.strictEqual(hit.passed, 4);
    assert.strictEqual(hit.failed, 0);
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(lines.length, 2);
    assert.deepStrictEqual(lines[1].cached, hit.cached);
    // Another command on the same tree is a miss.
    assert.strictEqual(checkCache({ tier: 'script', command: 'npm run other', cwd: dir, logFile, argv: [], env: {}, log: quiet }).hit, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Env for a runner spawned against fixtures: its own log file, no inherited run plumbing from an outer runner. */
function runnerEnv(logFile, extra) {
  const env = { ...process.env };
  for (const k of ['BW_TEST_LOG_DISABLE', 'BW_RUN_RESULT_FILE', 'BW_RUN_INPUTS_HASH', 'BW_NO_CACHE', 'BW_RUN_LOG_TIER', 'BW_RUN_LOG_COMMAND', 'BW_TEST_GREP']) delete env[k];
  return {
    ...env,
    BW_RUN_LOG_FILE: logFile,
    BW_QUARANTINE_FILE: path.join(path.dirname(logFile), 'no-quarantine.json'),
    BW_QUARANTINE_BEAD_STATUS: '{}',
    BW_TEST_SLOT_DIR: SLOT_DIR,
    ...extra,
  };
}

const readLines = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

// AC2 (and AC3, AC4 end to end): each runner skips on a matching prior pass and writes a cached row.
for (const tier of [
  { name: 'integration', script: 'run-integration.js', filesVar: 'BW_INTEGRATION_FILES', ext: 'mocha', extra: { BW_INTEGRATION_JOBS: '2' } },
  { name: 'script', script: 'run-script-tests.js', filesVar: 'BW_SCRIPT_TEST_FILES', ext: 'node', extra: {} },
]) {
  const passing = tier.ext === 'mocha' ? "suite('a', function () { test('passes', function () {}); });\n" : "require('node:test')('passes', () => {});\n";
  const failing = tier.ext === 'mocha' ? "suite('b', function () { test('fails', function () { throw new Error('no'); }); });\n" : "require('node:test')('fails', () => { throw new Error('no'); });\n";
  const run = (env, args = []) => spawnSync(process.execPath, [path.join(__dirname, tier.script), ...args], { env, encoding: 'utf8', timeout: 120000 });

  test(`${tier.name} runner: a second run on the same inputs is cached, citing the first; --no-cache and BW_NO_CACHE run for real`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-runner-'));
    try {
      const file = path.join(dir, 'a.test.js');
      fs.writeFileSync(file, passing);
      const logFile = path.join(dir, 'runs.jsonl');
      const env = runnerEnv(logFile, { [tier.filesVar]: file, ...tier.extra });
      const r1 = run(env);
      assert.strictEqual(r1.status, 0, r1.stdout + r1.stderr);
      const r2 = run(env);
      assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
      assert.match(r2.stdout, /pass cache/);
      let lines = readLines(logFile);
      assert.strictEqual(lines.length, 2, JSON.stringify(lines));
      assert.ok(!lines[0].cached);
      assert.strictEqual(lines[1].inputsHash, lines[0].inputsHash);
      assert.deepStrictEqual(lines[1].cached, { at: lines[0].at, commit: lines[0].commit, durationMs: lines[0].durationMs });
      assert.strictEqual(lines[1].tier, tier.name);
      // bw-ctas AC6: the same tree run twice -- the real run's and the cached run's own durationMs.
      t.diagnostic(`${tier.name} same tree twice: real run durationMs ${lines[0].durationMs}, cached run durationMs ${lines[1].durationMs}`);

      const r3 = run(env, ['--no-cache']);
      assert.strictEqual(r3.status, 0, r3.stdout + r3.stderr);
      const r4 = run({ ...env, BW_NO_CACHE: '1' });
      assert.strictEqual(r4.status, 0, r4.stdout + r4.stderr);
      lines = readLines(logFile);
      assert.strictEqual(lines.length, 4);
      assert.ok(!lines[2].cached && !lines[3].cached, 'a bypass runs the tests for real');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`${tier.name} runner: a failed run is never cached; the rerun runs and fails again`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pass-cache-runner-'));
    try {
      const file = path.join(dir, 'b.test.js');
      fs.writeFileSync(file, failing);
      const logFile = path.join(dir, 'runs.jsonl');
      const env = runnerEnv(logFile, { [tier.filesVar]: file, ...tier.extra });
      assert.notStrictEqual(run(env).status, 0);
      const r2 = run(env);
      assert.notStrictEqual(r2.status, 0, r2.stdout);
      const lines = readLines(logFile);
      assert.strictEqual(lines.length, 2);
      assert.ok(lines.every((l) => !l.cached && l.failed > 0));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
