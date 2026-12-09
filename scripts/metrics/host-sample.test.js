'use strict';
// Run: node --test scripts/metrics/host-sample.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { psScript, parseSample, slotHolders, sample } = require('./host-sample.js');

const FAKE_PS = fs.readFileSync(path.join(__dirname, 'fixtures', 'host', 'ps-sample.txt'), 'utf8');
const NOW = new Date('2026-10-25T06:00:00.000Z');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-host-sample-'));
}

test('AC1: fake PowerShell output becomes one JSON line with memory, cpu, disk queue and grouped processes', async () => {
  const s = await sample({ runPowerShell: () => `WARNING: noise\r\n${FAKE_PS}`, slotDir: null, now: () => NOW });
  const line = JSON.stringify(s);
  assert.ok(!line.includes('\n'), 'one line');
  assert.deepStrictEqual(Object.keys(JSON.parse(line)).sort(), ['at', 'availableBytes', 'commitLimitBytes', 'committedBytes', 'cpuMaxCorePct', 'cpuTotalPct', 'diskQueueLength', 'gaps', 'processes', 'testSlots']);
  assert.strictEqual(s.at, '2026-10-25T06:00:00.000Z');
  assert.strictEqual(s.availableBytes, 15930691584);
  assert.strictEqual(s.committedBytes, 100588806144);
  assert.strictEqual(s.commitLimitBytes, 132914794496);
  assert.strictEqual(s.cpuMaxCorePct, 100, 'the busiest single core, not the total');
  assert.strictEqual(s.cpuTotalPct, 43);
  assert.strictEqual(s.diskQueueLength, 3);
  assert.deepStrictEqual(s.processes, {
    claude: { count: 26, workingSetBytes: 6940663808 },
    Code: { count: 41, workingSetBytes: 8869515264 },
    node: { count: 33, workingSetBytes: 1789992960 },
  });
});

test('AC1: never a command line -- the script reads only name, count and working set, and no output field carries more', () => {
  const script = psScript();
  // bw-ykfx: Win32_Process is read for parentage and counters (the by-kind load), but never its CommandLine.
  assert.doesNotMatch(script, /CommandLine|\.Path\b/);
  const withExtra = JSON.parse(FAKE_PS);
  withExtra.processes[0].commandLine = 'claude --secret-flag';
  const s = parseSample(JSON.stringify(withExtra), { now: NOW });
  assert.doesNotMatch(JSON.stringify(s), /secret-flag|commandLine/);
});

test('AC1: a process name with nothing running reads zero; a missing counter is a named gap, not a zero', () => {
  const s = parseSample(JSON.stringify({ cpu: { name: '_Total', pct: 5 }, processes: { name: 'node', count: 1, workingSetBytes: 10 } }), { now: NOW });
  assert.deepStrictEqual(s.processes.claude, { count: 0, workingSetBytes: 0 });
  assert.deepStrictEqual(s.processes.node, { count: 1, workingSetBytes: 10 });
  assert.strictEqual(s.availableBytes, null);
  assert.strictEqual(s.cpuMaxCorePct, null);
  assert.deepStrictEqual(s.gaps, ['cpu per core', 'available memory', 'committed memory', 'commit limit', 'disk queue length']);
  assert.strictEqual(parseSample('not json', { now: NOW }), null);
});

test('AC1: only slots that are really held are counted (worktree name not path); no slot directory is a gap', async () => {
  const dir = tmpDir();
  try {
    // Two lock files on disk; the slot module's query says only slot 0 is held (slot 1's holder was killed).
    fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify({ pid: 111, token: 't', at: '2026-10-25T05:59:00.000Z', cwd: 'C:\\repo\\.beads\\worktrees\\bw-jbnb.9' }));
    fs.writeFileSync(path.join(dir, 'slot-1.lock'), JSON.stringify({ pid: 222, token: 't', at: '2026-10-25T05:58:00.000Z', cwd: '/repo' }));
    fs.writeFileSync(path.join(dir, 'wait-1-333.json'), '{}');
    const asked = [];
    const heldSlots = async (d) => {
      asked.push(d);
      return [{ pid: 111, token: 't', at: '2026-10-25T05:59:00.000Z', cwd: 'C:\\repo\\.beads\\worktrees\\bw-jbnb.9' }];
    };
    const s = await sample({ runPowerShell: () => FAKE_PS, slotDir: dir, now: () => NOW, heldSlots });
    assert.deepStrictEqual(asked, [dir]);
    assert.deepStrictEqual(s.testSlots, [{ pid: 111, at: '2026-10-25T05:59:00.000Z', worktree: path.basename('C:\\repo\\.beads\\worktrees\\bw-jbnb.9') }]);
    assert.deepStrictEqual(s.gaps, []);
    assert.deepStrictEqual(await slotHolders(path.join(dir, 'never-created'), heldSlots), { holders: [], gap: null });
    assert.strictEqual(asked.length, 1, 'a directory that does not exist is not asked about');
    const none = await sample({ runPowerShell: () => FAKE_PS, slotDir: null, now: () => NOW });
    assert.strictEqual(none.testSlots, null);
    assert.match(none.gaps.join(), /test slots: no slot directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the looping script stops when its parent collector is gone', () => {
  const script = psScript({ loopSeconds: 15, parentPid: 4242 });
  assert.match(script, /while \(\(Get-Process -Id 4242\)\) \{ Sample; Start-Sleep -Seconds 15 \}/);
});
