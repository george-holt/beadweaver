#!/usr/bin/env node
'use strict';
/**
 * Stalls that held up bd and git commands at once (bw-gsgx; docs/design/delivery-metrics.md "Command stalls"):
 *
 *   npm run metrics -- --command-stalls     (this section alone; `npm run metrics` and `-- <repo>` print it too)
 *
 * Reads `<home>/metrics/command-stalls/*.jsonl` (src/metrics/commandStalls.ts) and lists each stall with its likeliest
 * cause. The record holds only measurements; the judgement is here, so it can change without losing history.
 */
const fs = require('node:fs');
const path = require('node:path');

/** A trivial query slower than this is a slow Dolt server; a healthy local one answers in milliseconds. */
const DOLT_SLOW_MS = 1000;
/** A 4 KiB write and sync slower than this is a slow disk. */
const DISK_SLOW_MS = 500;
/** Every stall is listed; older files are already pruned by the writer (actionLatency.ts RETENTION_DAYS). */
const RETENTION_DAYS = 14;

function readRecords(home) {
  const dir = path.join(home, 'metrics', 'command-stalls');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  } catch {
    return [];
  }
  const records = [];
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
        const r = JSON.parse(line);
        if (r && typeof r.at === 'string' && typeof r.stallMs === 'number' && r.dolt && r.disk && r.mainLoop) records.push(r);
      } catch {
        /* skip a torn line */
      }
    }
  }
  return records;
}

/**
 * The likeliest cause. The main loop first: blocked for half the stall, it inflates every other measurement, the probes
 * included. Then the disk, since a slow disk slows the Dolt server too. Then Dolt, slow or not answering.
 */
function causeOf(r) {
  if (r.mainLoop.blockedMs >= r.stallMs / 2) return 'main loop';
  if (r.disk.error === 'timeout' || (!r.disk.error && r.disk.ms >= DISK_SLOW_MS)) return 'disk';
  if (!r.dolt.skipped && (r.dolt.error || r.dolt.ms >= DOLT_SLOW_MS)) return 'Dolt';
  return 'unknown';
}

const measured = (p) => (p.skipped ? p.skipped : p.error ? `${p.error} after ${p.ms} ms` : p.refused ? `${p.ms} ms (${p.refused})` : `${p.ms} ms`);

function commandStallsReport(records) {
  if (!records.length) return `command stalls (last ${RETENTION_DAYS} days): none recorded`;
  const lines = records.map((r) => {
    const commands = [...new Set((r.commands || []).map((c) => c.command))].join(', ');
    return `  ${r.at} ${Math.round(r.stallMs / 1000)} s: cause ${causeOf(r)} -- Dolt ${measured(r.dolt)}, disk ${measured(r.disk)}, main loop blocked ${r.mainLoop.blockedMs} ms; waiting: ${commands}`;
  });
  return [`command stalls (last ${RETENTION_DAYS} days): ${records.length} recorded`, ...lines].join('\n');
}

module.exports = { DOLT_SLOW_MS, DISK_SLOW_MS, readRecords, causeOf, commandStallsReport };
