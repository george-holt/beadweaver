'use strict';

/*
 * Session events for manual /bead sessions (bw-sheg): the same `session` started/ended events the
 * dispatcher writes for a dispatched session (src/dispatch/sessionEvents.ts), as one `bw-event` bead
 * comment each, so a manual bead's active time is in the event log too. Written by bd-claim.js
 * (started), bd-submit.js (ended, outcome submitted) and bd-session-release.js (ended, outcome
 * released).
 *
 * Mirrors the event shape in src/dispatch/events.ts (EVENT_PREFIX, EVENT_VERSION, the `session`
 * kind) -- duplicated rather than required from src/, because kit/ installs standalone into repos
 * with no src/dispatch/ of their own (kit/scripts/bw-phase.js gives the same reason).
 *
 * Recording never fails the script it is called from: the claim, submit or release has already
 * happened, so a bd error here is returned for a warning, never thrown.
 */

const { appendLocalEvent } = require('./local-events');

const EVENT_PREFIX = 'bw-event ';
const EVENT_VERSION = 1;

/** The `session` event body (without v/at) a manual session writes; `outcome` only on `ended`. */
function sessionEvent(edge, outcome) {
  return { kind: 'session', edge, source: 'manual', ...(outcome ? { outcome } : {}) };
}

function formatEvent(event, at = new Date().toISOString()) {
  return `${EVENT_PREFIX}${JSON.stringify({ v: EVENT_VERSION, at, ...event })}`;
}

/** Writes one session event on `id`. Returns undefined on success, else the error message (never throws). */
function recordSessionEvent(id, edge, cwd, outcome) {
  try {
    // bw-kszn: a local file append (hooks/lib/local-events.js), not a Dolt comment.
    appendLocalEvent(id, formatEvent(sessionEvent(edge, outcome)), cwd);
    return undefined;
  } catch (e) {
    return (e && e.message) || String(e);
  }
}

module.exports = { recordSessionEvent, sessionEvent, formatEvent, EVENT_PREFIX, EVENT_VERSION };
