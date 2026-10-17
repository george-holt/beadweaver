#!/usr/bin/env node
'use strict';

/*
 * AC2 (bw-mfqw): the enforced delay sequence while no progress continues is 2, 4, 8, ..., 512s,
 * then the remainder up to a 30-minute cumulative cap, and any new result resets it back to
 * nothing. Tested with an injected clock: `delayForStep`/`nextAction` are pure functions of the
 * cumulative wait already recorded in the session state, so the "clock" is injected by
 * constructing that state directly rather than waiting in real time.
 *
 *   node kit/test/test-no-progress-backoff.js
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

record('the full schedule is 2,4,8,...,512, then the remainder to a 30-minute cap', () => {
  let stepIndex = 0;
  let totalWaitMs = 0;
  const delays = [];
  for (let i = 0; i < 20; i++) {
    const d = noProgress.delayForStep(stepIndex, totalWaitMs);
    if (d <= 0) break;
    delays.push(d);
    totalWaitMs += d;
    stepIndex += 1;
  }
  assert.deepStrictEqual(
    delays,
    [2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 512000, 778000],
    `unexpected schedule: ${JSON.stringify(delays)}`
  );
  assert.strictEqual(delays.reduce((a, b) => a + b, 0), noProgress.GIVE_UP_MS, 'schedule must sum to exactly the 30-minute cap');
});

record('one more step after the cap is reached yields 0 (give up, not another sleep)', () => {
  assert.strictEqual(noProgress.delayForStep(10, noProgress.GIVE_UP_MS), 0);
});

record('nextAction sleeps when in an active no-progress streak', () => {
  const state = { ...noProgress.emptySessionState(), noProgress: true, stepIndex: 0, totalWaitMs: 0 };
  const action = noProgress.nextAction(state);
  assert.strictEqual(action.action, 'sleep');
  assert.strictEqual(action.delayMs, 2000);
});

record('nextAction gives up at the 30-minute cap, naming the repeated call', () => {
  const state = {
    ...noProgress.emptySessionState(),
    noProgress: true,
    stepIndex: 10,
    totalWaitMs: noProgress.GIVE_UP_MS,
    lastCall: { toolName: 'ReadNotifications', toolInput: {} },
  };
  const action = noProgress.nextAction(state);
  assert.strictEqual(action.action, 'give-up');
  assert.strictEqual(action.waitedMs, noProgress.GIVE_UP_MS);
  assert.strictEqual(action.lastCall.toolName, 'ReadNotifications');
});

record('nextAction allows outright when there is no active streak', () => {
  const state = { ...noProgress.emptySessionState(), noProgress: false, stepIndex: 5, totalWaitMs: 60000 };
  assert.deepStrictEqual(noProgress.nextAction(state), { action: 'allow' });
});

record('a new result resets stepIndex and totalWaitMs back to 0, even mid-streak', () => {
  // simulate 3 backoff steps already applied (2s, 4s, 8s = 14s cumulative) against a repeated poll
  const state = noProgress.emptySessionState();
  noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.');
  noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.'); // now a repeat
  state.stepIndex = 3;
  state.totalWaitMs = 14000;
  noProgress.recordResult(state, 'Bash', { command: 'npm test' }, { stdout: 'all green' });
  assert.strictEqual(state.noProgress, false, 'a genuinely new call key is progress');
  assert.strictEqual(state.stepIndex, 0);
  assert.strictEqual(state.totalWaitMs, 0);
});

record('an unchanged repeat does NOT reset stepIndex/totalWaitMs', () => {
  const state = noProgress.emptySessionState();
  noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.');
  state.stepIndex = 3;
  state.totalWaitMs = 14000;
  noProgress.recordResult(state, 'ReadNotifications', {}, 'No queued notifications.');
  assert.strictEqual(state.noProgress, true);
  assert.strictEqual(state.stepIndex, 3);
  assert.strictEqual(state.totalWaitMs, 14000);
});

record('applyDelay advances both the cumulative total and the step index', () => {
  const state = noProgress.emptySessionState();
  noProgress.applyDelay(state, 2000);
  noProgress.applyDelay(state, 4000);
  assert.strictEqual(state.totalWaitMs, 6000);
  assert.strictEqual(state.stepIndex, 2);
});

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} assertions passed`);
process.exit(failed ? 1 : 0);
