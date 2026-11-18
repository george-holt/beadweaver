#!/usr/bin/env node
'use strict';
/**
 * bd writes per landed bead (bw-cwdx, epic bw-kxaq):
 *
 *   node scripts/metrics/report.js --bd-writes [repo]   (this section alone; `npm run metrics -- <repo>` prints it too)
 *
 * The write budget's number. Counts the `bd <write verb>` phases (src/backend/bdBackend.ts traces every bd spawn as
 * phase `bd <args[0]>`, src/metrics/tracing.ts) of the latency samples in `<home>/metrics/latency/*.jsonl` (the record
 * scripts/metrics/latency.js reads for latency.bd_write). A sample carries the `beadId` it acted on (actionLatency.ts
 * BeginOptions.beadId), so writes group by bead without any change at the writer.
 *
 * "Landed" = closed with `merged_commit` (the merge queue's mark, as report.js's ratingWeeks). "Recent" = the last
 * RECENT_LANDED landed beads that closed at or after the first latency sample (before that nothing was recorded, so a
 * 0 would be a gap, not a measurement). A landed bead with no sample in the record counts 0 writes and is reported as a gap.
 *
 * Known gaps, printed with the figure: (1) only writes made under a traced extension action are in the record, so
 * writes by kit hooks and the dispatcher outside an action are not counted: the figure is a floor; (2) `bd comments` is
 * traced for both a read and `comments add`, so comments are not counted at all; (3) a sample keeps only its longest 20
 * phases (MAX_PHASES).
 *
 * Threshold: scripts/metrics/thresholds.json `bd.writes_per_landed_bead_p95`, evaluated through alerts.js and merged
 * into breaches.json by report.js, so a breach reaches the session-start hook like every other.
 */
const alerts = require('./alerts.js');
const { percentile } = require('./latency.js');

const KEY_MEDIAN = 'bd.writes_per_landed_bead_median';
const KEY_P95 = 'bd.writes_per_landed_bead_p95';
const BD_WRITES_KEYS = new Set([KEY_MEDIAN, KEY_P95]);
/** bd subcommands (phase name `bd <verb>`) that change the store. `comments` is left out: see the header. */
const WRITE_VERBS = new Set(['update', 'create', 'close', 'reopen', 'defer', 'delete', 'rename', 'label', 'dep', 'remember', 'forget', 'set-state', 'comment']);
const RECENT_LANDED = 50;

/** Writes in one sample: its phases named `bd <write verb>`. */
function writesIn(sample) {
  if (!Array.isArray(sample.phases)) return 0;
  let n = 0;
  for (const p of sample.phases) {
    if (!p || typeof p.name !== 'string') continue;
    const m = /^bd (\S+)/.exec(p.name);
    if (m && WRITE_VERBS.has(m[1])) n++;
  }
  return n;
}

/** `Map<beadId, {writes, samples}>` over the samples that name a bead. */
function writesByBead(samples) {
  const by = new Map();
  for (const s of samples) {
    if (typeof s.beadId !== 'string' || !s.beadId) continue;
    const e = by.get(s.beadId) || { writes: 0, samples: 0 };
    e.writes += writesIn(s);
    e.samples += 1;
    by.set(s.beadId, e);
  }
  return by;
}

/** The most recent `limit` landed beads (closed with merged_commit) that closed at or after `since` (ISO, or null for any). */
function recentLanded(beads, since, limit = RECENT_LANDED) {
  const t0 = since ? Date.parse(since) : -Infinity;
  return beads
    .filter((b) => b.status === 'closed' && b.closed_at && b.metadata && b.metadata.merged_commit && Date.parse(b.closed_at) >= t0)
    .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    .slice(0, limit);
}

/** `{n, median, p95, noSample, firstSampleAt, perBead}`; median/p95 are null when no bead landed in the sampled period. */
function analyse(samples, beads, limit = RECENT_LANDED) {
  const times = samples.map((s) => s.at).filter((a) => typeof a === 'string' && !Number.isNaN(Date.parse(a))).sort();
  const firstSampleAt = times[0] || null;
  if (!firstSampleAt) return { n: 0, median: null, p95: null, noSample: 0, firstSampleAt, perBead: [] };
  const by = writesByBead(samples);
  const landed = recentLanded(beads, firstSampleAt, limit);
  const perBead = landed.map((b) => ({ id: b.id, writes: (by.get(b.id) || { writes: 0 }).writes, samples: (by.get(b.id) || { samples: 0 }).samples }));
  const counts = perBead.map((x) => x.writes);
  return { n: perBead.length, median: percentile(counts, 50), p95: percentile(counts, 95), noSample: perBead.filter((x) => x.samples === 0).length, firstSampleAt, perBead };
}

/** The two metrics in alerts.js's shape. */
function alertMetrics(a, window = 'recent landed beads') {
  const gap = a.firstSampleAt ? 'no bead landed since the first latency sample' : 'no latency samples recorded yet';
  const row = (key, label, value) => ({ key, label, window, value, gap: value === null ? gap : null });
  return [row(KEY_MEDIAN, 'bd writes per landed bead, median', a.median), row(KEY_P95, 'bd writes per landed bead, p95', a.p95)];
}

/** `{text, breaches, metrics}`: the printed section, and the breaches to merge (null when no threshold is configured). */
function bdWritesReport(samples, beads, thresholds, { weeksCollected = 0, limit = RECENT_LANDED } = {}) {
  const a = analyse(samples, beads, limit);
  const metrics = alertMetrics(a, `last ${a.n} landed beads`);
  const lines = ['bd writes per landed bead'];
  if (!a.n) lines.push(`  ${a.firstSampleAt ? 'no bead landed since the first latency sample' : 'no latency samples recorded yet'}`);
  else {
    lines.push(`  over the last ${a.n} landed beads since ${a.firstSampleAt}: median ${a.median}, p95 ${a.p95}, max ${Math.max(...a.perBead.map((x) => x.writes))}`);
    lines.push(`  gap: ${a.noSample} of ${a.n} have no latency sample and count 0; kit-hook and dispatcher writes outside a traced action, and comment writes, are not counted (a floor)`);
  }
  const { text, breaches } = alerts.alertsReport(thresholds, metrics, { weeksCollected });
  lines.push(text.trimEnd());
  return { text: lines.join('\n') + '\n', breaches, metrics };
}

module.exports = { KEY_MEDIAN, KEY_P95, BD_WRITES_KEYS, WRITE_VERBS, RECENT_LANDED, writesIn, writesByBead, recentLanded, analyse, alertMetrics, bdWritesReport };
