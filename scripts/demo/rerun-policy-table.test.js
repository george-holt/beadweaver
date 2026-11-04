'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { readLines, summarise, render, fmt } = require('./rerun-policy-table.js');

const land = (scene, variant, bead, readyAt, mergedAt) => ({ tier: 'demo-landing', scene, variant, title: 'T', bead, readyAt, mergedAt });
const gate = (beads, durationMs) => ({ tier: 'unit', durationMs, passed: 1, failed: 0, skipped: 0, source: 'queue', beads });
const skip = (bead) => ({ tier: 'unit', durationMs: 0, rerunSkipped: 'skipped: same tree', tag: { source: 'queue', beads: [bead] } });

test('rerun time sums the distinct runs that covered a variant\'s beads; a batch run counts once', () => {
  const rows = summarise([
    land(2, 'before', 'a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:10Z'),
    land(2, 'before', 'b', '2026-01-01T00:00:00Z', '2026-01-01T00:00:20Z'),
    gate(['a'], 4000),
    gate(['b'], 4000),
    land(2, 'after', 'c', '2026-01-01T00:00:00Z', '2026-01-01T00:00:06Z'),
    land(2, 'after', 'd', '2026-01-01T00:00:00Z', '2026-01-01T00:00:06Z'),
    gate(['c', 'd'], 4000),
  ]);
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual(rows[0].before, { beads: 2, rerunMs: 8000, gateRuns: 2, skipped: 0, latencyMs: 20000 });
  assert.deepStrictEqual(rows[0].after, { beads: 2, rerunMs: 4000, gateRuns: 1, skipped: 0, latencyMs: 6000 });
});

test('a skipped rerun is counted as skipped, with no time', () => {
  const rows = summarise([land(1, 'after', 'x', '2026-01-01T00:00:00Z', '2026-01-01T00:00:01Z'), skip('x')]);
  assert.deepStrictEqual(rows[0].after, { beads: 1, rerunMs: 0, gateRuns: 0, skipped: 1, latencyMs: 1000 });
  assert.match(render(rows), /0 runs, 1 skipped/);
});

test('a scene with one variant shows n/a for the other; a bad line is skipped; lines of unknown beads are ignored', () => {
  const lines = readLines(`not json\n${JSON.stringify(land(3, 'after', 'y', '2026-01-01T00:00:00Z', '2026-01-01T00:00:05Z'))}\n${JSON.stringify(gate(['other'], 9))}\n`);
  const rows = summarise(lines);
  assert.strictEqual(rows[0].before, undefined);
  assert.match(render(rows), /\| n\/a \|/);
});

test('fmt switches to minutes at 60 s', () => {
  assert.strictEqual(fmt(4500), '4.5 s');
  assert.strictEqual(fmt(90_000), '1.5 min');
});
