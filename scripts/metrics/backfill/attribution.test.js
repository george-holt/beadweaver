'use strict';
// Run: node --test scripts/metrics/backfill/attribution.test.js
const test = require('node:test');
const assert = require('node:assert');
const { classify, buildRows } = require('./attribution.js');

const bead = (id, closed_at) => ({ id, title: id + ' title', closed_at });

test('no bead named in the bug text: a gap', () => {
  const bug = { id: 'bw-bbbb', title: 'Something broke', description: 'no idea why', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map();
  assert.deepEqual(classify(bug, byId), { caused_by: null, confidence: 'none', found_after_landing: null, reason: 'no bead referenced in the bug text' });
});

test('a bead mentioned without causal language, not found elsewhere: medium confidence', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Seen while testing bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-05T00:00:00Z')]]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.confidence, 'medium');
  assert.equal(c.found_after_landing, true);
});

test('causal language next to the one candidate: high confidence', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'A regression introduced by bw-aaaa broke the build.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-05T00:00:00Z')]]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.confidence, 'high');
  assert.equal(c.found_after_landing, true);
});

test('a bead referenced that had not yet landed when the bug was filed: found_after_landing is false', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Found while working on bw-aaaa, before it merged.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-12T00:00:00Z')]]); // closes after the bug was filed
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.found_after_landing, false);
});

test('a bead referenced that is still open: found_after_landing is false, not a crash', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Related to bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', null)]]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.found_after_landing, false);
});

test('multiple candidates, exactly one with causal language: that one wins at high confidence', () => {
  const bug = {
    id: 'bw-bbbb',
    title: 'x',
    description: 'Mentions bw-aaaa in passing, but this is a regression introduced by bw-cccc.',
    created_at: '2026-10-10T00:00:00Z',
  };
  const byId = new Map([
    ['bw-aaaa', bead('bw-aaaa', '2026-10-01T00:00:00Z')],
    ['bw-cccc', bead('bw-cccc', '2026-10-05T00:00:00Z')],
  ]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-cccc');
  assert.equal(c.confidence, 'high');
});

test('two candidates, both with causal language: the first mentioned wins at medium confidence', () => {
  const bug = {
    id: 'bw-bbbb',
    title: 'x',
    description: 'A regression from bw-aaaa, following a separate regression in bw-cccc.',
    created_at: '2026-10-10T00:00:00Z',
  };
  const byId = new Map([
    ['bw-aaaa', bead('bw-aaaa', '2026-10-01T00:00:00Z')],
    ['bw-cccc', bead('bw-cccc', '2026-10-05T00:00:00Z')],
  ]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.confidence, 'medium');
});

test('multiple candidates, no causal language, one already landed: the landed one wins at low confidence', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Touches bw-cccc and bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([
    ['bw-cccc', bead('bw-cccc', null)], // still open
    ['bw-aaaa', bead('bw-aaaa', '2026-10-01T00:00:00Z')], // landed before the bug
  ]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.confidence, 'low');
  assert.equal(c.found_after_landing, true);
});

test('multiple candidates, none landed, none causal: the first mentioned wins at low confidence, found_after_landing false', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Touches bw-cccc and bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([
    ['bw-cccc', bead('bw-cccc', null)],
    ['bw-aaaa', bead('bw-aaaa', null)],
  ]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-cccc'); // mentioned first in the text
  assert.equal(c.confidence, 'low');
  assert.equal(c.found_after_landing, false);
});

test('a referenced id that does not exist in the store is not a candidate', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'See bw-ghost for background.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map();
  const c = classify(bug, byId);
  assert.equal(c.confidence, 'none');
});

test('a bug never names itself as its own cause', () => {
  const bug = { id: 'bw-aaaa', title: 'x', description: 'bw-aaaa keeps happening.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-01T00:00:00Z')]]);
  assert.equal(classify(bug, byId).confidence, 'none');
});

test('buildRows: one row per bug, in order, with the bug id under "bug"', () => {
  const bugs = [
    { id: 'bw-bbbb', title: 'x', description: 'bw-aaaa regression.', created_at: '2026-10-10T00:00:00Z' },
    { id: 'bw-cccc', title: 'y', description: 'no refs', created_at: '2026-10-11T00:00:00Z' },
  ];
  const beads = [bead('bw-aaaa', '2026-10-01T00:00:00Z')];
  const rows = buildRows(bugs, beads);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.bug), ['bw-bbbb', 'bw-cccc']);
  assert.equal(rows[0].caused_by, 'bw-aaaa');
  assert.equal(rows[1].caused_by, null);
});

test('"not caused by bw-x" is an explicit denial: bw-x is never a candidate, even with no other reference', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'Confirmed on a clean checkout, not caused by bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-05T00:00:00Z')]]);
  assert.deepEqual(classify(bug, byId), { caused_by: null, confidence: 'none', found_after_landing: null, reason: 'no bead referenced in the bug text' });
});

test('"not caused by bw-x" denial still leaves a genuine other candidate standing', () => {
  const bug = {
    id: 'bw-bbbb',
    title: 'x',
    description:
      'Confirmed on a clean checkout with nothing else changed recently, not caused by bw-aaaa, ' +
      'which only touched unrelated background context far from here. Root cause: bw-cccc.',
    created_at: '2026-10-10T00:00:00Z',
  };
  const byId = new Map([
    ['bw-aaaa', bead('bw-aaaa', '2026-10-05T00:00:00Z')],
    ['bw-cccc', bead('bw-cccc', '2026-10-06T00:00:00Z')],
  ]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-cccc');
  assert.equal(c.confidence, 'high');
});

test('a mention repeated several times is one candidate, causal if any occurrence is', () => {
  const bug = { id: 'bw-bbbb', title: 'x', description: 'bw-aaaa, bw-aaaa, and a regression from bw-aaaa.', created_at: '2026-10-10T00:00:00Z' };
  const byId = new Map([['bw-aaaa', bead('bw-aaaa', '2026-10-01T00:00:00Z')]]);
  const c = classify(bug, byId);
  assert.equal(c.caused_by, 'bw-aaaa');
  assert.equal(c.confidence, 'high');
});
