#!/usr/bin/env node
'use strict';
/**
 * The load Beadweaver places on the computer, by kind of work (bw-ykfx, docs/design/resources.md
 * "What is measured today"): reads the samples host-collector.js keeps and says, over a day, how much
 * processor, memory and disk activity went to each kind -- test runs, agent sessions, the bead store
 * and the cockpit (VS Code) -- against everything else on the machine, and which periods were busiest
 * and what was running in them.
 *
 *   node scripts/metrics/load.js [--day YYYY-MM-DD] [--hours N] [--home <dir>] [--tz <IANA zone>] [--now <iso>]
 *
 * No `--day`: the last 24 hours (or `--hours`). The day and every time printed are in the zone given,
 * or this machine's. Samples taken before the by-kind figures existed carry none and are counted apart.
 */
const path = require('node:path');
const { defaultHome } = require('./frame.js');
const { readSamples } = require('./host.js');
const { KINDS } = require('./host-sample.js');

const WINDOW_MS = 5 * 60 * 1000;
/** A window is overloaded when any of these holds: mean total cpu, least available memory, mean disk queue. */
const OVERLOAD = { cpuPct: 80, availableBytes: 2 * 1024 ** 3, diskQueue: 2 };
const TOP_PERIODS = 5;
const KIND_LABEL = { test: 'test runs', session: 'agent sessions', store: 'bead store', cockpit: 'cockpit (VS Code)', other: 'everything else' };
const GB = 1024 ** 3;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const nums = (xs) => xs.filter((v) => typeof v === 'number' && Number.isFinite(v));
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);

/** The samples whose time is in [fromMs, toMs). */
function between(samples, fromMs, toMs) {
  return samples.filter((s) => {
    const t = Date.parse(s.at);
    return t >= fromMs && t < toMs;
  });
}

/** The start (ms) of local day `day` (YYYY-MM-DD) in `tz`, found by asking the zone what it reads at UTC midnight. */
function dayStartMs(day, tz) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utc));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return utc - (asIfUtc - utc);
}

/** What each kind used over `samples` (those that carry by-kind figures):
 * `{spanMs, byKind: {kind: {cpuSeconds, ioBytes, avgWorkingSetBytes, peakWorkingSetBytes, avgCount}}, machineCoreSeconds}`.
 * `cpuSeconds` is core-seconds of processor time; `ioBytes` every read and write the processes made
 * (disk, but also pipes and network, which Windows counts together). */
function totals(samples) {
  const withKinds = samples.filter((s) => s.kinds && typeof s.intervalMs === 'number');
  const spanMs = sum(withKinds.map((s) => s.intervalMs));
  const byKind = {};
  for (const k of KINDS) {
    const rows = withKinds.map((s) => s.kinds[k]).filter(Boolean);
    const ws = nums(rows.map((r) => r.workingSetBytes));
    byKind[k] = {
      cpuSeconds: sum(nums(rows.map((r) => r.cpuMs))) / 1000,
      ioBytes: sum(nums(rows.map((r) => r.ioBytes))),
      avgWorkingSetBytes: mean(ws) || 0,
      peakWorkingSetBytes: ws.length ? Math.max(...ws) : 0,
      avgCount: mean(nums(rows.map((r) => r.count))) || 0,
    };
  }
  const machineCoreSeconds = sum(withKinds.map((s) => ((s.cpuTotalPct ?? 0) / 100) * (s.cores || 1) * (s.intervalMs / 1000)));
  return { spanMs, samples: withKinds.length, byKind, machineCoreSeconds };
}

/** The 5-minute windows of `samples`, each `{startMs, endMs, n, cpuMeanPct, cpuMaxPct, minAvailableBytes,
 * diskQueueMean, kindCpuMs, claude, testHosts, beads, overloaded: [why]}`. */
function windows(samples) {
  const by = new Map();
  for (const s of samples) {
    const startMs = Math.floor(Date.parse(s.at) / WINDOW_MS) * WINDOW_MS;
    if (!by.has(startMs)) by.set(startMs, []);
    by.get(startMs).push(s);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([startMs, ss]) => {
    const cpu = nums(ss.map((s) => s.cpuTotalPct));
    const avail = nums(ss.map((s) => s.availableBytes));
    const dq = nums(ss.map((s) => s.diskQueueLength));
    const kindCpuMs = Object.fromEntries(KINDS.map((k) => [k, sum(nums(ss.map((s) => s.kinds && s.kinds[k] && s.kinds[k].cpuMs)))]));
    const w = {
      startMs,
      endMs: startMs + WINDOW_MS,
      n: ss.length,
      cpuMeanPct: mean(cpu),
      cpuMaxPct: cpu.length ? Math.max(...cpu) : null,
      minAvailableBytes: avail.length ? Math.min(...avail) : null,
      diskQueueMean: mean(dq),
      kindCpuMs,
      claude: Math.max(0, ...nums(ss.map((s) => s.processes && s.processes.claude && s.processes.claude.count))),
      testHosts: Math.max(0, ...nums(ss.map((s) => s.kinds && s.kinds.test && s.kinds.test.count))),
      beads: [...new Set(ss.flatMap((s) => (s.testSlots || []).map((h) => h.worktree).filter(Boolean)))].sort(),
    };
    w.overloaded = [];
    if (w.cpuMeanPct !== null && w.cpuMeanPct >= OVERLOAD.cpuPct) w.overloaded.push(`cpu ${Math.round(w.cpuMeanPct)}%`);
    if (w.minAvailableBytes !== null && w.minAvailableBytes < OVERLOAD.availableBytes) w.overloaded.push(`${(w.minAvailableBytes / GB).toFixed(1)} GB memory free`);
    if (w.diskQueueMean !== null && w.diskQueueMean >= OVERLOAD.diskQueue) w.overloaded.push(`disk queue ${w.diskQueueMean.toFixed(1)}`);
    return w;
  });
}

/** Overloaded windows that touch end to start, merged into periods, worst first (most reasons, then
 * highest cpu): `{startMs, endMs, windows, why: [reason], kindCpuMs, claude, testHosts, beads, cpuMeanPct}`. When no window
 * is overloaded, `busiest` is the three highest-cpu windows instead. */
function periods(ws) {
  const merged = [];
  for (const w of ws.filter((x) => x.overloaded.length)) {
    const last = merged[merged.length - 1];
    if (last && last.endMs === w.startMs) merged[merged.length - 1] = join(last, w);
    else merged.push(join(null, w));
  }
  const rank = (p) => p.why.length * 1000 + (p.cpuMeanPct || 0);
  const overloaded = merged.sort((a, b) => rank(b) - rank(a)).slice(0, TOP_PERIODS);
  const busiest = overloaded.length ? [] : ws.slice().sort((a, b) => (b.cpuMeanPct || 0) - (a.cpuMeanPct || 0)).slice(0, 3).map((w) => join(null, w));
  return { overloaded, busiest };
}

function join(p, w) {
  if (!p) {
    return { startMs: w.startMs, endMs: w.endMs, windows: 1, why: [...w.overloaded], kindCpuMs: { ...w.kindCpuMs }, claude: w.claude, testHosts: w.testHosts, beads: [...w.beads], cpuMeanPct: w.cpuMeanPct };
  }
  return {
    startMs: p.startMs,
    endMs: w.endMs,
    windows: p.windows + 1,
    why: [...new Set([...p.why, ...w.overloaded])],
    kindCpuMs: Object.fromEntries(KINDS.map((k) => [k, p.kindCpuMs[k] + w.kindCpuMs[k]])),
    claude: Math.max(p.claude, w.claude),
    testHosts: Math.max(p.testHosts, w.testHosts),
    beads: [...new Set([...p.beads, ...w.beads])].sort(),
    cpuMeanPct: Math.max(p.cpuMeanPct || 0, w.cpuMeanPct || 0),
  };
}

/** The sampler's own cost over `samples`: `{ps, node, spanMs}` in cpu ms used between the first and last sample
 * that carry it, or null (a restarted PowerShell resets its counter, so only forward steps are summed). */
function samplerCost(samples) {
  const ss = samples.filter((s) => s.sampler && typeof s.sampler.psCpuMs === 'number');
  if (ss.length < 2) return null;
  let ps = 0;
  for (let i = 1; i < ss.length; i++) ps += Math.max(0, ss[i].sampler.psCpuMs - ss[i - 1].sampler.psCpuMs);
  const nodes = nums(ss.map((s) => s.sampler.nodeCpuMs));
  const node = nodes.length > 1 ? Math.max(0, nodes[nodes.length - 1] - nodes[0]) : null;
  return { ps, node, spanMs: Date.parse(ss[ss.length - 1].at) - Date.parse(ss[0].at) };
}

function clock(ms, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}

const pct = (a, b) => (b > 0 ? `${((a / b) * 100).toFixed(0)}%` : 'n/a');
const dur = (ms) => (ms >= 3600_000 ? `${(ms / 3600_000).toFixed(1)} h` : `${Math.round(ms / 60_000)} min`);

function describePeriod(p, tz) {
  const totalCpu = sum(KINDS.map((k) => p.kindCpuMs[k]));
  const top = KINDS.filter((k) => p.kindCpuMs[k] > 0).sort((a, b) => p.kindCpuMs[b] - p.kindCpuMs[a]).map((k) => `${KIND_LABEL[k]} ${pct(p.kindCpuMs[k], totalCpu)}`);
  const lines = [`  ${clock(p.startMs, tz)} - ${clock(p.endMs, tz)} (${dur(p.endMs - p.startMs)})${p.why.length ? `: ${p.why.join(', ')}` : `: mean cpu ${Math.round(p.cpuMeanPct)}%`}`];
  lines.push(`    running: ${top.length ? `processor went to ${top.join(', ')}` : 'no by-kind figures in this period'}; up to ${p.claude} claude process(es), ${p.testHosts} test process(es)${p.beads.length ? `, test slots held for ${p.beads.join(', ')}` : ', no test slot held'}`);
  return lines;
}

/** The report text for `samples` (already the day's) in `tz`. */
function report(samples, { tz, label = 'the samples given' } = {}) {
  const lines = [`Load by kind of work, ${label} (times in ${tz || 'this machine\'s zone'})`];
  const t = totals(samples);
  if (!t.samples) {
    lines.push(samples.length ? `  ${samples.length} sample(s), none with by-kind figures (taken before bw-ykfx, or the first after a restart): nothing to split.` : '  no machine samples in this range (the Beadweaver extension collects them while a window on this repository is open).');
    return lines.join('\n') + '\n';
  }
  const spanS = t.spanMs / 1000;
  lines.push(`  ${t.samples} sample(s) covering ${dur(t.spanMs)}; ${samples.length - t.samples} without by-kind figures`);
  lines.push('');
  lines.push('  kind                avg cores  cpu share  cpu core-hours  I/O (GB)  memory avg / peak (GB)  processes');
  for (const k of KINDS) {
    const b = t.byKind[k];
    lines.push(`  ${KIND_LABEL[k].padEnd(18)}  ${(b.cpuSeconds / spanS).toFixed(2).padStart(9)}  ${pct(b.cpuSeconds, t.machineCoreSeconds).padStart(9)}  ${(b.cpuSeconds / 3600).toFixed(2).padStart(14)}  ${(b.ioBytes / GB).toFixed(2).padStart(8)}  ${`${(b.avgWorkingSetBytes / GB).toFixed(1)} / ${(b.peakWorkingSetBytes / GB).toFixed(1)}`.padStart(22)}  ${b.avgCount.toFixed(0).padStart(9)}`);
  }
  const own = sum(['test', 'session', 'store', 'cockpit'].map((k) => t.byKind[k].cpuSeconds));
  lines.push(`  Beadweaver's own four kinds: ${pct(own, t.machineCoreSeconds)} of the machine's processor time (${(own / 3600).toFixed(2)} core-hours)`);
  lines.push('  (processor share is of total machine cpu; I/O counts disk, pipes and network together; processes that start and end between two samples, most bd calls, are not seen)');

  const ws = windows(samples);
  const { overloaded, busiest } = periods(ws);
  lines.push('');
  if (overloaded.length) {
    lines.push(`Overloaded periods (a 5-minute window with cpu >= ${OVERLOAD.cpuPct}%, memory free < ${OVERLOAD.availableBytes / GB} GB, or mean disk queue >= ${OVERLOAD.diskQueue}), worst first:`);
    for (const p of overloaded) lines.push(...describePeriod(p, tz));
  } else {
    lines.push('No overloaded period. Busiest windows:');
    for (const p of busiest) lines.push(...describePeriod(p, tz));
  }

  const cost = samplerCost(samples);
  if (cost) {
    const cores = samples.find((s) => s.cores) ? samples.find((s) => s.cores).cores : null;
    const total = cost.ps + (cost.node || 0);
    lines.push('');
    lines.push(`The sampler's own cost: ${(total / 1000).toFixed(1)} cpu-seconds over ${dur(cost.spanMs)} (PowerShell ${(cost.ps / 1000).toFixed(1)} s${cost.node === null ? '' : `, collector ${(cost.node / 1000).toFixed(1)} s`}) = ${((total / cost.spanMs) * 100).toFixed(2)}% of one core${cores ? `, ${((total / cost.spanMs / cores) * 100).toFixed(3)}% of the machine` : ''}`);
  }
  return lines.join('\n') + '\n';
}

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const home = opt(argv, '--home') || defaultHome();
  const tz = opt(argv, '--tz') || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = opt(argv, '--now') ? new Date(opt(argv, '--now')) : new Date();
  const all = readSamples(path.join(home, 'metrics', 'host'));
  const day = opt(argv, '--day');
  let from;
  let to;
  let label;
  if (day) {
    from = dayStartMs(day, tz);
    to = dayStartMs(new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), tz);
    label = day;
  } else {
    const hours = Number(opt(argv, '--hours')) || 24;
    to = now.getTime();
    from = to - hours * 3600_000;
    label = `the last ${hours} hours`;
  }
  process.stdout.write(report(between(all, from, to), { tz, label }));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { WINDOW_MS, OVERLOAD, KIND_LABEL, between, dayStartMs, totals, windows, periods, samplerCost, report, main };
