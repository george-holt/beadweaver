#!/usr/bin/env node
'use strict';
/**
 * The shadow week's report (bw-atnb; Experiment 2 of docs/drafts/test-placement/decision.md): from the shared run log,
 * the merge queue's shadow runs after merge (`scope: "shadow"`, src/dispatch/shadowRuns.ts) per tier -- runs, beads,
 * failures split bead-caused vs recurring, wall and CPU time -- and the wall time those tiers would add per bead if the
 * queue gated on them. Prints a markdown table for decision.md.
 *
 *   node scripts/shadow-report.js [--runs <runs.jsonl>] [--since <ISO>] [--until <ISO>] [--days N]
 *
 * Default window: the last 7 days. A failing run is *recurring* when every test it failed also failed on main (a
 * `baseline` or `interval` run, or a run on branch main) or in shadow runs of 3 or more other beads -- the rule
 * scripts/metrics/tests.js uses -- and *setup failed* when the runner failed before its tests (`setupFailed`); every
 * other failing run is *bead-caused*. Run: node --test scripts/shadow-report.test.js
 */
const fs = require('fs');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseRuns(text) {
  return text.split('\n').flatMap((line) => {
    if (line.trim() === '') return [];
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

const isShadow = (r) => r.scope === 'shadow';
const beadOf = (r) => (Array.isArray(r.beads) && r.beads.length ? r.beads[0] : r.bead) || '(none)';
const onMain = (r) => r.source === 'baseline' || r.source === 'interval' || r.branch === 'main';
const titles = (r) => (Array.isArray(r.failingTests) ? r.failingTests : []);

function median(xs) {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** The report over `runs` (parsed run-log lines) for shadow runs with `since <= at < until`. */
function shadowReport(runs, { since, until }) {
  const inWindow = runs.filter((r) => isShadow(r) && typeof r.at === 'string' && r.at >= since && r.at < until);
  const redOnMain = new Map(); // tier -> titles failing on main
  const redShadowBeads = new Map(); // tier + title -> beads whose shadow run failed it
  for (const r of runs) {
    for (const t of titles(r)) {
      if (onMain(r)) {
        if (!redOnMain.has(r.tier)) redOnMain.set(r.tier, new Set());
        redOnMain.get(r.tier).add(t);
      } else if (isShadow(r)) {
        const k = `${r.tier}\0${t}`;
        if (!redShadowBeads.has(k)) redShadowBeads.set(k, new Set());
        redShadowBeads.get(k).add(beadOf(r));
      }
    }
  }
  const recurring = (r) =>
    titles(r).every((t) => redOnMain.get(r.tier)?.has(t) || [...(redShadowBeads.get(`${r.tier}\0${t}`) ?? [])].filter((b) => b !== beadOf(r)).length >= 3);

  const byTier = new Map();
  const wallByBead = new Map();
  for (const r of inWindow) {
    if (!byTier.has(r.tier)) {
      byTier.set(r.tier, { tier: r.tier, runs: 0, beadSet: new Set(), failingRuns: 0, beadCaused: 0, recurring: 0, setupFailed: 0, wallS: 0, cpuS: 0, cpuRuns: 0, beadCausedBeads: [] });
    }
    const t = byTier.get(r.tier);
    const bead = beadOf(r);
    const durS = (r.durationMs ?? 0) / 1000;
    t.runs++;
    t.beadSet.add(bead);
    t.wallS += durS;
    wallByBead.set(bead, (wallByBead.get(bead) ?? 0) + durS);
    if (typeof r.cpu?.machineBusyS === 'number') {
      t.cpuS += r.cpu.machineBusyS;
      t.cpuRuns++;
    }
    if ((r.failed ?? 0) > 0 || titles(r).length > 0) {
      t.failingRuns++;
      if (r.setupFailed) t.setupFailed++;
      else if (recurring(r)) t.recurring++;
      else {
        t.beadCaused++;
        t.beadCausedBeads.push(bead);
      }
    }
  }
  const tiers = [...byTier.values()].map(({ beadSet, ...t }) => ({ ...t, beads: beadSet.size }));
  const perBeadWall = [...wallByBead.values()];
  const days = (Date.parse(until) - Date.parse(since)) / DAY_MS;
  const beadCaused = tiers.reduce((n, t) => n + t.beadCaused, 0);
  return {
    since,
    until,
    days,
    tiers,
    perBead: { beads: perBeadWall.length, medianWallS: median(perBeadWall), maxWallS: perBeadWall.length ? Math.max(...perBeadWall) : 0 },
    beadCausedPerWeek: days > 0 ? (beadCaused * 7) / days : 0,
  };
}

const minutes = (s) => `${(s / 60).toFixed(1)} min`;

function formatMarkdown(r) {
  const lines = [
    `Shadow runs ${r.since} .. ${r.until} (${r.days.toFixed(1)} days).`,
    '',
    '| Tier | Shadow runs | Beads | Bead-caused failures | Recurring | Setup failed | Wall time | CPU time |',
    '|---|---|---|---|---|---|---|---|',
    ...r.tiers.map(
      (t) =>
        `| ${t.tier} | ${t.runs} | ${t.beads} | ${t.beadCaused}${t.beadCausedBeads.length ? ` (${t.beadCausedBeads.join(', ')})` : ''} | ${t.recurring} | ${t.setupFailed} | ${minutes(t.wallS)} | ${t.cpuRuns ? `${minutes(t.cpuS)} (${t.cpuRuns} of ${t.runs} runs)` : 'not recorded'} |`,
    ),
    '',
    `Queue wall time these tiers would add per merged bead that touched them: median ${minutes(r.perBead.medianWallS)}, max ${minutes(r.perBead.maxWallS)} (${r.perBead.beads} beads). Bead-caused failures per week: ${r.beadCausedPerWeek.toFixed(1)}.`,
  ];
  return lines.join('\n');
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const runsFile = arg('--runs') ?? require('./test-log.js').sharedLogFile(process.cwd());
  const until = arg('--until') ?? new Date().toISOString();
  const since = arg('--since') ?? new Date(Date.parse(until) - Number(arg('--days') ?? 7) * DAY_MS).toISOString();
  console.log(formatMarkdown(shadowReport(parseRuns(fs.readFileSync(runsFile, 'utf8')), { since, until })));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { parseRuns, shadowReport, formatMarkdown };
