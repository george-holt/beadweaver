'use strict';

/*
 * No-progress detector + enforced backoff (bw-mfqw).
 *
 * Problem this guards against (bw-dasy, 2026-10-14): a dispatched session polled
 * ReadNotifications 1,429 times waiting on a background Monitor that was already going to wake
 * it, median gap 1.8s, re-sending 500k-765k tokens of context on every empty poll. The principle
 * (user, 2026-10-14): an AI turn must never be the thing doing the waiting. If the model polls
 * anyway, the wait is enforced with exponential backoff rather than left to the model's own pacing.
 *
 * Mechanism: PostToolUse keys each call by (tool_name, tool_input) and remembers the fingerprint
 * of its result. A call is "no progress" when that same key was called before AND its result
 * fingerprint is unchanged since last time -- sticky per-key memory, not a single global "have I
 * seen this anywhere recently" window, so it also catches alternating useless calls (poll, tail,
 * poll): tail's distinct key doesn't erase poll's memory of its own last, unchanged result.
 * Polling something that is actually changing (a growing log) is never flagged: its result
 * fingerprint differs each time it's checked, for that same key. Real work (an edit, a re-run
 * whose output changed) is never flagged for the same reason, regardless of what ran in between.
 *
 * While a no-progress streak continues, PreToolUse sleeps synchronously before letting the next
 * call through, for a delay that doubles each step (2, 4, 8, ... 512s), then the remainder up to
 * a 30-minute cumulative cap; any genuinely new result resets the streak (and the delay) back to
 * nothing. At the 30-minute cap, the caller gives up instead of sleeping again.
 *
 * Persisted per session in a JSON state file (hooks/state/, gitignored -- see
 * lib/store-guard-state.js for the same convention), keyed by session id. BD_NO_PROGRESS_STATE
 * overrides the state file path (tests).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stateDir } = require('./kit-location');

const GIVE_UP_MS = 30 * 60 * 1000;
const DOUBLING_STEPS_MS = [2, 4, 8, 16, 32, 64, 128, 256, 512].map((s) => s * 1000);
const DISTINCT_KEYS_MAX = 200; // bounds memory over a long session; evicted oldest-first (LRU)

function stateFile() {
  return process.env.BD_NO_PROGRESS_STATE || path.join(stateDir(path.join(__dirname, '..', 'state')), 'no-progress.json');
}

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writeStore(store) {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, file);
}

function emptySessionState() {
  return { lastResponseByKey: {}, keyOrder: [], stepIndex: 0, totalWaitMs: 0, lastCall: null };
}

function loadSession(sessionId) {
  const store = readStore();
  return store[sessionId] ? { ...emptySessionState(), ...store[sessionId] } : emptySessionState();
}

function saveSession(sessionId, sessionState) {
  const store = readStore();
  store[sessionId] = sessionState;
  writeStore(store);
}

/* Deterministic stringify (sorted object keys) so key order never changes a fingerprint. */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function hash(value) {
  return crypto.createHash('sha1').update(stableStringify(value)).digest('hex');
}

/* Identifies *what* was called, ignoring the result -- e.g. "ReadNotifications with {}". */
function callKey(toolName, toolInput) {
  return hash([toolName || null, toolInput || null]);
}

/* Identifies *what came back*, so two calls to the same key can be compared for new information. */
function resultFingerprint(toolResponse) {
  return hash(toolResponse === undefined ? null : toolResponse);
}

/*
 * Records one completed tool call (PostToolUse) against `sessionState`, mutating and returning
 * it. `noProgress` is true when this exact (tool_name, tool_input) was called before AND its
 * result is unchanged since that last call -- sticky per-key memory (see the header comment),
 * which also resets the delay schedule back to nothing whenever a key's result *does* change.
 */
function recordResult(sessionState, toolName, toolInput, toolResponse) {
  const key = callKey(toolName, toolInput);
  const resultFp = resultFingerprint(toolResponse);
  const previous = sessionState.lastResponseByKey[key];
  const noProgress = previous !== undefined && previous === resultFp;

  if (!(key in sessionState.lastResponseByKey)) {
    sessionState.keyOrder.push(key);
    if (sessionState.keyOrder.length > DISTINCT_KEYS_MAX) {
      delete sessionState.lastResponseByKey[sessionState.keyOrder.shift()];
    }
  }
  sessionState.lastResponseByKey[key] = resultFp;

  if (!noProgress) {
    sessionState.stepIndex = 0;
    sessionState.totalWaitMs = 0;
  }
  sessionState.lastCall = { toolName, toolInput };
  sessionState.noProgress = noProgress;
  return sessionState;
}

/*
 * The delay (ms) the next call should be held for, given how much of the 30-minute cap this
 * streak has already spent. Pure function of `totalWaitMsSoFar` -- callers "inject the clock" by
 * constructing a state with the `totalWaitMs` they want to test, rather than waiting in real time.
 * Returns 0 once the cap is reached: the caller gives up instead of sleeping again.
 */
function delayForStep(stepIndex, totalWaitMsSoFar) {
  const remaining = GIVE_UP_MS - totalWaitMsSoFar;
  if (remaining <= 0) return 0;
  const doubled = stepIndex < DOUBLING_STEPS_MS.length ? DOUBLING_STEPS_MS[stepIndex] : Infinity;
  return Math.min(doubled, remaining);
}

/*
 * What PreToolUse should do before letting the next call through, given the session state
 * recorded by the previous PostToolUse. Returns one of:
 *   { action: 'allow' }                         -- no active no-progress streak
 *   { action: 'sleep', delayMs }                -- sleep this long, then allow
 *   { action: 'give-up', waitedMs, lastCall }    -- the 30-minute cap is reached
 */
function nextAction(sessionState) {
  if (!sessionState.noProgress) return { action: 'allow' };
  const delayMs = delayForStep(sessionState.stepIndex, sessionState.totalWaitMs);
  if (delayMs <= 0) {
    return { action: 'give-up', waitedMs: sessionState.totalWaitMs, lastCall: sessionState.lastCall };
  }
  return { action: 'sleep', delayMs };
}

/* Call after actually sleeping `delayMs`, to advance the schedule. */
function applyDelay(sessionState, delayMs) {
  sessionState.totalWaitMs += delayMs;
  sessionState.stepIndex += 1;
  return sessionState;
}

/* Blocks the current process for `ms`, without spawning a child process or busy-looping. */
function sleepSync(ms) {
  if (ms <= 0) return;
  const sab = new SharedArrayBuffer(4);
  const ia = new Int32Array(sab);
  Atomics.wait(ia, 0, 0, ms);
}

module.exports = {
  GIVE_UP_MS,
  DOUBLING_STEPS_MS,
  stateFile,
  readStore,
  writeStore,
  emptySessionState,
  loadSession,
  saveSession,
  stableStringify,
  callKey,
  resultFingerprint,
  recordResult,
  delayForStep,
  nextAction,
  applyDelay,
  sleepSync,
};
