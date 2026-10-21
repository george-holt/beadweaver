#!/usr/bin/env node
'use strict';

/*
 * No-progress backoff guard (bw-mfqw). Two events, registered under the same hook name in
 * settings.fragment.json (same one-script-two-events pattern as bd-decisions-guard.js, branched
 * on `hook_event_name`), matcher "" (every tool): see lib/no-progress.js for the mechanism and
 * why it exists.
 *
 * - PostToolUse: fingerprints the call that just completed and records whether it added any new
 *   information (lib/no-progress.js `recordResult`). Never denies -- PostToolUse cannot deny a
 *   call that already ran.
 * - PreToolUse: if the previous PostToolUse found the session in an active no-progress streak,
 *   sleeps for this step's delay (synchronously, in-process -- no child process, no busy loop)
 *   before letting the next call through. At the 30-minute cumulative cap, stops the session
 *   instead of sleeping again, naming the repeated call.
 *
 * Fails open on anything that stops this from working deterministically (no session id, no
 * readable/writable state file): a guard that can throttle a session is not one that should also
 * be able to wedge it on its own disk I/O.
 */

const { readStdinJson, getSessionId } = require('./lib/bd-common');
const noProgress = require('./lib/no-progress');
const { withRule } = require('./lib/rule-id');

const GUARD = 'no-progress';

function allow() {
  process.exit(0);
}

function giveUp(reason, rule) {
  process.stdout.write(JSON.stringify({ continue: false, stopReason: withRule(reason, GUARD, rule) }));
  process.exit(0);
}

function describeCall(call) {
  if (!call) return 'a repeated call';
  const input = (() => {
    try {
      return JSON.stringify(call.toolInput);
    } catch {
      return '(unprintable input)';
    }
  })();
  return `${call.toolName} ${input}`;
}

function runPreToolUse(input, sessionId) {
  let sessionState;
  try {
    sessionState = noProgress.loadSession(sessionId);
  } catch {
    return allow(); // unreadable state: fail open rather than wedge the session
  }

  const action = noProgress.nextAction(sessionState);
  if (action.action === 'allow') return allow();

  if (action.action === 'give-up') {
    const minutes = Math.round(action.waitedMs / 60000);
    return giveUp(
      `No progress for ~${minutes} minutes: ${describeCall(action.lastCall)} kept returning the same result ` +
        `with exponential backoff already at its 30-minute cap. Ending the session rather than continuing to ` +
        `wait inside a model turn.`,
      'give-up'
    );
  }

  // action.action === 'sleep'
  noProgress.sleepSync(action.delayMs);
  noProgress.applyDelay(sessionState, action.delayMs);
  try {
    noProgress.saveSession(sessionId, sessionState);
  } catch {
    /* best-effort persistence; the sleep itself already happened */
  }
  return allow();
}

function runPostToolUse(input, sessionId) {
  let sessionState;
  try {
    sessionState = noProgress.loadSession(sessionId);
  } catch {
    return; // unreadable state: nothing to record against
  }
  noProgress.recordResult(sessionState, input.tool_name, input.tool_input, input.tool_response);
  try {
    noProgress.saveSession(sessionId, sessionState);
  } catch {
    /* best-effort; a failed write just means the next PreToolUse sees no streak */
  }
}

function main() {
  const input = readStdinJson();
  const sessionId = getSessionId(input);
  if (!sessionId) return allow();

  if (input.hook_event_name === 'PostToolUse') {
    runPostToolUse(input, sessionId);
    process.exit(0);
  }
  runPreToolUse(input, sessionId);
}

main();
