#!/usr/bin/env node
'use strict';
/*
 * Extension-host blocked time per launch, with bd serve off versus on (bw-bjfw):
 *
 *   node perf/compare-serve.js <off-out-dir> <on-out-dir>
 *
 * Each dir is an `perf/run.js --out` directory. For every renderer-trace-<n>-*.json it runs perf/hostbusy.js over the
 * launch window (mark "clicked Start Bead" to mark "card shows in session": click, launch steps, session started) and
 * reads "busy N ms" (extension-host CPU not idle: what blocked the host). It also counts the `bd` subprocess spans in
 * host-trace.json per bd command, to show which calls serve took off the CLI. Prints markdown.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const FROM = process.env.BW_FROM || 'clicked Start Bead';
const TO = process.env.BW_TO || 'card shows in session';
const MAP = path.join(__dirname, '..', 'dist', 'extension.js.map');

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function blocked(dir) {
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^renderer-trace-.*\.json$/.test(x)).sort((a, b) => Number(a.split('-')[2]) - Number(b.split('-')[2]))) {
    try {
      const out = execFileSync('node', [path.join(__dirname, 'hostbusy.js'), path.join(dir, f), FROM, TO], { env: { ...process.env, BW_MAP: MAP }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const m = /: (\d+) ms; host sampled (\d+) ms, idle (\d+) ms, busy (\d+) ms/.exec(out);
      rows.push(m ? { file: f, window: Number(m[1]), busy: Number(m[4]) } : { file: f, error: 'no window line' });
    } catch (e) {
      rows.push({ file: f, error: String(e.message).split('\n')[0] });
    }
  }
  return rows;
}

function spawns(dir) {
  const counts = {};
  try {
    // One JSON event per line (a Chrome-trace array with no closing bracket); a span is an async begin, `ph: "b"`.
    for (const line of fs.readFileSync(path.join(dir, 'host-trace.json'), 'utf8').split('\n')) {
      const s = line.trim().replace(/,$/, '');
      if (!s.startsWith('{') || s === '{}') continue;
      const e = JSON.parse(s);
      if (e.ph === 'b' && typeof e.name === 'string' && /^bd /.test(e.name)) counts[e.name] = (counts[e.name] ?? 0) + 1;
    }
  } catch { /* no host trace */ }
  return counts;
}

const [offDir, onDir] = process.argv.slice(2);
const off = blocked(offDir);
const on = blocked(onDir);
const ok = (rows) => rows.filter((r) => r.busy !== undefined);
const line = (label, rows) => `| ${label} | ${ok(rows).length} of ${rows.length} | ${ok(rows).map((r) => r.busy).join(', ')} | ${mean(ok(rows).map((r) => r.busy)).toFixed(0)} | ${median(ok(rows).map((r) => r.busy)).toFixed(0)} | ${mean(ok(rows).map((r) => r.window)).toFixed(0)} |`;
console.log(`Launch window: mark "${FROM}" to mark "${TO}". Extension-host busy ms (CPU not idle) per launch.\n`);
console.log('| bd serve | runs measured | busy ms per launch | mean | median | mean window ms |');
console.log('|---|---|---|---:|---:|---:|');
console.log(line('off (per-call CLI)', off));
console.log(line('on', on));
for (const r of [...off, ...on].filter((r) => r.error)) console.log(`\n- ${r.file}: ${r.error}`);
const so = spawns(offDir);
const sn = spawns(onDir);
const keys = [...new Set([...Object.keys(so), ...Object.keys(sn)])].sort();
if (keys.length) {
  console.log('\n`bd` subprocess spans in host-trace.json (whole run, all iterations):\n');
  console.log('| command | off | on |');
  console.log('|---|---:|---:|');
  for (const k of keys) console.log(`| ${k} | ${so[k] ?? 0} | ${sn[k] ?? 0} |`);
}
