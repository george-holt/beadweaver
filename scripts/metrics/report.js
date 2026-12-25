#!/usr/bin/env node
'use strict';
/**
 * Weekly attention report (bw-vayz.5): manual (/bead) and dispatched beads side by side, per ISO week.
 *
 *   npm run metrics -- <repo>...
 *   npm run metrics -- --guards <transcript-dir>...   (guard-friction report; see scripts/metrics/guards.js)
 *   node scripts/metrics/report.js --failures [repo]           (failure classes and their cost; failures.js)
 *   node scripts/metrics/report.js --efficiency [repo] [--all] (waste, unit cost, value, attention; efficiency.js)
 *   npm run metrics -- --tests [repo] [--runs <runs.jsonl>] [--transcripts <file-or-dir>...]  (test-run cost per tier; tests.js)
 *   node scripts/metrics/report.js --bd-writes [repo]           (bd writes per landed bead; bdWrites.js)
 *   node scripts/metrics/report.js [--store [repo]]             (bead store commits, MB, integrity-check seconds; store.js, bw-wdyn)
 *   node scripts/metrics/report.js --validation [repo] [--since <iso>]  (what the validation loop costs and catches; validation.js, bw-tfwx.15)
 *   npm run metrics -- --verify-causes [repo] [--week YYYY-Www] [--check handoff] [--since <iso>]  (one week's failed verify checks by cause; verifyCauses)
 *
 * Reads each repo's store (`bd list --all --json`; one `bd export --all` for every bead's comments),
 * the bw-event comments (docs/design/conventions.md "Event log") and the transcript windows of
 * scripts/metrics/transcripts.js. Read-only. Prints aggregates only: no transcript text, bead title,
 * description or comment text.
 *
 * Definitions. Path: dispatched when the bead has dispatch_sling or dispatch_session metadata or a sling
 * event, else manual. Week: of closed_at for a landed (closed) bead; an unlanded bead sits in the week of
 * its sling event, else started_at, else created_at. Per-bead columns (touches, denials, cost) average
 * over the landed beads that have transcript windows. Counts (unprompted, stuck, releases, verify fails)
 * are week totals over landed beads. Touches: manual = human turns; dispatched = verb events plus human
 * turns. Unprompted = verb events with prompted:false; stuck = unprompted + reconcile events that rescue a stuck
 * bead (not ROUTINE_RECONCILE's flips, cleanup and migrations, bw-jbnb.14). Releases =
 * windows closed by bd-session-release. Land rate (dispatched) = landed / all dispatched beads of the week.
 * Hours: from the sling event (dispatched) or started_at to the first state:needs-merge event, and to
 * closed_at; medians. A column with nothing to compute from prints "no data"; a "~" after a cost marks
 * an approximate transcript split.
 *
 * bw-vayz.7 additions. Attempts (per landed bead) = 1 + dispatch_retry_count + the larger of releases and
 * extra claim sessions (windows - 1); dispatched averages over all landed beads, manual over those with
 * windows. Reset causes: failure_reason metadata of landed dispatched beads bucketed empty / rebase / push /
 * rerun / other (the text is never printed). Stalls = tool results the user or permission layer stopped
 * (permission prompt, user rejection; not hook denials), from transcripts, per bead with windows.
 * Manual touches = human turns inside the window plus those since the previous window closed (or session
 * start) before the claim. Zero-turn = share of windows with no human turn in or before them. Besides the
 * weekly table, "by path" sums all weeks and "dispatched beads" lists every dispatched bead by id.
 *
 * bw-gmcr addition: "experience rating" prints, per ISO week of close, the `dx_rating` distribution and
 * `dx_note` text of every bead that actually landed through the merge queue (carries `merged_commit`); a
 * merge with no rating counts as a gap rather than being dropped. See `ratingReport`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readFiles } = require('./transcripts.js');
const frame = require('./frame.js');
const alerts = require('./alerts.js');
const flow = require('./flow.js');
const localEvents = require('./local-events.js');
const dora = require('./dora.js');

/** docs/metrics/delivery-weeks.jsonl, relative to this file's location in scripts/metrics/. */
const DELIVERY_WEEKS_DOCS_FILE = path.join(__dirname, '..', '..', 'docs', 'metrics', 'delivery-weeks.jsonl');
/** bw-fukq's reconstructed outputs: docs/metrics/backfill/. */
const BACKFILL_DOCS_DIR = path.join(__dirname, '..', '..', 'docs', 'metrics', 'backfill');
/** The first baseline page (bw-urbg). */
const BASELINE_DOC_FILE = path.join(__dirname, '..', '..', 'docs', 'metrics', 'baseline-delivery-2026-10.md');
/** The order the regimes (bw-urbg, below) render in -- oldest first. */
const REGIME_ORDER = ['manual-only', 'early dispatch', 'merge queue'];

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state']);
/** Reconcile rules (src/dispatch/reconcile.ts ReconcileKind) that are routine, not a rescue of a stuck bead
 * (bw-jbnb.14): R8's session waiting/busy flips, cleanup after a bead landed, and one-time label migrations.
 * `stuck` leaves them out; every other rule, including a retired or unknown one, counts. */
const ROUTINE_RECONCILE = new Set(['session-waiting', 'session-busy', 'retry-cleanup', 'mark-cleanup-pending', 'migrate-waiting', 'migrate-retrying', 'migrate-manual']);
const NO_DATA = 'no data';
const COLUMNS = ['week', 'path', 'landed', 'touches/bead', 'unprompted', 'stuck', 'releases', 'attempts/bead', 'land rate', 'verify fails', 'h to ready', 'h to closed', 'denials/bead', 'stalls/bead', 'zero-turn', 'cost/bead'];
const PATH_COLUMNS = ['path', 'landed', 'attempts/bead', 'stalls/bead', 'denials/bead', 'zero-turn', 'touches/bead', 'reset causes'];
const BEAD_COLUMNS = ['bead', 'landed', 'attempts', 'retries', 'releases', 'stalls', 'denials', 'human turns'];
const RATING_COLUMNS = ['week', 'merges', 'rated', 'avg', '1', '2', '3', '4', '5', 'unrated'];

/** Bucket of a failure_reason (free text, never printed): what kind of reset it records. `empty` (bw-zttx.2):
 * the merge queue found the bead branch adds nothing to main, 12 of the 14 W42-W43 resets that were `other`. */
function causeOf(reason) {
  const t = String(reason || '').toLowerCase();
  if (t.includes('adds nothing to main')) return 'empty';
  if (t.includes('rebase')) return 'rebase';
  if (t.includes('push')) return 'push';
  if (/re-?run|verif|test/.test(t)) return 'rerun';
  return 'other';
}

/** The event a comment carries, or undefined (same rules as parseEvent in src/dispatch/events.ts). */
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
  return b;
}

/** ISO-8601 week of an instant, "YYYY-Www" (UTC). */
function isoWeek(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const year = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const fixed = (n, d) => (n === null ? NO_DATA : n.toFixed(d));

function analyse(bead, comments, wins) {
  const events = (comments || []).flatMap((t) => parseEvent(t) || []).sort((a, b) => a.at.localeCompare(b.at));
  const meta = bead.metadata || {};
  const sling = events.find((e) => e.kind === 'sling');
  const dispatched = !!(meta.dispatch_sling || meta.dispatch_session || sling);
  const landed = bead.status === 'closed' && !!bead.closed_at;
  const winStarts = wins.map((w) => ms(w.startTs)).filter((n) => !Number.isNaN(n));
  const start = ms(sling && sling.at) || ms(bead.started_at) || (winStarts.length ? Math.min(...winStarts) : NaN);
  const ready = events.find((e) => e.kind === 'state' && e.to === 'needs-merge');
  const when = landed ? bead.closed_at : (sling && sling.at) || bead.started_at || bead.created_at;
  const costed = wins.filter((w) => typeof w.costUSD === 'number');
  const releases = wins.filter((w) => w.closedBy === 'bd-session-release').length;
  const retries = Number(meta.dispatch_retry_count) || 0;
  return {
    id: bead.id,
    retries,
    attempts: 1 + retries + Math.max(releases, wins.length - 1, 0),
    cause: meta.failure_reason ? causeOf(meta.failure_reason) : null,
    stalls: sum(wins.map((w) => w.permissionStalls || 0)),
    preTurns: sum(wins.map((w) => w.preTurns || 0)),
    windows: wins.length,
    zeroWindows: wins.filter((w) => w.humanTurns + (w.preTurns || 0) === 0).length,
    dispatched,
    landed,
    week: when ? isoWeek(when) : null,
    events,
    hasWins: wins.length > 0,
    humanTurns: sum(wins.map((w) => w.humanTurns)),
    denials: sum(wins.map((w) => w.hookDenials)),
    releases,
    cost: costed.length ? sum(costed.map((w) => w.costUSD)) : null,
    approx: costed.some((w) => w.costBasis !== 'exact'),
    hToReady: ready && !Number.isNaN(start) ? (ms(ready.at) - start) / 3600000 : null,
    hToClosed: landed && !Number.isNaN(start) ? (ms(bead.closed_at) - start) / 3600000 : null,
    // the instant this bead is classified by -- weeklyGroups buckets it by ISO week, bw-urbg's
    // regimeAgentGroups buckets the same instant into a regime instead.
    whenIso: when || null,
  };
}

function summarise(week, pathName, items) {
  const landed = items.filter((i) => i.landed);
  const withWins = landed.filter((i) => i.hasWins);
  const evs = landed.flatMap((i) => i.events);
  const hasEvents = evs.length > 0;
  const disp = pathName === 'dispatched';
  const verbs = evs.filter((e) => e.kind === 'verb');
  const unprompted = verbs.filter((e) => e.prompted === false).length;

  let touches = null;
  if (!disp) touches = withWins.length ? sum(withWins.map((i) => i.humanTurns + i.preTurns)) / withWins.length : null;
  else if (hasEvents) touches = (verbs.length + sum(withWins.map((i) => i.humanTurns))) / landed.length;

  const fails = {};
  for (const e of evs) if (e.kind === 'verify') for (const n of e.failed || []) fails[n] = (fails[n] || 0) + 1;
  const failText = Object.keys(fails).sort().map((n) => `${n}:${fails[n]}`).join(' ');
  const costed = withWins.filter((i) => i.cost !== null);
  const cost = mean(costed.map((i) => i.cost));
  // attempts: dispatched beads carry retry metadata whether or not a transcript exists; manual ones only have windows
  const attempts = mean((disp ? landed : withWins).map((i) => i.attempts));
  const windowCount = sum(withWins.map((i) => i.windows));
  const causes = {};
  for (const i of landed) if (i.cause) causes[i.cause] = (causes[i.cause] || 0) + 1;
  const causeText = Object.keys(causes).sort().map((c) => `${c}:${causes[c]}`).join(' ');

  const hToClosedSamples = landed.map((i) => i.hToClosed).filter((n) => n !== null);
  const landRatePct = disp ? (100 * landed.length) / items.length : null;
  const hToClosedMedian = median(hToClosedSamples);

  return {
    week,
    path: pathName,
    landed: String(landed.length),
    'touches/bead': fixed(touches, 1),
    unprompted: disp && hasEvents ? String(unprompted) : NO_DATA,
    stuck: disp && hasEvents ? String(unprompted + evs.filter((e) => e.kind === 'reconcile' && !ROUTINE_RECONCILE.has(e.rule)).length) : NO_DATA,
    releases: withWins.length ? String(sum(landed.map((i) => i.releases))) : NO_DATA,
    'attempts/bead': fixed(attempts, 1),
    'land rate': disp ? `${Math.round(landRatePct)}%` : NO_DATA,
    'verify fails': disp && evs.some((e) => e.kind === 'verify') ? failText || 'none' : NO_DATA,
    'h to ready': fixed(median(landed.map((i) => i.hToReady).filter((n) => n !== null)), 1),
    'h to closed': fixed(hToClosedMedian, 1),
    'denials/bead': fixed(mean(withWins.map((i) => i.denials)), 1),
    'stalls/bead': fixed(mean(withWins.map((i) => i.stalls)), 1),
    'zero-turn': windowCount ? `${Math.round((100 * sum(withWins.map((i) => i.zeroWindows))) / windowCount)}%` : NO_DATA,
    'reset causes': disp ? causeText || 'none' : NO_DATA,
    'cost/bead': cost === null ? NO_DATA : cost.toFixed(2) + (costed.some((i) => i.approx) ? '~' : ''),
    // frame metadata (bw-mjrs): sample sizes behind 'land rate' and 'h to closed', for frameRowsFor.
    _landRateN: items.length,
    _landRateCount: landed.length,
    _hToClosedN: hToClosedSamples.length,
    // raw numeric values (bw-bfgh), for alertMetricsFor -- the table above prints these formatted/rounded.
    _landRateValue: landRatePct,
    _hToClosedValue: hToClosedMedian,
  };
}

/** The AI-agent weekly rows (bw-vayz, bw-vzgs) carried onto the report frame (bw-mjrs): 'land
 * rate' (quality) beside 'h to closed' (speed), one pair per dispatched week. `kind: 'raw'` passes
 * through the values already computed above unchanged -- this report predates the frame's n < 5
 * count-vs-percentage rule, and moving its existing columns onto the frame must not change what they
 * already print (see bw-mjrs's acceptance criteria). */
function frameRowsFor(row) {
  if (row.path !== 'dispatched') return [];
  return [
    {
      key: 'ai.land_rate',
      label: 'land rate',
      window: row.week,
      kind: 'raw',
      value: row['land rate'],
      n: row._landRateN,
      count: row._landRateCount,
      of: row._landRateN,
      definition: 'landed dispatched beads of the week / all dispatched beads of the week',
      gaps: ['the manual path tracks every started bead to completion, so it has no land rate'],
      pairKey: 'ai.h_to_closed',
    },
    {
      key: 'ai.h_to_closed',
      label: 'h to closed',
      window: row.week,
      kind: 'raw',
      value: row['h to closed'],
      n: row._hToClosedN,
      definition: 'median hours from sling (or claim) to bead close, over landed dispatched beads with a known start',
      gaps: ['a landed bead with no transcript window and no sling/started_at timestamp contributes no sample'],
    },
  ];
}

/** Per-(week, path) analysed beads, grouped the same way for the report table and for the frame rows. */
function weeklyGroups({ beads, comments = {}, windows = [] }) {
  const winsOf = new Map();
  for (const w of windows) winsOf.set(w.beadId, (winsOf.get(w.beadId) || []).concat(w));
  const groups = new Map();
  for (const b of beads) {
    const a = analyse(b, comments[b.id], winsOf.get(b.id) || []);
    if (!a.week) continue;
    const key = `${a.week}\t${a.dispatched ? 'dispatched' : 'manual'}`;
    groups.set(key, (groups.get(key) || []).concat(a));
  }
  return groups;
}

/** The AI-agent frame rows (bw-mjrs) for every dispatched week found in this data -- 'land rate'
 * paired with 'h to closed', unchanged from what `report()` already prints for that week. */
function aiFrameRows(data) {
  const groups = weeklyGroups(data);
  return [...groups.keys()]
    .sort()
    .map((k) => summarise(...k.split('\t'), groups.get(k)))
    .flatMap(frameRowsFor);
}

/** The same two AI-agent metrics as frameRowsFor, as raw numbers for scripts/metrics/alerts.js (a
 * threshold compares against a value, not a formatted string) -- a metric with no value this week is
 * a data gap, not nothing to check (bw-bfgh). */
function alertMetricsFor(row) {
  if (row.path !== 'dispatched') return [];
  return [
    { key: 'ai.land_rate', label: 'land rate', window: row.week, value: row._landRateValue, gap: row._landRateValue === null ? 'no dispatched beads started or landed this week' : null },
    { key: 'ai.h_to_closed', label: 'h to closed', window: row.week, value: row._hToClosedValue, gap: row._hToClosedValue === null ? 'no landed dispatched bead with a known start this week' : null },
  ];
}

/** This run's alert metrics (bw-bfgh): only the most recent dispatched week in `data`, since alerts
 * watch the current state of delivery, not history already frozen into the report. `[]` when no
 * dispatched week is present at all. */
function latestAlertMetrics(data) {
  const groups = weeklyGroups(data);
  const dispWeeks = [...groups.keys()].filter((k) => k.endsWith('\tdispatched')).sort();
  if (!dispWeeks.length) return [];
  const latest = dispWeeks[dispWeeks.length - 1];
  return alertMetricsFor(summarise(...latest.split('\t'), groups.get(latest)));
}

/**
 * Experience rating (bw-gmcr): per ISO week of close, every bead carrying `merged_commit` (so only
 * an actual merge-queue landing counts, not a close by any other path) groups its `dx_rating`
 * (1-5, optional) into a distribution, with its own `dx_note` (optional free text, printed as-is --
 * unlike the rest of this report, the note is written by the human for this report to show, not
 * transcript or bead-description text) listed underneath. A merge with no `dx_rating` is counted as
 * `unrated`, a data gap rather than a dropped sample (docs/design/delivery-metrics.md "Honesty layer").
 */
function ratingWeeks(beads) {
  const weeks = new Map();
  for (const b of beads) {
    const meta = b.metadata || {};
    if (b.status !== 'closed' || !b.closed_at || !meta.merged_commit) continue;
    const week = isoWeek(b.closed_at);
    const entry = weeks.get(week) || { merges: 0, counts: [0, 0, 0, 0, 0], notes: [] };
    entry.merges += 1;
    const rating = Number(meta.dx_rating);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) entry.counts[rating - 1] += 1;
    const note = typeof meta.dx_note === 'string' ? meta.dx_note.trim() : '';
    if (note) entry.notes.push(`${b.id}: ${note}`);
    weeks.set(week, entry);
  }
  return weeks;
}

function ratingReport(beads) {
  const weeks = ratingWeeks(beads);
  if (!weeks.size) return 'experience rating\nno merges\n';
  const weekKeys = [...weeks.keys()].sort();
  const rows = weekKeys.map((week) => {
    const { merges, counts } = weeks.get(week);
    const rated = sum(counts);
    const avg = rated ? (sum(counts.map((c, i) => c * (i + 1))) / rated).toFixed(1) : NO_DATA;
    const r = { week, merges: String(merges), rated: String(rated), avg, unrated: String(merges - rated) };
    counts.forEach((c, i) => (r[String(i + 1)] = String(c)));
    return r;
  });
  const gaps = weekKeys.filter((week) => weeks.get(week).merges > sum(weeks.get(week).counts)).map((week) => {
    const { merges, counts } = weeks.get(week);
    return `  gap: ${merges - sum(counts)} of ${merges} merge(s) in ${week} have no rating`;
  });
  const notes = weekKeys.flatMap((week) => weeks.get(week).notes.map((n) => `  ${week} ${n}`));
  return ['experience rating', render(RATING_COLUMNS, rows), ...gaps, 'notes', notes.length ? notes.join('\n') : '  (none)'].join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Baseline (bw-urbg): backfilled (bw-fukq) deploys and bug attributions beside live data, split
// at the regimes the store itself names rather than averaged across them. docs/design/delivery-
// metrics.md's "Baseline" section (filled in by this bead) has the Why.
// ---------------------------------------------------------------------------

/** A jsonl file's rows, skipping torn lines; [] when the file does not exist. */
function readJsonl(file) {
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
      rows.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return rows;
}

/** The instant a bead was slung or claimed into a dispatch session: `dispatch_sling`'s own
 * "<iso>/r<n>" prefix, else `dispatch_started_at`; null for a bead never dispatched. */
function dispatchAt(bead) {
  const meta = bead.metadata || {};
  const sling = meta.dispatch_sling;
  if (typeof sling === 'string') {
    const m = /^([^/]+)/.exec(sling);
    if (m && m[1]) return m[1];
  }
  return meta.dispatch_started_at || null;
}

/** The regime switch dates (bw-fukq): the first bead ever dispatched (sling or claim), and the
 * first bead ever to carry a `merged_commit` (by its own `closed_at`) -- the two points the store
 * itself marks as "the dispatcher started" and "the merge queue started," derived from the data
 * rather than recalled from memory. Either is null when that switch has not happened yet. */
function regimeDates(beads) {
  const dispatchTimes = beads.map(dispatchAt).filter(Boolean).sort();
  const mergedTimes = beads
    .filter((b) => b.metadata && b.metadata.merged_commit && b.closed_at)
    .map((b) => b.closed_at)
    .sort();
  return { firstDispatch: dispatchTimes[0] || null, firstMergedCommit: mergedTimes[0] || null };
}

/** Which regime (REGIME_ORDER) an instant falls in, given `regimeDates()`'s switch points. null
 * (no timestamp to classify, or an unparseable one) is never guessed into a regime. */
function regimeOf(iso, dates) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  if (dates.firstMergedCommit && t >= Date.parse(dates.firstMergedCommit)) return 'merge queue';
  if (dates.firstDispatch && t >= Date.parse(dates.firstDispatch)) return 'early dispatch';
  return 'manual-only';
}

/** A human-readable date range for a regime heading. */
function regimeRangeLabel(regime, dates) {
  if (regime === 'manual-only') return dates.firstDispatch ? `until ${dates.firstDispatch}` : 'the whole history (no dispatch yet)';
  if (regime === 'early dispatch') return `${dates.firstDispatch} – ${dates.firstMergedCommit || '(no merge queue yet)'}`;
  return `${dates.firstMergedCommit} – now`;
}

/** Per-(regime, path) analysed beads -- regimeAgentGroups' counterpart to weeklyGroups(), bucketed
 * by regime (regimeOf) instead of ISO week. */
function regimeAgentGroups({ beads, comments = {}, windows = [] }, dates) {
  const winsOf = new Map();
  for (const w of windows) winsOf.set(w.beadId, (winsOf.get(w.beadId) || []).concat(w));
  const groups = new Map();
  for (const b of beads) {
    const a = analyse(b, comments[b.id], winsOf.get(b.id) || []);
    const regime = regimeOf(a.whenIso, dates);
    if (!regime) continue;
    const key = `${regime}\t${a.dispatched ? 'dispatched' : 'manual'}`;
    groups.set(key, (groups.get(key) || []).concat(a));
  }
  return groups;
}

/** Fills in `caused_by` for a bug that has none, from bw-fukq's reviewed
 * docs/metrics/backfill/bug-attribution.jsonl rows -- without writing anything back to the live
 * store (that write, `check-attribution.js --apply`, is a human-run, human-gated step of bw-fukq,
 * not this report). A bug already carrying its own `caused_by` metadata keeps it unchanged: a live
 * value always wins over a reconstructed one. Returns the (shallow-copied where changed) beads
 * plus how many bugs were filled in from the backfill, so the caller can mark those values
 * reconstructed rather than presenting them as live. */
function augmentBugsWithAttribution(beads, attributionRows) {
  const causedByOf = new Map((attributionRows || []).filter((r) => r && r.caused_by).map((r) => [r.bug, r.caused_by]));
  let reconstructedCount = 0;
  const augmented = beads.map((b) => {
    // bd's own `--json` output names this field `issue_type`, not `type` -- see dora.js's
    // causedFailures() for the same check and why both are accepted.
    if (b.issue_type !== 'bug' && b.type !== 'bug') return b;
    const meta = b.metadata || {};
    if (meta.caused_by) return b;
    const causedBy = causedByOf.get(b.id);
    if (!causedBy) return b;
    reconstructedCount++;
    return { ...b, metadata: { ...meta, caused_by: causedBy } };
  });
  return { beads: augmented, reconstructedCount };
}

/** Appends a gap line to a frame row without mutating the row the caller passed in. */
function withGap(row, gap) {
  return { ...row, gaps: [...(row.gaps || []), gap] };
}

/** Every honesty-layer metric this report produces, one set of rows per regime (REGIME_ORDER),
 * instead of one row per ISO week: the AI-agent land-rate/h-to-closed pair, the flow metrics
 * (scripts/metrics/flow.js), and the DORA four (scripts/metrics/dora.js). `data = {beads, comments,
 * windows, deploys, repoDir}` mirrors loadRepo()'s shape plus the live deploy log (`deploys`) and
 * the repo DORA's git ancestry checks run in; `backfill = {deploys, attribution}` are bw-fukq's
 * reconstructed arrays, read straight off disk, never written anywhere. A value computed from a
 * reconstructed deploy or a reconstructed bug attribution carries that in its gaps, so a baseline
 * number is never read as live telemetry it is not. */
function baselineSections(data, backfill, dates) {
  const { beads, comments = {}, windows = [], deploys: liveDeploys = [], repoDir = process.cwd() } = data;
  const allDeploys = [...(backfill.deploys || []), ...liveDeploys].sort((a, b) => String(a.at ?? '￿').localeCompare(String(b.at ?? '￿')));
  const { beads: augmentedBeads, reconstructedCount: attributedReconstructed } = augmentBugsWithAttribution(beads, backfill.attribution);

  const agentGroups = regimeAgentGroups({ beads, comments, windows }, dates);

  const flowItemsByRegime = new Map();
  for (const b of beads) {
    const a = flow.analyse(b, comments[b.id]);
    if (!a.landed) continue;
    const regime = regimeOf(b.closed_at, dates);
    if (!regime) continue;
    flowItemsByRegime.set(regime, (flowItemsByRegime.get(regime) || []).concat(a));
  }

  const deploysByRegime = new Map();
  for (const d of allDeploys) {
    const regime = regimeOf(d.at, dates);
    if (!regime) continue;
    deploysByRegime.set(regime, (deploysByRegime.get(regime) || []).concat(d));
  }

  return REGIME_ORDER.map((regime) => {
    const agentRows = ['manual', 'dispatched']
      .filter((p) => agentGroups.has(`${regime}\t${p}`))
      .flatMap((p) => frameRowsFor(summarise(regime, p, agentGroups.get(`${regime}\t${p}`))));

    const flowRows = flowItemsByRegime.has(regime) ? flow.weekRows(regime, flowItemsByRegime.get(regime)) : [];

    const regimeDeploys = deploysByRegime.get(regime) || [];
    const reconstructedDeployCount = regimeDeploys.filter((d) => d.source === 'reconstructed').length;
    let doraRows = dora.frameRows(dora.report({ deploys: regimeDeploys, beads: augmentedBeads, repoDir }), regime);
    if (reconstructedDeployCount > 0) {
      doraRows = doraRows.map((r) => withGap(r, `${reconstructedDeployCount} deploy(s) in this regime are reconstructed from transcripts (bw-fukq), not live telemetry`));
    }
    // Only worth flagging where a deploy actually exists for causedFailures to check attribution
    // against -- with none, the reconstructed attribution could not have affected this regime's value.
    if (attributedReconstructed > 0 && regimeDeploys.length > 0) {
      doraRows = doraRows.map((r) => (r.key === 'dora.change_failure_rate' ? withGap(r, `${attributedReconstructed} bug(s) use bw-fukq's reconstructed (reviewed) attribution, not live caused_by metadata -- pending the human-run check-attribution.js --apply to the live store`) : r));
    }

    return { regime, label: regimeRangeLabel(regime, dates), rows: [...agentRows, ...flowRows, ...doraRows] };
  });
}

/** Like frame.renderFrame(), but a row named by `thresholds` (scripts/metrics/thresholds.json)
 * gets its bound and reason printed directly under it -- the human sets a threshold FROM this
 * page, so the reason belongs beside the number it was reasoned from, not only in the checked-in
 * JSON a reader of this page may never open. */
function renderWithThresholds(rows, thresholds) {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const paired = new Set();
  const thresholdLine = (r) => {
    const t = thresholds[r.key];
    if (!t) return null;
    const bound = typeof t.min === 'number' ? `>= ${t.min}` : `<= ${t.max}`;
    return `  threshold: ${bound}${t.reason ? ` -- ${t.reason}` : ''}`;
  };
  const renderOne = (r) => [frame.renderRow(r), thresholdLine(r)].filter(Boolean).join('\n');
  const blocks = [];
  for (const r of rows) {
    if (paired.has(r.key)) continue;
    blocks.push(renderOne(r));
    if (r.pairKey && byKey.has(r.pairKey) && !paired.has(r.pairKey) && r.pairKey !== r.key) {
      blocks.push(renderOne(byKey.get(r.pairKey)));
      paired.add(r.pairKey);
    }
  }
  return blocks.join('\n\n') + '\n';
}

/** The baseline page's markdown (bw-urbg): heads with the command that reproduces it, then every
 * regime's rows through the shared frame -- value, definition and gaps beside each other, same as
 * every other metric in this epic, with any configured threshold's reason printed beside the row
 * it was set from (`thresholds`, defaulting to {} so a caller with none can omit it). */
function renderBaseline(sections, { reproduceCmd, thresholds = {} }) {
  let out = `Reproduce: \`${reproduceCmd}\`\n\n# Baseline: delivery metrics (bw-zttx), 2026-10\n\n`;
  for (const s of sections) {
    out += `## ${s.regime} (${s.label})\n\n`;
    out += s.rows.length ? renderWithThresholds(s.rows, thresholds) : 'no data for this regime\n';
    out += '\n';
  }
  return out;
}

const { handoffCauseOf } = flow; // moved to flow.js (bw-sdkc), which classifies rework by it

/** bw-jbnb.13: every failed `check` (default `handoff`) verify event of `week`'s landed dispatched
 * beads -- the same events summarise() counts under 'verify fails' -- grouped by cause. `since` (ISO)
 * keeps only events at or after it, to compare before and after a fix. */
function verifyCauses(data, { week, check = 'handoff', since }) {
  const items = weeklyGroups(data).get(`${week}\tdispatched`) || [];
  const byCause = new Map();
  let total = 0;
  for (const i of items.filter((x) => x.landed)) {
    for (const e of i.events) {
      if (e.kind !== 'verify' || !(e.failed || []).includes(check)) continue;
      if (since && Date.parse(e.at) < Date.parse(since)) continue;
      total++;
      const cause = check === 'handoff' ? handoffCauseOf(e.reason) : 'all';
      const c = byCause.get(cause) || { cause, count: 0, beads: [], first: e.at, last: e.at };
      c.count++;
      if (e.at < c.first) c.first = e.at;
      if (e.at > c.last) c.last = e.at;
      if (!c.beads.includes(i.id)) c.beads.push(i.id);
      byCause.set(cause, c);
    }
  }
  const causes = [...byCause.values()].sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause));
  for (const c of causes) c.beads.sort();
  return { week, check, since, total, causes };
}

function renderVerifyCauses({ week, check, since, total, causes }) {
  const rows = causes.map((c) => ({ cause: c.cause, count: String(c.count), beads: String(c.beads.length), first: c.first.slice(0, 16), last: c.last.slice(0, 16), ids: c.beads.join(' ') }));
  return `${check} verify fails, ${week}${since ? ` since ${since}` : ''} (landed dispatched beads): ${total}\n${render(['cause', 'count', 'beads', 'first', 'last', 'ids'], rows)}`;
}

/** The table for one repo: {beads: bd list rows, comments: {id: [comment text]}, windows: transcript windows}. */
function report(data) {
  const groups = weeklyGroups(data);
  const rows = [...groups.keys()].sort().map((k) => summarise(...k.split('\t'), groups.get(k)));
  if (!rows.length) return 'no beads\n';

  const byPath = ['manual', 'dispatched']
    .map((p) => [p, [...groups.entries()].filter(([k]) => k.endsWith('\t' + p)).flatMap(([, v]) => v)])
    .filter(([, items]) => items.length)
    .map(([p, items]) => summarise('all', p, items));
  const perBead = [...groups.values()]
    .flat()
    .filter((a) => a.dispatched)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => {
      // releases, stalls, denials and human turns come only from transcript windows: none is unknown, not 0
      const fromWins = (n) => (a.hasWins ? String(n) : NO_DATA);
      return { bead: a.id, landed: a.landed ? 'yes' : 'no', attempts: String(a.attempts), retries: String(a.retries), releases: fromWins(a.releases), stalls: fromWins(a.stalls), denials: fromWins(a.denials), 'human turns': fromWins(a.humanTurns) };
    });

  return [
    render(COLUMNS, rows),
    'by path, all weeks',
    render(PATH_COLUMNS, byPath),
    'dispatched beads',
    render(BEAD_COLUMNS, perBead),
    ratingReport(data.beads),
  ].join('\n');
}

function render(columns, rows) {
  const width = columns.map((c) => Math.max(c.length, ...rows.map((r) => r[c].length)));
  const line = (get) => columns.map((c, i) => get(c).padEnd(width[i])).join('  ').trimEnd();
  return [line((c) => c), ...rows.map((r) => line((c) => r[c]))].join('\n') + '\n';
}

function bd(repo, args) {
  const r = spawnSync('bd', args, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32' /* bd is a .cmd shim there; args are fixed words and bead ids */ });
  if (r.status !== 0) throw new Error(`bd ${args[0]} failed in ${repo}: ${(r.stderr || '').split('\n')[0]}`);
  const rows = JSON.parse(r.stdout);
  // bw-puau: measurements live in the journal, not in bead metadata; lay them over a bead list (a bead not yet converted keeps its own).
  return args[0] === 'list' && Array.isArray(rows) ? localEvents.withMeasurements(rows, localEvents.beadsDirOf(repo)) : rows;
}

/** The main checkout's root, from `cwd` (which may be a bead worktree -- `--git-common-dir` is the
 * same shared `.git` either way, so its parent is always the main checkout, never the worktree). */
function mainRepoRoot(cwd) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git rev-parse --git-common-dir failed in ${cwd}: ${(r.stderr || '').split('\n')[0]}`);
  return path.dirname(r.stdout.trim());
}

/** Merges `newBreaches` into whatever `<home>/metrics/breaches.json` already holds, replacing only
 * the entries whose metric key is in `evaluatedKeys` -- so one report family's run (disk, say)
 * doesn't erase breaches another family's last run found (the AI-agent metrics, or vice versa);
 * each still only ever reports breaches for the metrics it itself just evaluated. */
function mergeAndWriteBreaches(home, evaluatedKeys, newBreaches) {
  let existing = [];
  try {
    existing = JSON.parse(fs.readFileSync(alerts.breachesPath(home), 'utf8')).breaches || [];
  } catch {
    /* no prior file, or unreadable -- start empty */
  }
  const kept = existing.filter((b) => !evaluatedKeys.has(b.metric));
  return alerts.writeBreaches(home, new Date().toISOString(), kept.concat(newBreaches));
}

/** The action-latency section (bw-pjwd.6, scripts/metrics/latency.js): reads `<home>/metrics/latency`, prints the
 * summary and merges its breaches into breaches.json, replacing only the latency keys so a clean run clears
 * only those (an alerts-off run, no thresholds at all, writes nothing). Returns the printed text. */
function runLatency(home, thresholds, weeksCollected) {
  const latency = require('./latency.js');
  const { text, breaches } = latency.latencyReport(latency.readSamples(home), thresholds, { weeksCollected });
  if (breaches !== null) mergeAndWriteBreaches(home, latency.LATENCY_KEYS, breaches);
  return text;
}

/** The network-git budget (bw-mjzh.10, scripts/metrics/gitNetwork.js): reads `<home>/metrics/git-network`, prints the
 * summary and merges its breach into breaches.json, replacing only its own key. Returns the printed text. */
function runGitNetwork(home, thresholds, weeksCollected) {
  const gitNetwork = require('./gitNetwork.js');
  const { text, breaches } = gitNetwork.gitNetworkReport(gitNetwork.readSamples(home), thresholds, { weeksCollected });
  if (breaches !== null) mergeAndWriteBreaches(home, gitNetwork.GIT_NETWORK_KEYS, breaches);
  return text;
}

/** bd writes per landed bead (bw-cwdx, scripts/metrics/bdWrites.js): reads the latency samples, merges its breaches into
 * breaches.json replacing only its own keys. `beads` is `bd list --all` rows. Returns the printed text. */
function runBdWrites(home, thresholds, weeksCollected, beads) {
  const bdWrites = require('./bdWrites.js');
  const latency = require('./latency.js');
  const { text, breaches } = bdWrites.bdWritesReport(latency.readSamples(home), beads, thresholds, { weeksCollected });
  if (breaches !== null) mergeAndWriteBreaches(home, bdWrites.BD_WRITES_KEYS, breaches);
  return text;
}

/** Bead store commits, size and integrity-check seconds (bw-wdyn, scripts/metrics/store.js): reads the Dolt store
 * under `repoRoot` (read-only, every dolt call time-bounded) and merges its breaches into breaches.json, replacing only
 * its own keys. Returns the printed text. */
function runStore(home, thresholds, weeksCollected, repoRoot) {
  const store = require('./store.js');
  const { text, breaches } = store.storeReport(store.storeDir(repoRoot), thresholds, { weeksCollected });
  if (breaches !== null) mergeAndWriteBreaches(home, store.STORE_KEYS, breaches);
  return text;
}

/** The extension-host event-loop delay line (bw-cztr, scripts/metrics/eventLoop.js): report-only, no breaches. */
function runEventLoop(home) {
  const eventLoop = require('./eventLoop.js');
  // bw-axfv: each recent freeze (src/metrics/freezeProfiler.ts) under the summary line.
  return [eventLoop.eventLoopReport(eventLoop.readSamples(home)), ...eventLoop.freezeLines(eventLoop.readFreezes(home))].join('\n');
}

/** Stalls that held up bd and git at once, each with its likeliest cause (bw-gsgx, scripts/metrics/commandStalls.js). */
function runCommandStalls(home) {
  const stalls = require('./commandStalls.js');
  return stalls.commandStallsReport(stalls.readRecords(home));
}

/** Transcript files of a repo: its own project dir plus its worktrees' (the slug of the path is a prefix). */
function transcriptFiles(repo) {
  const root = path.join(os.homedir(), '.claude', 'projects');
  const slug = path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((d) => d.toLowerCase() === slug.toLowerCase() || d.toLowerCase().startsWith(slug.toLowerCase() + '-')) /* drive letter case differs */
    .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(root, d, f)));
}

/** `bd export` JSONL (every row carries its `comments`) -> `{id: [text]}` for the beads that have
 * any. Rows whose id is not in `beads` (`--all` also emits memories) are dropped. */
function commentsFromExport(jsonl, beads) {
  const known = new Set(beads.map((b) => b.id));
  const comments = {};
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (known.has(row.id) && row.comments && row.comments.length > 0) comments[row.id] = row.comments.map((c) => c.text);
  }
  return comments;
}

/** One `bd export` for every bead's comments, instead of one `bd comments` spawn per bead (~0.5 s each on Windows). */
function loadComments(repo, beads) {
  const r = spawnSync('bd', ['export', '--all'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 29, shell: process.platform === 'win32' /* bd is a .cmd shim there; args are fixed words */ });
  if (r.status !== 0) throw new Error(`bd export failed in ${repo}: ${(r.stderr || '').split('\n')[0]}`);
  const comments = commentsFromExport(r.stdout, beads);
  // bw-kszn: high-frequency events are local files (src/backend/localEvents.ts), not Dolt comments, so `bd export` lacks them.
  const beadsDir = localEvents.beadsDirOf(repo);
  for (const b of beads) {
    const local = localEvents.localEventTexts(beadsDir, b.id);
    if (local.length) comments[b.id] = [...(comments[b.id] || []), ...local];
  }
  return comments;
}

function loadRepo(repo) {
  const beads = bd(repo, ['list', '--all', '--json', '--limit', '0']);
  const comments = loadComments(repo, beads);
  return { beads, comments, windows: readFiles(transcriptFiles(repo)) };
}

/** The validation report's inputs (bw-tfwx.15, validation.js): the bead rows, the journal, and the run records of Beadweaver's own runs. */
function loadValidationData(repo) {
  const beads = bd(repo, ['list', '--all', '--json', '--limit', '0']);
  const comments = {};
  const beadsDir = localEvents.beadsDirOf(repo);
  for (const b of beads) {
    const texts = localEvents.localEventTexts(beadsDir, b.id);
    if (texts.length) comments[b.id] = texts;
  }
  const runsDir = path.join(repo, '.git', 'beadweaver', 'runs');
  let names = [];
  try {
    names = fs.readdirSync(runsDir).filter((n) => n.endsWith('.json'));
  } catch {
    /* no runs kept yet */
  }
  const runs = [];
  for (const n of names) {
    try {
      runs.push(JSON.parse(fs.readFileSync(path.join(runsDir, n), 'utf8')));
    } catch {
      /* a half-written record */
    }
  }
  return { beads, comments, runs };
}

/** The deploy log's entries (docs/design/delivery-metrics.md "Deploy log"): `<home>/deploys.jsonl`,
 * `[]` when it does not exist yet. */
function readDeployLog(home) {
  return readJsonl(path.join(home, 'deploys.jsonl'));
}

/** bw-fukq's reconstructed outputs (docs/metrics/backfill/), straight off disk -- `[]` for either
 * file when bw-fukq has not produced it yet. Never written to. */
function loadBackfill(dir = BACKFILL_DOCS_DIR) {
  return {
    deploys: readJsonl(path.join(dir, 'deploys-reconstructed.jsonl')),
    attribution: readJsonl(path.join(dir, 'bug-attribution.jsonl')),
  };
}

// The frame row shapes above (frameRowsFor) haven't changed since this bead introduced them;
// bump this when their definition changes, so already-frozen weeks keep the version they froze under.
const AI_FRAME_DEFINITION_VERSION = 1;
// Same contract for scripts/metrics/flow.js's rows. 2 (bw-zttx.2): parked_unobserved split out of parked_deprioritized.
const FLOW_FRAME_DEFINITION_VERSION = 2;

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv.includes('--guards')) {
    const { guardsReport, parseArgs } = require('./guards.js');
    const { dirs, home } = parseArgs(argv.filter((a) => a !== '--guards'));
    console.log(guardsReport(dirs.length ? dirs : [process.cwd()], { home }).text);
  } else if (argv.includes('--checkpoint')) {
    const { added, file } = frame.checkpoint(frame.defaultHome(), DELIVERY_WEEKS_DOCS_FILE);
    console.log(added ? `checkpointed ${added} frozen week(s) into ${file}` : `${file} already has every frozen week`);
  } else if (argv.includes('--dora')) {
    const idx = argv.indexOf('--dora');
    const repoDir = argv[idx + 1] || process.cwd();
    const deployLogFile = argv[idx + 2] || path.join(frame.defaultHome(), 'deploys.jsonl');
    const beads = bd(repoDir, ['list', '--all', '--json', '--limit', '0']);
    const deploys = dora.loadDeployLog(deployLogFile);
    console.log(dora.renderReport(dora.report({ deploys, beads, repoDir })));
  } else if (argv.includes('--baseline')) {
    const idx = argv.indexOf('--baseline');
    const repoDir = argv[idx + 1] || process.cwd();
    const home = frame.defaultHome();
    const data = loadRepo(repoDir);
    const dates = regimeDates(data.beads);
    const backfill = loadBackfill();
    const sections = baselineSections({ ...data, deploys: readDeployLog(home), repoDir }, backfill, dates);
    const reproduceCmd = `npm run metrics -- --baseline ${repoDir}`;
    const text = renderBaseline(sections, { reproduceCmd, thresholds: alerts.loadThresholds() });
    fs.mkdirSync(path.dirname(BASELINE_DOC_FILE), { recursive: true });
    fs.writeFileSync(BASELINE_DOC_FILE, text);
    console.log(`wrote baseline to ${BASELINE_DOC_FILE}`);
  } else if (argv.includes('--failures') || argv.includes('--efficiency')) {
    // bw-jbnb.10: failure classes and their cost, or efficiency per week and type. Reads every
    // transcript on disk and merges it into the spend-window snapshot (failures.js "Backfill").
    const failures = require('./failures.js');
    const flag = argv.includes('--failures') ? '--failures' : '--efficiency';
    const next = argv[argv.indexOf(flag) + 1];
    const repoDir = next && !next.startsWith('--') ? next : mainRepoRoot(process.cwd());
    const data = loadRepo(repoDir);
    const curved = failures.withCurves(data.windows, failures.costCurves(transcriptFiles(repoDir)));
    const { windows, added, file } = failures.mergeBackfill(frame.defaultHome(), curved);
    const merged = { ...data, windows };
    console.log(`${path.resolve(repoDir)} -- ${windows.length} transcript windows (${added} new to ${file})`);
    if (flag === '--failures') console.log(failures.renderFailures(failures.failureReport(merged)));
    else {
      const efficiency = require('./efficiency.js');
      // bw-stxq.7: close-out and /explain-cost agent runs (agentRunner.ts records their reported cost here)
      const home = frame.defaultHome();
      const agentRuns = readJsonl(path.join(home, 'metrics', 'agent-runs.jsonl'));
      const eff = efficiency.efficiencyReport({ ...merged, agentRuns });
      console.log(efficiency.renderEfficiency(eff, { all: argv.includes('--all') }));
      const metrics = efficiency.alertMetrics(eff);
      const { text, breaches } = alerts.alertsReport(alerts.loadThresholds(), metrics, { weeksCollected: new Set(frame.readFrozen(home).map((r) => r.week)).size });
      console.log(text);
      if (breaches !== null) mergeAndWriteBreaches(home, new Set(metrics.map((m) => m.key)), breaches);
    }
  } else if (argv.includes('--validation')) {
    // bw-tfwx.15: what the validation loop costs and what it catches.
    process.exitCode = require('./validation.js').runValidationCli(argv, (s) => process.stdout.write(s), (repo) => loadValidationData(repo || mainRepoRoot(process.cwd())));
  } else if (argv.includes('--tests')) {
    // bw-eawb: per tier, what test runs cost in machine time and tokens, and how their failures split.
    const tests = require('./tests.js');
    const next = argv[argv.indexOf('--tests') + 1];
    const repoDir = next && !next.startsWith('--') ? next : mainRepoRoot(process.cwd());
    const runsAt = argv.indexOf('--runs');
    const runsFile = runsAt >= 0 ? argv[runsAt + 1] : require('../test-log.js').sharedLogFile(repoDir);
    const tAt = argv.indexOf('--transcripts');
    const targets = [];
    if (tAt >= 0) for (const a of argv.slice(tAt + 1)) {
      if (a.startsWith('--')) break;
      targets.push(a);
    }
    const files = tAt >= 0 ? tests.transcriptFilesIn(targets) : transcriptFiles(repoDir);
    const runs = tests.loadRuns(runsFile);
    console.log(`${runsFile} -- ${runs.length} runs; ${files.length} transcript file(s)\n`);
    console.log(tests.renderTests(tests.testsReport({ runs, sessions: files.map(tests.readSessionCalls) })));
  } else if (argv.includes('--verify-causes')) {
    // bw-jbnb.13: one week's failed verify checks of one kind, by cause.
    const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
    const next = argv[argv.indexOf('--verify-causes') + 1];
    const repoDir = next && !next.startsWith('--') ? next : mainRepoRoot(process.cwd());
    const data = loadRepo(repoDir);
    const week = opt('--week') || isoWeek(new Date().toISOString());
    console.log(renderVerifyCauses(verifyCauses(data, { week, check: opt('--check') || 'handoff', since: opt('--since') })));
  } else if (argv.includes('--latency')) {
    // bw-pjwd.6: action latency alone (no bd store needed).
    const home = frame.defaultHome();
    console.log(runLatency(home, alerts.loadThresholds(), new Set(frame.readFrozen(home).map((r) => r.week)).size));
  } else if (argv.includes('--bd-writes')) {
    // bw-cwdx: bd writes per landed bead. `--beads-json <file>` reads the bead rows from a file (tests) instead of bd.
    const home = frame.defaultHome();
    const jsonAt = argv.indexOf('--beads-json');
    const next = argv[argv.indexOf('--bd-writes') + 1];
    const repoDir = next && !next.startsWith('--') ? next : mainRepoRoot(process.cwd());
    const beads = jsonAt >= 0 ? JSON.parse(fs.readFileSync(argv[jsonAt + 1], 'utf8')) : bd(repoDir, ['list', '--all', '--json', '--limit', '0']);
    console.log(runBdWrites(home, alerts.loadThresholds(), new Set(frame.readFrozen(home).map((r) => r.week)).size, beads));
  } else if (argv.includes('--store') || argv.length === 0) {
    // bw-wdyn: the bead store's commits, size and integrity-check seconds alone (no bd needed); the bare command prints it too.
    const home = frame.defaultHome();
    const next = argv[argv.indexOf('--store') + 1];
    const repoRoot = argv.length && next && !next.startsWith('--') ? path.resolve(next) : mainRepoRoot(process.cwd());
    console.log(runStore(home, alerts.loadThresholds(), new Set(frame.readFrozen(home).map((r) => r.week)).size, repoRoot));
    if (!argv.length) console.log(runCommandStalls(home));
  } else if (argv.includes('--command-stalls')) {
    console.log(runCommandStalls(frame.defaultHome()));
  } else if (argv.includes('--git-network')) {
    // bw-mjzh.10: the network-git budget alone (no bd store needed).
    const home = frame.defaultHome();
    console.log(runGitNetwork(home, alerts.loadThresholds(), new Set(frame.readFrozen(home).map((r) => r.week)).size));
  } else if (argv.includes('--event-loop')) {
    // bw-cztr: extension-host event-loop delay alone (no bd store needed).
    console.log(runEventLoop(frame.defaultHome()));
  } else if (argv.includes('--disk')) {
    const disk = require('./disk.js');
    const idx = argv.indexOf('--disk');
    const cwd = argv[idx + 1] || process.cwd();
    const repoRoot = mainRepoRoot(cwd);
    const home = frame.defaultHome();
    const beads = bd(repoRoot, ['list', '--all', '--json', '--limit', '0']);
    const beadsById = new Map(beads.map((b) => [b.id, { status: b.status, closed_at: b.closed_at }]));
    const data = disk.report({ repoRoot, home, beadsById });
    console.log(disk.render(data));
    const thresholds = alerts.loadThresholds();
    const metrics = disk.alertMetrics(data);
    const weeksCollected = new Set(frame.readFrozen(home).map((r) => r.week)).size;
    const { text, breaches } = alerts.alertsReport(thresholds, metrics, { weeksCollected });
    console.log(text);
    if (breaches !== null) mergeAndWriteBreaches(home, new Set(metrics.map((m) => m.key)), breaches);
  } else {
    const repos = argv;
    if (!repos.length) {
      console.error('usage: npm run metrics -- <repo>...  (or: npm run metrics -- --store [repo]  or: npm run metrics -- --guards <dir>...  or: npm run metrics -- --checkpoint  or: npm run metrics -- --dora <repo> [deploy-log.jsonl]  or: npm run metrics -- --baseline <repo>  or: npm run metrics -- --disk [repo]  or: npm run metrics -- --git-network  or: npm run metrics -- --failures|--efficiency [repo] [--all]  or: npm run metrics -- --tests [repo] [--runs <file>] [--transcripts <dir>...])');
      process.exit(2);
    }
    const home = frame.defaultHome();
    const thresholds = alerts.loadThresholds();
    const weeksCollected = new Set(frame.readFrozen(home).map((r) => r.week)).size;
    for (const repo of repos) {
      const data = loadRepo(repo);
      const aiMetrics = latestAlertMetrics(data);
      const { text, breaches } = alerts.alertsReport(thresholds, aiMetrics, { weeksCollected });
      console.log(text);
      if (breaches !== null) mergeAndWriteBreaches(home, new Set(aiMetrics.map((m) => m.key)), breaches);
      console.log(`${path.resolve(repo)}\n${report(data)}`);
      frame.freezeWeek(home, aiFrameRows(data), AI_FRAME_DEFINITION_VERSION);

      const deploys = readDeployLog(home);
      const flowData = { beads: data.beads, comments: data.comments, deploys, cwd: repo };
      console.log(`${path.resolve(repo)} -- flow metrics\n${flow.report(flowData)}`);
      frame.freezeWeek(home, flow.flowFrameRows(flowData), FLOW_FRAME_DEFINITION_VERSION);
      console.log(runBdWrites(home, thresholds, weeksCollected, data.beads));
      console.log(runStore(home, thresholds, weeksCollected, mainRepoRoot(repo)));
    }
    // not per repo: samples are one stream for this machine (bw-pjwd.6)
    console.log(runLatency(home, thresholds, weeksCollected));
    console.log(runGitNetwork(home, thresholds, weeksCollected));
    console.log(runEventLoop(home));
    console.log(runCommandStalls(home));
  }
}

module.exports = {
  commentsFromExport,
  report,
  parseEvent,
  isoWeek,
  frameRowsFor,
  aiFrameRows,
  alertMetricsFor,
  latestAlertMetrics,
  ratingReport,
  readJsonl,
  regimeDates,
  regimeOf,
  regimeAgentGroups,
  augmentBugsWithAttribution,
  baselineSections,
  renderBaseline,
  renderWithThresholds,
  loadBackfill,
  verifyCauses,
  renderVerifyCauses,
  mergeAndWriteBreaches,
  runLatency,
  runBdWrites,
  runStore,
  runEventLoop,
  runCommandStalls,
};
