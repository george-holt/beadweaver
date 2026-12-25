'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { causeOf, readRecords, commandStallsReport } = require('./commandStalls.js');

const stall = (at, { dolt = { ms: 5 }, disk = { ms: 3 }, blockedMs = 0 } = {}) => ({
  v: 1,
  at,
  stallMs: 20000,
  commands: [
    { kind: 'bd', command: 'bd comments', ageMs: 38000 },
    { kind: 'git', command: 'git checkout', ageMs: 20000 },
  ],
  dolt,
  disk,
  mainLoop: { blockedMs },
});

const FIXTURE = [
  stall('2026-12-01T10:00:00.000Z', { dolt: { ms: 12000 } }),
  stall('2026-12-02T10:00:00.000Z', { disk: { ms: 4000 } }),
  stall('2026-12-03T10:00:00.000Z', { blockedMs: 18000, dolt: { ms: 9000 } }),
  stall('2026-12-04T10:00:00.000Z'),
];

test('lists each stall with its likeliest cause: Dolt, disk, main loop or unknown', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stallrep-'));
  const dir = path.join(home, 'metrics', 'command-stalls');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '2026-12-01.jsonl'), FIXTURE.map((r) => JSON.stringify(r)).join('\n') + '\n{"torn\n');
  const lines = commandStallsReport(readRecords(home)).split('\n');
  assert.strictEqual(lines.length, 5);
  assert.match(lines[0], /4 recorded/);
  assert.match(lines[1], /^ {2}2026-12-01T10:00:00\.000Z .*cause Dolt .*Dolt 12000 ms, disk 3 ms, main loop blocked 0 ms.*bd comments, git checkout/);
  assert.match(lines[2], /2026-12-02.*cause disk /);
  assert.match(lines[3], /2026-12-03.*cause main loop /);
  assert.match(lines[4], /2026-12-04.*cause unknown /);
});

test('a probe that got no answer counts against what it probed; a refusal or a skip does not', () => {
  assert.strictEqual(causeOf(stall('x', { dolt: { ms: 30000, error: 'timeout' } })), 'Dolt');
  assert.strictEqual(causeOf(stall('x', { dolt: { ms: 2, error: 'ECONNREFUSED' } })), 'Dolt');
  assert.strictEqual(causeOf(stall('x', { disk: { ms: 30000, error: 'timeout' } })), 'disk');
  assert.strictEqual(causeOf(stall('x', { disk: { ms: 1, error: 'EACCES' } })), 'unknown');
  assert.strictEqual(causeOf(stall('x', { dolt: { ms: 3, refused: 'error 1045' } })), 'unknown');
  assert.strictEqual(causeOf(stall('x', { dolt: { skipped: 'no Dolt server' } })), 'unknown');
});

test('a slow disk is named before the Dolt server that sits on it', () => {
  assert.strictEqual(causeOf(stall('x', { dolt: { ms: 5000 }, disk: { ms: 5000 } })), 'disk');
});

test('no stalls says so', () => {
  assert.strictEqual(commandStallsReport(readRecords(path.join(os.tmpdir(), 'bw-nothing-here'))), 'command stalls (last 14 days): none recorded');
});
