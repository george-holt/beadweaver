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
  assert.deepStrictEqual(targetIds('node ~/.claude/hooks/bd-merge.js bw-abcd'), ['bw-abcd']);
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

test('hookOutput is a PreToolUse deny envelope', () => {
  const o = JSON.parse(hookOutput('why'));
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(o.hookSpecificOutput.permissionDecisionReason, 'why');
});
