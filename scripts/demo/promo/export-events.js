#!/usr/bin/env node
'use strict';

/*
 * Export the promo video's events.json (epic bw-vzhd "Footage contract") from a demo workspace's bead comments.
 *
 * Usage:  node scripts/demo/promo/export-events.js <workspace> <recording-meta.json> <out>
 *
 * The cockpit already writes a timestamped, append-only event log as bead comments (one event per comment,
 * src/dispatch/events.ts, bw-vayz.1); this reads every bead's comments in <workspace> and maps them onto the
 * eight kinds the footage contract names (video/src/lib/events.ts EVENT_KINDS): dispatched, running, needs-input,
 * conflict, conflict-resolved, verify-pass, verify-fail, merged.
 *
 * `running` has no signal of its own: the launcher only records `sling` after the session's terminal has
 * already been started (src/dispatch/launcher.ts recordSling runs after `terminals.open`), so by the time it is recorded the session is already running. There is nothing more precise
 * to measure (no instrumentation inside the session process), so `running` is derived from `sling` at the same
 * instant as `dispatched`, rather than adding a second launcher event that would just repeat the same timestamp.
 * `state` events to `needs-merge` and `failed` are not in the contract's eight kinds and are dropped; every
 * other kind (`verb`, `reconcile`, `dependency-repair`) is cockpit-internal and dropped too.
 *
 * BW_EXPORT_EVENTS_BD, when set, is a JS file run with node in place of `bd` (tests only).
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const localEvents = require('../../../kit/hooks/lib/local-events.js');

const EVENT_PREFIX = 'bw-event ';
const KNOWN_KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state', 'dependency-repair', 'conflict', 'conflict-resolved']);

/** Mirrors `parseEvent` in src/dispatch/events.ts: the prefix, then single-line versioned JSON of a known kind. */
function parseStoredEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  let body;
  try {
    body = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  if (body.v !== 1 || typeof body.at !== 'string' || typeof body.kind !== 'string' || !KNOWN_KINDS.has(body.kind)) return undefined;
  return body;
}

/** The contract kinds (video/src/lib/events.ts EVENT_KINDS) one stored event produces, zero, one or two at a time. */
function contractKindsOf(stored) {
  switch (stored.kind) {
    case 'sling':
      return ['dispatched', 'running']; // see the module comment: running has no signal of its own.
    case 'state':
      if (stored.to === 'needs-input') return ['needs-input'];
      if (stored.to === 'merged') return ['merged'];
      return [];
    case 'verify':
      return [stored.passed ? 'verify-pass' : 'verify-fail'];
    case 'conflict':
      return ['conflict'];
    case 'conflict-resolved':
      return ['conflict-resolved'];
    default:
      return [];
  }
}

/**
 * The merge queue sometimes writes two `state` events with the same `to` back-to-back for one
 * bead (bw-eras). Drop the second of any such pair — but only when nothing else was recorded for
 * that bead in between: a bead can legitimately pass through the same state twice (e.g.
 * needs-input, re-dispatched, needs-input again), and the intervening `sling` means these two
 * are not actually a duplicate write.
 */
function dedupeConsecutiveStateEvents(storedEvents) {
  const kept = [];
  let dropped = 0;
  let prev;
  for (const stored of storedEvents) {
    if (stored.kind === 'state' && prev && prev.kind === 'state' && prev.to === stored.to) {
      dropped += 1;
      prev = stored;
      continue;
    }
    kept.push(stored);
    prev = stored;
  }
  return { kept, dropped };
}

/** One bead's raw comment texts to contract events, dropping anything parsed before `recordingStartMs`. */
function eventsForBead(beadId, commentTexts, recordingStartMs) {
  const stored = commentTexts.map(parseStoredEvent).filter((s) => s !== undefined);
  const { kept, dropped } = dedupeConsecutiveStateEvents(stored);
  const out = [];
  for (const s of kept) {
    const t = (Date.parse(s.at) - recordingStartMs) / 1000;
    if (!(t >= 0)) continue; // also drops an unparseable `at`, which is NaN
    for (const kind of contractKindsOf(s)) {
      out.push({ t, kind, beadId });
    }
  }
  return { events: out, dropped };
}

/**
 * `beadComments`: an array of `[beadId, commentTexts[]]` pairs (every bead's comments, in the demo workspace).
 * Returns the full events.json payload, sorted by `t`. The count of duplicate `state` events
 * collapsed across all beads is attached as `.dropped` on the returned array — a property, not an
 * index, so it is invisible to `JSON.stringify` and to callers (video/src/__tests__/promo-export-events.test.ts)
 * that only ever treated this as a plain array.
 */
function buildEventLog(beadComments, recordingStart) {
  const recordingStartMs = Date.parse(recordingStart);
  const events = [];
  let dropped = 0;
  for (const [beadId, commentTexts] of beadComments) {
    const forBead = eventsForBead(beadId, commentTexts, recordingStartMs);
    events.push(...forBead.events);
    dropped += forBead.dropped;
  }
  events.sort((a, b) => a.t - b.t);
  // Non-enumerable: invisible to JSON.stringify and to assert.deepStrictEqual's own-enumerable-property
  // comparison, so existing callers that treat this as a plain array of events see no difference.
  Object.defineProperty(events, 'dropped', { value: dropped, enumerable: false });
  return events;
}

/**
 * On Windows bd is an npm .cmd shim, which spawn cannot run without a shell, and a shell would mangle free-text
 * arguments. Run the shim's bd.js with node directly (same approach as scripts/dispatch/handoff.js).
 */
function bdCommand() {
  if (process.env.BW_EXPORT_EVENTS_BD) return [process.execPath, [process.env.BW_EXPORT_EVENTS_BD]];
  if (process.platform !== 'win32') return ['bd', []];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
      // bd.exe directly, not through bd.js (bw-vzhd.19): bd.js re-spawns bd.exe without windowsHide, so under a
      // hidden (consoleless) node parent bd.exe opens its own visible console window.
      const exe = path.join(path.dirname(js), 'bd.exe');
      return fs.existsSync(exe) ? [exe, []] : [process.execPath, [js]];
    }
  }
  return ['bd', []];
}

// windowsHide (bw-tkss): capture-and-export.js runs this inside the extension host, which has no console of its own
// on Windows, so each call would otherwise flash a console window over the recording (bw-vzhd.19).
function bd(args, cwd) {
  const [cmd, pre] = bdCommand();
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', shell: false, windowsHide: true });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed: ${r.stderr || (r.error && r.error.message) || `exit ${r.status}`}`);
  return JSON.parse(r.stdout);
}

/**
 * Every bead's `[id, commentTexts[]]` in `workspace`, read through `bd` (every status: closed beads can still carry
 * events), or only the beads in `ids` when given (bw-vzhd.22: a promo shot's own beads, one bd call each, rather
 * than every bead in the workspace).
 */
function readWorkspaceComments(workspace, ids) {
  const beadIds = ids ?? bd(['list', '--all', '--json'], workspace).map((b) => b.id);
  return beadIds.map((id) => {
    const rows = bd(['comments', id, '--json'], workspace);
    // Since bw-kszn `sling` (and other high-frequency events) are lines in the local journal, not Dolt comments:
    // without them a take has no `dispatched` or `running` event (docs/decisions.md, bw-kszn).
    return [id, [...rows.map((r) => (typeof r.text === 'string' ? r.text : '')), ...readJournalLines(workspace, id)]];
  });
}

/** Bead `id`'s local event-journal lines (`<beads dir>/bw-events/<id>.jsonl`), empty when it has none. */
function readJournalLines(workspace, id) {
  try {
    const file = localEvents.eventFile(localEvents.beadsDirOf(workspace), id);
    return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
  } catch {
    return [];
  }
}

function main(argv) {
  const [workspace, metaPath, outPath] = argv;
  if (!workspace || !metaPath || !outPath) {
    process.stderr.write('Usage: node scripts/demo/promo/export-events.js <workspace> <recording-meta.json> <out>\n');
    return 2;
  }
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (e) {
    process.stderr.write(`Cannot read ${metaPath}: ${e.message}\n`);
    return 1;
  }
  if (typeof meta.recordingStart !== 'string' || Number.isNaN(Date.parse(meta.recordingStart))) {
    process.stderr.write(`${metaPath}: recordingStart must be an ISO 8601 timestamp string\n`);
    return 1;
  }
  const beadComments = readWorkspaceComments(workspace);
  const events = buildEventLog(beadComments, meta.recordingStart);
  fs.writeFileSync(outPath, `${JSON.stringify(events, null, 2)}\n`);
  process.stdout.write(`Wrote ${events.length} event(s) to ${outPath}\n`);
  if (events.dropped > 0) {
    process.stderr.write(`Dropped ${events.dropped} duplicate state event(s)\n`);
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseStoredEvent, contractKindsOf, eventsForBead, buildEventLog, readWorkspaceComments, bdCommand };
