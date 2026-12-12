'use strict';
// Run: node --test scripts/run-integration.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { discoverFiles, jobsFor } = require('./run-integration.js');

const SCRIPT = path.resolve(__dirname, 'run-integration.js');
const SLOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-slots-'));
const HOME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-home-'));
test.after(() => {
  fs.rmSync(SLOT_DIR, { recursive: true, force: true });
  fs.rmSync(HOME_DIR, { recursive: true, force: true });
});

function fixture(name, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, contents);
  return { dir, file };
}

function runWith(files, jobs, extraEnv = {}) {
  // BW_TEST_LOG_DISABLE: these fixture files are not a real run of this repo's integration suite, so
  // the RunLogReporter this script wires up must not append them to the shared test-run log.
  // An empty quarantine list and no bead lookup unless a test gives its own: never the live store.
  const env = {
    ...process.env,
    BW_INTEGRATION_FILES: files.join(','),
    BW_INTEGRATION_JOBS: String(jobs),
    BW_TEST_LOG_DISABLE: '1',
    BW_QUARANTINE_FILE: path.join(os.tmpdir(), 'bw-run-integration-no-quarantine.json'),
    BW_QUARANTINE_BEAD_STATUS: '{}',
    // bw-jbnb.7: a private slot directory, so these fixture runs never queue behind real test runs on the machine.
    BW_TEST_SLOT_DIR: SLOT_DIR,
    // A home of its own: the run checks the home for files it did not create, so sharing the outer sealed home let a
    // bd another test file ran at the same time (writing ~/.beads/machine-id) fail the run (bw-wntg).
    HOME: HOME_DIR,
    USERPROFILE: HOME_DIR,
    ...extraEnv,
  };
  return spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
}

function quarantineFixture(bead) {
  return fixture('quarantine.json', JSON.stringify([{ test: 'known flake', tier: 'integration', bead }]));
}

// bw-hgax AC1: a run whose only failures are quarantined exits 0 and names them with their bead.
test('a run whose only failure is quarantined exits 0 and prints it with its bead id', () => {
  const t = fixture('q.test.js', "suite('q', function () { test('passes', function () {}); test('known flake', function () { throw new Error('boom'); }); });\n");
  const list = quarantineFixture('bw-qqqq');
  try {
    const r = runWith([t.file], 2, { BW_QUARANTINE_FILE: list.file, BW_QUARANTINE_BEAD_STATUS: JSON.stringify({ 'bw-qqqq': 'open' }) });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /quarantined: 1/);
    assert.match(r.stdout, /known flake.*\[bw-qqqq\]/);
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
    fs.rmSync(list.dir, { recursive: true, force: true });
  }
});

test('a non-quarantined failure beside a quarantined one still fails the run', () => {
  const t = fixture('q.test.js', "suite('q', function () { test('known flake', function () { throw new Error('boom'); }); test('real', function () { throw new Error('bad'); }); });\n");
  const list = quarantineFixture('bw-qqqq');
  try {
    const r = runWith([t.file], 2, { BW_QUARANTINE_FILE: list.file, BW_QUARANTINE_BEAD_STATUS: JSON.stringify({ 'bw-qqqq': 'open' }) });
    assert.notStrictEqual(r.status, 0, r.stdout + r.stderr);
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
    fs.rmSync(list.dir, { recursive: true, force: true });
  }
});

// bw-hgax AC2: an entry whose bead is closed fails the run, naming the entry.
test('an integration entry whose bead is closed fails an otherwise green run, naming the entry', () => {
  const t = fixture('ok.test.js', "suite('ok', function () { test('passes', function () {}); });\n");
  const list = quarantineFixture('bw-qqqq');
  try {
    const r = runWith([t.file], 2, { BW_QUARANTINE_FILE: list.file, BW_QUARANTINE_BEAD_STATUS: JSON.stringify({ 'bw-qqqq': 'closed' }) });
    assert.notStrictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /quarantine entry "known flake" \(integration\) names bw-qqqq, which is closed/);
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
    fs.rmSync(list.dir, { recursive: true, force: true });
  }
});

// bw-xscq AC1: the integration tier's reporter, under real mocha --parallel, keeps each failure's message and
// stack -- including mocha's own "Uncaught error outside test suite" -- in the run line.
test('the integration reporter records each failure\'s message and stack, including an uncaught error outside any test', () => {
  const t = fixture('f.test.js', "suite('f', function () { test('asserts', function () { throw new Error('integration boom'); }); });\n");
  // Fires once the file has loaded, before its first test: the worker dies on it, and mocha's main process reports
  // it as "Uncaught error outside test suite" (an error during a test would be credited to that test instead).
  const stray = fixture('stray.test.js', "setImmediate(function strayTimer() { throw new Error('stray after the suite'); });\nsuite('s', function () { test('never runs', function () {}); });\n");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-out-'));
  try {
    const resultFile = path.join(out, 'line.json');
    const env = { ...process.env, BW_TEST_LOG_DISABLE: '1', BW_RUN_RESULT_FILE: resultFile, BW_QUARANTINE_FILE: path.join(out, 'none.json') };
    const r = spawnSync(process.execPath, [require.resolve('mocha/bin/mocha.js'), '--ui', 'tdd', '--parallel', '--jobs', '2', '--reporter', path.join(__dirname, 'mocha-run-log-reporter.js'), t.file, stray.file], { env, encoding: 'utf8' });
    assert.ok(fs.existsSync(resultFile), `the reporter wrote no run line\n${r.stdout}\n${r.stderr}`);
    const line = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    const byMessage = Object.fromEntries(line.failures.map((f) => [f.message, f]));
    assert.ok(byMessage['integration boom'], r.stdout + JSON.stringify(line.failures));
    assert.match(byMessage['integration boom'].stack, /f\.test\.js/);
    const outside = line.failures.find((f) => /stray after the suite/.test(f.message));
    assert.ok(outside, r.stdout + JSON.stringify(line.failures));
    assert.match(outside.test, /Uncaught error outside test suite/, JSON.stringify(line.failures));
    assert.match(outside.stack, /strayTimer/);
    assert.deepStrictEqual(line.failures.map((f) => f.test), line.failingTests);
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
    fs.rmSync(stray.dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('a suite that loads vscode fails with the named message instead of a bare module-not-found (bw-qhru.6 AC(b))', () => {
  const ok = fixture('ok.test.js', "suite('ok', function () { test('passes', function () {}); });\n");
  const bad = fixture('bad.test.js', "require('vscode');\nsuite('bad', function () { test('never runs', function () {}); });\n");
  try {
    const r = runWith([ok.file, bad.file], 2);
    assert.notStrictEqual(r.status, 0);
    // Node reports the file by its real path, which on macOS is /private/var/... for a temp file named /var/... (bw-fuyk).
    const named = [bad.file, fs.realpathSync(bad.file)];
    assert.ok(
      named.some((f) => r.stdout.includes(`integration tests run without VS Code: ${f} loads vscode`)),
      r.stdout,
    );
  } finally {
    fs.rmSync(ok.dir, { recursive: true, force: true });
    fs.rmSync(bad.dir, { recursive: true, force: true });
  }
});

test('ordinary fixture suites pass under mocha --parallel with no VS Code, and the job count shows in the output', () => {
  const a = fixture('a.test.js', "suite('a', function () { test('passes', function () {}); });\n");
  const b = fixture('b.test.js', "suite('b', function () { test('passes', function () {}); });\n");
  try {
    const r = runWith([a.file, b.file], 2);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(/--parallel --jobs 2/.test(r.stdout), r.stdout);
    assert.ok(/no VS Code/.test(r.stdout), r.stdout);
    assert.ok(!/Downloading|extensionDevelopmentPath|vscode-win32/i.test(r.stdout), r.stdout);
    assert.ok(/2 passing/.test(r.stdout), r.stdout);
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
    fs.rmSync(b.dir, { recursive: true, force: true });
  }
});

test('discoverFiles reads BW_INTEGRATION_FILES as a comma-separated override', () => {
  const prev = process.env.BW_INTEGRATION_FILES;
  try {
    process.env.BW_INTEGRATION_FILES = '/a/one.test.js,/a/two.test.js';
    assert.deepStrictEqual(discoverFiles(), ['/a/one.test.js', '/a/two.test.js']);
  } finally {
    if (prev === undefined) delete process.env.BW_INTEGRATION_FILES;
    else process.env.BW_INTEGRATION_FILES = prev;
  }
});

test('jobsFor is always at least 2, caps at 4, and honors BW_INTEGRATION_JOBS', () => {
  const prev = process.env.BW_INTEGRATION_JOBS;
  try {
    delete process.env.BW_INTEGRATION_JOBS;
    assert.strictEqual(jobsFor(1), 2);
    assert.ok(jobsFor(100) <= 4);
    process.env.BW_INTEGRATION_JOBS = '7';
    assert.strictEqual(jobsFor(100), 7);
  } finally {
    if (prev === undefined) delete process.env.BW_INTEGRATION_JOBS;
    else process.env.BW_INTEGRATION_JOBS = prev;
  }
});

test('no files found is reported and fails rather than silently passing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-'));
  try {
    const r = runWith([], 2);
    assert.notStrictEqual(r.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
