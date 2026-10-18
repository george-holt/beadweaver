#!/usr/bin/env node
'use strict';
/**
 * Weekly attention report (bw-vayz.5): manual (/bead) and dispatched beads side by side, per ISO week.
 *
 *   npm run metrics -- <repo>...
 *   npm run metrics -- --guards <transcript-dir>...   (guard-friction report; see scripts/metrics/guards.js)
 *
 * Reads each repo's store (`bd list --all --json`; `bd comments` only for beads with comment_count > 0),
 * the bw-event comments (docs/design/conventions.md "Event log") and the transcript windows of
 * scripts/metrics/transcripts.js. Read-only. Prints aggregates only: no transcript text, bead title,
 * description or comment text.
 *
 * Definitions. Path: dispatched when the bead has dispatch_sling or dispatch_session metadata or a sling
 * event, else manual. Week: of closed_at for a landed (closed) bead; an unlanded bead sits in the week of
 * its sling event, else started_at, else created_at. Per-bead columns (touches, denials, cost) average
 * over the landed beads that have transcript windows. Counts (unprompted, stuck, releases, verify fails)
 * are week totals over landed beads. Touches: manual = human turns; dispatched = verb events plus human
 * turns. Unprompted = verb events with prompted:false; stuck = unprompted + reconcile events. Releases =
 * windows closed by bd-session-release. Land rate (dispatched) = landed / all dispatched beads of the week.
 * Hours: from the sling event (dispatched) or started_at to the first state:needs-merge event, and to
 * closed_at; medians. A column with nothing to compute from prints "no data"; a "~" after a cost marks
 * an approximate transcript split.
 *
 * bw-vayz.7 additions. Attempts (per landed bead) = 1 + dispatch_retry_count + the larger of releases and
 * extra claim sessions (windows - 1); dispatched averages over all landed beads, manual over those with
 * windows. Reset causes: failure_reason metadata of landed dispatched beads bucketed rebase / push / rerun
 * / other (the text is never printed). Stalls = tool results the user or permission layer stopped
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

/** docs/metrics/delivery-weeks.jsonl, relative to this file's location in scripts/metrics/. */
const DELIVERY_WEEKS_DOCS_FILE = path.join(__dirname, '..', '..', 'docs', 'metrics', 'delivery-weeks.jsonl');

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state']);
const NO_DATA = 'no data';
const COLUMNS = ['week', 'path', 'landed', 'touches/bead', 'unprompted', 'stuck', 'releases', 'attempts/bead', 'land rate', 'verify fails', 'h to ready', 'h to closed', 'denials/bead', 'stalls/bead', 'zero-turn', 'cost/bead'];
const PATH_COLUMNS = ['path', 'landed', 'attempts/bead', 'stalls/bead', 'denials/bead', 'zero-turn', 'touches/bead', 'reset causes'];
const BEAD_COLUMNS = ['bead', 'landed', 'attempts', 'retries', 'releases', 'stalls', 'denials', 'human turns'];
const RATING_COLUMNS = ['week', 'merges', 'rated', 'avg', '1', '2', '3', '4', '5', 'unrated'];

/** Bucket of a failure_reason (free text, never printed): what kind of reset it records. */
function causeOf(reason) {
  const t = String(reason || '').toLowerCase();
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
    stuck: disp && hasEvents ? String(unprompted + evs.filter((e) => e.kind === 'reconcile').length) : NO_DATA,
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
    .map((a) => ({ bead: a.id, landed: a.landed ? 'yes' : 'no', attempts: String(a.attempts), retries: String(a.retries), releases: String(a.releases), stalls: String(a.stalls), denials: String(a.denials), 'human turns': String(a.humanTurns) }));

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
  return JSON.parse(r.stdout);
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

function loadRepo(repo) {
  const beads = bd(repo, ['list', '--all', '--json', '--limit', '0']);
  const comments = {};
  for (const b of beads) if (b.comment_count > 0) comments[b.id] = bd(repo, ['comments', b.id, '--json']).map((c) => c.text);
  return { beads, comments, windows: readFiles(transcriptFiles(repo)) };
}

/** The deploy log's entries (docs/design/delivery-metrics.md "Deploy log"): `<home>/deploys.jsonl`,
 * `[]` when it does not exist yet. */
function readDeployLog(home) {
  let text;
  try {
    text = fs.readFileSync(path.join(home, 'deploys.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const entries = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return entries;
}

// The frame row shapes above (frameRowsFor) haven't changed since this bead introduced them;
// bump this when their definition changes, so already-frozen weeks keep the version they froze under.
const AI_FRAME_DEFINITION_VERSION = 1;
// Same contract for scripts/metrics/flow.js's rows.
const FLOW_FRAME_DEFINITION_VERSION = 1;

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
    const dora = require('./dora.js');
    const idx = argv.indexOf('--dora');
    const repoDir = argv[idx + 1] || process.cwd();
    const deployLogFile = argv[idx + 2] || path.join(frame.defaultHome(), 'deploys.jsonl');
    const beads = bd(repoDir, ['list', '--all', '--json', '--limit', '0']);
    const deploys = dora.loadDeployLog(deployLogFile);
    console.log(dora.renderReport(dora.report({ deploys, beads, repoDir })));
  } else {
    const repos = argv;
    if (!repos.length) {
      console.error('usage: npm run metrics -- <repo>...  (or: npm run metrics -- --guards <dir>...  or: npm run metrics -- --checkpoint  or: npm run metrics -- --dora <repo> [deploy-log.jsonl])');
      process.exit(2);
    }
    const home = frame.defaultHome();
    const thresholds = alerts.loadThresholds();
    const weeksCollected = new Set(frame.readFrozen(home).map((r) => r.week)).size;
    for (const repo of repos) {
      const data = loadRepo(repo);
      const { text, breaches } = alerts.alertsReport(thresholds, latestAlertMetrics(data), { weeksCollected });
      console.log(text);
      if (breaches !== null) alerts.writeBreaches(home, new Date().toISOString(), breaches);
      console.log(`${path.resolve(repo)}\n${report(data)}`);
      frame.freezeWeek(home, aiFrameRows(data), AI_FRAME_DEFINITION_VERSION);

      const deploys = readDeployLog(home);
      const flowData = { beads: data.beads, comments: data.comments, deploys, cwd: repo };
      console.log(`${path.resolve(repo)} -- flow metrics\n${flow.report(flowData)}`);
      frame.freezeWeek(home, flow.flowFrameRows(flowData), FLOW_FRAME_DEFINITION_VERSION);
    }
  }
}

module.exports = { report, parseEvent, isoWeek, frameRowsFor, aiFrameRows, alertMetricsFor, latestAlertMetrics, ratingReport };
