'use strict';

/*
 * Per-session confirmation store for bd-close-guard.js's epic check (bw-tvqe.14), the sibling of
 * store-guard-state.js and repo-guard-state.js. A confirmation is recorded only by the human typing
 * "confirm epic <id>" (bd-confirm-prompt.js, bw-gcch's mechanism) and covers one epic id for one
 * session -- CLAUDE.md, "Epics": "Agents close beads freely. An epic closes only on an explicit
 * human yes."
 *
 * BD_EPIC_CLOSE_STATE overrides the state file (tests).
 */

const fs = require('fs');
const path = require('path');
const { stateDir } = require('./kit-location');

function stateFile() {
  return process.env.BD_EPIC_CLOSE_STATE || path.join(stateDir(path.join(__dirname, '..', 'state')), 'epic-close-confirmed.json');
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

function confirmEpicClose(sessionId, epicId) {
  if (!sessionId || !epicId) throw new Error('confirmEpicClose requires both a sessionId and an epicId');
  const state = readState();
  const entry = state[sessionId] || [];
  if (!entry.includes(epicId)) entry.push(epicId);
  state[sessionId] = entry;
  writeState(state);
}

function isEpicCloseConfirmed(sessionId, epicId) {
  if (!sessionId || !epicId) return false;
  const entry = readState()[sessionId];
  return Array.isArray(entry) && entry.includes(epicId);
}

module.exports = { confirmEpicClose, isEpicCloseConfirmed };
