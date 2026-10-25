'use strict';
// Run: node --test scripts/metrics/host-collector.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { INTERVAL_SECONDS, TASK_NAME, hostDir, prune, record, takeLock, collect, schtasksArgs, manageTask, launcherVbs } = require('./host-collector.js');

const FAKE_PS = fs.readFileSync(path.join(__dirname, 'fixtures', 'host', 'ps-sample.txt'), 'utf8').trim();

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-host-collector-'));
}

/** A stand-in PowerShell child: prints `lines` (each its own chunk) and records the script it was given. */
function fakeSpawn(lines, scripts) {
  return (script) => {
    scripts.push(script);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => child.stdout.end();
    setImmediate(() => {
      for (const l of lines) child.stdout.write(l + '\r\n');
    });
    return child;
  };
}

test('AC2: the collector samples every 15 s into <home>/metrics/host/YYYY-MM-DD.jsonl', async () => {
  const home = tmpDir();
  try {
    assert.strictEqual(INTERVAL_SECONDS, 15);
    const dir = hostDir(home);
    assert.strictEqual(dir, path.join(home, 'metrics', 'host'));
    const scripts = [];
    const times = [new Date('2026-10-24T23:59:50.000Z'), new Date('2026-10-25T00:00:05.000Z')];
    const written = await collect({ dir, durationSeconds: 0.2, spawnPs: fakeSpawn([FAKE_PS, 'not a sample', FAKE_PS], scripts), now: () => times.shift() });
    assert.strictEqual(written, 2);
    assert.strictEqual(scripts.length, 1);
    assert.match(scripts[0], /Start-Sleep -Seconds 15 \}/, 'one PowerShell loop at the 15 s interval');
    const day1 = fs.readFileSync(path.join(dir, '2026-10-24.jsonl'), 'utf8').trim().split('\n');
    const day2 = fs.readFileSync(path.join(dir, '2026-10-25.jsonl'), 'utf8').trim().split('\n');
    assert.strictEqual(day1.length, 1);
    assert.strictEqual(day2.length, 1);
    assert.strictEqual(JSON.parse(day2[0]).at, '2026-10-25T00:00:05.000Z');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AC2: day files older than 14 days are deleted; today, the 14 days before it and other files are kept', () => {
  const dir = tmpDir();
  try {
    for (const n of ['2026-10-10.jsonl', '2026-10-11.jsonl', '2026-10-24.jsonl', 'collector.pid', 'notes.txt']) fs.writeFileSync(path.join(dir, n), '');
    assert.deepStrictEqual(prune(dir, new Date('2026-10-25T06:00:00Z')), ['2026-10-10.jsonl']);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-10-11.jsonl', '2026-10-24.jsonl', 'collector.pid', 'notes.txt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC2: recording the first sample of a new day prunes', () => {
  const dir = tmpDir();
  try {
    fs.writeFileSync(path.join(dir, '2026-09-01.jsonl'), '');
    const state = {};
    record(dir, { at: '2026-10-25T00:00:00.000Z' }, state);
    assert.ok(!fs.existsSync(path.join(dir, '2026-09-01.jsonl')));
    assert.strictEqual(state.day, '2026-10-25');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('one collector per host directory: a live holder keeps the lock, a dead one is taken over', () => {
  const dir = tmpDir();
  try {
    assert.deepStrictEqual(takeLock(dir, { pid: 10, isAlive: () => true }), { taken: true, heldBy: null });
    assert.deepStrictEqual(takeLock(dir, { pid: 11, isAlive: () => true }), { taken: false, heldBy: 10 });
    assert.deepStrictEqual(takeLock(dir, { pid: 12, isAlive: () => false }), { taken: true, heldBy: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC2: install adds a per-user Scheduled Task with no admin rights; --dry-run prints the schtasks command and changes nothing', () => {
  const home = tmpDir();
  try {
    const args = schtasksArgs('install', { home });
    assert.deepStrictEqual(args.slice(0, 7), ['/Create', '/TN', TASK_NAME, '/SC', 'MINUTE', '/MO', '5']);
    assert.ok(!args.includes('/RU') && !args.includes('/RL'), 'no other account, no elevated run level: needs no admin');
    assert.ok(!args.includes('ONLOGON'), 'an ONLOGON trigger would need admin');
    const out = [];
    const calls = [];
    const code = manageTask('install', { dryRun: true, home, repoRoot: '/main', slotDir: '/main/.git/bw-test-slots', nodePath: '/bin/node', run: (a) => calls.push(a), out: (l) => out.push(l) });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(calls, [], 'dry run runs nothing');
    assert.ok(!fs.existsSync(hostDir(home)), 'dry run writes nothing');
    const printed = out.join('\n');
    assert.match(printed, /^schtasks \/Create \/TN "Beadweaver host metrics" \/SC MINUTE \/MO 5 \/TR "wscript\.exe \\".*run-collector\.vbs\\"" \/F$/m);
    assert.match(printed, /host-collector\.js/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AC2: install writes the hidden launcher and runs schtasks /Create; uninstall runs /Delete', () => {
  const home = tmpDir();
  const repo = tmpDir();
  try {
    fs.mkdirSync(path.join(repo, 'scripts', 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'scripts', 'metrics', 'host-collector.js'), '');
    const calls = [];
    const run = (a) => (calls.push(a), { status: 0, stdout: 'SUCCESS' });
    assert.strictEqual(manageTask('install', { home, repoRoot: repo, slotDir: null, nodePath: 'C:\\node.exe', run, out: () => {} }), 0);
    assert.strictEqual(calls[0][0], '/Create');
    const vbs = fs.readFileSync(path.join(hostDir(home), 'run-collector.vbs'), 'utf8');
    assert.match(vbs, /\.Run "".*node\.exe"" "".*host-collector\.js"" --home "".*"", 0, False/);
    assert.strictEqual(manageTask('uninstall', { home, run, out: () => {} }), 0);
    assert.deepStrictEqual(calls[1], ['/Delete', '/TN', TASK_NAME, '/F']);
    const printed = [];
    assert.strictEqual(manageTask('uninstall', { dryRun: true, home, run: () => assert.fail('dry run'), out: (l) => printed.push(l) }), 0);
    assert.deepStrictEqual(printed, ['schtasks /Delete /TN "Beadweaver host metrics" /F']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('install refuses when the main checkout has no collector, rather than point the task into a worktree', () => {
  const home = tmpDir();
  try {
    const errs = [];
    assert.strictEqual(manageTask('install', { home, repoRoot: path.join(home, 'nope'), run: () => assert.fail('must not run'), out: () => {}, err: (l) => errs.push(l) }), 1);
    assert.match(errs.join(), /not found/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the launcher passes --slots when a slot directory is known', () => {
  assert.match(launcherVbs({ nodePath: 'n', collectorPath: 'c', home: 'h', slotDir: 's' }), /--home ""h"" --slots ""s""/);
});
