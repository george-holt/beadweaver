#!/usr/bin/env node
'use strict';
/**
 * Failure classes and what they cost (bw-jbnb.10, epic bw-jbnb): the input to each round of the
 * reliability loop.
 *
 *   node scripts/metrics/report.js --failures [repo]
 *
 * Episodes. Each failure of a bead -- open or closed -- is one episode with one class, read from
 * the bead's own data: its bw-event comments (docs/design/conventions.md "Event log") first, and
 * only for a bead with no verify/state event at all, its `failure_reason` and handoff `outcome`
 * metadata. A failed verify event is an episode classed by its failed check (and, for `handoff`,
 * its reason text); a `state` event to `parked` is rerun-red-on-main; a `state` to `failed` that
 * does not directly follow a failed verify (a merge-queue failure after verify passed) is its own
 * episode, classed by its reason; a `relaunch` verb is session-lost (Relaunch applies to
 * session-lost beads only). A needs-input handoff that asked a question is a question, not a
 * failure. Anything left over is `unclassified`, never dropped.
 *
 * Spend. A bead's sessions come from transcript windows (scripts/metrics/transcripts.js, which
 * reads every session's cost-state lines) summed over every session of the bead when any is
 * costed, else from `dispatch_usage` metadata, which holds only the bead's last session. An
 * episode is charged the spend after the previous episode and at or before it -- the attempt that
 * failed. A retry often resumes the same session, so one transcript can span several episodes: a
 * window is cut at each episode along its session's cost curve (cost-state lines, timed by the
 * entry before them). With `dispatch_usage`, an episode no recorded session falls into is a
 * gap (its session's spend was overwritten), and a bead with no spend data at all is a gap, never
 * $0. Spend is heavy-tailed, so the per-class figure is a sum plus a median with a bootstrap
 * interval; never a mean.
 *
 * Backfill. Claude Code prunes old transcripts, so every run merges the windows it reads into
 * `<BEADWEAVER_HOME>/metrics/spend-windows.jsonl` and reads that back: a window seen once is kept
 * after its transcript is gone. The first run on a machine is the one-time backfill.
 *
 * Read-only against the bead store and transcripts; prints ids, counts and dollars only.
 */
const fs = require('node:fs');
const path = require('node:path');
const frame = require('./frame.js');

const EVENT_PREFIX = 'bw-event ';
const CLASSES = ['handoff-blocked', 'needs-input-malformed', 'rebase-conflict', 'rerun-red', 'rerun-red-on-main', 'session-lost', 'test-integrity', 'unclassified'];
const SOURCES = ['transcripts', 'dispatch_usage', 'none'];

/** A bw-event comment's body, or undefined. Any kind is accepted here (conflict, step, ...); callers pick. */
function parseEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  try {
    const b = JSON.parse(text.slice(EVENT_PREFIX.length));
    return b && typeof b === 'object' && !Array.isArray(b) && b.v === 1 && typeof b.at === 'string' && typeof b.kind === 'string' ? b : undefined;
  } catch {
    return undefined;
  }
}

/** The class a free-text failure reason names, or null when it records no failure (a question
 * asked, or the queue's "adds nothing to main" after the branch had already landed). */
function classOfReason(reason) {
  const t = String(reason || '').toLowerCase();
  if (/session asked|adds nothing to main/.test(t)) return null;
  if (/no handoff/.test(t)) return 'session-lost';
  if (/outcome is blocked/.test(t)) return 'handoff-blocked';
  if (/needs-input|is not one of|not a json array/.test(t)) return 'needs-input-malformed';
  if (/test-integrity|deleted test|skip\/only/.test(t)) return 'test-integrity';
  if (/conflict|rebase/.test(t)) return 'rebase-conflict';
  if (/on main|parked/.test(t)) return 'rerun-red-on-main';
  if (/rerun|exit -?\d|npm test|failing|timed out/.test(t)) return 'rerun-red';
  return 'unclassified';
}

/** The class of a failed verify event: its most specific failed check, and for `handoff` its reason.
 * null for a handoff that asked a question. `undefined` for a handoff failure with no reason
 * recorded (events before bw-vwgq.2), resolved by the event that follows it. */
function classOfVerify(e) {
  const failed = Array.isArray(e.failed) ? e.failed : [];
  if (failed.includes('test-integrity')) return 'test-integrity';
  if (failed.includes('rebase')) return 'rebase-conflict';
  if (failed.includes('rerun')) return 'rerun-red';
  if (failed.includes('handoff')) {
    if (!e.reason) return undefined;
    const c = classOfReason(e.reason);
    return c === 'unclassified' ? 'needs-input-malformed' : c;
  }
  return 'unclassified';
}

const isLanded = (bead) => bead.status === 'closed' && !!bead.closed_at;

/** Every failure episode of `bead` ({at, class, source}), oldest first. `comments` are its comment texts. */
function episodesOf(bead, comments) {
  const events = (comments || []).flatMap((t) => parseEvent(t) || []).sort((a, b) => a.at.localeCompare(b.at));
  const out = [];
  const meta = bead.metadata || {};
  // Events before bw-vwgq.2 carry no reason. A reasonless state:failed takes the reason of a failed
  // `step` event since the last verify/state, else -- only when it is the bead's last state event --
  // the bead's failure_reason metadata (overwritten by each later failure, so older ones can't use it).
  const lastState = events.filter((e) => e.kind === 'state').pop();
  const noReason = (at) => ({ at, class: 'unclassified', source: 'event', noReason: true });
  let afterFailedVerify = false;
  let failedStep = null;
  let unresolved = null; // a reasonless handoff failure: a question if needs-input follows, else a failure
  for (const e of events) {
    if (e.kind === 'verify') {
      if (unresolved) out.push(noReason(unresolved.at));
      unresolved = null;
      afterFailedVerify = false;
      failedStep = null;
      if (e.passed) continue;
      const cls = classOfVerify(e);
      if (cls === undefined) unresolved = { at: e.at };
      else if (cls !== null) out.push({ at: e.at, class: cls, source: 'event' });
      afterFailedVerify = cls !== null;
    } else if (e.kind === 'state') {
      if (unresolved) {
        if (e.to !== 'needs-input') out.push(noReason(unresolved.at));
        unresolved = null;
        if (e.to === 'failed') continue; // the same episode as the reasonless verify before it
      }
      if (e.to === 'parked') out.push({ at: e.at, class: 'rerun-red-on-main', source: 'event' });
      else if (e.to === 'failed' && !afterFailedVerify) {
        const reason = e.reason || failedStep || (e === lastState ? meta.failure_reason : null);
        if (!reason) out.push(noReason(e.at));
        else {
          const cls = classOfReason(reason);
          if (cls) out.push({ at: e.at, class: cls, source: 'event' });
        }
      }
      afterFailedVerify = false;
      failedStep = null;
    } else if (e.kind === 'step' && e.edge === 'ended' && e.outcome === 'failed') {
      failedStep = `${e.step}: ${e.detail || ''}`;
    } else if (e.kind === 'verb' && e.name === 'relaunch') {
      out.push({ at: e.at, class: 'session-lost', source: 'event' });
    }
  }
  if (unresolved) out.push(noReason(unresolved.at));
  if (events.some((e) => e.kind === 'verify' || e.kind === 'state') || isLanded(bead)) return out;

  // No verify or state event at all (a bead from before the event log, or one never verified): the metadata.
  const at = meta.handoff_at || bead.updated_at || bead.started_at || bead.created_at || null;
  if (meta.outcome === 'blocked') return out.concat({ at, class: 'handoff-blocked', source: 'metadata' });
  if (meta.failure_reason) {
    const cls = classOfReason(meta.failure_reason);
    if (cls) return out.concat({ at, class: cls, source: 'metadata' });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Spend: transcripts over every session, else dispatch_usage (the last session only).
// ---------------------------------------------------------------------------

function parseUsage(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Each session's cumulative cost over time: Map sessionId -> [{t (ms), total}]. A cost-state line has
 * no timestamp of its own, so it takes the timestamp of the last timestamped entry before it. */
function costCurves(files) {
  const curves = new Map();
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    let sessionId = null;
    let lastT = NaN;
    const pts = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (!sessionId && e.sessionId) sessionId = e.sessionId;
      if (e.type === 'cost-state' && typeof e.totalCostUSD === 'number') {
        if (!Number.isNaN(lastT)) pts.push({ t: lastT, total: e.totalCostUSD });
      } else if (e.timestamp && !e.isSidechain) {
        const t = Date.parse(e.timestamp);
        if (!Number.isNaN(t)) lastT = t;
      }
    }
    sessionId = sessionId || path.basename(file, '.jsonl');
    if (pts.length) curves.set(sessionId, (curves.get(sessionId) || []).concat(pts).sort((a, b) => a.t - b.t));
  }
  return curves;
}

const MAX_CURVE_POINTS = 64;

/** `windows` with `curve`: [[iso, fraction of the window's cost spent by then]], from its session's
 * cost curve; null when the session has no cost-state inside the window. */
function withCurves(windows, curves) {
  return windows.map((w) => {
    const pts = curves.get(w.sessionId) || [];
    const start = Date.parse(w.startTs);
    const end = Date.parse(w.endTs);
    if (!pts.length || Number.isNaN(start) || Number.isNaN(end)) return { ...w, curve: null };
    const totalAt = (t) => pts.filter((p) => p.t <= t).reduce((_, p) => p.total, 0);
    const base = totalAt(start);
    const full = totalAt(end) - base;
    const inside = pts.filter((p) => p.t > start && p.t <= end);
    if (full <= 0 || !inside.length) return { ...w, curve: null };
    const step = Math.ceil(inside.length / MAX_CURVE_POINTS);
    const kept = inside.filter((_, i) => i % step === step - 1 || i === inside.length - 1);
    return { ...w, curve: kept.map((p) => [new Date(p.t).toISOString(), Math.min(1, Math.max(0, (p.total - base) / full))]) };
  });
}

/** A bead's spend: {source, total, sessions: [{sessionId, start, end, cost, curve}]}; total null with
 * source 'none'. With transcripts each window is its own entry (a session can hold several). */
function beadSpend(bead, windows) {
  const sessions = (windows || [])
    .filter((w) => w.beadId === bead.id && typeof w.costUSD === 'number')
    .map((w) => ({ sessionId: w.sessionId, start: w.startTs || null, end: w.endTs || null, cost: w.costUSD, curve: w.curve || null }))
    .sort((a, b) => String(a.end).localeCompare(String(b.end)));
  if (sessions.length) return { source: 'transcripts', total: sessions.reduce((n, s) => n + s.cost, 0), sessions };
  const meta = bead.metadata || {};
  const usage = parseUsage(meta.dispatch_usage);
  if (usage && typeof usage.total_cost_usd === 'number') {
    const end = meta.handoff_at || bead.closed_at || bead.updated_at || null;
    return { source: 'dispatch_usage', total: usage.total_cost_usd, sessions: [{ sessionId: meta.dispatch_session || null, start: meta.dispatch_started_at || null, end, cost: usage.total_cost_usd, curve: null }] };
  }
  return { source: 'none', total: null, sessions: [] };
}

/** Fraction of session `s`'s cost spent by instant `t` (ms; +-Infinity allowed): its curve when it
 * has one, else all of it at its end. */
function spentBy(s, t) {
  if (t === -Infinity) return 0;
  if (t === Infinity) return 1;
  const end = Date.parse(s.end || s.start);
  if (Number.isNaN(end) || t >= end) return Number.isNaN(end) ? 0 : 1;
  if (!s.curve) return 0;
  let f = 0;
  for (const [iso, frac] of s.curve) if (Date.parse(iso) <= t) f = frac;
  return f;
}

/** Charges each episode the spend between the previous episode and it -- the attempt that failed.
 * A session spanning an episode (a retry that resumed the same session) is cut at it along its
 * cost curve. Returns {charged: episodes with `cost` (null = gap), tail: spend after the last
 * episode (null when the bead has no spend data), slices: [{sessionId, at, cost, charged: the
 * class it was charged to, or null for the tail}]}. */
function attribute(episodes, spend) {
  const eps = episodes.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const bounds = [-Infinity, ...eps.map((e) => Date.parse(e.at)), Infinity];
  const sums = eps.map(() => ({ cost: 0, any: false }));
  const slices = [];
  for (const s of spend.sessions) {
    const end = s.end || s.start;
    for (let i = 0; i < bounds.length - 1; i++) {
      const frac = spentBy(s, bounds[i + 1]) - spentBy(s, bounds[i]);
      if (frac <= 0) continue;
      const cost = s.cost * frac;
      const at = i < eps.length && (!end || eps[i].at < end) ? eps[i].at : end;
      slices.push({ sessionId: s.sessionId, at, cost, charged: i < eps.length ? eps[i].class : null });
      if (i < eps.length) {
        sums[i].cost += cost;
        sums[i].any = true;
      }
    }
  }
  const charged = eps.map((e, i) => ({ ...e, cost: spend.source === 'none' || (spend.source === 'dispatch_usage' && !sums[i].any) ? null : sums[i].cost }));
  const tail = spend.source === 'none' ? null : slices.filter((s) => s.charged === null).reduce((n, s) => n + s.cost, 0);
  return { charged, tail, slices };
}

// ---------------------------------------------------------------------------
// Heavy-tail statistics: median, quantile, seeded bootstrap interval.
// ---------------------------------------------------------------------------

/** Nearest-rank quantile (q in 0..1) of a non-empty array; null when empty. */
function quantile(xs, q) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  if (q === 0.5) {
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}
const median = (xs) => quantile(xs, 0.5);

/** mulberry32: a small seeded PRNG, so a bootstrap interval is reproducible run to run. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile bootstrap 95% interval of `stat` over `xs`: [lo, hi], or null when xs is empty. */
function bootstrapCI(xs, stat, { samples = 1000, seed = 1 } = {}) {
  if (!xs.length) return null;
  const rand = rng(seed);
  const stats = [];
  for (let i = 0; i < samples; i++) {
    const resample = xs.map(() => xs[Math.floor(rand() * xs.length)]);
    stats.push(stat(resample));
  }
  stats.sort((a, b) => a - b);
  return [stats[Math.floor(0.025 * samples)], stats[Math.ceil(0.975 * samples) - 1]];
}

// ---------------------------------------------------------------------------
// Report.
// ---------------------------------------------------------------------------

/** Every bead's episodes, spend and attribution: the shared ledger efficiency.js builds on too. */
function ledger({ beads, comments = {}, windows = [] }) {
  return beads.map((bead) => {
    const episodes = episodesOf(bead, comments[bead.id]);
    const spend = beadSpend(bead, windows);
    return { bead, episodes, spend, ...attribute(episodes, spend) };
  });
}

function failureReport(data) {
  const rows = ledger(data);
  const all = rows.flatMap((r) => r.charged.map((e) => ({ ...e, beadId: r.bead.id })));
  const sources = Object.fromEntries(SOURCES.map((s) => [s, 0]));
  for (const r of rows) if (r.episodes.length) sources[r.spend.source]++;
  const classes = CLASSES.map((cls) => {
    const eps = all.filter((e) => e.class === cls);
    const costs = eps.filter((e) => e.cost !== null).map((e) => e.cost);
    return {
      class: cls,
      episodes: eps.length,
      beads: new Set(eps.map((e) => e.beadId)).size,
      costed: costs.length,
      gaps: eps.length - costs.length,
      noReason: eps.filter((e) => e.noReason).length,
      spend: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
      median: median(costs),
      medianCI: bootstrapCI(costs, median),
    };
  })
    .filter((c) => c.episodes > 0)
    .sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1) || b.episodes - a.episodes);
  const ats = all.map((e) => e.at).filter(Boolean).sort();
  return { classes, sources, episodes: all.length, beads: rows.filter((r) => r.episodes.length).length, from: ats[0] || null, to: ats[ats.length - 1] || null };
}

const usd = (n) => (n === null || n === undefined ? frame.NO_DATA : `$${n.toFixed(2)}`);
const ci = (pair) => (pair ? `[${usd(pair[0])}, ${usd(pair[1])}]` : '');

function renderFailures(r) {
  if (!r.episodes) return 'failure classes: no failure episodes in the store\n';
  const lines = [`failure classes: ${r.episodes} episodes on ${r.beads} beads, ${r.from ? frame.isoWeek(r.from) : '?'} to ${r.to ? frame.isoWeek(r.to) : '?'}`];
  const width = Math.max(...r.classes.map((c) => c.class.length));
  for (const c of r.classes) {
    const med = c.costed >= frame.MIN_N_FOR_RATE ? `median ${usd(c.median)} ${ci(c.medianCI)}` : `median ${usd(c.median)} (n<${frame.MIN_N_FOR_RATE}, no interval)`;
    lines.push(`  ${c.class.padEnd(width)}  n=${c.episodes} on ${c.beads} beads  spend ${usd(c.spend)} over ${c.costed} costed  ${med}${c.gaps ? `  gap: ${c.gaps} with no spend data` : ''}${c.noReason ? `  (${c.noReason} recorded no reason)` : ''}`);
  }
  lines.push(`spend source (beads with a failure): ${SOURCES.map((s) => `${s} ${r.sources[s]}`).join(', ')}`);
  lines.push('  definition: an episode is one failed verify, park, queue failure or relaunch; it is charged the spend');
  lines.push('  since the bead\'s previous episode (a session spanning it is cut along its cost curve). Spend: transcripts');
  lines.push('  over every session when present, else dispatch_usage (last session only). Medians with 1000-sample');
  lines.push('  bootstrap 95% intervals.');
  lines.push('  gap: an episode with no spend data counts in n but not in spend -- it is never $0. "recorded no');
  lines.push('  reason": events from before bw-vwgq.2 name no reason, so their class cannot be read back.');
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Backfill: windows seen once survive their transcript being pruned.
// ---------------------------------------------------------------------------

const WINDOW_FIELDS = ['sessionId', 'beadId', 'openedBy', 'closedBy', 'startTs', 'endTs', 'costUSD', 'costBasis', 'curve', 'firstCallTokens', 'tokenTotal'];
const windowKey = (w) => `${w.sessionId}\t${w.beadId}\t${w.startTs}`;

function backfillPath(home) {
  return path.join(home, 'metrics', 'spend-windows.jsonl');
}

/** Merges freshly read `windows` into `home`'s spend-window snapshot (a fresh read replaces the
 * stored copy of the same window) and writes it back. Returns {file, windows: the merged set, added}. */
function mergeBackfill(home, windows) {
  const file = backfillPath(home);
  const merged = new Map();
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    /* first run: the backfill */
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const w = JSON.parse(line);
      merged.set(windowKey(w), w);
    } catch {
      /* skip a torn line */
    }
  }
  let added = 0;
  for (const w of windows) {
    const k = windowKey(w);
    if (!merged.has(k)) added++;
    merged.set(k, Object.fromEntries(WINDOW_FIELDS.map((f) => [f, w[f] ?? null])));
  }
  const rows = [...merged.values()].sort((a, b) => String(a.startTs).localeCompare(String(b.startTs)));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((w) => JSON.stringify(w)).join('\n') + (rows.length ? '\n' : ''));
  return { file, windows: rows, added };
}

module.exports = {
  CLASSES,
  SOURCES,
  parseEvent,
  classOfReason,
  episodesOf,
  isLanded,
  costCurves,
  withCurves,
  beadSpend,
  attribute,
  ledger,
  quantile,
  median,
  bootstrapCI,
  failureReport,
  renderFailures,
  usd,
  ci,
  backfillPath,
  mergeBackfill,
};
