#!/usr/bin/env node
'use strict';

/*
 * AC3 (bw-mfqw): drives the real bd-no-progress-guard.js hook script (not just the lib) over
 * stdin, exactly as Claude Code would invoke it, and checks that at 30 minutes of cumulative
 * no-progress wait it emits `continue:false` with a `stopReason` naming the repeated call --
 * reaching that cumulative total the same way test-no-progress-backoff.js does (an injected
 * clock: the state file is seeded with the cumulative total directly, not by actually sleeping
 * 30 minutes), but through the script's own stdin/stdout contract.
 *
 *   node kit/test/test-no-progress-giveup.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const stateDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'no-progress-'));
const stateFile = path.join(stateDir, 'state.json');
const BASE_ENV = { ...process.env, BD_NO_PROGRESS_STATE: stateFile };
delete BASE_ENV.CLAUDE_CODE_SESSION_ID;

const GIVE_UP_MS = 30 * 60 * 1000;
const SESSION = 'session-giveup';

function runHook(payload) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-no-progress-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: SESSION, cwd: __dirname, ...payload }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: BASE_ENV,
    });
    return out;
  } catch (e) {
    return e.stdout || '';
  }
}

function seedState(sessionState) {
  fs.writeFileSync(stateFile, JSON.stringify({ [SESSION]: sessionState }, null, 2));
}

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

record('PostToolUse, via the real script, marks a repeated ReadNotifications result no-progress', () => {
  fs.rmSync(stateFile, { force: true });
  const call = { hook_event_name: 'PostToolUse', tool_name: 'ReadNotifications', tool_input: {}, tool_response: 'No queued notifications.' };
  runHook(call); // first poll: new
  runHook(call); // second poll: repeat
  const stored = JSON.parse(fs.readFileSync(stateFile, 'utf8'))[SESSION];
  assert.strictEqual(stored.noProgress, true);
  assert.strictEqual(stored.lastCall.toolName, 'ReadNotifications');
});

record('PreToolUse, via the real script, gives up at the 30-minute cumulative cap', () => {
  seedState({
    lastResponseByKey: { k: 'r' },
    keyOrder: ['k'],
    stepIndex: 10,
    totalWaitMs: GIVE_UP_MS,
    noProgress: true,
    lastCall: { toolName: 'ReadNotifications', toolInput: {} },
  });
  const out = runHook({ hook_event_name: 'PreToolUse', tool_name: 'ReadNotifications', tool_input: {} });
  assert.notStrictEqual(out, '', 'expected a continue:false response, got none');
  const parsed = JSON.parse(out);
  assert.strictEqual(parsed.continue, false);
  assert.ok(/ReadNotifications/.test(parsed.stopReason), `stopReason must name the repeated call: ${parsed.stopReason}`);
  assert.ok(/30 min|cap/i.test(parsed.stopReason), `stopReason must name the exhausted backoff: ${parsed.stopReason}`);
});

record('PreToolUse mid-schedule (not yet at the cap) sleeps rather than giving up', () => {
  seedState({ lastResponseByKey: { k: 'r' }, keyOrder: ['k'], stepIndex: 2, totalWaitMs: 6000, noProgress: true, lastCall: null });
  const start = Date.now();
  const out = runHook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'tail -c 200 x' } });
  const elapsedMs = Date.now() - start;
  assert.strictEqual(out, '', `expected a silent allow after sleeping, got: ${out}`);
  assert.ok(elapsedMs >= 7500, `expected the process to hold for ~8s (step 3), only held for ${elapsedMs}ms`);
  const stored = JSON.parse(fs.readFileSync(stateFile, 'utf8'))[SESSION];
  assert.strictEqual(stored.stepIndex, 3);
  assert.strictEqual(stored.totalWaitMs, 14000);
});

record('PreToolUse with no active streak returns instantly', () => {
  seedState({ lastResponseByKey: { k: 'r' }, keyOrder: ['k'], stepIndex: 0, totalWaitMs: 0, noProgress: false, lastCall: null });
  const start = Date.now();
  const out = runHook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.ts' } });
  assert.strictEqual(out, '');
  assert.ok(Date.now() - start < 2000, 'should not sleep when there is no active no-progress streak');
});

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} assertions passed`);
process.exit(failed ? 1 : 0);
