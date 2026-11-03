#!/usr/bin/env node
'use strict';
/**
 * Test-slot contention report (bw-unfy.5, epic bw-unfy). scripts/test-slot.js appends a `grant` line (class, wait
 * duration, queue depth at grant, the classes that held the slots while it waited) and a `release` line (hold
 * duration) per run to `<git common dir>/bw-test-slots/waits.jsonl`. This reads that log and answers: how often
 * did a merge (queue-class run) wait behind background runs, for how long, and how busy were the slots. The
 * numbers set bw-unfy.7's wait bounds and say whether preemption is worth revisiting.
 *
 *   node scripts/metrics/slots.js [--days N] [--log <file>] [--json]
 *
 * Classes: session, verify, queue, shadow, interval, baseline (test-slot.js `runClass`). A *merge* is a `queue` run;
 * *background* is shadow, interval and baseline -- work nobody is waiting on.
 */
const fs = require('node:fs');
const path = require('node:path');

const MERGE_CLASSES = ['queue'];
const BACKGROUND_CLASSES = ['shadow', 'interval', 'baseline'];

function parseLog(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && (r.kind === 'grant' || r.kind === 'release')) out.push(r);
    } catch {
      /* a torn line */
    }
  }
  return out;
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function waitStats(grants) {
  const waits = grants.map((g) => g.waitMs).sort((a, b) => a - b);
  return { runs: grants.length, totalMs: sum(waits), p50Ms: percentile(waits, 50), p90Ms: percentile(waits, 90), maxMs: waits.length ? waits[waits.length - 1] : 0 };
}

/**
 * @param records parsed log lines
 * @param {{ since?: number, until?: number }} [opts] window in epoch ms; defaults to the log's own span
 */
function report(records, opts = {}) {
  const grants = records.filter((r) => r.kind === 'grant' && (opts.since === undefined || Date.parse(r.at) >= opts.since));
  const releases = records.filter((r) => r.kind === 'release' && grants.some((g) => g.token === r.token));
  const times = grants.map((g) => Date.parse(g.at) - g.waitMs);
  const start = opts.since ?? (times.length ? Math.min(...times) : 0);
  const end = opts.until ?? (releases.length ? Math.max(...releases.map((r) => Date.parse(r.at))) : start);
  const slots = grants.length ? Math.max(...grants.map((g) => g.slots || 1)) : 0;
  const windowMs = Math.max(0, end - start);

  const byClass = {};
  for (const g of grants) (byClass[g.class] ||= []).push(g);
  const classes = {};
  for (const [c, gs] of Object.entries(byClass)) classes[c] = waitStats(gs);

  const merges = grants.filter((g) => MERGE_CLASSES.includes(g.class));
  const mergesWaited = merges.filter((g) => g.waitMs > 0 && (g.behind || []).length > 0);
  const behindBackground = mergesWaited.filter((g) => g.behind.some((c) => BACKGROUND_CLASSES.includes(c)));
  const onlyBackground = behindBackground.filter((g) => g.behind.every((c) => BACKGROUND_CLASSES.includes(c)));

  const busyMs = sum(releases.map((r) => r.heldMs));
  return {
    windowMs,
    slots,
    runs: grants.length,
    classes,
    merges: {
      runs: merges.length,
      waited: mergesWaited.length,
      waitedBehindBackground: behindBackground.length,
      waitedBehindOnlyBackground: onlyBackground.length,
      waitMsBehindBackground: sum(behindBackground.map((g) => g.waitMs)),
      maxWaitMsBehindBackground: behindBackground.length ? Math.max(...behindBackground.map((g) => g.waitMs)) : 0,
    },
    depthAtGrant: { max: grants.length ? Math.max(...grants.map((g) => g.depth || 0)) : 0, mean: grants.length ? sum(grants.map((g) => g.depth || 0)) / grants.length : 0 },
    utilisation: slots && windowMs ? busyMs / (slots * windowMs) : 0,
    busyMs,
  };
}

const fmt = (ms) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${(ms / 1000).toFixed(1)} s`);

function render(r) {
  const lines = [];
  lines.push(`Test-slot contention: ${r.runs} run(s) over ${(r.windowMs / 86_400_000).toFixed(2)} day(s), ${r.slots} slot(s)`);
  lines.push(`Utilisation: ${(r.utilisation * 100).toFixed(1)}% (${fmt(r.busyMs)} held)`);
  lines.push(`Queue depth at grant: max ${r.depthAtGrant.max}, mean ${r.depthAtGrant.mean.toFixed(2)}`);
  lines.push('Wait by class (runs, total, p50, p90, max):');
  for (const [c, s] of Object.entries(r.classes)) lines.push(`  ${c.padEnd(9)} ${String(s.runs).padStart(4)}  ${fmt(s.totalMs)}  ${fmt(s.p50Ms)}  ${fmt(s.p90Ms)}  ${fmt(s.maxMs)}`);
  const m = r.merges;
  lines.push(`Merges (queue runs): ${m.runs}; waited ${m.waited}; waited behind background ${m.waitedBehindBackground} (only background: ${m.waitedBehindOnlyBackground}), ${fmt(m.waitMsBehindBackground)} in all, longest ${fmt(m.maxWaitMsBehindBackground)}`);
  return lines.join('\n');
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  let log = arg('--log');
  if (!log) {
    const { slotDir, WAITS_LOG } = require('../test-slot.js');
    log = path.join(slotDir({ cwd: __dirname }), WAITS_LOG);
  }
  if (!fs.existsSync(log)) {
    console.error(`no contention log at ${log}`);
    return 1;
  }
  const days = Number(arg('--days'));
  const since = days > 0 ? Date.now() - days * 86_400_000 : undefined;
  const r = report(parseLog(fs.readFileSync(log, 'utf8')), { since });
  console.log(argv.includes('--json') ? JSON.stringify(r, null, 2) : render(r));
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseLog, report, render, MERGE_CLASSES, BACKGROUND_CLASSES };
