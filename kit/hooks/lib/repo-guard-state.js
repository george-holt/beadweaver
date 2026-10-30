'use strict';

/*
 * Per-session confirmation store for bd-repo-guard.js's edit-requires-a-repo
 * invariant (machineTranslate-0pdg.19). An edit outside any git repo (and
 * outside the scratchpad exemption) is denied until the human has explicitly
 * confirmed it for this session -- confirmation is recorded here by
 * bd-repo-guard-confirm.js, never by the guard hook itself, so "confirmed"
 * always traces back to that one deliberate wrapper call rather than to
 * something the guard inferred on its own.
 *
 * Confirmation is scoped to a directory, not a single file: once a path
 * inside some out-of-repo directory is confirmed, further edits anywhere
 * under that same directory in the same session are allowed without asking
 * again. Scoped to CLAUDE_CODE_SESSION_ID so a fresh session always starts
 * unconfirmed.
 */

const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./git-workspace');

// BD_REPO_GUARD_STATE overrides the state file (tests), as BD_STORE_GUARD_STATE does for the store guard.
const { stateDir } = require('./kit-location');
const stateFile = () => process.env.BD_REPO_GUARD_STATE || path.join(stateDir(path.join(__dirname, '..', 'state')), 'repo-guard-confirmed.json');

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  const tmp = `${stateFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, stateFile());
}

/* Record that the human has confirmed out-of-repo edits under `dir` for
 * `sessionId`. Idempotent. */
function confirmDirectory(sessionId, dir) {
  if (!sessionId || !dir) throw new Error('confirmDirectory requires both a sessionId and a directory');
  const state = readState();
  const normalized = normalizePath(dir);
  const existing = state[sessionId] || [];
  if (!existing.includes(normalized)) existing.push(normalized);
  state[sessionId] = existing;
  writeState(state);
  return normalized;
}

/* Has `sessionId` already confirmed a directory that contains `filePath`? */
function isConfirmed(sessionId, filePath) {
  if (!sessionId) return false;
  const confirmedDirs = readState()[sessionId] || [];
  const normalizedFile = normalizePath(filePath);
  return confirmedDirs.some((dir) => normalizedFile === dir || normalizedFile.startsWith(`${dir}/`));
}

module.exports = { confirmDirectory, isConfirmed, stateFile };
