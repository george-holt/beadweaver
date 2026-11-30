'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { readLines, summarise, render } = require('./handoff-cost-table.js');

const line = (at, source, durationMs, extra = {}) => JSON.stringify({ at, source, durationMs, command: 'npm test', treeId: `${at}${source}`, ...extra });

const LOG = [
  line('2026-11-23T10:00:00.000Z', 'verify', 60_000),
  line('2026-11-24T10:00:00.000Z', 'verify', 120_000),
  line('2026-11-24T11:00:00.000Z', 'shadow', 3_600_000),
  line('2026-11-25T11:00:00.000Z', 'interval', 1_800_000),
  line('2026-11-25T12:00:00.000Z', 'session', 999_000), // a session's own run is not background
  line('2026-11-29T00:00:00.000Z', 'verify', 5_000), // the window's end is exclusive
  line('2026-11-30T05:00:00.000Z', 'verify', 6_000),
  line('2026-12-01T05:00:00.000Z', 'shadow', 600_000),
  'not json',
].join('\n');

test('before: handoff checks and minutes, and background minutes, from the log (bw-qhkb.7 AC2)', () => {
  const s = summarise(readLines(LOG));
  assert.equal(s.before.handoffChecks, 2);
  assert.equal(s.before.handoffMs, 180_000);
  assert.equal(s.before.backgroundRuns, 2);
  assert.equal(s.before.backgroundMs, 5_400_000);
});

test('after: only lines from the cutoff on, scaled to a week from the observed days', () => {
  const s = summarise(readLines(LOG));
  assert.equal(s.after.handoffChecks, 1);
  assert.equal(s.after.backgroundMs, 600_000);
  assert.ok(Math.abs(s.after.days - (Date.parse('2026-12-01T05:00:00.001Z') - Date.parse('2026-11-30T04:23:54.000Z')) / 86_400_000) < 1e-6);
});

test('a window with no lines says so instead of showing zeros; a repeated line counts once', () => {
  const s = summarise(readLines(`${LOG}\n${LOG}`), { afterFrom: '2027-01-01T00:00:00.000Z' });
  assert.equal(s.before.handoffChecks, 2);
  assert.match(render(s), /no runs logged yet/);
});

test('the table has one row per measure with both windows', () => {
  const rows = render(summarise(readLines(LOG))).split('\n');
  assert.equal(rows.length, 6);
  assert.match(rows[0], /Before: 2026-11-22 to 2026-11-29 \| After:/);
});
