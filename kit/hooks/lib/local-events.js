'use strict';

/*
 * The local half of the cockpit event log (bw-kszn): a high-frequency `bw-event` is appended to
 * `<beads dir>/bw-events/<id>.jsonl` instead of being a Dolt bead comment (one Dolt commit each).
 * Mirrors src/backend/localEvents.ts (same file layout, same worktree-redirect rule) -- duplicated,
 * not required from src/, because kit/ installs standalone into repos with no src/ of their own.
 * The kit only writes `phase` and `session` events, both always local, so there is no
 * classification here; the extension's BdBackend reads these files back with `comments(id)`.
 */

const fs = require('fs');
const path = require('path');

/** The nearest `.beads` directory at or above `cwd`, following a worktree's `redirect` file. */
function beadsDirFrom(cwd) {
  let dir = path.resolve(cwd || process.cwd());
  for (;;) {
    const candidate = path.join(dir, '.beads');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      try {
        const target = fs.readFileSync(path.join(candidate, 'redirect'), 'utf8').trim();
        if (target !== '') {
          return path.resolve(candidate, target);
        }
      } catch {
        // No redirect: this is the beads directory.
      }
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

/** The beads directory of the repo rooted at `root` (no walk up), following a worktree's `redirect` file. */
function beadsDirOf(root) {
  const dir = path.join(root, '.beads');
  try {
    const target = fs.readFileSync(path.join(dir, 'redirect'), 'utf8').trim();
    if (target !== '') {
      return path.resolve(dir, target);
    }
  } catch {
    // No redirect: this is the beads directory.
  }
  return dir;
}

/** The suffix of the per-bead measurements file, beside the event log (read by journal-reader.js). */
const MEASUREMENTS_SUFFIX = '.measures.jsonl';

/** The journal directory under a beads directory: the one place the `bw-events` name is spelled. */
function journalDir(beadsDir) {
  return path.join(beadsDir, 'bw-events');
}

/** Bead `id`'s event log file under `beadsDir`. */
function eventFile(beadsDir, id) {
  return path.join(journalDir(beadsDir), `${id}.jsonl`);
}

/** Bead `id`'s measurements file under `beadsDir`. */
function measurementsFile(beadsDir, id) {
  return path.join(journalDir(beadsDir), `${id}${MEASUREMENTS_SUFFIX}`);
}

/** Appends one line to `file`, creating its directory. Throws on a filesystem error so the caller can log it. */
function appendLine(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${line}\n`, 'utf8');
}

/** Appends one event's text as a line to bead `id`'s event log under `beadsDir`. */
function appendEvent(beadsDir, id, text) {
  appendLine(eventFile(beadsDir, id), text);
}

/** Appends one event's text as a line to bead `id`'s local log. Throws when there is no beads directory or the write fails. */
function appendLocalEvent(id, text, cwd) {
  const beads = beadsDirFrom(cwd);
  if (!beads) {
    throw new Error('no .beads directory found');
  }
  appendEvent(beads, id, text);
}

/**
 * Records one measurement of bead `id` in the journal (bw-puau): a JSON line `{v, at, key, value}` appended to
 * `<beads dir>/bw-events/<id>.measures.jsonl`, never a bd write. `value: null` records that the key was unset. The newest
 * line for a key wins. The one writer of measurements: BdBackend (the extension) and the kit both go through it.
 */
function recordMeasurement(beadsDir, id, key, value, at) {
  appendLine(measurementsFile(beadsDir, id), JSON.stringify({ v: 1, at: at || new Date().toISOString(), key, value }));
}

module.exports = {
  appendLocalEvent,
  appendEvent,
  beadsDirFrom,
  beadsDirOf,
  recordMeasurement,
  journalDir,
  eventFile,
  measurementsFile,
  MEASUREMENTS_SUFFIX,
};
