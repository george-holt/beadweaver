'use strict';
// Run: node --test scripts/dispatch/merge-gate.test.js
const test = require('node:test');
const assert = require('node:assert');
const { targetIds, decide, hookOutput } = require('./merge-gate.js');

const passed = JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [], at: 'x' });
const failed = JSON.stringify({ passed: false, label: 'dispatch-failed', reason: 'r', checks: [], at: 'x' });

test('targetIds finds beads in bd close and bd-merge.js commands', () => {
  assert.deepStrictEqual(targetIds('bd close bw-abcd --reason="ok"'), ['bw-abcd']);
  assert.deepStrictEqual(targetIds('bd close bw-abcd bw-efgh'), ['bw-abcd', 'bw-efgh']);
  assert.deepStrictEqual(targetIds('node .claude/kit/hooks/bd-merge.js bw-abcd'), ['bw-abcd']);
  assert.deepStrictEqual(targetIds('bd show bw-abcd'), []);
  assert.deepStrictEqual(targetIds('git commit -m "bd close bw-abcd"'), []);
});

test('denies a dispatched bead with no verify result', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-running'], metadata: {} });
  assert.strictEqual(d.allow, false);
  assert.match(d.reason, /bw-abcd/);
  assert.match(d.reason, /verify/);
});

test('denies a dispatched bead whose verify failed', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-failed'], metadata: { verify: failed } });
  assert.strictEqual(d.allow, false);
});

test('denies on an unparseable verify result', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: 'nope' } });
  assert.strictEqual(d.allow, false);
});

test('allows a dispatched bead whose verify passed', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: passed } }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: JSON.parse(passed) } }).allow, true);
});

test('allows a bead that was never dispatched', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['other'], metadata: {} }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd' }).allow, true);
});

const sling = '2026-10-05T12:00:00.000Z/r2';

test('allows a dispatch-human bead with no sling record (a manual /bead claim)', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human'], metadata: {} }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human'] }).allow, true);
});

test('denies a bead with a sling record and no verify pass, whatever its label', () => {
  for (const labels of [['dispatch-human'], ['dispatch-running'], [], ['other']]) {
    const d = decide({ id: 'bw-abcd', labels, metadata: { dispatch_sling: sling } });
    assert.strictEqual(d.allow, false, JSON.stringify(labels));
    assert.match(d.reason, /bw-abcd/);
  }
});

test('a taken-over bead (dispatch-human + sling) stays gated until verify passes', () => {
  const m = { dispatch_sling: sling };
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human'], metadata: { ...m, verify: failed } }).allow, false);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human'], metadata: { ...m, verify: passed } }).allow, true);
});

test('dispatch-human alongside another dispatch-* label is still gated by that label', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human', 'dispatch-failed'], metadata: {} }).allow, false);
});

test('hookOutput is a PreToolUse deny envelope', () => {
  const o = JSON.parse(hookOutput('why'));
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(o.hookSpecificOutput.permissionDecisionReason, 'why');
});

// [review] criteria are approved at Merge (bw-puwb.1): review_approval must cover them.
const REVIEWED = { id: 'bw-abcd', labels: ['dispatch-needs-merge'], acceptance_criteria: '1. it works\n2. [review] looks right\n3. [review] reads well' };
const approval = (criteria) => JSON.stringify({ criteria, by: 'george', at: '2026-10-09T10:00:00.000Z' });

test('denies close and merge of a dispatched bead whose [review] criteria are unapproved, naming them', () => {
  for (const metadata of [{ verify: passed }, { verify: passed, review_approval: approval([2]) }, { verify: passed, review_approval: 'garbage' }]) {
    const d = decide({ ...REVIEWED, metadata });
    assert.strictEqual(d.allow, false, JSON.stringify(metadata));
    assert.match(d.reason, /\[review\]/);
    assert.match(d.reason, /3/);
  }
});

test('allows once review_approval covers every [review] criterion (string or parsed object)', () => {
  assert.strictEqual(decide({ ...REVIEWED, metadata: { verify: passed, review_approval: approval([2, 3]) } }).allow, true);
  assert.strictEqual(decide({ ...REVIEWED, metadata: { verify: passed, review_approval: JSON.parse(approval([3, 2, 1])) } }).allow, true);
});

test('a dispatched bead with no [review] criteria needs no review_approval; a never-dispatched one is not gated', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], acceptance_criteria: '1. a\n2. b', metadata: { verify: passed } }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: [], acceptance_criteria: '1. [review] x', metadata: {} }).allow, true);
});
