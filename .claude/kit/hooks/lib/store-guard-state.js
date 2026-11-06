'use strict';

/*
 * Per-session confirmation store for bd-store-guard.js (bw-qtch), the sibling
 * of repo-guard-state.js. A confirmation is recorded only by
 * bd-store-guard-confirm.js, after the human has said yes, and covers one
 * action label for one session. `migrated` is set when a session confirms a
 * `bd migrate`, which is what makes a later `bd dolt push` in that session
 * need its own yes.
 *
 * BD_STORE_GUARD_STATE overrides the state file (tests).
 */

const fs = require('fs');
const path = require('path');
const { stateDir } = require('./kit-location');

function stateFile() {
  return process.env.BD_STORE_GUARD_STATE || path.join(stateDir(path.join(__dirname, '..', 'state')), 'store-guard-confirmed.json');
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

function confirmLabel(sessionId, label) {
  if (!sessionId || !label) throw new Error('confirmLabel requires both a sessionId and a label');
  const state = readState();
  const entry = state[sessionId] || { labels: [], migrated: false };
  if (!entry.labels.includes(label)) entry.labels.push(label);
  if (label === 'bd migrate') entry.migrated = true;
  state[sessionId] = entry;
  writeState(state);
}

function isConfirmed(sessionId, label) {
  if (!sessionId) return false;
  const entry = readState()[sessionId];
  return !!entry && entry.labels.includes(label);
}

/* Spends one confirmation: true if sessionId had label confirmed, and it no longer is (a pending create, bw-jjmt). */
function consumeLabel(sessionId, label) {
  if (!sessionId) return false;
  const state = readState();
  const entry = state[sessionId];
  if (!entry || !entry.labels.includes(label)) return false;
  entry.labels = entry.labels.filter((l) => l !== label);
  writeState(state);
  return true;
}

function hasMigrated(sessionId) {
  const entry = sessionId ? readState()[sessionId] : null;
  return !!entry && entry.migrated === true;
}

module.exports = { confirmLabel, isConfirmed, consumeLabel, hasMigrated };
