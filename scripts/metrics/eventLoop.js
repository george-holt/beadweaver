#!/usr/bin/env node
'use strict';
/**
 * Extension-host event-loop delay (bw-cztr, epic bw-drwg; docs/design/delivery-metrics.md "Event-loop delay"):
 *
 *   npm run metrics -- --event-loop     (this section alone; `npm run metrics -- <repo>` prints it too)
 *
 * Reads `<home>/metrics/event-loop/*.jsonl` (src/metrics/eventLoop.ts: one line per five-minute window, milliseconds)
 * and prints ONE line: the windows of the last 24 hours, their worst p99 and max, and the median of the p50s.
 * Report-only: there is no threshold in thresholds.json until a week of data exists. No samples is "no samples",
 * not a zero: silence means the host was not running a production build, not that it was responsive.
 */
const fs = require('node:fs');
const path = require('node:path');

const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** Every sample in `<home>/metrics/event-loop/*.jsonl`, torn lines skipped; [] when the directory is absent. */
function readSamples(home) {
  const dir = path.join(home, 'metrics', 'event-loop');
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
        if (s && typeof s === 'object' && ['p50', 'p99', 'max', 'count'].every((k) => typeof s[k] === 'number') && !Number.isNaN(Date.parse(s.at))) samples.push(s);
      } catch {
        /* skip a torn line */
      }
    }
  }
  return samples;
}

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The one printed line for the samples of the last 24 hours before `now`. */
function eventLoopReport(samples, { now = new Date() } = {}) {
  const recent = samples.filter((s) => {
    const t = Date.parse(s.at);
    return t <= now.getTime() && t > now.getTime() - LOOKBACK_MS;
  });
  if (!recent.length) return 'event-loop delay (last 24 h): no samples';
  const worst = recent.reduce((a, s) => (s.p99 > a.p99 ? s : a));
  const max = Math.max(...recent.map((s) => s.max));
  const observations = recent.reduce((n, s) => n + s.count, 0);
  return `event-loop delay (last 24 h): ${recent.length} window(s), ${observations} observations, median p50 ${median(recent.map((s) => s.p50)).toFixed(1)} ms, worst p99 ${worst.p99.toFixed(1)} ms (${worst.at}), max ${max.toFixed(1)} ms`;
}

const FREEZE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** Every freeze record in `<home>/metrics/freeze-profiles/*.json` (src/metrics/freezeProfile.ts), profile bodies dropped; [] when absent. */
function readFreezes(home) {
  const dir = path.join(home, 'metrics', 'freeze-profiles');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const freezes = [];
  for (const f of files) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (r && typeof r.freezeMs === 'number' && !Number.isNaN(Date.parse(r.at))) {
        delete r.profile;
        r.file = f;
        freezes.push(r);
      }
    } catch {
      /* skip a torn or foreign file */
    }
  }
  return freezes;
}

const where = (f) => `${f.functionName} (${String(f.url).replace(/\\/g, '/').split('/').pop() || 'native'}:${f.line})`;

/**
 * The freezes of the last 7 days before `now`, one line each, newest first: when, how long the host was blocked, the
 * Beadweaver function responsible and the function that held the CPU. [] when there are none.
 */
function freezeLines(freezes, { now = new Date() } = {}) {
  return freezes
    .filter((r) => {
      const t = Date.parse(r.at);
      return t <= now.getTime() && t > now.getTime() - FREEZE_LOOKBACK_MS;
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((r) => {
      const culprit = r.culprit ? where(r.culprit) : 'no Beadweaver function in the profile';
      const self = r.topSelf && (!r.culprit || r.topSelf.functionName !== r.culprit.functionName) ? `, in ${where(r.topSelf)}` : '';
      return `  freeze ${r.at}: ${(r.freezeMs / 1000).toFixed(1)} s, ${culprit}${self}`;
    });
}

module.exports = { LOOKBACK_MS, FREEZE_LOOKBACK_MS, readSamples, eventLoopReport, readFreezes, freezeLines };
