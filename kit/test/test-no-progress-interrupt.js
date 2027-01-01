#!/usr/bin/env node
'use strict';

/*
 * AC4 (bw-mfqw): a real (not mocked) hook run showing the sleep actually holds the call, and
 * that interrupting it mid-sleep behaves the same way the 2026-10-14 spike already measured for
 * any sleeping PreToolUse hook -- "pressing Esc ... kills the hook process (no end line written
 * after the sleep was due; no leftover process)". That spike used a generic `sleep`-based hook;
 * this reproduces the same kill-mid-sleep property against *this* hook's actual implementation
 * (`Atomics.wait`, not a child process), by sending the signal Claude Code's Esc handling sends
 * (process termination) directly to a real, spawned instance of bd-no-progress-guard.js:
 *
 *   1. seed a session already mid-schedule (stepIndex 4, so the next delay is a real 32s sleep)
 *   2. spawn the real hook over stdin, exactly as Claude Code would
 *   3. kill it ~2s in -- well before the 32s sleep could finish on its own
 *   4. the state file on disk must be untouched (stepIndex/totalWaitMs still the seeded values):
 *      saveSession() only runs *after* sleepSync() returns, so an unchanged file proves the
 *      process was actually killed mid-sleep, not that it raced to finish and save first
 *   5. the process itself must be gone shortly after (no leftover process)
 *
 * This also demonstrates why the hook's own blocking is Esc-safe without re-measuring Esc against
 * a live `claude -p` session for 30 minutes: Esc's effect (documented in the bead's notes) is to
 * terminate the hook's OS process, and that termination is what this test sends directly.
 *
 *   node kit/test/test-no-progress-interrupt.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOK = path.resolve(__dirname, '..', 'hooks', 'bd-no-progress-guard.js');
const stateDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'no-progress-interrupt-'));
const stateFile = path.join(stateDir, 'state.json');
const SESSION = 'session-interrupt';

const SEED = {
  lastResponseByKey: { k: 'r' },
  keyOrder: ['k'],
  stepIndex: 4, // next delay = DOUBLING_STEPS_MS[4] = 32s
  totalWaitMs: 2000 + 4000 + 8000 + 16000, // 30s already spent in this streak
  noProgress: true,
  lastCall: { toolName: 'ReadNotifications', toolInput: {} },
};

function seed() {
  fs.writeFileSync(stateFile, JSON.stringify({ [SESSION]: SEED }, null, 2));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  seed();
  const child = spawn('node', [HOOK], {
    env: { ...process.env, BD_NO_PROGRESS_STATE: stateFile },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.stdin.write(JSON.stringify({ session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'ReadNotifications', tool_input: {} }));
  child.stdin.end();

  let exitedOnOwn = false;
  child.on('exit', () => {
    exitedOnOwn = true;
  });

  await new Promise((r) => setTimeout(r, 2000));
  assert.strictEqual(exitedOnOwn, false, 'the 32s sleep must still be holding the call 2s in -- it must not have exited already');
  assert.strictEqual(isAlive(child.pid), true, 'the hook process must still be running 2s into its 32s sleep');

  child.kill('SIGTERM'); // what Claude Code's Esc handling does to a hook sitting in a sleep
  await new Promise((resolve) => child.on('exit', resolve));

  await new Promise((r) => setTimeout(r, 300)); // let the OS actually reap the process
  assert.strictEqual(isAlive(child.pid), false, 'no leftover process after the kill');

  const stored = JSON.parse(fs.readFileSync(stateFile, 'utf8'))[SESSION];
  assert.strictEqual(stored.stepIndex, SEED.stepIndex, 'killed mid-sleep: saveSession must never have run');
  assert.strictEqual(stored.totalWaitMs, SEED.totalWaitMs, 'killed mid-sleep: the state must be exactly what was seeded, not incremented');

  fs.rmSync(stateDir, { recursive: true, force: true });
  console.log('PASS: a real, spawned hook instance held a 32s sleep for at least 2s, then a mid-sleep kill left no leftover process and no partial state write');
  console.log('\n1/1 assertions passed');
  process.exit(0);
}

main().catch((e) => {
  console.log(`FAIL: ${e.message}`);
  console.log('\n0/1 assertions passed');
  process.exit(1);
});
