#!/usr/bin/env node
'use strict';
/**
 * Harness baseline (bw-hnsm, step 0 of the execution-order sequence): what the cockpit event log says
 * about running many sessions at once -- concurrency bands, conflicts per merge, cost per merged bead,
 * human touches per landed bead. One shot over an issues.jsonl export; no VS Code, no live store.
 *
 *   node scripts/metrics/harness-baseline.js <issues.jsonl> [--out <file.json>]
 *
 * The path is required: this never defaults to the live store (docs/testing.md isolation). The JSON
 * goes to --out, default docs/metrics/harness-baseline-2026-10.json beside the report.
 *
 * Definitions (the report, docs/metrics/harness-baseline-2026-10.md, repeats them with the caveats):
 *  - A session is an interval on one bead: `session` started|resumed -> the next `ended`. One with no
 *    `ended` closes at the first later `state` of needs-merge|merged|failed|queued on that bead, else the
 *    bead's `closed_at`; with none of those it is `unterminated` and left out, never guessed.
 *    Quiet (`went-quiet`) sessions still hold their slot: they are counted as running.
 *  - `runningAtStart` counts the intervals open at a session's start, itself included (an end is exclusive).
 *  - A bead is *merged* when `metadata.merged_commit` is set; it merged at its `state merged` event
 *    (else `closed_at`). It belongs to the band of its last session's `runningAtStart`.
 *  - Stall or failure: a session with a `went-quiet` inside it, or its bead entering `state failed`
 *    from its start to two minutes after its end.
 *  - Verify duration: `re-verify` step started -> ended (the merge queue's check), banded by the number of
 *    sessions running when it started. Ready-to-merged: first `state needs-merge` -> `state merged`.
 *  - Throughput per session: merged beads over the session-hours of the sessions started in the band.
 *  - Human touches: every `verb` event plus every `decision-pick`. Events carry no actor; cockpit
 *    verbs are human-invoked by construction, which is the stand-in.
 */
const fs = require('node:fs');
const path = require('node:path');
const frame = require('./frame.js');
const { withLocalEvents } = require('./local-events.js');

const EVENT_PREFIX = 'bw-event ';
const MAX_SESSIONS_CHANGE = '2026-10-20';
const BANDS = ['1-4', '5-8', '9-12', '13+'];
const CLOSERS = new Set(['needs-merge', 'merged', 'failed', 'queued']);
const FAIL_GRACE_MS = 2 * 60 * 1000;

/** The event a comment carries, or undefined. */
function parseEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  try {
    const b = JSON.parse(text.slice(EVENT_PREFIX.length));
    if (b && typeof b === 'object' && !Array.isArray(b) && b.v === 1 && typeof b.at === 'string' && typeof b.kind === 'string' && !Number.isNaN(Date.parse(b.at))) return b;
  } catch {
    /* not an event */
  }
  return undefined;
}

const round2 = (n) => Math.round(n * 100) / 100;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? round2(sum(xs) / xs.length) : null);
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return round2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}
const HOUR = 3600000;

function bandOf(n) {
  return n <= 4 ? '1-4' : n <= 8 ? '5-8' : n <= 12 ? '9-12' : '13+';
}

/** A bead's events, time-ordered, each tagged with its epoch ms. */
function eventsOf(bead) {
  return (bead.comments || [])
    .map((c) => parseEvent(c && c.text))
    .filter(Boolean)
    .map((e) => ({ ...e, ms: Date.parse(e.at) }))
    .sort((a, b) => a.ms - b.ms);
}

/** Session intervals over every bead, with the running count at each start. */
function reconstructSessions(beads) {
  const sessions = [];
  let unterminated = 0;
  for (const bead of beads) {
    const events = eventsOf(bead);
    let open = null;
    const close = (end) => {
      sessions.push({ bead: bead.id, start: open.ms, end, source: open.source || 'unknown', quiet: open.quiet, closedBy: open.closedBy });
      open = null;
    };
    for (const e of events) {
      if (e.kind === 'session' && (e.edge === 'started' || e.edge === 'resumed')) {
        if (open) {
          open.closedBy = 'next-start';
          close(e.ms);
        }
        open = { ms: e.ms, source: e.source, quiet: 0 };
      } else if (e.kind === 'session' && e.edge === 'went-quiet' && open) {
        open.quiet++;
      } else if (e.kind === 'session' && e.edge === 'ended' && open) {
        open.closedBy = 'ended';
        close(e.ms);
      } else if (e.kind === 'state' && open && CLOSERS.has(e.to) && e.ms > open.ms) {
        open.closedBy = 'state';
        close(e.ms);
      }
    }
    if (open) {
      const closedAt = Date.parse(bead.closed_at || '');
      if (!Number.isNaN(closedAt) && closedAt > open.ms) {
        open.closedBy = 'closed_at';
        close(closedAt);
      } else {
        unterminated++;
      }
    }
  }
  for (const s of sessions) s.runningAtStart = runningAt(sessions, s.start);
  return { sessions, unterminated };
}

/** Intervals open at `ms`: start <= ms < end. */
function runningAt(sessions, ms) {
  return sessions.filter((s) => s.start <= ms && ms < s.end).length;
}

function parseUsage(raw) {
  if (!raw) return null;
  try {
    const u = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return typeof u.total_cost_usd === 'number' ? u.total_cost_usd : null;
  } catch {
    return null;
  }
}

/** Per-bead facts the sections share. */
function analyseBeads(beads, sessions) {
  const lastStart = new Map();
  for (const s of sessions) if (!lastStart.has(s.bead) || lastStart.get(s.bead).start < s.start) lastStart.set(s.bead, s);
  const out = [];
  for (const b of beads) {
    const events = eventsOf(b);
    const meta = b.metadata || {};
    const mergedEvent = events.find((e) => e.kind === 'state' && e.to === 'merged');
    const mergedAtIso = mergedEvent ? mergedEvent.at : b.closed_at || null;
    const needsMerge = events.find((e) => e.kind === 'state' && e.to === 'needs-merge');
    const verifies = [];
    let startedVerify = null;
    for (const e of events) {
      if (e.kind === 'step' && e.step === 're-verify') {
        if (e.edge === 'started') startedVerify = e.ms;
        else if (e.edge === 'ended' && startedVerify !== null) {
          verifies.push({ start: startedVerify, seconds: (e.ms - startedVerify) / 1000 });
          startedVerify = null;
        }
      }
    }
    out.push({
      id: b.id,
      merged: !!meta.merged_commit,
      mergedAt: mergedAtIso,
      week: meta.merged_commit && mergedAtIso ? frame.isoWeek(mergedAtIso) : null,
      cost: parseUsage(meta.dispatch_usage),
      band: lastStart.has(b.id) ? bandOf(lastStart.get(b.id).runningAtStart) : null,
      readyToMergedHours: needsMerge && mergedEvent && mergedEvent.ms >= needsMerge.ms ? (mergedEvent.ms - needsMerge.ms) / HOUR : null,
      needsMergeMs: needsMerge ? needsMerge.ms : null,
      verifies,
      events,
    });
  }
  return out;
}

function buildReport(beads, opts = {}) {
  const { sessions, unterminated } = reconstructSessions(beads);
  const analysed = analyseBeads(beads, sessions);
  const failedBeads = new Map();
  for (const a of analysed) failedBeads.set(a.id, a.events.filter((e) => e.kind === 'state' && e.to === 'failed').map((e) => e.ms));
  for (const s of sessions) {
    s.stalledOrFailed = s.quiet > 0 || (failedBeads.get(s.bead) || []).some((ms) => ms >= s.start && ms <= s.end + FAIL_GRACE_MS);
  }

  // 1. Concurrency, per band.
  const bands = BANDS.map((band) => {
    const ss = sessions.filter((s) => bandOf(s.runningAtStart) === band);
    const mergedHere = analysed.filter((a) => a.merged && a.band === band);
    const verifySeconds = analysed.flatMap((a) => a.verifies).filter((v) => bandOf(runningAt(sessions, v.start)) === band).map((v) => v.seconds);
    const r2mBand = (a) => (a.needsMergeMs === null ? null : bandOf(runningAt(sessions, a.needsMergeMs)));
    const ready = analysed.filter((a) => a.merged && a.readyToMergedHours !== null && r2mBand(a) === band).map((a) => a.readyToMergedHours);
    const costs = mergedHere.map((a) => a.cost).filter((c) => c !== null);
    const sessionHours = sum(ss.map((s) => (s.end - s.start) / HOUR));
    return {
      band,
      sessionsStarted: ss.length,
      sessionHours: round2(sessionHours),
      stallOrFailureRate: ss.length ? round2(ss.filter((s) => s.stalledOrFailed).length / ss.length) : null,
      verifySamples: verifySeconds.length,
      medianVerifySeconds: median(verifySeconds),
      readySamples: ready.length,
      medianReadyToMergedHours: median(ready),
      merged: mergedHere.length,
      costSamples: costs.length,
      costPerMerged: mean(costs),
      mergedPerSessionHour: sessionHours > 0 ? round2(mergedHere.length / sessionHours) : null,
    };
  });

  // 2-4. Weekly.
  const weeks = new Set(analysed.filter((a) => a.week).map((a) => a.week));
  const conflictEvents = analysed.flatMap((a) => a.events.filter((e) => e.kind === 'conflict'));
  const touchEvents = analysed.flatMap((a) => a.events.filter((e) => e.kind === 'verb' || e.kind === 'decision-pick'));
  for (const e of [...conflictEvents, ...touchEvents]) weeks.add(frame.isoWeek(e.at));
  const changeWeek = frame.isoWeek(`${MAX_SESSIONS_CHANGE}T12:00:00Z`);
  const weekly = [...weeks].sort().map((week) => {
    const m = analysed.filter((a) => a.week === week);
    const costs = m.map((a) => a.cost).filter((c) => c !== null);
    const conflicts = conflictEvents.filter((e) => frame.isoWeek(e.at) === week).length;
    const touches = touchEvents.filter((e) => frame.isoWeek(e.at) === week).length;
    return {
      week,
      merged: m.length,
      conflicts,
      conflictsPerMerge: m.length ? round2(conflicts / m.length) : null,
      costSamples: costs.length,
      costPerMerged: mean(costs),
      maxSessionsChange: week === changeWeek,
      humanTouches: touches,
      touchesPerLanded: m.length ? round2(touches / m.length) : null,
    };
  });

  const fileCounts = new Map();
  for (const e of conflictEvents) for (const f of e.files || []) fileCounts.set(f, (fileCounts.get(f) || 0) + 1);
  const conflictFiles = [...fileCounts.entries()].map(([file, count]) => ({ file, count })).sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)).slice(0, opts.topFiles || 10);

  const verbCounts = {};
  for (const e of touchEvents) {
    const k = e.kind === 'verb' ? e.name : 'decision-pick';
    verbCounts[k] = (verbCounts[k] || 0) + 1;
  }

  const ms = sessions.map((s) => s.start);
  return {
    source: opts.source || null,
    maxSessionsChange: MAX_SESSIONS_CHANGE,
    beads: beads.length,
    window: ms.length ? { first: new Date(Math.min(...ms)).toISOString(), last: new Date(Math.max(...ms)).toISOString() } : null,
    sessions: { total: sessions.length, unterminated, bySource: countBy(sessions, (s) => s.source), byClosedBy: countBy(sessions, (s) => s.closedBy), maxRunning: sessions.reduce((m, s) => Math.max(m, s.runningAtStart), 0) },
    bands,
    weekly,
    conflictFiles,
    humanTouchVerbs: verbCounts,
  };
}

function countBy(xs, f) {
  const o = {};
  for (const x of xs) o[f(x)] = (o[f(x)] || 0) + 1;
  return o;
}

const fmt = (v, unit = '') => (v === null || v === undefined ? '-' : `${v}${unit}`);

function render(r) {
  const L = [];
  L.push(`Harness baseline over ${r.beads} beads, ${r.sessions.total} sessions (${r.sessions.unterminated} unterminated, left out), ${r.window ? `${r.window.first.slice(0, 10)} to ${r.window.last.slice(0, 10)}` : 'no sessions'}; peak ${r.sessions.maxRunning} running at a start.`);
  L.push('', '1. Concurrency by band');
  L.push('band   sessions  sess-h  stall/fail  verify-s(n)   ready->merged-h(n)  merged  $/merged(n)   merged/sess-h');
  for (const b of r.bands) {
    L.push([b.band.padEnd(6), String(b.sessionsStarted).padStart(8), String(b.sessionHours).padStart(7), fmt(b.stallOrFailureRate).padStart(10), `${fmt(b.medianVerifySeconds)}(${b.verifySamples})`.padStart(12), `${fmt(b.medianReadyToMergedHours)}(${b.readySamples})`.padStart(19), String(b.merged).padStart(7), `${fmt(b.costPerMerged)}(${b.costSamples})`.padStart(12), fmt(b.mergedPerSessionHour).padStart(10)].join('  '));
  }
  L.push('', '2. Conflict rate per merge, per week');
  for (const w of r.weekly) L.push(`${w.week}  conflicts ${w.conflicts}  merged ${w.merged}  per merge ${fmt(w.conflictsPerMerge)}`);
  L.push('most-conflicting files: ' + (r.conflictFiles.map((f) => `${f.file} (${f.count})`).join(', ') || 'none'));
  L.push('', `3. Cost per merged bead, per week (* = week of the ${r.maxSessionsChange} maxSessions change, 30 to 8)`);
  for (const w of r.weekly) L.push(`${w.week}${w.maxSessionsChange ? '*' : ' '} $${fmt(w.costPerMerged)} per merged bead (${w.costSamples} of ${w.merged} with usage)`);
  L.push('', '4. Human touches per landed bead, per week');
  for (const w of r.weekly) L.push(`${w.week}  touches ${w.humanTouches}  landed ${w.merged}  per landed ${fmt(w.touchesPerLanded)}`);
  L.push('touches by kind: ' + Object.entries(r.humanTouchVerbs).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
  return L.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args[outIdx + 1] : path.join(__dirname, '..', '..', 'docs', 'metrics', 'harness-baseline-2026-10.json');
  const positional = args.filter((a, i) => outIdx < 0 || (i !== outIdx && i !== outIdx + 1));
  if (!positional.length) {
    process.stderr.write('usage: node scripts/metrics/harness-baseline.js <issues.jsonl> [--out file.json]\nThe issues.jsonl path is required; this never reads the live store by default.\n');
    return 2;
  }
  const source = positional[0];
  // bw-kszn: session/verb/step events are local files beside the export, not Dolt comments.
  const beads = withLocalEvents(fs.readFileSync(source, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)), path.dirname(source));
  const report = buildReport(beads, { source });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(render(report) + `\n\nJSON written to ${out}\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv));

module.exports = { parseEvent, reconstructSessions, runningAt, bandOf, median, buildReport, render, BANDS };
