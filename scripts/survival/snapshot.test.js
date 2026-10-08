'use strict';
// Run: node --test scripts/survival/snapshot.test.js
const test = require('node:test');
const assert = require('node:assert');
const { diffSnapshots, filterProcesses, formatDiff, parseCim, appendSnapshot, lastTwo } = require('./snapshot.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const p = (pid, ppid, started, command = 'node sleeper.js bw-x') => ({ pid, ppid, started, command });
const snap = (processes, takenAt = '2026-10-07T10:00:00Z') => ({ takenAt, processes });

test('diff: a pid with the same start time survives', () => {
  const d = diffSnapshots(snap([p(10, 1, 'T1')]), snap([p(10, 1, 'T1')]));
  assert.deepStrictEqual(d.survived.map((x) => x.pid), [10]);
  assert.deepStrictEqual([d.died, d.added, d.reparented], [[], [], []]);
});

test('diff: a pid missing from the later snapshot died', () => {
  const d = diffSnapshots(snap([p(10, 1, 'T1'), p(11, 1, 'T1')]), snap([p(11, 1, 'T1')]));
  assert.deepStrictEqual(d.died.map((x) => x.pid), [10]);
  assert.deepStrictEqual(d.survived.map((x) => x.pid), [11]);
});

test('diff: a pid only in the later snapshot is new', () => {
  const d = diffSnapshots(snap([]), snap([p(12, 1, 'T2')]));
  assert.deepStrictEqual(d.added.map((x) => x.pid), [12]);
});

test('diff: a reused pid with a different start time is a death plus a new process, not a survivor', () => {
  const d = diffSnapshots(snap([p(10, 1, 'T1')]), snap([p(10, 1, 'T9')]));
  assert.deepStrictEqual([d.survived.length, d.died.length, d.added.length], [0, 1, 1]);
});

test('diff: a survivor whose parent pid changed is reported as re-parented, still survived', () => {
  const d = diffSnapshots(snap([p(10, 1, 'T1')]), snap([p(10, 77, 'T1')]));
  assert.strictEqual(d.survived.length, 1);
  assert.deepStrictEqual(d.reparented, [{ pid: 10, from: 1, to: 77 }]);
});

test('filterProcesses keeps rows whose command line contains any needle', () => {
  const rows = [p(1, 0, 'a', 'node scripts/survival/sleeper.js bw-x'), p(2, 0, 'a', 'claude --session-id abc'), p(3, 0, 'a', 'notepad')];
  assert.deepStrictEqual(filterProcesses(rows, ['sleeper.js', '--session-id']).map((x) => x.pid), [1, 2]);
});

test('filterProcesses drops the inspecting powershell itself', () => {
  const rows = [p(1, 0, 'a', 'powershell Get-CimInstance ... sleeper.js'), p(2, 0, 'a', 'node sleeper.js')];
  assert.deepStrictEqual(filterProcesses(rows, ['sleeper.js']).map((x) => x.pid), [2]);
});

test('parseCim accepts one object or an array, and CIM /Date()/ or ISO start times', () => {
  const one = parseCim(JSON.stringify({ ProcessId: 5, ParentProcessId: 4, CreationDate: '2026-10-07T10:00:00.0000000Z', CommandLine: 'x' }));
  assert.deepStrictEqual(one, [{ pid: 5, ppid: 4, started: '2026-10-07T10:00:00.000Z', command: 'x' }]);
  const many = parseCim(JSON.stringify([{ ProcessId: 5, ParentProcessId: 4, CreationDate: '/Date(1791367200000)/', CommandLine: null }]));
  assert.strictEqual(many[0].started, new Date(1791367200000).toISOString());
  assert.strictEqual(many[0].command, '');
  assert.deepStrictEqual(parseCim(''), []);
});

test('appendSnapshot appends to the file and lastTwo returns the last two', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surv-')), 'nested', 's.json');
  appendSnapshot(f, snap([p(1, 0, 'a')], 't1'));
  appendSnapshot(f, snap([p(2, 0, 'a')], 't2'));
  appendSnapshot(f, snap([p(3, 0, 'a')], 't3'));
  assert.deepStrictEqual(lastTwo(f).map((s) => s.takenAt), ['t2', 't3']);
  assert.strictEqual(lastTwo(path.join(os.tmpdir(), 'surv-none.json')), undefined);
});

test('formatDiff names each class with pids', () => {
  const out = formatDiff(diffSnapshots(snap([p(10, 1, 'T1'), p(11, 1, 'T1')], 'A'), snap([p(10, 9, 'T1'), p(12, 1, 'T2')], 'B')));
  assert.match(out, /survived: 10/);
  assert.match(out, /died: 11/);
  assert.match(out, /new: 12/);
  assert.match(out, /re-parented: 10 \(1 -> 9\)/);
});
