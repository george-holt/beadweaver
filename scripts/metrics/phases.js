#!/usr/bin/env node
'use strict';
/**
 * Long-term phase/step metrics across beads (bw-ajwn.8, epic bw-ajwn, docs/design/progress.md
 * "Long-term metrics"): median/p90 duration per phase, self-reported Red/Green phases unbacked by
 * an actual failing test run, phases that ran long, repeated rebases and merge retries per bead,
 * and beads whose agent never self-reported a phase at all. Display only -- nothing here blocks a
 * phase, retries a step, or gates a merge; it is read, not acted on (docs/design/progress.md
 * "Self-reported phases are never verification evidence").
 *
 *   node scripts/metrics/phases.js [repoDir] [--json] [--threshold-ms <n>]
 *
 * Inputs: the store (`bd list --all --json --limit 0`, then `bd comments <id> --json` for every
 * bead with comment_count > 0) and the shared test-run log (scripts/test-log.js's runs.jsonl).
 * Both read-only. Phase/step events are bead comments (docs/design/progress.md), one per line,
 * `bw-event <json>` -- the same wire format every other metrics script in this directory reads,
 * narrowed here to the `phase` and `step` kinds. Reimplemented in plain JS rather than requiring
 * src/dispatch/events.ts or model/timeline.ts, so this script runs standalone with no compile
 * step first, the same as scripts/metrics/report.js, flow.js and dora.js.
 */
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const testLog = require('../test-log.js');
const { beadsDirOf, localEventTexts } = require('./local-events.js');

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['phase', 'step']);
const PHASES = ['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'rebase', 'handoff'];
/** "Long thrash in one phase" (docs/design/progress.md): a round number generous enough that it
 * only fires on real thrash, not ordinary variance -- overridable with `--threshold-ms`. */
const DEFAULT_THRESHOLD_MS = 2 * 60 * 60 * 1000;

/** The event a comment carries, or undefined -- same rules as src/dispatch/events.ts's
 * parseEvent, narrowed to the two kinds this module reads. */
function parseEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  let b;
  try {
    b = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return undefined;
  if (b.v !== 1 || typeof b.at !== 'string' || typeof b.kind !== 'string' || !KINDS.has(b.kind)) return undefined;
  if (b.kind === 'phase' && (typeof b.phase !== 'string' || !PHASES.includes(b.phase))) return undefined;
  if (b.kind === 'step' && (typeof b.step !== 'string' || (b.edge !== 'started' && b.edge !== 'ended'))) return undefined;
  return b;
}

/** One bead's phase/step events, oldest first; a malformed or foreign comment contributes nothing. */
function eventsFromComments(texts) {
  return (texts || []).flatMap((t) => parseEvent(t) || []).sort((a, b) => a.at.localeCompare(b.at));
}

const atMs = (iso) => Date.parse(iso);

// ---------------------------------------------------------------------------
// Per-bead timeline: a phase entry's duration runs to whatever starts next -- a later phase, a
// step, or a test run -- the same rule as src/dispatch/model/timeline.ts's timelineOf.
// ---------------------------------------------------------------------------

/** One bead's phase/step events plus its own runs.jsonl rows, merged into start-ordered entries. */
function timelineEntries(events, runs) {
  const entries = [];
  for (const e of events) {
    if (e.kind === 'phase') {
      entries.push({ startedAt: e.at, kind: 'phase', phase: e.phase, ac: e.ac, behavior: e.behavior });
    } else if (e.kind === 'step' && e.edge === 'started') {
      entries.push({ startedAt: e.at, kind: 'step', step: e.step });
    }
  }
  for (const r of runs) {
    entries.push({ startedAt: new Date(atMs(r.at) - (r.durationMs || 0)).toISOString(), kind: 'test-run' });
  }
  return entries.sort((a, b) => atMs(a.startedAt) - atMs(b.startedAt));
}

/** Every phase entry's duration, to the next entry's start; `durationMs` is undefined (open) when
 * nothing on the merged timeline follows it. */
function phaseDurationEntries(entries) {
  const out = [];
  entries.forEach((e, i) => {
    if (e.kind !== 'phase') return;
    const next = entries[i + 1];
    out.push({ phase: e.phase, ac: e.ac, behavior: e.behavior, startedAt: e.startedAt, durationMs: next ? atMs(next.startedAt) - atMs(e.startedAt) : undefined });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Red/Green self-report integrity: a window bounded by this bead's own phase reports (not steps
// or test runs -- those are exactly what is being searched for inside the window).
// ---------------------------------------------------------------------------

/** Runs (this bead's own) with `at` in `[startIso, endIso)`; either bound may be null for "open". */
function runsInWindow(runs, startIso, endIso) {
  const startAt = startIso === null ? -Infinity : atMs(startIso);
  const endAt = endIso === null ? Infinity : atMs(endIso);
  return runs.filter((r) => {
    const t = atMs(r.at);
    return t >= startAt && t < endAt;
  });
}

/** Greens with no failing run in the window before them (the previous phase report to this
 * green) -- declared green without ever demonstrating the failure it is supposed to follow. */
function greensWithoutFailingRun(beadId, phaseEvents, runs) {
  const out = [];
  phaseEvents.forEach((e, i) => {
    if (e.phase !== 'green') return;
    const prev = phaseEvents[i - 1];
    const windowStart = prev ? prev.at : null;
    if (!runsInWindow(runs, windowStart, e.at).some((r) => r.failed > 0)) {
      out.push({ bead: beadId, ac: e.ac, behavior: e.behavior, at: e.at });
    }
  });
  return out;
}

/** Reds with no failing run at all in their own window (this red report to the next phase
 * report) -- declared red with no actual failing test run ever recorded to back it. */
function redsWithoutFailingRun(beadId, phaseEvents, runs) {
  const out = [];
  phaseEvents.forEach((e, i) => {
    if (e.phase !== 'red') return;
    const next = phaseEvents[i + 1];
    const windowEnd = next ? next.at : null;
    if (!runsInWindow(runs, e.at, windowEnd).some((r) => r.failed > 0)) {
      out.push({ bead: beadId, ac: e.ac, behavior: e.behavior, at: e.at });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Rebase/retry counts and unreported beads.
// ---------------------------------------------------------------------------

/** Rebases: a self-reported `rebase` phase, or an observed `rebase` step starting. Merge retries:
 * each re-verify step beyond the first -- the first verify attempt is not itself a retry. */
function rebaseAndRetryCounts(events) {
  const rebases = events.filter((e) => (e.kind === 'phase' && e.phase === 'rebase') || (e.kind === 'step' && e.step === 'rebase' && e.edge === 'started')).length;
  const reverifyStarts = events.filter((e) => e.kind === 'step' && e.step === 're-verify' && e.edge === 'started').length;
  return { rebases, mergeRetries: Math.max(0, reverifyStarts - 1) };
}

/** A bead the system observed stepping through work (at least one `step` event) but whose agent
 * never self-reported a single phase -- it is not calling bw-phase.js. */
function hasNoReportedPhases(events) {
  return events.some((e) => e.kind === 'step') && !events.some((e) => e.kind === 'phase');
}

// ---------------------------------------------------------------------------
// Aggregation.
// ---------------------------------------------------------------------------

function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Nearest-rank p90: the smallest value at or above which 90% of the samples fall. */
function p90(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)];
}

/**
 * Every pattern this module reports, over `{beads, comments, runs}` (bd list rows, `{id: [comment
 * text]}` for beads with events, and every runs.jsonl row across all beads). Pure and read-only.
 */
function phasesReport({ beads, comments = {}, runs = [] }, { thresholdMs = DEFAULT_THRESHOLD_MS } = {}) {
  const runsByBead = new Map();
  for (const r of runs) {
    if (!r || typeof r.bead !== 'string') continue;
    runsByBead.set(r.bead, (runsByBead.get(r.bead) || []).concat(r));
  }

  const durationSamples = new Map(PHASES.map((p) => [p, []]));
  const greens = [];
  const reds = [];
  const overThreshold = [];
  const retryCounts = [];
  const noReport = [];

  for (const b of beads || []) {
    const events = eventsFromComments(comments[b.id]);
    if (!events.length) continue;

    const phaseEvents = events.filter((e) => e.kind === 'phase');
    const beadRuns = runsByBead.get(b.id) || [];
    const entries = timelineEntries(events, beadRuns);

    for (const d of phaseDurationEntries(entries)) {
      if (d.durationMs === undefined) continue;
      durationSamples.get(d.phase).push(d.durationMs);
      if (d.durationMs > thresholdMs) {
        overThreshold.push({ bead: b.id, phase: d.phase, ac: d.ac, behavior: d.behavior, durationMs: d.durationMs });
      }
    }

    greens.push(...greensWithoutFailingRun(b.id, phaseEvents, beadRuns));
    reds.push(...redsWithoutFailingRun(b.id, phaseEvents, beadRuns));

    const { rebases, mergeRetries } = rebaseAndRetryCounts(events);
    if (rebases > 0 || mergeRetries > 0) retryCounts.push({ bead: b.id, rebases, mergeRetries });

    if (hasNoReportedPhases(events)) noReport.push(b.id);
  }

  const phaseDurations = {};
  for (const p of PHASES) {
    const xs = durationSamples.get(p);
    phaseDurations[p] = { n: xs.length, medianMs: median(xs), p90Ms: p90(xs) };
  }

  overThreshold.sort((a, b) => b.durationMs - a.durationMs);
  retryCounts.sort((a, b) => b.rebases + b.mergeRetries - (a.rebases + a.mergeRetries) || a.bead.localeCompare(b.bead));
  noReport.sort();

  return {
    phaseDurations,
    greensWithoutFailingRun: greens,
    redsWithoutFailingRun: reds,
    phasesOverThreshold: overThreshold,
    rebaseRetryCounts: retryCounts,
    beadsWithNoReportedPhases: noReport,
  };
}

// ---------------------------------------------------------------------------
// Rendering and CLI.
// ---------------------------------------------------------------------------

function fmtMs(ms) {
  if (ms === null || ms === undefined) return 'no data';
  const mins = ms / 60000;
  return mins < 60 ? `${mins.toFixed(1)}m` : `${(mins / 60).toFixed(1)}h`;
}

function renderReport(result, thresholdMs = DEFAULT_THRESHOLD_MS) {
  const lines = ['phase durations (median / p90, n):'];
  for (const p of PHASES) {
    const d = result.phaseDurations[p];
    lines.push(`  ${p}: ${d.n ? `${fmtMs(d.medianMs)} / ${fmtMs(d.p90Ms)}` : 'no data'} (n=${d.n})`);
  }
  lines.push(`greens with no failing run before them: ${result.greensWithoutFailingRun.length}`);
  for (const g of result.greensWithoutFailingRun) lines.push(`  ${g.bead}${g.ac ? ` ${g.ac}.${g.behavior}` : ''} at ${g.at}`);
  lines.push(`reds with no failing run at all: ${result.redsWithoutFailingRun.length}`);
  for (const r of result.redsWithoutFailingRun) lines.push(`  ${r.bead}${r.ac ? ` ${r.ac}.${r.behavior}` : ''} at ${r.at}`);
  lines.push(`phases over ${fmtMs(thresholdMs)}: ${result.phasesOverThreshold.length}`);
  for (const o of result.phasesOverThreshold) lines.push(`  ${o.bead} ${o.phase}${o.ac ? ` ${o.ac}.${o.behavior}` : ''}: ${fmtMs(o.durationMs)}`);
  lines.push(`rebase/merge retry counts per bead: ${result.rebaseRetryCounts.length}`);
  for (const r of result.rebaseRetryCounts) lines.push(`  ${r.bead}: ${r.rebases} rebase(s), ${r.mergeRetries} merge retr(y/ies)`);
  lines.push(`beads with no reported phases (agents not reporting): ${result.beadsWithNoReportedPhases.length}`);
  for (const id of result.beadsWithNoReportedPhases) lines.push(`  ${id}`);
  return lines.join('\n') + '\n';
}

/** runs.jsonl rows, skipping torn or malformed lines; `[]` when the file does not exist yet. */
function loadRuns(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object' && typeof o.bead === 'string' && typeof o.at === 'string' && typeof o.failed === 'number') rows.push(o);
    } catch {
      /* skip a torn line */
    }
  }
  return rows;
}

function bd(repoDir, args) {
  const r = spawnSync('bd', args, { cwd: repoDir, encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32' /* bd is a .cmd shim there */ });
  if (r.status !== 0) throw new Error(`bd ${args[0]} failed in ${repoDir}: ${(r.stderr || '').split('\n')[0]}`);
  return JSON.parse(r.stdout);
}

/** `{beads, comments}` from the live store: every bead, and the comment text of every bead that
 * has at least one (bd list's own comment_count), so a bead with none is never queried for them. */
function loadStore(repoDir) {
  const beads = bd(repoDir, ['list', '--all', '--json', '--limit', '0']);
  const comments = {};
  for (const b of beads) {
    const shared = b.comment_count > 0 ? bd(repoDir, ['comments', b.id, '--json']).map((c) => c.text) : [];
    // bw-kszn: phase/step events are local files (src/backend/localEvents.ts), not Dolt comments.
    const all = [...shared, ...localEventTexts(beadsDirOf(repoDir), b.id)];
    if (all.length) comments[b.id] = all;
  }
  return { beads, comments };
}

function parseArgs(argv) {
  let repoDir = process.cwd();
  let json = false;
  let thresholdMs = DEFAULT_THRESHOLD_MS;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--threshold-ms') thresholdMs = Number(argv[++i]);
    else rest.push(argv[i]);
  }
  if (rest.length) repoDir = rest[0];
  return { repoDir, json, thresholdMs };
}

if (require.main === module) {
  const { repoDir, json, thresholdMs } = parseArgs(process.argv.slice(2));
  const { beads, comments } = loadStore(repoDir);
  const runs = loadRuns(testLog.sharedLogFile(repoDir));
  const result = phasesReport({ beads, comments, runs }, { thresholdMs });
  console.log(json ? JSON.stringify(result, null, 2) : renderReport(result, thresholdMs));
}

module.exports = {
  PHASES,
  DEFAULT_THRESHOLD_MS,
  parseEvent,
  eventsFromComments,
  timelineEntries,
  phaseDurationEntries,
  runsInWindow,
  greensWithoutFailingRun,
  redsWithoutFailingRun,
  rebaseAndRetryCounts,
  hasNoReportedPhases,
  median,
  p90,
  phasesReport,
  renderReport,
  loadRuns,
  loadStore,
  parseArgs,
};
