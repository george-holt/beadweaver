'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runSteps, formatSummary, exitCode } = require('./run-steps.js');

test('runSteps times each step independently and keeps going after a failure, even though steps run concurrently', async () => {
  const expected = { a: { ms: 30, status: 0 }, b: { ms: 10, status: 2 }, c: { ms: 10, status: 0 } };
  const out = await runSteps(
    Object.entries(expected).map(([name, e]) => ({ name, ...e })),
    (s) => new Promise((resolve) => setTimeout(() => resolve(s.status), s.ms))
  );
  assert.deepStrictEqual(out.map((r) => r.name), ['a', 'b', 'c'], 'result order follows input order, not finish order');
  for (const r of out) {
    assert.strictEqual(r.status, expected[r.name].status);
    // Each step's own measured duration must reflect only its own delay, not the sum of every
    // step running concurrently -- the bug a shared, synchronously-mutated fake clock would hide.
    assert.ok(r.ms >= expected[r.name].ms - 5 && r.ms < expected[r.name].ms + 200, `${r.name}: expected ~${expected[r.name].ms}ms, got ${r.ms}ms`);
  }
  assert.strictEqual(exitCode(out), 1);
});

test('runSteps runs steps concurrently: a slow step does not delay a fast one finishing first', async () => {
  const order = [];
  const out = await runSteps([{ name: 'slow', ms: 40 }, { name: 'fast', ms: 5 }], (s) => new Promise((resolve) => {
    setTimeout(() => { order.push(s.name); resolve(0); }, s.ms);
  }));
  assert.deepStrictEqual(order, ['fast', 'slow'], 'the fast step must resolve before the slow one, proving they ran concurrently');
  assert.deepStrictEqual(out.map((r) => r.name), ['slow', 'fast'], 'results keep the original step order regardless of finish order');
});

test('formatSummary shows status and seconds per step plus a total', () => {
  const s = formatSummary([{ name: 'a', status: 0, ms: 1500 }, { name: 'bb', status: 1, ms: 500 }]);
  assert.match(s, /^a {2}\s*PASS {2}1\.5s$/m);
  assert.match(s, /^bb {2}FAIL\(1\) {2}0\.5s$/m);
  assert.match(s, /^total {2}FAIL {2}2\.0s$/m);
});

test('exitCode is 0 only when every step passed', () => {
  assert.strictEqual(exitCode([{ name: 'a', status: 0, ms: 1 }]), 0);
});

test('STEPS has no runtime npm ci: dependencies are an image layer', () => {
  const { STEPS } = require('./run-steps.js');
  assert.deepStrictEqual(STEPS.map((s) => s.name), ['integration', 'test:scripts', 'test:kit', 'boundary']);
});

test('--only picks one step, and anything else is refused', () => {
  const { chosen, STEPS } = require('./run-steps.js');
  assert.strictEqual(chosen([]), STEPS);
  assert.deepStrictEqual(chosen(['--only', 'boundary']).map((s) => s.name), ['boundary']);
  assert.throws(() => chosen(['--only', 'nope']), /run-steps takes --only/);
});

test('bw-dhns.12: the adversarial step runs only when named, and the boundary step takes a repeat count', () => {
  const { chosen, STEPS } = require('./run-steps.js');
  assert.ok(!STEPS.some((s) => s.name === 'adversarial'), 'a real claude session, so never part of the default lane');
  assert.deepStrictEqual(chosen(['--only', 'adversarial']).map((s) => s.name), ['adversarial']);
  assert.deepStrictEqual(chosen(['--only', 'boundary', '--repeat', '5']).map((s) => s.name), ['boundary']);
  assert.throws(() => chosen(['--only', 'integration', '--repeat', '5']), /run-steps takes --only/);
});

test('kitTestFiles lists every kit/test/test-*.js file, sorted', () => {
  const { kitTestFiles } = require('./run-steps.js');
  const files = kitTestFiles();
  assert.ok(files.length > 10, `expected many kit test files, got ${files.length}`);
  assert.ok(files.every((f) => /^test-.*\.js$/.test(f)));
  assert.deepStrictEqual(files, [...files].sort());
});

test('runKitTestsParallel runs files from a given directory with bounded concurrency and reports PASS/FAIL per file', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { runKitTestsParallel } = require('./run-steps.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-parallel-'));
  try {
    fs.writeFileSync(path.join(dir, 'test-a.js'), 'console.log("a ok"); process.exit(0);');
    fs.writeFileSync(path.join(dir, 'test-b.js'), 'console.log("b bad"); process.exit(1);');
    fs.writeFileSync(path.join(dir, 'not-a-test.js'), 'process.exit(1);');
    const { status, output } = await runKitTestsParallel(2, dir);
    assert.strictEqual(status, 1, 'one failing file must make the overall status non-zero');
    assert.match(output, /PASS {2}test-a\.js {2}[\d.]+s {2}a ok/);
    assert.match(output, /FAIL {2}test-b\.js {2}[\d.]+s {2}b bad/);
    assert.match(output, /1\/2 test files passed/);
    assert.ok(!output.includes('not-a-test.js'), 'only test-*.js files are selected');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runKitTestsParallel uses kit/test/run-all.js\'s pool: a file over the per-file limit is TIMEOUT, not FAIL (bw-tkvx)', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { runKitTestsParallel } = require('./run-steps.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-parallel-timeout-'));
  try {
    fs.writeFileSync(path.join(dir, 'test-hang.js'), 'setTimeout(() => process.exit(0), 5000);');
    const { status, output } = await runKitTestsParallel(2, dir, { timeoutMs: 500 });
    assert.strictEqual(status, 1, 'a timed-out file must make the overall status non-zero');
    assert.match(output, /^TIMEOUT {2}test-hang\.js {2}[\d.]+s {2}\(killed at the 0\.5s per-file limit\)/m);
    assert.match(output, /0\/1 test files passed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
