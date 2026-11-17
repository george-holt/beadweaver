'use strict';

/*
 * The local half of the event log for the metrics scripts (bw-kszn): high-frequency `bw-event`s are no
 * longer Dolt comments, so `bd export` and issues.jsonl rows do not carry them. They live in
 * `<beads dir>/bw-events/<id>.jsonl` (src/backend/localEvents.ts writes them), one `bw-event ...` line each.
 * A script that reads a beads directory's comments appends these lines to the same bead's comment list, so
 * its own parsing is unchanged.
 */

const fs = require('fs');
const path = require('path');

/** The beads directory of the repo at `repo`, following a worktree's `redirect` file. */
function beadsDirOf(repo) {
  const dir = path.join(repo, '.beads');
  try {
    const target = fs.readFileSync(path.join(dir, 'redirect'), 'utf8').trim();
    if (target !== '') return path.resolve(dir, target);
  } catch {
    // No redirect: this is the beads directory.
  }
  return dir;
}

/** Bead `id`'s local event texts under `beadsDir`, oldest first; none when there is no file. */
function localEventTexts(beadsDir, id) {
  try {
    return fs
      .readFileSync(path.join(beadsDir, 'bw-events', `${id}.jsonl`), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('bw-event '));
  } catch {
    return [];
  }
}

/** `rows` (issue rows with an optional `comments: [{text}]`) with each bead's local events appended as comments. */
function withLocalEvents(rows, beadsDir) {
  return rows.map((row) => {
    if (!row || typeof row.id !== 'string') return row;
    const local = localEventTexts(beadsDir, row.id);
    return local.length ? { ...row, comments: [...(row.comments || []), ...local.map((text) => ({ text }))] } : row;
  });
}

module.exports = { beadsDirOf, localEventTexts, withLocalEvents };
