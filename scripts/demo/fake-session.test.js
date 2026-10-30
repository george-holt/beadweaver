'use strict';
// Run: node --test scripts/demo/fake-session.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spendTranscriptPath, costStateRow, askHandoff } = require('./fake-session');

test('the spend transcript lives where the extension reads it: <CLAUDE_CONFIG_DIR>/projects/<worktree slug>/<session>.jsonl (bw-jbnb.12)', () => {
  const p = spendTranscriptPath({ CLAUDE_CONFIG_DIR: String.raw`C:\scratch\claude` }, 'C:/w/.beads/worktrees/demo-a', 'sid-1');
  assert.strictEqual(p, path.join(String.raw`C:\scratch\claude`, 'projects', 'C--w--beads-worktrees-demo-a', 'sid-1.jsonl'));
});

test('the spend transcript refuses without CLAUDE_CONFIG_DIR: a scripted session never writes into the real ~/.claude (bw-jbnb.12)', () => {
  assert.throws(() => spendTranscriptPath({}, 'C:/w', 'sid-1'), /CLAUDE_CONFIG_DIR/);
  assert.throws(() => spendTranscriptPath({ CLAUDE_CONFIG_DIR: 'C:/x' }, 'C:/w', undefined), /session/);
});

test('a cost-state row carries the cumulative cost the way a real transcript does (bw-jbnb.12)', () => {
  const row = JSON.parse(costStateRow(7.5));
  assert.strictEqual(row.type, 'cost-state');
  assert.strictEqual(row.totalCostUSD, 7.5);
  assert.strictEqual(Object.values(row.modelUsage)[0].costUSD, 7.5);
});

test('a needs-input handoff carries a decision; --decision-only leaves the free-text question out (bw-jbnb.12)', () => {
  const bead = { acceptance_criteria: '1. one\n2. two' };
  const both = askHandoff('demo-a', bead, false);
  assert.ok(both.question && both.decision.ask && both.decision.options.length === 2);
  const only = askHandoff('demo-a', bead, true);
  assert.strictEqual(only.question, undefined);
  assert.strictEqual(only.outcome, 'needs-input');
  assert.ok(only.decision.ask && only.decision.options.length === 2);
  assert.strictEqual(only.ac_evidence.length, 2);
});
