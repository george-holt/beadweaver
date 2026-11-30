'use strict';
// Run: node --test scripts/runner-slots.test.js
// bw-unfy.10: every validation runner beyond the unit tests takes a machine-wide test slot (scripts/test-slot.js) before it
// launches anything. The slot directory and home here are private (BW_TEST_SLOT_DIR, BEADWEAVER_HOME): never the real ones.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { acquire } = require('./test-slot.js');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/** Runners that are node entry points: the file and enough arguments to get past usage checks. */
const NODE_RUNNERS = [
  { name: 'run-extest (every demo:capture*, the e2e shadow tier)', file: 'scripts/demo/run-extest.js', args: ['--label', 'slot-test', '--script', 'out/demo/none.js', '--settings', 'none.json'] },
  { name: 'run-window-scenarios (check:window:*)', file: 'scripts/demo/run-window-scenarios.js', args: ['2'] },
  { name: 'check-package-activation (an interval command)', file: 'scripts/check-package-activation/run.js', args: [] },
  { name: 'clean-install', file: 'scripts/clean-install/run.js', args: ['--scenarios', 'K1'] },
  { name: 'linux', file: 'scripts/linux/run.js', args: [] },
];

/** Runners the package.json scripts route through `node scripts/test-slot.js` (their entry is not ours to edit, or not node). */
const WRAPPED_SCRIPTS = ['test:kit', 'test:mutation', 'test:mutation:full', 'test:mutation:dispatch', 'test:mutation:integration'];

const waitFor = async (fn, ms, what) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/** Starts `runner` while this process holds the only slot; resolves with what it printed and the class on its wait file. */
async function runWhileSlotHeld(runner, extraEnv) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runner-slots-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runner-home-'));
  fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots: 1 }));
  const env = { ...process.env, BW_TEST_SLOT_DIR: dir, BEADWEAVER_HOME: home, BW_TEST_SLOT_PROJECT: 'runner-slots-test', BW_TEST_SLOT_POLL_MS: '50', BW_RUN_SOURCE: '', BW_RUN_SCOPE: '', BW_TEST_SLOT_CLASS: '', BW_TEST_SLOT_HELD: '', ...extraEnv };
  const holder = await acquire({ env, log: () => {} });
  const child = spawn(process.execPath, [path.join(ROOT, runner.file), ...runner.args], { cwd: ROOT, env });
  let text = '';
  child.stdout.on('data', (d) => { text += d; });
  child.stderr.on('data', (d) => { text += d; });
  try {
    await waitFor(() => /waiting for a test slot/.test(text), 20000, `${runner.file} to wait for a slot; it printed:\n${text}`);
    const waitFile = fs.readdirSync(dir).find((n) => n.startsWith('wait-'));
    assert.ok(waitFile, 'a queued runner leaves a wait file');
    const cls = JSON.parse(fs.readFileSync(path.join(dir, waitFile), 'utf8')).class;
    return { text, cls };
  } finally {
    child.kill();
    holder.release();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// AC1: each runner waits for a slot before launching anything.
for (const runner of NODE_RUNNERS) {
  test(`${runner.name} waits for a test slot before launching`, async () => {
    const { text } = await runWhileSlotHeld(runner, {});
    assert.match(text, /waiting for a test slot \(position 1\)/);
  });
}

for (const name of WRAPPED_SCRIPTS) {
  test(`npm run ${name} runs under node scripts/test-slot.js`, () => {
    assert.ok(pkg.scripts[name], `package.json has ${name}`);
    assert.match(pkg.scripts[name], /node scripts\/test-slot\.js (stryker|node kit\/test\/run-all\.js)/);
  });
}

// AC2: started by a shadow or interval run, the runner queues in the background class; started directly, as sessions.
for (const runner of NODE_RUNNERS) {
  test(`${runner.name}: a direct run requests sessions, a shadow or interval run the background class`, async () => {
    assert.strictEqual((await runWhileSlotHeld(runner, {})).cls, 'session');
    const shadow = await runWhileSlotHeld(runner, { BW_RUN_SOURCE: 'queue', BW_RUN_SCOPE: 'shadow' });
    const interval = await runWhileSlotHeld(runner, { BW_RUN_SOURCE: 'interval' });
    const { classGroup } = require('./test-slot.js');
    assert.strictEqual(classGroup(shadow.cls), 'background');
    assert.strictEqual(classGroup(interval.cls), 'background');
  });
}

// AC3: the unit tier is capped like every other tier (decision: docs/testing.md "Test slots").
test('the unit tier takes a slot: the host half (npm run test:integration-host) runs through out/test/runTest.js, which acquires one for every tier', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'test', 'runTest.ts'), 'utf8');
  const acquireAt = src.indexOf('testSlot.acquire(');
  assert.ok(acquireAt > 0);
  assert.ok(!/tier\s*(===|!==|==)\s*'unit'[^\n]*\n?[^\n]*acquire/.test(src), 'no unit-tier exemption before the acquire');
  // bw-qhkb.2: `npm test` (scripts/run-unit.js) is plain node only and launches no VS Code, so it takes no slot.
  // The extension-host half of the unit tier is `npm run test:integration-host`, which runs out/test/runTest.js
  // with --tier=unit; that is what takes the slot.
  assert.match(pkg.scripts.test, /scripts\/run-unit\.js/);
  assert.match(pkg.scripts['test:integration-host'], /out\/test\/runTest\.js\s+--tier=unit/, 'the host half launches runTest.js for the unit tier');
});

// AC4: the docs list which commands take a slot.
test('docs/testing.md lists every command that takes a slot', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'testing.md'), 'utf8');
  const section = doc.slice(doc.indexOf('## Test slots'), doc.indexOf('## Quiet launch'));
  for (const needle of ['npm test', 'test:integration', 'test:kit', 'test:mutation', 'test:linux', 'check:window', 'check:package-activation', 'check:clean-install', 'demo:capture', 'unit tier']) {
    assert.ok(section.includes(needle), `the Test slots section names ${needle}`);
  }
});
