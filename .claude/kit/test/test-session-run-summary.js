#!/usr/bin/env node
'use strict';

/*
 * bw-mzwa AC3: the agent sees a short summary (counts, each failed test with its message, the path of the full
 * log), and the command's exit code is unchanged. Two layers: the summary text for each runner's output
 * (lib/run-summary.js), and the wrapper itself (scripts/session-run.js) run on a real command.
 *
 *   node kit/test/test-session-run-summary.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { summarise, readResults, MAX_FAILURES } = require('../hooks/lib/run-summary');

const LOG = 'C:/repo/.git/beadweaver/runs/x.log';
const sum = (output, exit = 1) => summarise({ output, exit, ms: 3200, command: 'npm test', logPath: LOG });

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.stack || e.message}`);
  }
}

record('node:test TAP: counts, each failed test with its message, the log path last', () => {
  const out = [
    'TAP version 13', 'ok 1 - adds', 'not ok 2 - subtracts', '  ---', '  duration_ms: 0.4', "  error: 'expected 1 to equal 2'", '  ...',
    'ok 3 - multiplies', '1..3', '# tests 3', '# pass 2', '# fail 1', '# skipped 0',
  ].join('\n');
  const s = sum(out).split('\n');
  assert.match(s[0], /^\[beadweaver\] npm test: exit 1 after 3\.2 s; 2 passed, 1 failed$/);
  assert.strictEqual(s[1], '  FAILED subtracts: expected 1 to equal 2');
  assert.strictEqual(s[s.length - 1], `[beadweaver] full log: ${LOG} (${out.split('\n').length} lines)`);
});

record('node:test spec reporter', () => {
  const out = [
    '✔ adds (0.3ms)', '✖ subtracts (0.5ms)', 'ℹ tests 2', 'ℹ pass 1', 'ℹ fail 1', 'ℹ skipped 0', '',
    '✖ failing tests:', '', 'test at a.test.js:3:1', '✖ subtracts (0.5ms)', '  AssertionError [ERR_ASSERTION]: 1 !== 2',
  ].join('\n');
  const r = readResults(out);
  assert.deepStrictEqual([r.passed, r.failed, r.failures.length], [1, 1, 1]);
  assert.strictEqual(r.failures[0].name, 'subtracts');
  assert.match(r.failures[0].message, /1 !== 2/);
});

record('mocha', () => {
  const out = ['  12 passing (3s)', '  1 failing', '', '  1) Math', '       subtracts:', '', '      AssertionError: expected 1 to equal 2', '      + expected'].join('\n');
  const r = readResults(out);
  assert.deepStrictEqual([r.passed, r.failed], [12, 1]);
  assert.strictEqual(r.failures[0].name, 'Math subtracts');
  assert.match(r.failures[0].message, /AssertionError: expected 1 to equal 2/);
});

record('jest', () => {
  const out = ['  ● Math › subtracts', '', '    expect(received).toBe(expected)', '', 'Tests:       1 failed, 11 passed, 12 total'].join('\n');
  const r = readResults(out);
  assert.deepStrictEqual([r.passed, r.failed], [11, 1]);
  assert.strictEqual(r.failures[0].name, 'Math › subtracts');
  assert.match(r.failures[0].message, /expect\(received\)/);
});

record('pytest', () => {
  const out = ['FAILED tests/test_m.py::test_sub - assert 1 == 2', '=========== 1 failed, 11 passed in 0.52s ==========='].join('\n');
  const r = readResults(out);
  assert.deepStrictEqual([r.passed, r.failed], [11, 1]);
  assert.deepStrictEqual(r.failures[0], { name: 'tests/test_m.py::test_sub', message: 'assert 1 == 2' });
});

record('tsc: each type error is a failure', () => {
  const r = readResults("src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/b.ts(1,1): error TS1005: ';' expected.");
  assert.strictEqual(r.failed, 2);
  assert.match(sum('src/a.ts(3,5): error TS2322: bad').split('\n')[0], /1 type errors/);
});

record('an unknown runner still shows the lines that look like failures, and says so when it finds none', () => {
  assert.match(sum('FAIL check one\nok two').split('\n')[1], /FAILED FAIL check one/);
  assert.match(sum('something went wrong\n').split('\n')[1], /no failed test could be read/);
});

record('a passing run is two lines, with no failure list', () => {
  const s = sum('# pass 5\n# fail 0', 0).split('\n');
  assert.strictEqual(s.length, 2);
  assert.match(s[0], /exit 0 after 3\.2 s; 5 passed, 0 failed/);
});

record('many failures are capped and the rest counted; a long message is clipped', () => {
  const out = [...Array.from({ length: 30 }, (_, i) => `not ok ${i + 1} - t${i}\n  ---\n  error: '${'x'.repeat(500)}'\n  ...`), '# pass 0', '# fail 30'].join('\n');
  const s = sum(out).split('\n');
  assert.strictEqual(s.filter((l) => l.startsWith('  FAILED')).length, MAX_FAILURES);
  assert.ok(s.some((l) => /and 10 more failed/.test(l)));
  assert.ok(s[1].length < 260, `one line, clipped: ${s[1].length}`);
  assert.ok(s.length < 30, 'short');
});

record('colour codes in the output do not hide the counts', () => {
  const r = readResults('\u001b[32mℹ pass 4\u001b[39m\n\u001b[31mℹ fail 0\u001b[39m');
  assert.deepStrictEqual([r.passed, r.failed], [4, 0]);
});

const WRAPPER = path.resolve(__dirname, '..', 'scripts', 'session-run.js');
function wrapped(command, shell = 'bash') {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-sum-'));
  const job = Buffer.from(JSON.stringify({ command, runsDir: runsDir.replace(/\\/g, '/'), bead: 'bw-test', why: 'runner' })).toString('base64');
  const r = spawnSync(process.execPath, [WRAPPER, shell, shell === 'bash' ? 'bash' : 'pwsh', job], { encoding: 'utf8' });
  return { r, runsDir, rec: fs.readdirSync(runsDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(runsDir, f), 'utf8')))[0] };
}
const tap = `node -e "console.log('ok 1 - a'); console.log('not ok 2 - b'); console.log('  ---'); console.log('  error: boom'); console.log('  ...'); console.log('# pass 1'); console.log('# fail 1'); process.exit(7)"`;

record('the wrapper exits with the command\'s own code, whatever it is', () => {
  for (const code of [0, 1, 3, 7]) {
    const { r, runsDir } = wrapped(`node -e "process.exit(${code})"`);
    assert.strictEqual(r.status, code, `exit ${code}`);
    fs.rmSync(runsDir, { recursive: true, force: true });
  }
});

record('the wrapper prints the summary instead of the output, and the log keeps all of it', () => {
  const { r, rec, runsDir } = wrapped(tap);
  assert.strictEqual(r.status, 7);
  assert.match(r.stdout, /exit 7 .*; 1 passed, 1 failed/);
  assert.match(r.stdout, /FAILED b: boom/);
  assert.ok(r.stdout.includes(rec.log), 'the log path');
  assert.ok(!r.stdout.split('\n').includes('ok 1 - a'), 'the output itself is not echoed (its command is, in the header)');
  assert.match(fs.readFileSync(rec.log, 'utf8'), /ok 1 - a[\s\S]*not ok 2 - b[\s\S]*\[exit 7,/);
  fs.rmSync(runsDir, { recursive: true, force: true });
});

record('stderr is part of the log, in order with stdout', () => {
  const { rec, runsDir } = wrapped(`node -e "console.log('one'); console.error('two'); setTimeout(()=>console.log('three'),50)"`);
  assert.match(fs.readFileSync(rec.log, 'utf8'), /one\ntwo\nthree/);
  fs.rmSync(runsDir, { recursive: true, force: true });
});

record('a command that cannot start is a recorded failure (127), not a crash', () => {
  const { r, rec, runsDir } = wrapped('definitely-not-a-command-bw');
  assert.notStrictEqual(r.status, 0);
  assert.strictEqual(rec.state, 'failed');
  fs.rmSync(runsDir, { recursive: true, force: true });
});

record('if the run cannot be recorded the command still runs and its exit code is kept', () => {
  const blocker = path.join(os.tmpdir(), `bw-session-blocker-${process.pid}`);
  fs.writeFileSync(blocker, 'a file where the runs folder should be');
  const job = Buffer.from(JSON.stringify({ command: 'node -e "process.exit(4)"', runsDir: `${blocker.replace(/\\/g, '/')}/runs`, why: 'runner' })).toString('base64');
  const r = spawnSync(process.execPath, [WRAPPER, 'bash', 'bash', job], { encoding: 'utf8' });
  assert.strictEqual(r.status, 4);
  assert.match(r.stdout, /full log: \(not kept\)/);
  fs.rmSync(blocker);
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
