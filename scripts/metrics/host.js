#!/usr/bin/env node
'use strict';
/**
 * Machine metrics and Claude launch latency (bw-jbnb.11, docs/design/delivery-metrics.md "Host"):
 * reads the samples host-collector.js keeps under `~/.beadweaver/metrics/host/`, measures each
 * bead's launch latency from the bead event log and its session transcripts, and feeds two numbers
 * through the thresholds/breaches pipeline (scripts/metrics/alerts.js) the other metric families use.
 *
 *   node scripts/metrics/host.js --summary [--home <dir>] [--repo <dir>] [--projects <dir>] [--issues <file>] [--now <iso>]
 *
 * Launch latency: from the moment a session was started for the bead -- its `sling` event, or a
 * later "Starting session" launch step (a queued bead's sling is written when it is queued, so its
 * sling time is queue wait, not launch time) -- to the first timestamped line of the session's
 * transcript in that bead's worktree project folder. A transcript with no start in the 30 minutes
 * before it (a manual /bead session, a resume) is not a launch. Each launch is joined to the machine
 * sample nearest its start (within a minute), and its concurrency is how many other transcripts of
 * this repo were open at that moment.
 *
 * Events come from the bead export (`<repo>/.beads/issues.jsonl`, which carries every comment), not
 * one `bd comments` call per bead: a few hundred calls for one summary is the wrong cost. The
 * export is passive, so the newest minutes may be missing from it.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultHome } = require('./frame.js');
const alerts = require('./alerts.js');

const START_WINDOW_MS = 30 * 60 * 1000;
const JOIN_MS = 60 * 1000;
const EVENT_PREFIX = 'bw-event ';
const START_STEP = 'Starting session';
const MAX_SUMMARY_LINES = 30;
const LATENCY_DAYS = 14;
const MEMORY_HOURS = 24;

// ---------------------------------------------------------------------------
// Inputs.
// ---------------------------------------------------------------------------

const { withLocalEvents } = require('./local-events.js');

function readJsonl(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a torn last line while the collector writes; skip */
    }
  }
  return out;
}

/** Every sample under `dir` (the host directory), oldest first. */
function readSamples(dir) {
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort();
  } catch {
    return [];
  }
  return names.flatMap((n) => readJsonl(path.join(dir, n))).filter((s) => s && typeof s.at === 'string').sort((a, b) => a.at.localeCompare(b.at));
}

/** Launch starts per bead, from the export's records (`{id, comments: [{text}]}`): `Map(id ->
 * [{at, source: 'sling' | 'step'}])`, oldest first. */
function launchStarts(issues) {
  const out = new Map();
  for (const issue of issues || []) {
    if (!issue || typeof issue.id !== 'string') continue;
    const starts = [];
    for (const c of issue.comments || []) {
      const text = c && c.text;
      if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) continue;
      let e;
      try {
        e = JSON.parse(text.slice(EVENT_PREFIX.length));
      } catch {
        continue;
      }
      if (!e || typeof e.at !== 'string') continue;
      if (e.kind === 'sling') starts.push({ at: e.at, source: 'sling' });
      else if (e.kind === 'step' && e.step === START_STEP && e.edge === 'started') starts.push({ at: e.at, source: 'step' });
    }
    if (starts.length) out.set(issue.id, starts.sort((a, b) => a.at.localeCompare(b.at)));
  }
  return out;
}

const slug = (s) => s.replace(/[^A-Za-z0-9]/g, '-');

/** The first and last `timestamp` in a transcript, reading only its head and tail. */
function transcriptSpan(file, chunk = 256 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const read = (pos, len) => {
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, pos);
      return buf.toString('utf8', 0, n);
    };
    const stamps = (text) => [...text.matchAll(/"timestamp"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
    const head = stamps(read(0, Math.min(chunk, size)));
    const tail = stamps(read(Math.max(0, size - chunk), Math.min(chunk, size)));
    if (!head.length) return null;
    return { first: head[0], last: tail.length ? tail[tail.length - 1] : head[head.length - 1] };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** This repo's transcripts under `projectsDir`: `[{beadId | null, session, first, last}]`. A
 * folder named for a bead worktree (`<repo slug>--beads-worktrees-<bead slug>`) is matched to the
 * bead in `beadIds` with that slug; every other folder of the repo (the main checkout, scratch) is
 * kept with `beadId: null`, for concurrency only. */
function readTranscripts(projectsDir, repoRoot, beadIds) {
  const repoSlug = slug(path.resolve(repoRoot)).toLowerCase();
  const prefix = `${repoSlug}--beads-worktrees-`;
  const bySlug = new Map([...beadIds].map((id) => [slug(id).toLowerCase(), id]));
  let dirs;
  try {
    dirs = fs.readdirSync(projectsDir);
  } catch {
    return [];
  }
  const out = [];
  for (const d of dirs) {
    const lower = d.toLowerCase();
    if (lower !== repoSlug && !lower.startsWith(repoSlug + '-')) continue;
    const beadId = lower.startsWith(prefix) ? bySlug.get(lower.slice(prefix.length)) || null : null;
    let files;
    try {
      files = fs.readdirSync(path.join(projectsDir, d)).filter((f) => f.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const f of files) {
      const span = transcriptSpan(path.join(projectsDir, d, f));
      if (span) out.push({ beadId, session: f.replace(/\.jsonl$/, ''), ...span });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Launch latency.
// ---------------------------------------------------------------------------

/** Each launch: a bead transcript paired with the latest start of that bead at or before its first
 * line and within START_WINDOW_MS of it. A start is used once, by the earliest such transcript, and
 * using it also retires every earlier start (a direct launch writes both a "Starting session" step
 * and, just after, a sling: the step must not later pair with a resumed session's transcript).
 * `[{beadId, session, startAt, source, firstAt, latencyMs, concurrent}]`, by start time. */
function launches(starts, transcripts) {
  const out = [];
  const byBead = new Map();
  for (const t of transcripts) {
    if (!t.beadId || !starts.has(t.beadId)) continue;
    byBead.set(t.beadId, (byBead.get(t.beadId) || []).concat(t));
  }
  for (const [beadId, ts] of byBead) {
    let usedThrough = -Infinity;
    for (const t of ts.slice().sort((a, b) => a.first.localeCompare(b.first))) {
      const first = Date.parse(t.first);
      const candidates = starts.get(beadId).filter((s) => Date.parse(s.at) > usedThrough && Date.parse(s.at) <= first && first - Date.parse(s.at) <= START_WINDOW_MS);
      const s = candidates[candidates.length - 1];
      if (!s) continue;
      usedThrough = Date.parse(s.at);
      const startMs = Date.parse(s.at);
      const concurrent = transcripts.filter((o) => o !== t && Date.parse(o.first) <= startMs && Date.parse(o.last) >= startMs).length;
      out.push({ beadId, session: t.session, startAt: s.at, source: s.source, firstAt: t.first, latencyMs: first - startMs, concurrent });
    }
  }
  return out.sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/** The sample nearest `atMs` within `maxMs`, or null. `samples` sorted by `at`. */
function nearestSample(samples, atMs, maxMs = JOIN_MS) {
  let best = null;
  let bestD = Infinity;
  for (const s of samples) {
    const d = Math.abs(Date.parse(s.at) - atMs);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return bestD <= maxMs ? best : null;
}

/** Each launch with its joined sample (`sample`, or null). */
function joinSamples(ls, samples) {
  return ls.map((l) => ({ ...l, sample: nearestSample(samples, Date.parse(l.startAt)) }));
}

// ---------------------------------------------------------------------------
// Summary.
// ---------------------------------------------------------------------------

/** Nearest-rank percentile of `xs` (unsorted), or null when empty. */
function percentile(xs, p) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const gb = (b) => (b === null || b === undefined ? 'n/a' : `${(b / GB).toFixed(1)} GB`);
const sec = (ms) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)}s`);
const vals = (xs, f) => xs.map(f).filter((v) => typeof v === 'number' && Number.isFinite(v));

/** Concurrency buckets: 0..9 one each, then 10-14 and 15+, so the table never grows past 12 rows
 * (this machine routinely runs 7+ sessions at once, 2026-10-25). */
const bucketOf = (n) => (n >= 15 ? '15+' : n >= 10 ? '10-14' : String(n));
const BUCKETS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10-14', '15+'];

/** This run's host metrics in alerts.js's shape. `host.available_memory_min_mb`: the lowest
 * available memory over the last MEMORY_HOURS of samples; `host.launch_p95_s`: p95 launch latency
 * over the last LATENCY_DAYS days. No data in the window: a gap, not a pass. */
function alertMetrics({ samples, launches: ls, now = new Date() }) {
  const memSince = now.getTime() - MEMORY_HOURS * 3600_000;
  const recent = samples.filter((s) => Date.parse(s.at) >= memSince);
  const avail = vals(recent, (s) => s.availableBytes);
  const latSince = now.getTime() - LATENCY_DAYS * 86_400_000;
  const lat = ls.filter((l) => Date.parse(l.startAt) >= latSince).map((l) => l.latencyMs);
  const p95 = percentile(lat, 95);
  return [
    { key: 'host.available_memory_min_mb', label: 'min available memory (MB)', window: `last ${MEMORY_HOURS}h`, value: avail.length ? Math.round(Math.min(...avail) / MB) : null, gap: avail.length ? null : `no machine samples in the last ${MEMORY_HOURS}h (the Beadweaver extension collects them while a window on this repository is open)` },
    { key: 'host.launch_p95_s', label: 'p95 launch latency (s)', window: `last ${LATENCY_DAYS}d`, value: p95 === null ? null : Math.round(p95 / 100) / 10, gap: p95 === null ? `no launches in the last ${LATENCY_DAYS} days` : null },
  ];
}

/** The `--summary` text, at most MAX_SUMMARY_LINES lines, and the alert metrics behind it. */
function summary({ samples, launches: ls, now = new Date(), thresholds = {} }) {
  const lines = [];
  if (samples.length) {
    const withGaps = samples.filter((s) => s.gaps && s.gaps.length).length;
    lines.push(`machine samples: ${samples.length}, ${samples[0].at.slice(0, 16)}Z .. ${samples[samples.length - 1].at.slice(0, 16)}Z${withGaps ? ` (${withGaps} with a gap)` : ''}`);
    const avail = vals(samples, (s) => s.availableBytes);
    const committed = vals(samples, (s) => s.committedBytes);
    const limit = vals(samples, (s) => s.commitLimitBytes);
    lines.push(`  available memory: min ${gb(avail.length ? Math.min(...avail) : null)}, median ${gb(percentile(avail, 50))}`);
    lines.push(`  committed memory: max ${gb(committed.length ? Math.max(...committed) : null)} of ${gb(limit.length ? Math.max(...limit) : null)} limit`);
    const core = vals(samples, (s) => s.cpuMaxCorePct);
    const total = vals(samples, (s) => s.cpuTotalPct);
    lines.push(`  busiest core: median ${percentile(core, 50) ?? 'n/a'}%, p95 ${percentile(core, 95) ?? 'n/a'}%; total cpu: median ${percentile(total, 50) ?? 'n/a'}%, p95 ${percentile(total, 95) ?? 'n/a'}%`);
    const dq = vals(samples, (s) => s.diskQueueLength);
    lines.push(`  disk queue: median ${percentile(dq, 50) ?? 'n/a'}, max ${dq.length ? Math.max(...dq) : 'n/a'}`);
    const procs = ['claude', 'Code', 'node'].map((n) => {
      const c = vals(samples, (s) => s.processes && s.processes[n] && s.processes[n].count);
      const ws = vals(samples, (s) => s.processes && s.processes[n] && s.processes[n].workingSetBytes);
      return `${n} ${percentile(c, 50) ?? 0}/${c.length ? Math.max(...c) : 0} (max ${gb(ws.length ? Math.max(...ws) : 0)})`;
    });
    lines.push(`  processes, median/max count: ${procs.join(', ')}`);
    const slotted = samples.filter((s) => Array.isArray(s.testSlots));
    lines.push(slotted.length ? `  test slots held: max ${Math.max(...slotted.map((s) => s.testSlots.length))} at once` : '  test slots held: gap (no sample read the slot directory)');
  } else {
    lines.push('machine samples: none (the Beadweaver extension collects them while a window on this repository is open)');
  }

  const latSince = now.getTime() - LATENCY_DAYS * 86_400_000;
  const recent = ls.filter((l) => Date.parse(l.startAt) >= latSince);
  const joined = recent.filter((l) => l.sample).length;
  lines.push('');
  lines.push(`launch latency, last ${LATENCY_DAYS} days: ${recent.length} launch(es), ${joined} joined to a machine sample`);
  if (recent.length) {
    lines.push('  concurrent  n     median   p95      min avail mem (joined)');
    for (const b of BUCKETS) {
      const inB = recent.filter((l) => bucketOf(l.concurrent) === b);
      if (!inB.length) continue;
      const lat = inB.map((l) => l.latencyMs);
      const mem = vals(inB, (l) => l.sample && l.sample.availableBytes);
      lines.push(`  ${b.padEnd(10)}  ${String(inB.length).padEnd(4)}  ${sec(percentile(lat, 50)).padEnd(7)}  ${sec(percentile(lat, 95)).padEnd(7)}  ${mem.length ? gb(Math.min(...mem)) : 'n/a'}`);
    }
    const all = recent.map((l) => l.latencyMs);
    lines.push(`  all         ${String(recent.length).padEnd(4)}  ${sec(percentile(all, 50)).padEnd(7)}  ${sec(percentile(all, 95)).padEnd(7)}`);
    const slowest = recent.slice().sort((a, b) => b.latencyMs - a.latencyMs)[0];
    lines.push(`  slowest: ${slowest.beadId} ${sec(slowest.latencyMs)} at ${slowest.startAt.slice(0, 16)}Z (${slowest.concurrent} other session(s) open)`);
  }

  const metrics = alertMetrics({ samples, launches: ls, now });
  const { text, breaches } = alerts.alertsReport(thresholds, metrics);
  lines.push('');
  lines.push(...text.trimEnd().split('\n'));
  return { text: lines.slice(0, MAX_SUMMARY_LINES).join('\n') + '\n', metrics, breaches };
}

/** Writes this run's host breaches into `<home>/metrics/breaches.json`, replacing only the host
 * keys (report.js mergeAndWriteBreaches), when alerts are on (`breaches` non-null). */
function writeBreaches(home, metrics, breaches) {
  if (breaches === null) return null;
  const { mergeAndWriteBreaches } = require('./report.js');
  return mergeAndWriteBreaches(home, new Set(metrics.map((m) => m.key)), breaches);
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function mainRepoRoot(cwd) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? path.dirname(r.stdout.trim()) : cwd;
}

/** Everything `--summary` reads, from disk. */
function load({ home, repoRoot, projectsDir, issuesFile }) {
  const issues = withLocalEvents(readJsonl(issuesFile), path.dirname(issuesFile)); // bw-kszn: sling/step events are local files now
  const starts = launchStarts(issues);
  const transcripts = readTranscripts(projectsDir, repoRoot, new Set(issues.map((i) => i.id).filter(Boolean)));
  const samples = readSamples(path.join(home, 'metrics', 'host'));
  return { samples, launches: joinSamples(launches(starts, transcripts), samples) };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (!argv.includes('--summary')) {
    console.error('usage: node scripts/metrics/host.js --summary [--home <dir>] [--repo <dir>] [--projects <dir>] [--issues <file>]');
    process.exit(2);
  }
  const home = opt(argv, '--home') || defaultHome();
  const repoRoot = opt(argv, '--repo') || mainRepoRoot(process.cwd());
  const data = load({
    home,
    repoRoot,
    projectsDir: opt(argv, '--projects') || path.join(os.homedir(), '.claude', 'projects'),
    issuesFile: opt(argv, '--issues') || path.join(repoRoot, '.beads', 'issues.jsonl'),
  });
  const now = opt(argv, '--now') ? new Date(opt(argv, '--now')) : new Date();
  const { text, metrics, breaches } = summary({ ...data, now, thresholds: alerts.loadThresholds() });
  process.stdout.write(text);
  writeBreaches(home, metrics, breaches);
}

module.exports = {
  START_WINDOW_MS,
  MAX_SUMMARY_LINES,
  readSamples,
  launchStarts,
  transcriptSpan,
  readTranscripts,
  launches,
  nearestSample,
  joinSamples,
  percentile,
  alertMetrics,
  summary,
  writeBreaches,
  load,
};
