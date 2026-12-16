#!/usr/bin/env node
'use strict';
/**
 * Action latency in the metrics report (bw-pjwd.6, epic bw-pjwd; docs/design/action-latency.md).
 *
 *   npm run metrics -- --latency        (this section alone; `npm run metrics -- <repo>` prints it too)
 *
 * Reads `<home>/metrics/latency/*.jsonl` (src/metrics/actionLatency.ts samples) and prints, per budget
 * class and per action, p50/p95 of: shown perceived, shown actual, responsive, completed (no budget);
 * counts of ok / failed / timeout / reverted / abandoned; the view most often slowest; and the phase
 * (a bd, git, store or refresh call, bw-thum) most often longest, with its median. A proxy
 * sample (a native tree row fetch, not a painted frame) is flagged `~`. Read-only.
 *
 * Budgets are fixed targets from day one (docs/decisions.md "Latency budgets are fixed targets from day
 * one"): scripts/metrics/thresholds.json `latency.*` entries, evaluated through alerts.js and written to
 * breaches.json by report.js's mergeAndWriteBreaches, so they reach the status bar like every other
 * breach. Class 'external' (opens an editor or terminal), 'long-running' (Verify now: its handler returns when the
 * verification does, bw-egej.10) and an unclassed sample have no budget.
 *
 * Percentile: nearest rank, sorted[ceil(p/100 * n) - 1]. A mark a sample never reached (a timed-out or
 * failed action has no responsive mark) is left out of that mark's list, never counted as 0.
 */
const fs = require('node:fs');
const path = require('node:path');
const alerts = require('./alerts.js');

/** The summary never prints more than this many lines (alert lines included). */
const MAX_LINES = 30;
const OUTCOMES = ['ok', 'failed', 'timeout', 'reverted', 'abandoned'];
const UNCLASSED = 'unclassed';
const CLASS_ORDER = ['local-form', 'bd-write', 'external', 'long-running', UNCLASSED];
/** Classes with no budget: a time the user does not wait on as on a click (an editor opening, a verification running). */
const UNBUDGETED = new Set(['external', 'long-running', UNCLASSED]);

/** Frame keys of the budgeted metrics (scripts/metrics/thresholds.json). */
const KEYS = {
  localFormPerceived: 'latency.local_form.perceived_p95_ms',
  localFormActual: 'latency.local_form.actual_p95_ms',
  bdWritePerceived: 'latency.bd_write.perceived_p95_ms',
  bdWriteActual: 'latency.bd_write.actual_p95_ms',
  responsiveAfterShown: 'latency.responsive_after_shown_p95_ms',
};
const LATENCY_KEYS = new Set(Object.values(KEYS));

/** Actions whose elapsed time is the work itself (Verify now runs the test suite), whatever class an older build recorded (bw-ywjd). */
const LONG_RUNNING_ACTIONS = /(^|\.)verifyNowBead$/;

/** A sample from a demo window (bead ids `demo-*`) is not the user's cockpit: it never counts (bw-ywjd). */
function isReal(sample) {
  return !(typeof sample.beadId === 'string' && /^demo-/.test(sample.beadId));
}

/** 'local form', 'Local_Form' and 'local-form' are one class. */
function classOf(sample) {
  if (LONG_RUNNING_ACTIONS.test(sample.action || '')) return 'long-running';
  const c =typeof sample.class === 'string' ? sample.class.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
  return c || UNCLASSED;
}

/** Every sample in `<home>/metrics/latency/*.jsonl`, torn lines skipped; [] when the directory is absent. */
function readSamples(home) {
  const dir = path.join(home, 'metrics', 'latency');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  } catch {
    return [];
  }
  const samples = [];
  for (const f of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(dir, f), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const s = JSON.parse(line);
        if (s && typeof s === 'object' && typeof s.action === 'string') samples.push(s);
      } catch {
        /* skip a torn line */
      }
    }
  }
  return samples;
}

/** Nearest-rank percentile of `xs` (any order); null for none. */
function percentile(xs, p) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)];
}

const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : null);

/** The four marks of a sample, null where it never reached one. `afterShown` = responsive - actual shown. */
function marksOf(s) {
  const m = s.marks || {};
  const actual = m.actual || {};
  const perceived = num((m.perceived || {}).shownMs);
  const shown = num(actual.shownMs);
  const responsive = num(actual.responsiveMs);
  return {
    perceived,
    actual: shown,
    responsive,
    completed: num(actual.completedMs),
    afterShown: shown !== null && responsive !== null ? Math.max(0, responsive - shown) : null,
  };
}

/** The most frequent value of `xs`, ties broken alphabetically; null for none. */
function mostOften(xs) {
  const counts = new Map();
  for (const x of xs) counts.set(x, (counts.get(x) || 0) + 1);
  let best = null;
  for (const [k, c] of counts) if (best === null || c > best.c || (c === best.c && k < best.k)) best = { k, c };
  return best ? { view: best.k, count: best.c } : null;
}

/** The longest phase of a sample (bw-thum: `phases` are written longest first, but a hand-edited file is not trusted). */
function longestPhase(s) {
  if (!Array.isArray(s.phases)) return null;
  let best = null;
  for (const p of s.phases) {
    if (p && typeof p.name === 'string' && num(p.durationMs) !== null && (best === null || p.durationMs > best.durationMs)) best = p;
  }
  return best;
}

/** The phase most often longest across `samples`, with the median of its duration in those samples; null when none carries phases. */
function slowestPhase(samples) {
  const longest = samples.map(longestPhase).filter(Boolean);
  const top = mostOften(longest.map((p) => p.name));
  if (!top) return null;
  return { name: top.view, count: top.count, p50: percentile(longest.filter((p) => p.name === top.view).map((p) => p.durationMs), 50) };
}

/** Failed samples counted by `reasonCode` (bw-xydt), most frequent first, ties alphabetical; a failure with no code counts as 'unknown'. */
function failureReasons(samples) {
  const counts = new Map();
  for (const s of samples) {
    if (s.outcome !== 'failed') continue;
    const code = typeof s.reasonCode === 'string' && s.reasonCode ? s.reasonCode : 'unknown';
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  return [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

/** p50/p95 of each mark, outcome counts, proxy count and slowest view for one group of samples. */
function summarise(samples) {
  const marks = samples.map(marksOf);
  const col = (k) => marks.map((m) => m[k]).filter((n) => n !== null);
  const stat = (k) => {
    const xs = col(k);
    return { n: xs.length, p50: percentile(xs, 50), p95: percentile(xs, 95) };
  };
  const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  for (const s of samples) if (s.outcome in outcomes) outcomes[s.outcome]++;
  return {
    n: samples.length,
    perceived: stat('perceived'),
    actual: stat('actual'),
    responsive: stat('responsive'),
    completed: stat('completed'),
    afterShown: stat('afterShown'),
    outcomes,
    proxy: samples.filter((s) => s.proxy === true).length,
    slowest: mostOften(samples.map((s) => s.slowestView).filter((v) => typeof v === 'string')),
    slowestPhase: slowestPhase(samples),
    failures: failureReasons(samples),
  };
}

/** The whole report: overall, per class (CLASS_ORDER), per action (busiest first). */
function analyse(samples) {
  const group = (keyOf) => {
    const m = new Map();
    for (const s of samples) m.set(keyOf(s), (m.get(keyOf(s)) || []).concat(s));
    return m;
  };
  const byClass = [...group(classOf)].map(([cls, xs]) => ({ cls, ...summarise(xs) }));
  byClass.sort((a, b) => (CLASS_ORDER.indexOf(a.cls) + 1 || 99) - (CLASS_ORDER.indexOf(b.cls) + 1 || 99) || a.cls.localeCompare(b.cls));
  const byAction = [...group((s) => s.action)].map(([action, xs]) => ({ action, cls: mostOften(xs.map(classOf)).view, ...summarise(xs) }));
  byAction.sort((a, b) => b.n - a.n || a.action.localeCompare(b.action));
  return { overall: summarise(samples), byClass, byAction, samples: samples.length };
}

/** The five budgeted metrics as alerts.js rows; none has a threshold of its own here (thresholds.json owns that).
 * The budgets judge p95 of the class's own samples; responsive-after-shown spans every class with a budget. */
function alertMetrics(samples, window = 'latency samples') {
  const budgeted = samples.filter((s) => !UNBUDGETED.has(classOf(s)));
  const of = (cls) => summarise(samples.filter((s) => classOf(s) === cls));
  const row = (key, label, value, gap, cause) => ({ key, label, window, value, gap: value === null ? gap : null, ...(cause ? { cause } : {}) });
  const form = of('local-form');
  const write = of('bd-write');
  const after = summarise(budgeted).afterShown;
  const causeOf = (pool, mark) => culprit(pool, mark);
  const formPool = samples.filter((s) => classOf(s) === 'local-form');
  const writePool = samples.filter((s) => classOf(s) === 'bd-write');
  return [
    row(KEYS.localFormPerceived, 'local form perceived p95 (ms)', form.perceived.p95, 'no local-form samples recorded yet', causeOf(formPool, 'perceived')),
    row(KEYS.localFormActual, 'local form actual p95 (ms)', form.actual.p95, 'no local-form samples recorded yet', causeOf(formPool, 'actual')),
    row(KEYS.bdWritePerceived, 'bd write perceived p95 (ms)', write.perceived.p95, 'no bd-write samples recorded yet', causeOf(writePool, 'perceived')),
    row(KEYS.bdWriteActual, 'bd write actual p95 (ms)', write.actual.p95, 'no bd-write samples recorded yet', causeOf(writePool, 'actual')),
    row(KEYS.responsiveAfterShown, 'responsive after shown p95 (ms)', after.p95, 'no sample has both a shown and a responsive mark', causeOf(budgeted, 'afterShown')),
  ];
}

/** The action holding the slowest `mark` in `pool` (the sample that sets the p95 tail), as `action (N ms)`; undefined for none. */
function culprit(pool, mark) {
  let best = null;
  for (const s of pool) {
    const v = marksOf(s)[mark];
    if (v !== null && (best === null || v > best.v)) best = { v, action: s.action };
  }
  return best ? `${best.action} (${Math.round(best.v)} ms)` : undefined;
}

const ms = (n) => (n === null ? '-' : String(Math.round(n)));
const pair = (s) => `${ms(s.p50)}/${ms(s.p95)}`;
const marksText = (g) => `perceived ${pair(g.perceived)} actual ${pair(g.actual)} responsive ${pair(g.responsive)} completed ${pair(g.completed)}`;
const outcomesText = (g) => OUTCOMES.map((o) => `${g.outcomes[o]} ${o}`).join(', ');

/**
 * The section: header, definition, gaps and the pairing (bw-mjrs's frame), the per-class and per-action
 * rows and the breach lines of `alerts.alertsReport`, never more than MAX_LINES. Per-action rows are
 * what is trimmed when they do not fit ("+N more actions").
 * @returns {{text: string, breaches: object[]|null, metrics: object[], lines: number}}
 */
function latencyReport(allSamples, thresholds, { weeksCollected = 0, window } = {}) {
  const samples = allSamples.filter(isReal);
  const a = analyse(samples);
  const metrics = alertMetrics(samples, window);
  const { text: alertText, breaches } = alerts.alertsReport(thresholds, metrics, { weeksCollected });
  const proxyN = a.overall.proxy;
  const unclassed = a.byClass.find((c) => c.cls === UNCLASSED);

  const head = [`action latency: ${a.samples} sample(s), ms p50/p95${proxyN ? `, ${proxyN} proxy (~)` : ''}`];
  if (!a.samples) {
    return finish([...head, '  no samples (nothing recorded in ~/.beadweaver/metrics/latency yet)', ...alertText.trimEnd().split('\n')], breaches, metrics);
  }
  head.push(
    '  definition: ms from the command handler being invoked; shown = first frame with the real result (perceived counts optimistic content, actual only confirmed), responsive = webview quiet 300 ms, completed = final outcome of a long-running action',
    `  gap: ~ marks a proxy (a native tree row fetch, not a painted frame)${unclassed ? `; ${unclassed.n} sample(s) carry no class and have no budget` : ''}; a mark a sample never reached is left out, not counted as 0`,
    '  paired: perceived beside actual (a gap between them is optimism); completed has no budget',
  );
  const classLines = ['by class'].concat(a.byClass.map((c) => `  ${c.cls}${c.proxy ? '~' : ''} n=${c.n}: ${marksText(c)}`));
  const tail = [
    `outcomes: ${outcomesText(a.overall)}`,
    `slowest view (most often): ${a.overall.slowest ? `${a.overall.slowest.view} (${a.overall.slowest.count} of ${a.samples})` : 'no data'}`,
    ...(a.overall.failures.length ? [`failures by reason: ${a.overall.failures.map((f) => `${f.code} ${f.count}`).join(', ')}`] : []),
    ...alertText.trimEnd().split('\n'),
  ];
  const fixed = [...head, ...classLines, ...tail];
  const room = MAX_LINES - fixed.length - 1; // 1 for the "by action" heading
  const actionLine = (x) =>
    `  ${x.action}${x.proxy ? '~' : ''} [${x.cls}] n=${x.n}${x.proxy ? ` (${x.proxy} proxy)` : ''}: ${marksText(x)}; ${outcomesText(x)}; slowest ${x.slowest ? x.slowest.view : 'no data'}; slowest phase ${x.slowestPhase ? `${x.slowestPhase.name} ${ms(x.slowestPhase.p50)}ms` : '-'}`;
  let actionLines = [];
  if (room >= 2) {
    const shown = a.byAction.length <= room ? a.byAction : a.byAction.slice(0, room - 1);
    actionLines = ['by action', ...shown.map(actionLine)];
    if (shown.length < a.byAction.length) actionLines.push(`  +${a.byAction.length - shown.length} more action(s)`);
  }
  return finish([...head, ...classLines, ...actionLines, ...tail], breaches, metrics);
}

function finish(lines, breaches, metrics) {
  const out = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines;
  return { text: out.join('\n') + '\n', breaches, metrics, lines: out.length };
}

module.exports = {
  MAX_LINES,
  KEYS,
  LATENCY_KEYS,
  classOf,
  isReal,
  readSamples,
  percentile,
  marksOf,
  mostOften,
  slowestPhase,
  failureReasons,
  summarise,
  analyse,
  alertMetrics,
  latencyReport,
};
