'use strict';
// Run: node --test scripts/metrics/eventLoop.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { eventLoopReport, readSamples, readFreezes, freezeLines } = require('./eventLoop.js');

const NOW = new Date('2026-11-09T12:00:00.000Z');
const at = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60000).toISOString();
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-eventloop-m-'));

function writeFixture(home, lines) {
  const dir = path.join(home, 'metrics', 'event-loop');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '2026-11-09.jsonl'), lines.join('\n') + '\n');
}

test('AC2: a fixture becomes the one report line', () => {
  const home = tmpHome();
  try {
    writeFixture(home, [
      JSON.stringify({ v: 1, at: at(20), p50: 10.5, p99: 12, max: 30, count: 3000, commit: 'abc' }),
      JSON.stringify({ v: 1, at: at(10), p50: 11.5, p99: 80.25, max: 400, count: 2900, commit: 'abc' }),
      '{"torn',
      JSON.stringify({ v: 1, at: at(2000), p50: 1, p99: 999, max: 999, count: 1 }), // older than 24 h: left out
    ]);
    const line = eventLoopReport(readSamples(home), { now: NOW });
    assert.equal(line.split('\n').length, 1);
    assert.equal(line, `event-loop delay (last 24 h): 2 window(s), 5900 observations, median p50 11.0 ms, worst p99 80.3 ms (${at(10)}), max 400.0 ms`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function writeFreeze(home, name, rec) {
  const dir = path.join(home, 'metrics', 'freeze-profiles');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), typeof rec === 'string' ? rec : JSON.stringify(rec));
}

test('AC3: each recent freeze is a line with its length and the Beadweaver function responsible', () => {
  const home = tmpHome();
  try {
    const culprit = { functionName: 'mergeCommit', url: 'file:///c:/ext/dist/extension.js', line: 42, ms: 1470 };
    const topSelf = { functionName: 'spawnSync', url: 'node:child_process', line: 11, ms: 1470 };
    writeFreeze(home, 'a.json', { v: 1, at: at(60), freezeMs: 6200, culprit, topSelf, profile: { nodes: [] } });
    writeFreeze(home, 'b.json', { v: 1, at: at(30), freezeMs: 15000, topSelf });
    writeFreeze(home, 'c.json', { v: 1, at: at(60 * 24 * 10), freezeMs: 9000, culprit }); // older than 7 days: left out
    writeFreeze(home, 'd.json', '{"torn');
    const lines = freezeLines(readFreezes(home), { now: NOW });
    assert.deepEqual(lines, [
      `  freeze ${at(30)}: 15.0 s, no Beadweaver function in the profile, in spawnSync (node:child_process:11)`,
      `  freeze ${at(60)}: 6.2 s, mergeCommit (extension.js:42), in spawnSync (node:child_process:11)`,
    ]);
    assert.equal(readFreezes(home).some((r) => 'profile' in r), false, 'the report never carries the profile body');
    assert.deepEqual(freezeLines(readFreezes(path.join(home, 'absent')), { now: NOW }), []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AC2: an empty directory is no samples, and so is a missing one', () => {
  const home = tmpHome();
  try {
    fs.mkdirSync(path.join(home, 'metrics', 'event-loop'), { recursive: true });
    assert.deepEqual(readSamples(home), []);
    assert.equal(eventLoopReport(readSamples(home), { now: NOW }), 'event-loop delay (last 24 h): no samples');
    assert.equal(eventLoopReport(readSamples(path.join(home, 'absent')), { now: NOW }), 'event-loop delay (last 24 h): no samples');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
