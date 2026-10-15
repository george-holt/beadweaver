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

function fixture(name, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-integration-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, contents);
  return { dir, file };
}

function runWith(files, jobs) {
  // BW_TEST_LOG_DISABLE: these fixture files are not a real run of this repo's integration suite, so
  // the RunLogReporter this script wires up must not append them to the shared test-run log.
  const env = { ...process.env, BW_INTEGRATION_FILES: files.join(','), BW_INTEGRATION_JOBS: String(jobs), BW_TEST_LOG_DISABLE: '1' };
  return spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
}

test('a suite that loads vscode fails with the named message instead of a bare module-not-found (bw-qhru.6 AC(b))', () => {
  const ok = fixture('ok.test.js', "suite('ok', function () { test('passes', function () {}); });\n");
  const bad = fixture('bad.test.js', "require('vscode');\nsuite('bad', function () { test('never runs', function () {}); });\n");
  try {
    const r = runWith([ok.file, bad.file], 2);
    assert.notStrictEqual(r.status, 0);
    assert.ok(
      r.stdout.includes(`integration tests run without VS Code: ${bad.file} loads vscode`),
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
