#!/usr/bin/env node
'use strict';

/*
 * AC1 (bw-mfqw): replays a fixture modeled on the bw-dasy transcript (2026-10-14) through the
 * no-progress detector (lib/no-progress.js `recordResult`) and checks it flags the
 * ReadNotifications bursts and the repeated identical `tail`, while never flagging a tail of a
 * growing log or the real edit/re-run work between bursts.
 *
 *   node kit/test/test-no-progress-detector.js
 */

const assert = require('assert');
const noProgress = require('../hooks/lib/no-progress');

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

/* One fixture event: { tool, input, response }. */
const FIXTURE = [
  { label: 'edit-1', tool: 'Edit', input: { file_path: 'a.ts' }, response: { ok: true } },
  // bw-dasy's dominant pattern: ReadNotifications polled while a Monitor was already watching.
  { label: 'poll-1', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-2', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-3', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-4', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-5', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  // real work resets the window
  { label: 'rerun-1', tool: 'Bash', input: { command: 'npm test' }, response: { stdout: '12 passing' } },
  { label: 'poll-6', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-7', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  { label: 'poll-8', tool: 'ReadNotifications', input: {}, response: 'No queued notifications.' },
  // bw-dasy's smaller instance: `tail -c 200 <log>` repeated on an unchanged file
  { label: 'tail-1', tool: 'Bash', input: { command: 'tail -c 200 run.log' }, response: { stdout: 'waiting for demo...' } },
  { label: 'tail-2', tool: 'Bash', input: { command: 'tail -c 200 run.log' }, response: { stdout: 'waiting for demo...' } },
  { label: 'tail-3', tool: 'Bash', input: { command: 'tail -c 200 run.log' }, response: { stdout: 'waiting for demo...' } },
  { label: 'tail-4', tool: 'Bash', input: { command: 'tail -c 200 run.log' }, response: { stdout: 'waiting for demo...' } },
  // NOT the same pattern: a growing log -- each tail returns new content, so never no-progress
  { label: 'grow-1', tool: 'Bash', input: { command: 'tail -c 200 growing.log' }, response: { stdout: 'line 10' } },
  { label: 'grow-2', tool: 'Bash', input: { command: 'tail -c 200 growing.log' }, response: { stdout: 'line 14' } },
  { label: 'grow-3', tool: 'Bash', input: { command: 'tail -c 200 growing.log' }, response: { stdout: 'line 19' } },
  { label: 'grow-4', tool: 'Bash', input: { command: 'tail -c 200 growing.log' }, response: { stdout: 'line 23' } },
  // real edit/re-run work between bursts must not be flagged
  { label: 'edit-2', tool: 'Edit', input: { file_path: 'b.ts' }, response: { ok: true } },
  { label: 'rerun-2', tool: 'Bash', input: { command: 'npm test' }, response: { stdout: '13 passing' } },
];

function replay(fixture) {
  const state = noProgress.emptySessionState();
  const flagged = {};
  for (const event of fixture) {
    noProgress.recordResult(state, event.tool, event.input, event.response);
    flagged[event.label] = state.noProgress;
  }
  return flagged;
}

const flagged = replay(FIXTURE);

record('the very first ReadNotifications poll is not flagged (nothing to compare against yet)', () => {
  assert.strictEqual(flagged['poll-1'], false);
});

record('every repeat of the same still-empty ReadNotifications poll IS flagged, across both bursts', () => {
  // Real work happens between poll-5 and poll-6 (rerun-1), but ReadNotifications itself still has
  // not produced anything new -- per-key memory of its own last result does not get wiped by
  // unrelated work, so poll-6/7/8 are no-progress exactly like poll-2..5.
  for (const label of ['poll-2', 'poll-3', 'poll-4', 'poll-5', 'poll-6', 'poll-7', 'poll-8']) {
    assert.strictEqual(flagged[label], true, `${label} should be flagged no-progress`);
  }
});

record('real work between bursts resets and is never flagged', () => {
  assert.strictEqual(flagged['edit-1'], false);
  assert.strictEqual(flagged['rerun-1'], false);
  assert.strictEqual(flagged['edit-2'], false);
  assert.strictEqual(flagged['rerun-2'], false);
});

record('repeated identical tail of an unchanged file IS flagged (after the first)', () => {
  assert.strictEqual(flagged['tail-1'], false);
  assert.strictEqual(flagged['tail-2'], true);
  assert.strictEqual(flagged['tail-3'], true);
  assert.strictEqual(flagged['tail-4'], true);
});

record('tail of a growing log is never flagged -- each result is new', () => {
  for (const label of ['grow-1', 'grow-2', 'grow-3', 'grow-4']) {
    assert.strictEqual(flagged[label], false, `${label} should not be flagged`);
  }
});

record('the call key is stable regardless of object key order', () => {
  const a = noProgress.callKey('Bash', { command: 'x', cwd: 'y' });
  const b = noProgress.callKey('Bash', { cwd: 'y', command: 'x' });
  assert.strictEqual(a, b);
});

record('alternating useless calls (poll, tail, poll) are caught too', () => {
  const state = noProgress.emptySessionState();
  noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.');
  noProgress.recordResult(state, 'Bash', { command: 'tail -c 200 run.log' }, { stdout: 'same' });
  const third = noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.');
  assert.strictEqual(third.noProgress, true, "ReadNotifications' own last result is unchanged, regardless of the unrelated tail call in between");
});

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} assertions passed`);
process.exit(failed ? 1 : 0);
