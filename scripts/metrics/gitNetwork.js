#!/usr/bin/env node
'use strict';
/**
 * Network git budget (bw-mjzh.10, epic bw-mjzh; docs/design/main-authority.md section 9):
 *
 *   npm run metrics -- --git-network     (this section alone; `npm run metrics -- <repo>` prints it too)
 *
 * Reads `<home>/metrics/git-network/*.jsonl` (src/metrics/gitNetwork.ts: one line per `fetch`, `ls-remote`, `pull`,
 * `push` or `clone` the extension host ran) and reports `git.network_calls_per_minute_idle`: the busiest
 * ten-minute stretch of the last 24 hours, as calls per minute. Only the READS count (`fetch`, `ls-remote`,
 * `pull`, `clone`): a `push` is the queue landing or a bead branch being handed off, work somebody asked for, while a
 * read of "is this on main" that reaches the network is the shape that made bw-ewsm (48 FETCH_HEAD rewrites in
 * 85 s, about 34 a minute). The slow catch-up timer (default every five minutes), a due cleanup job and a land's own
 * fetch stay far under the threshold of 1; a loop does not.
 *
 * Why a ten-minute window and not "calls in any one minute": two legitimate calls can land in one minute (a catch-up and a
 * land's fetch); a loop is sustained. The mean over ten minutes tells them apart without needing to know when the
 * machine was idle.
 *
 * Threshold: scripts/metrics/thresholds.json `git.network_calls_per_minute_idle` (max 1), evaluated through alerts.js and
 * merged into breaches.json by report.js, so it reaches the session-start hook and the status bar like a leaked worktree.
 * No samples in the last 24 hours is a value of 0, not a gap: the recorder writes only when git ran, so silence is idle.
 */
const fs = require('node:fs');
const path = require('node:path');
const alerts = require('./alerts.js');

const KEY = 'git.network_calls_per_minute_idle';
const GIT_NETWORK_KEYS = new Set([KEY]);
const READ_VERBS = new Set(['fetch', 'ls-remote', 'pull', 'clone']);
const WINDOW_MS = 10 * 60 * 1000;
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** Every sample in `<home>/metrics/git-network/*.jsonl`, torn lines skipped; [] when the directory is absent. */
function readSamples(home) {
  const dir = path.join(home, 'metrics', 'git-network');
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
        if (s && typeof s === 'object' && typeof s.verb === 'string' && !Number.isNaN(Date.parse(s.at))) samples.push(s);
      } catch {
        /* skip a torn line */
      }
    }
  }
  return samples;
}

/** The busiest `WINDOW_MS` stretch among the read calls of the last 24 h before `now`: `{perMinute, calls, at}`
 * (`at`: the window's start), or `{perMinute: 0, calls: 0, at: null}` when there are none. */
function busiestWindow(samples, now = Date.now()) {
  const times = samples
    .filter((s) => READ_VERBS.has(s.verb))
    .map((s) => Date.parse(s.at))
    .filter((t) => t <= now && t > now - LOOKBACK_MS)
    .sort((a, b) => a - b);
  let best = { perMinute: 0, calls: 0, at: null };
  let lo = 0;
  for (let hi = 0; hi < times.length; hi++) {
    while (times[hi] - times[lo] >= WINDOW_MS) lo++;
    const calls = hi - lo + 1;
    if (calls > best.calls) best = { perMinute: calls / (WINDOW_MS / 60000), calls, at: new Date(times[lo]).toISOString() };
  }
  return best;
}

/** The metric in alerts.js's shape ({key, label, window, value, gap}). */
function alertMetrics(samples, now = new Date()) {
  const busiest = busiestWindow(samples, now.getTime());
  return [{ key: KEY, label: 'network git calls per minute, busiest 10 min of the last 24 h', window: now.toISOString().slice(0, 10), value: busiest.perMinute, gap: null }];
}

/** `{text, breaches}`: the printed section, and the breaches to merge (null when no threshold is configured). */
function gitNetworkReport(samples, thresholds, { weeksCollected = 0, now = new Date() } = {}) {
  const busiest = busiestWindow(samples, now.getTime());
  const byVerb = {};
  for (const s of samples) {
    const t = Date.parse(s.at);
    if (t <= now.getTime() && t > now.getTime() - LOOKBACK_MS) byVerb[s.verb] = (byVerb[s.verb] || 0) + 1;
  }
  const lines = ['network git (last 24 h)'];
  const verbs = Object.keys(byVerb).sort();
  lines.push(verbs.length ? `  calls: ${verbs.map((v) => `${v} ${byVerb[v]}`).join(', ')}` : '  calls: none recorded');
  lines.push(`  busiest 10 minutes (reads only): ${busiest.calls} call(s) = ${busiest.perMinute.toFixed(2)} per minute${busiest.at ? ` from ${busiest.at}` : ''}`);
  const { text, breaches } = alerts.alertsReport(thresholds, alertMetrics(samples, now), { weeksCollected });
  lines.push(text);
  return { text: lines.join('\n'), breaches };
}

module.exports = { KEY, GIT_NETWORK_KEYS, READ_VERBS, WINDOW_MS, LOOKBACK_MS, readSamples, busiestWindow, alertMetrics, gitNetworkReport };
