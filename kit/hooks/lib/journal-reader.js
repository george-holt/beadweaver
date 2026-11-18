'use strict';

/*
 * The one reader of the local journal (bw-kszn events, bw-puau measurements), beside the one writer
 * (local-events.js). Used by the extension (src/backend/journal.ts), the kit and the metrics scripts, so the file
 * layout is defined in these two modules only:
 *   <beads dir>/bw-events/<id>.jsonl           one `bw-event ...` line per event
 *   <beads dir>/bw-events/<id>.measures.jsonl  one `{v, at, key, value}` line per measurement (value null = unset)
 * Reading never throws: no file is no data, and a malformed line is skipped.
 */

const fs = require('fs');
const { journalDir, eventFile, measurementsFile, MEASUREMENTS_SUFFIX } = require('./local-events');

const EVENT_PREFIX = 'bw-event ';

/** Bead `id`'s local event texts under `beadsDir`, oldest first; none when there is no file. */
function eventTexts(beadsDir, id) {
  try {
    return fs
      .readFileSync(eventFile(beadsDir, id), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith(EVENT_PREFIX));
  } catch {
    return [];
  }
}

/**
 * Bead `id`'s journaled measurements as `{key: value}`, the newest record of each key winning; a key whose newest
 * record is an unset maps to `null`. `{}` when the bead has none.
 */
function measurementsOf(beadsDir, id) {
  let raw;
  try {
    raw = fs.readFileSync(measurementsFile(beadsDir, id), 'utf8');
  } catch {
    return {};
  }
  const out = {};
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec && typeof rec === 'object' && typeof rec.key === 'string' && (rec.value === null || typeof rec.value === 'string')) {
      out[rec.key] = rec.value;
    }
  }
  return out;
}

/** The ids that have a measurements file: one directory read, so a list of beads pays for the beads that have one. */
function measuredIds(beadsDir) {
  try {
    return new Set(
      fs
        .readdirSync(journalDir(beadsDir))
        .filter((name) => name.endsWith(MEASUREMENTS_SUFFIX))
        .map((name) => name.slice(0, -MEASUREMENTS_SUFFIX.length)),
    );
  } catch {
    return new Set();
  }
}

/**
 * `metadata` with the journal's measurements laid over it: a journaled value wins, an unset removes the key, and a key the
 * journal has no record of keeps the bead's own value (a bead not yet converted, bw-akng). Returns `metadata` itself
 * when there is nothing to lay over it.
 */
function overlayMetadata(metadata, measurements) {
  const keys = Object.keys(measurements);
  if (keys.length === 0) return metadata;
  const out = { ...(metadata || {}) };
  for (const key of keys) {
    if (measurements[key] === null) delete out[key];
    else out[key] = measurements[key];
  }
  return out;
}

/** `rows` (issue rows with an optional `metadata`) with each bead's journaled measurements laid over its metadata. */
function withMeasurements(rows, beadsDir) {
  const ids = measuredIds(beadsDir);
  if (ids.size === 0) return rows;
  return rows.map((row) => {
    if (!row || typeof row.id !== 'string' || !ids.has(row.id)) return row;
    return { ...row, metadata: overlayMetadata(row.metadata, measurementsOf(beadsDir, row.id)) };
  });
}

/** `rows` with each bead's local events appended as comments, so a script's own comment parsing is unchanged. */
function withEvents(rows, beadsDir) {
  return rows.map((row) => {
    if (!row || typeof row.id !== 'string') return row;
    const local = eventTexts(beadsDir, row.id);
    return local.length ? { ...row, comments: [...(row.comments || []), ...local.map((text) => ({ text }))] } : row;
  });
}

module.exports = { eventTexts, measurementsOf, measuredIds, overlayMetadata, withMeasurements, withEvents };
