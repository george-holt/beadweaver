#!/usr/bin/env node
'use strict';
/**
 * Summarizes the shared test-run log (bw-auda.5): per tier, run count, failure rate and median
 * duration; the most frequently failing tests; flaky candidates (a test that failed on one run and
 * passed on another run of the SAME commit). See docs/testing.md, "Test reporter".
 *
 *   node scripts/test-summary.js [--log <path>]   # default: scripts/test-log.js's sharedLogFile()
 */
const fs = require('node:fs');
const { sharedLogFile } = require('./test-log.js');

function parseArgs(argv) {
  const out = { log: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--log') out.log = argv[++i];
    else throw new Error(`test-summary: unknown argument ${argv[i]}`);
  }
  return out;
}

/** Every well-formed run line in `text`; a line that fails to parse is skipped, not fatal. */
function parseRuns(text) {
  const runs = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      runs.push(JSON.parse(line));
    } catch {
      /* a partially-written or corrupted line: skip it rather than fail the whole summary */
    }
  }
  return runs;
}

function median(nums) {
  if (nums.length === 0) return undefined;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** One row per tier: run count, failure rate (any failingTests/failed>0 run counts as a failing run) and median duration. */
function byTier(runs) {
  const tiers = new Map();
  for (const r of runs) {
    const t = tiers.get(r.tier) ?? { tier: r.tier, runs: 0, failingRuns: 0, durations: [] };
    t.runs += 1;
    if ((r.failed ?? 0) > 0) t.failingRuns += 1;
    if (typeof r.durationMs === 'number') t.durations.push(r.durationMs);
    tiers.set(r.tier, t);
  }
  return [...tiers.values()]
    .map((t) => ({ tier: t.tier, runs: t.runs, failureRate: t.failingRuns / t.runs, medianDurationMs: median(t.durations) }))
    .sort((a, b) => a.tier.localeCompare(b.tier));
}

/**
 * Every distinct failing test title, how many runs it failed in, most frequent first. `lastMessage` is the
 * error message of its latest failure that recorded one (`failures`, bw-xscq); absent when only lines from
 * before bw-xscq, which keep titles alone, saw it fail.
 */
function mostFrequentFailures(runs, topN = 10) {
  const counts = new Map();
  const lastMessage = new Map();
  for (const r of runs) {
    for (const title of r.failingTests ?? []) counts.set(title, (counts.get(title) ?? 0) + 1);
    for (const f of Array.isArray(r.failures) ? r.failures : []) {
      if (typeof f?.test === 'string' && typeof f.message === 'string') lastMessage.set(f.test, f.message);
    }
  }
  return [...counts.entries()]
    .map(([title, failures]) => ({ title, failures, ...(lastMessage.has(title) ? { lastMessage: lastMessage.get(title) } : {}) }))
    .sort((a, b) => b.failures - a.failures || a.title.localeCompare(b.title))
    .slice(0, topN);
}

/**
 * A test is a flaky candidate when, at the SAME commit, it appears in one run's failingTests and is
 * absent from another run's failingTests for the same tier (a different outcome with nothing about
 * the code having changed). Runs with no commit recorded cannot be compared this way and are skipped.
 */
function flakyCandidates(runs) {
  const byCommitTier = new Map();
  for (const r of runs) {
    if (!r.commit) continue;
    const key = `${r.commit}\u0000${r.tier}`;
    const bucket = byCommitTier.get(key) ?? [];
    bucket.push(r);
    byCommitTier.set(key, bucket);
  }
  const flaky = new Set();
  for (const bucket of byCommitTier.values()) {
    if (bucket.length < 2) continue;
    const failedIn = new Map(); // title -> true/false seen
    for (const r of bucket) {
      const failing = new Set(r.failingTests ?? []);
      for (const title of failing) {
        const seen = failedIn.get(title) ?? { failed: false, passed: false };
        seen.failed = true;
        failedIn.set(title, seen);
      }
    }
    for (const r of bucket) {
      const failing = new Set(r.failingTests ?? []);
      for (const [title, seen] of failedIn) {
        if (!failing.has(title)) seen.passed = true;
      }
    }
    for (const [title, seen] of failedIn) {
      if (seen.failed && seen.passed) flaky.add(title);
    }
  }
  return [...flaky].sort();
}

function printSummary(runs) {
  if (runs.length === 0) {
    console.log('no runs recorded yet');
    return;
  }
  console.log('== Per tier ==');
  for (const t of byTier(runs)) {
    console.log(`  ${t.tier.padEnd(12)} runs ${String(t.runs).padStart(4)}  failure rate ${(t.failureRate * 100).toFixed(1).padStart(5)}%  median ${t.medianDurationMs === undefined ? 'n/a' : `${(t.medianDurationMs / 1000).toFixed(1)}s`}`);
  }
  console.log('\n== Most frequently failing tests ==');
  const top = mostFrequentFailures(runs);
  if (top.length === 0) console.log('  none');
  for (const f of top) {
    console.log(`  ${String(f.failures).padStart(3)}x  ${f.title}`);
    if (f.lastMessage !== undefined) console.log(`        last error: ${f.lastMessage.split('\n')[0]}`);
  }
  console.log('\n== Flaky candidates (failed on one run, passed on another, same commit) ==');
  const flaky = flakyCandidates(runs);
  if (flaky.length === 0) console.log('  none');
  for (const title of flaky) console.log(`  ${title}`);
}

function main(argv) {
  const args = parseArgs(argv);
  const logFile = args.log ?? sharedLogFile();
  const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  printSummary(parseRuns(text));
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseRuns, median, byTier, mostFrequentFailures, flakyCandidates, printSummary, main };
