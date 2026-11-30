#!/usr/bin/env node
'use strict';

/*
 * The before/after table of the handoff-cost demo (bw-qhkb.7), generated from the shared run log
 * (test-results/runs.jsonl, scripts/test-log.js):
 *
 *   node scripts/demo/handoff-cost-table.js <runs.jsonl> [<more.jsonl> ...] [--before 2026-11-22..2026-11-29]
 *        [--after-from <ISO time>] [--write <README.md>]
 *
 * Three measures, per window, none estimated:
 *   - handoff checks: lines whose `source` is `verify` (the check Beadweaver runs when a bead is handed off);
 *   - handoff check minutes: the summed durationMs of those lines;
 *   - background run minutes: the summed durationMs of the lines Background Runs lists (src/views/backgroundRunsModel.ts
 *     KINDS, minus `verify`, `queue` and `session`): shadow, interval, cooldown, post-merge, baseline, cron, condition, manual.
 * "Before" is a fixed window (default 2026-11-22 up to, not including, 2026-11-29). "After" starts at --after-from (default the
 * commit that made a handoff run only the tests its change reaches, bw-qhkb.5) and ends at the newest line; a window with no
 * lines says so rather than showing zeros, and its per-week figures are the observed total scaled to seven days.
 * A line that appears in two files is counted once.
 */

const fs = require('node:fs');

const DAY_MS = 86_400_000;
/** bw-qhkb.5, 2026-11-29T20:23:54-08:00: from here a handoff check runs unit tests plus only the integration tests it reaches. */
const DEFAULT_AFTER_FROM = '2026-11-30T04:23:54.000Z';
const DEFAULT_BEFORE = { from: '2026-11-22', to: '2026-11-29' };
const BACKGROUND = new Set(['shadow', 'interval', 'cooldown', 'post-merge', 'baseline', 'cron', 'condition', 'manual']);

function readLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const l = JSON.parse(line);
      if (l && typeof l.at === 'string' && Number.isFinite(Date.parse(l.at))) out.push(l);
    } catch {
      /* one bad line never blanks the table */
    }
  }
  return out;
}

/** The same run in two log files counts once. */
function dedupe(lines) {
  const seen = new Set();
  return lines.filter((l) => {
    const key = [l.at, l.command, l.treeId, l.source, l.durationMs].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Totals for the lines with from <= at < to (ms since epoch). */
function measure(lines, from, to) {
  const inWindow = lines.filter((l) => Date.parse(l.at) >= from && Date.parse(l.at) < to);
  const handoff = inWindow.filter((l) => l.source === 'verify');
  const background = inWindow.filter((l) => BACKGROUND.has(l.source));
  const sum = (ls) => ls.reduce((n, l) => n + (Number(l.durationMs) || 0), 0);
  return { lines: inWindow.length, days: (to - from) / DAY_MS, handoffChecks: handoff.length, handoffMs: sum(handoff), backgroundRuns: background.length, backgroundMs: sum(background) };
}

function summarise(lines, { before = DEFAULT_BEFORE, afterFrom = DEFAULT_AFTER_FROM } = {}) {
  const all = dedupe(lines);
  const newest = all.reduce((m, l) => Math.max(m, Date.parse(l.at)), -Infinity);
  const b = measure(all, Date.parse(before.from), Date.parse(before.to));
  const afterStart = Date.parse(afterFrom);
  const a = measure(all, afterStart, Math.max(afterStart, newest + 1));
  return { before: { ...b, label: `${before.from} to ${before.to}` }, after: { ...a, label: `${afterFrom.slice(0, 16).replace('T', ' ')} UTC to the newest line` } };
}

const minutes = (ms) => `${(ms / 60_000).toFixed(1)} min`;
const hours = (ms) => `${(ms / 3_600_000).toFixed(1)} h`;
const perWeek = (n, days) => (days > 0 ? (n / days) * 7 : undefined);

function cells(w, observedOnly) {
  if (w.lines === 0) return ['no runs logged yet', 'no runs logged yet', 'no runs logged yet', 'no runs logged yet'];
  // Under a day observed, a per-week figure would be a guess: show only what was seen.
  const scale = observedOnly && w.days >= 1;
  const wk = (n) => (observedOnly ? `${n} in ${w.days.toFixed(2)} d${scale ? ` (${perWeek(n, w.days).toFixed(0)} per week)` : ', too short to scale to a week'}` : `${n}`);
  return [
    wk(w.handoffChecks),
    `${minutes(w.handoffMs)}${scale ? ` (${minutes(perWeek(w.handoffMs, w.days))} per week)` : ''}`,
    `${w.handoffChecks > 0 ? minutes(w.handoffMs / w.handoffChecks) : 'n/a'}`,
    `${hours(w.backgroundMs)}${scale ? ` (${hours(perWeek(w.backgroundMs, w.days))} per week)` : ''} in ${w.backgroundRuns} runs`,
  ];
}

function render(s) {
  const b = cells(s.before, false);
  const a = cells(s.after, true);
  const rows = [
    ['Handoff checks', 0],
    ['Handoff check time, total', 1],
    ['Handoff check time, per check', 2],
    ['Background run time (shadow, interval, post-merge and the rest)', 3],
  ];
  return [
    `| Measure | Before: ${s.before.label} | After: ${s.after.label} |`,
    '| --- | --- | --- |',
    ...rows.map(([name, i]) => `| ${name} | ${b[i]} | ${a[i]} |`),
  ].join('\n');
}

function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const optIdx = new Set(['--before', '--after-from', '--write'].flatMap((n) => (argv.includes(n) ? [argv.indexOf(n), argv.indexOf(n) + 1] : [])));
  const files = argv.filter((_, i) => !optIdx.has(i));
  if (files.length === 0) throw new Error('usage: handoff-cost-table.js <runs.jsonl> [...] [--before from..to] [--after-from ISO] [--write README.md]');
  const range = opt('--before');
  const before = range ? { from: range.split('..')[0], to: range.split('..')[1] } : DEFAULT_BEFORE;
  const lines = files.flatMap((f) => readLines(fs.readFileSync(f, 'utf8')));
  const table = render(summarise(lines, { before, afterFrom: opt('--after-from') ?? DEFAULT_AFTER_FROM }));
  const target = opt('--write');
  if (target === undefined) {
    console.log(table);
    return;
  }
  const text = fs.readFileSync(target, 'utf8');
  const start = '<!-- table:start -->';
  const end = '<!-- table:end -->';
  const a = text.indexOf(start);
  const z = text.indexOf(end);
  if (a === -1 || z === -1) throw new Error(`${target} has no ${start} ... ${end} block`);
  fs.writeFileSync(target, `${text.slice(0, a + start.length)}\n${table}\n${text.slice(z)}`);
  console.log(`table written into ${target}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { readLines, dedupe, measure, summarise, render, BACKGROUND };
