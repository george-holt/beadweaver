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

/** Appends one event's text as a line to bead `id`'s local log. Throws when there is no beads directory or the write fails. */
function appendLocalEvent(id, text, cwd) {
  const beads = beadsDirFrom(cwd);
  if (!beads) {
    throw new Error('no .beads directory found');
  }
  const file = path.join(beads, 'bw-events', `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text}\n`, 'utf8');
}

module.exports = { appendLocalEvent, beadsDirFrom };
