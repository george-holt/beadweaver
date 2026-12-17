'use strict';

// bw-hfwc: an extest run's failure is classified as setup or test from the results reporter's summary.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// mocha 12 is an ES module: require() returns its namespace, with the Mocha class under `default`.
const mochaModule = require('mocha');
const Mocha = mochaModule.default ?? mochaModule;
const { classifyExtest, templateCodeVersion, pinCodeVersion } = require('./run-extest.js');

const LAUNCH = { title: '"before all" hook in "{root}"', hook: true, root: true, error: 'WebDriverError: unable to connect to renderer' };

test('classifyExtest: exit 0 is a pass with the reporter\'s counts', () => {
  assert.deepStrictEqual(classifyExtest('demo:x', { status: 0, results: { passed: 17, failed: 0, skipped: 1, failures: [] } }), { passed: 17, failed: 0, skipped: 1, failingTests: [] });
});

test('classifyExtest: a failing test is named by its full title, not "extest setup-and-run exited 1"', () => {
  const results = { passed: 16, failed: 2, skipped: 0, failures: [
    { title: 'Bead graph working card activity (bw-jzjz.2)', hook: false, root: false, error: 'AssertionError: the age stamp turns bold amber' },
    { title: 'Bead graph working card freshness (bw-jzjz.3)', hook: false, root: false, error: 'NoSuchElementError' },
  ] };
  const out = classifyExtest('demo:working-card', { status: 1, results });
  assert.deepStrictEqual(out, { passed: 16, failed: 2, skipped: 0, failingTests: ['demo:working-card: Bead graph working card activity (bw-jzjz.2)', 'demo:working-card: Bead graph working card freshness (bw-jzjz.3)'] });
  assert.ok(!out.setupFailed);
});

test('classifyExtest: no results file means extest stopped before mocha finished -- a setup failure', () => {
  const out = classifyExtest('demo:x', { status: 1, results: undefined });
  assert.strictEqual(out.setupFailed, true);
  assert.strictEqual(out.failed, 1);
  assert.match(out.failingTests[0], /^demo:x: setup: extest exited 1 before any test ran/);
});

test('classifyExtest: only the root "before all" hook failing (VS Code launch) is a setup failure', () => {
  const out = classifyExtest('demo:x', { status: 1, results: { passed: 0, failed: 1, skipped: 0, failures: [LAUNCH] } });
  assert.strictEqual(out.setupFailed, true);
  assert.deepStrictEqual(out.failingTests, ['demo:x: setup: VS Code did not start: WebDriverError: unable to connect to renderer']);
});

test('classifyExtest: a suite\'s own hook failing is a test failure, not setup', () => {
  const hook = { title: 'Capture "before all" hook in "Capture"', hook: true, root: false, error: 'timed out' };
  const out = classifyExtest('demo:x', { status: 1, results: { passed: 0, failed: 1, skipped: 0, failures: [hook] } });
  assert.ok(!out.setupFailed);
  assert.deepStrictEqual(out.failingTests, [`demo:x: ${hook.title}`]);
});

test('classifyExtest: a throw before extest ran (template download, staging) is a setup failure', () => {
  const out = classifyExtest('demo:x', { error: new Error('extest get-vscode exited 1') });
  assert.deepStrictEqual(out, { passed: 0, failed: 1, skipped: 0, failingTests: ['demo:x: setup: extest get-vscode exited 1'], setupFailed: true });
});

test('classifyExtest: a non-zero exit with no failure reported still fails the run', () => {
  const out = classifyExtest('demo:x', { status: 1, results: { passed: 3, failed: 0, skipped: 0, failures: [] } });
  assert.deepStrictEqual(out.failingTests, ['demo:x: extest exited 1 with no failing test reported']);
  assert.ok(!out.setupFailed);
});

// bw-mbhu: a template built at 1.142 with setup-and-run asking for "latest" 1.143 re-downloaded over the copied tree
// and extest's cached cli.js path then pointed at the replaced folder, failing every run at extension install.
test('templateCodeVersion: the VS Code version the template holds, read from its archive name', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-extest-template-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.strictEqual(templateCodeVersion(dir), undefined);
  fs.writeFileSync(path.join(dir, '1.142.0-stable.zip'), '');
  fs.mkdirSync(path.join(dir, 'VSCode-win32-x64-archive'));
  assert.strictEqual(templateCodeVersion(dir), '1.142.0');
  assert.strictEqual(templateCodeVersion(path.join(dir, 'missing')), undefined);
});

test('pinCodeVersion: setup-and-run is pinned to the template version unless the caller chose one', () => {
  assert.deepStrictEqual(pinCodeVersion(['setup-and-run', 'out/x.js', '--storage', 's'], '1.142.0'), ['setup-and-run', 'out/x.js', '--storage', 's', '--code_version', '1.142.0']);
  assert.deepStrictEqual(pinCodeVersion(['setup-and-run', 'out/x.js', '--code_version', 'max'], '1.142.0'), ['setup-and-run', 'out/x.js', '--code_version', 'max']);
  assert.deepStrictEqual(pinCodeVersion(['setup-and-run', 'out/x.js'], undefined), ['setup-and-run', 'out/x.js']);
  assert.deepStrictEqual(pinCodeVersion(['get-vscode', '--storage', 's'], '1.142.0'), ['get-vscode', '--storage', 's']);
});

/** Runs a real mocha with the reporter (as .mocharc.js configures it) and returns the summary it wrote. */
function runMocha(t, { rootBefore, body }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-extest-reporter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const spec = path.join(dir, 'spec.js');
  fs.writeFileSync(spec, body);
  const resultsFile = path.join(dir, 'results.json');
  const prev = process.env.BW_EXTEST_RESULTS;
  process.env.BW_EXTEST_RESULTS = resultsFile;
  const mocha = new Mocha({ ui: 'tdd', reporter: path.join(__dirname, 'extest-results-reporter.js') });
  mocha.addFile(spec);
  if (rootBefore) mocha.suite.beforeAll(rootBefore); // as extest's suite/runner.js launches VS Code
  return new Promise((resolve) => mocha.run(() => resolve())).then(() => {
    if (prev === undefined) delete process.env.BW_EXTEST_RESULTS;
    else process.env.BW_EXTEST_RESULTS = prev;
    mocha.dispose();
    return JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
  });
}

test('extest-results-reporter writes counts and each failing test\'s full title and first error line', async (t) => {
  const results = await runMocha(t, { body: `
    suite('Graph', () => {
      test('passes', () => {});
      test('fails', () => { throw new Error('age stamp not amber yet\\nsecond line'); });
      test('pending, no body'); // mocha's pending test: counted as skipped
    });` });
  assert.deepStrictEqual(results, { passed: 1, failed: 1, skipped: 1, failures: [{ title: 'Graph fails', hook: false, root: false, error: 'age stamp not amber yet' }] });
});

test('extest-results-reporter marks a root "before all" failure as a root hook, which classifies as setup', async (t) => {
  const results = await runMocha(t, {
    rootBefore() { throw new Error('unable to connect to renderer'); },
    body: "suite('Graph', () => { test('never runs', () => {}); });",
  });
  assert.strictEqual(results.passed, 0);
  assert.strictEqual(results.failures.length, 1);
  assert.strictEqual(results.failures[0].hook, true);
  assert.strictEqual(results.failures[0].root, true);
  const out = classifyExtest('demo:x', { status: 1, results });
  assert.strictEqual(out.setupFailed, true, JSON.stringify(results));
});
