#!/usr/bin/env node
'use strict';

/*
 * Timeline of a bd call trace (bw-qvwf): the first calls that never ended, starts per minute, and how long the calls that did end took,
 * per minute. Answers "what was the first hung call" and "why do starts per minute accelerate".
 *
 *   node scripts/diagnostics/bd-hang/trace-timeline.js <trace.json>
 */

const { readTrace, bdCalls } = require('./trace-report.js');

const events = readTrace(process.argv[2]);
const calls = bdCalls(events).sort((a, b) => a.startUs - b.startUs);
// What started each refresh, and how many spans of each kind the host recorded.
const triggers = new Map();
const kinds = new Map();
for (const e of events) {
  if (e.ph === 'b' && e.name === 'refresh') triggers.set(e.args?.trigger, (triggers.get(e.args?.trigger) ?? 0) + 1);
  if (e.ph === 'b' || e.ph === 'X' || e.ph === 'i') kinds.set(`${e.cat}:${e.name}`, (kinds.get(`${e.cat}:${e.name}`) ?? 0) + 1);
}
console.log('refresh triggers:', JSON.stringify([...triggers]));
console.log('spans by kind:', JSON.stringify([...kinds].sort((a, b) => b[1] - a[1]).slice(0, 12)));
const sec = (us) => (us / 1e6).toFixed(1);
const open = calls.filter((c) => c.neverEnded);
console.log(`${calls.length} calls, ${open.length} never ended`);
console.log('first 5 that never ended:');
for (const c of open.slice(0, 5)) console.log(`  +${sec(c.startUs)} s  bd ${c.call}  os pid ${c.pids.join(',') || '?'}  issued by ${c.issuedBy.slice(0, 3).join(' <- ')}`);
const byMin = new Map();
for (const c of calls) {
  const m = Math.floor(c.startUs / 6e7);
  const row = byMin.get(m) ?? { starts: 0, ended: 0, open: 0, durs: [] };
  row.starts++;
  if (c.neverEnded) row.open++;
  else {
    row.ended++;
    row.durs.push((c.endUs - c.startUs) / 1e6);
  }
  byMin.set(m, row);
}
console.log('minute  starts  ended  never-ended  mean-s  max-s');
for (const [m, r] of [...byMin].sort((a, b) => a[0] - b[0])) {
  const mean = r.durs.length ? (r.durs.reduce((a, b) => a + b, 0) / r.durs.length).toFixed(2) : '-';
  const max = r.durs.length ? Math.max(...r.durs).toFixed(1) : '-';
  console.log(`${String(m).padStart(6)}  ${String(r.starts).padStart(6)}  ${String(r.ended).padStart(5)}  ${String(r.open).padStart(11)}  ${String(mean).padStart(6)}  ${String(max).padStart(5)}`);
}
// A call that ended but only after others never did: the longest before the first hang
const firstOpen = open[0]?.startUs ?? Infinity;
const before = calls.filter((c) => c.startUs < firstOpen && !c.neverEnded);
console.log(`calls before the first hang: ${before.length}, all ended; slowest ${before.length ? Math.max(...before.map((c) => (c.endUs - c.startUs) / 1e6)).toFixed(1) : '-'} s`);
