'use strict';
// Run: node --test scripts/metrics/slots.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseLog, report, render } = require('./slots.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'slots', 'waits.jsonl');
const records = () => parseLog(fs.readFileSync(FIXTURE, 'utf8'));

// bw-unfy.5 AC2
test('the waits-behind-background count comes from a fixture log', () => {
  const r = report(records());
  assert.strictEqual(r.runs, 6);
  assert.strictEqual(r.merges.runs, 4);
  assert.strictEqual(r.merges.waited, 3);
  // c waited behind shadow+interval, d behind a session and a shadow; f only behind a session.
  assert.strictEqual(r.merges.waitedBehindBackground, 2);
  assert.strictEqual(r.merges.waitedBehindOnlyBackground, 1);
  assert.strictEqual(r.merges.waitMsBehindBackground, 90_000);
  assert.strictEqual(r.merges.maxWaitMsBehindBackground, 60_000);
});

test('waits are summarised per class and depth at grant', () => {
  const r = report(records());
  assert.deepStrictEqual(Object.keys(r.classes).sort(), ['interval', 'queue', 'shadow']);
  assert.strictEqual(r.classes.queue.runs, 4);
  assert.strictEqual(r.classes.queue.totalMs, 110_000);
  assert.strictEqual(r.classes.queue.maxMs, 60_000);
  assert.strictEqual(r.depthAtGrant.max, 1);
});

test('utilisation is held time over slots times the window', () => {
  const r = report(records());
  // window 10:00 - 10:40 = 2,400,000 ms; 2 slots; held 600k+1200k+1800k+1200k+600k+600k = 6,000,000.
  assert.strictEqual(r.windowMs, 2_400_000);
  assert.strictEqual(r.slots, 2);
  assert.strictEqual(r.busyMs, 6_000_000);
  assert.ok(Math.abs(r.utilisation - 6_000_000 / 4_800_000) < 1e-9);
});

test('an empty log reports zeros and renders', () => {
  const r = report([]);
  assert.strictEqual(r.runs, 0);
  assert.strictEqual(r.merges.waitedBehindBackground, 0);
  assert.match(render(r), /0 run\(s\)/);
});

test('--since leaves out earlier runs', () => {
  const r = report(records(), { since: Date.parse('2026-11-01T10:15:00.000Z') });
  assert.strictEqual(r.runs, 3);
});

test('the rendered report names the merges that waited behind background', () => {
  assert.match(render(report(records())), /waited behind background 2 \(only background: 1\)/);
});
