#!/usr/bin/env node
'use strict';
/**
 * The DORA four (bw-ypgw, epic bw-zttx, docs/design/delivery-metrics.md#dora-four): deploy
 * frequency, lead time for changes, change failure rate, time to restore -- narrowed to what the
 * deploy log (bw-rnja) and the merge queue's branch stats (bw-bnak) can actually derive.
 *
 * Inputs: a deploy log (`{at, commit, source, replaces?}[]`, sorted by `at`), the bead store (`bd
 * list --json` shape: `id`, `type`, `status`, `created_at`, `started_at`, `closed_at`,
 * `metadata.{merged_commit, first_commit_at, caused_by}`), and a git repository containing the
 * commits both name, for ancestry checks (`git merge-base --is-ancestor`). Read-only; no writes.
 *
 * Lead time = a bead's `first_commit_at` (falling back to `started_at`, the claim time, when
 * absent -- itself a gap) to the first deploy whose commit is reachable from the bead's
 * `merged_commit`. Merge-to-main sits beside it: the same start to `closed_at`. Change failure =
 * a deploy superseded by a `rollback` deploy, or the deploy where a bug's `caused_by` bead's
 * change first shipped. Restore = the rollback itself, or the first later deploy reachable from
 * the bug bead's own `merged_commit` (its fix, once closed) -- a change failure with no restore
 * yet is in progress, not zero and not missing.
 */
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const frame = require('./frame.js');

// ---------------------------------------------------------------------------
// Deploy log and git ancestry.
// ---------------------------------------------------------------------------

/** Parses a deploy log's jsonl text into entries sorted ascending by `at`; torn lines are skipped. */
function parseDeployLog(text) {
  const entries = [];
  for (const line of (text || '').split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return entries.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function loadDeployLog(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return parseDeployLog(text);
}

/** Whether `ancestor` is reachable from (an ancestor of, or equal to) `descendant` in `repoDir`. False, never throws, when either commit does not exist. */
function isAncestor(repoDir, ancestor, descendant) {
  if (!ancestor || !descendant) return false;
  const r = spawnSync('git', ['-C', repoDir, 'merge-base', '--is-ancestor', ancestor, descendant], { encoding: 'utf8' });
  return r.status === 0;
}

/** The earliest (by `at`) deploy whose commit is reachable from `commit`, or undefined. `deploys` need not be pre-sorted. */
function firstDeployReaching(deploys, repoDir, commit) {
  if (!commit) return undefined;
  const sorted = deploys.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return sorted.find((d) => isAncestor(repoDir, commit, d.commit));
}

/** Deploy count per ISO week, plus the total. */
function deployFrequency(deploys) {
  const byWeek = new Map();
  for (const d of deploys) {
    const w = frame.isoWeek(d.at);
    byWeek.set(w, (byWeek.get(w) || 0) + 1);
  }
  return { byWeek, total: deploys.length };
}

/** Map of superseded commit -> the `rollback` deploy that replaces it. */
function rollbackMap(deploys) {
  const map = new Map();
  for (const d of deploys) if (d.source === 'rollback' && d.replaces) map.set(d.replaces, d);
  return map;
}

// ---------------------------------------------------------------------------
// Lead time and merge-to-main (per bead).
// ---------------------------------------------------------------------------

const hoursBetween = (fromIso, toIso) => (Date.parse(toIso) - Date.parse(fromIso)) / 3600000;

/** Per-bead lead time (first commit, or claim time, to first deploy) and merge-to-main (first commit to close), plus the gaps found along the way. */
function leadAndMergeTime(beads, deploys, repoDir) {
  const samples = [];
  const gaps = { noMergedCommit: [], claimTimeFallback: [], notYetDeployed: [], beforeLogStart: [] };
  const sortedDeploys = deploys.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const firstDeployAt = sortedDeploys.length ? sortedDeploys[0].at : undefined;
  for (const bead of beads) {
    if (bead.status !== 'closed' || !bead.closed_at) continue;
    const meta = bead.metadata || {};
    const mergedCommit = meta.merged_commit;
    if (!mergedCommit) {
      gaps.noMergedCommit.push(bead.id);
      continue;
    }
    let fromAt = meta.first_commit_at;
    if (!fromAt) {
      fromAt = bead.started_at;
      gaps.claimTimeFallback.push(bead.id);
    }
    if (!fromAt) continue; // no usable start at all -- nothing to compute from
    const deploy = firstDeployReaching(sortedDeploys, repoDir, mergedCommit);
    if (!deploy) {
      if (firstDeployAt && fromAt < firstDeployAt) gaps.beforeLogStart.push(bead.id);
      else gaps.notYetDeployed.push(bead.id);
      continue;
    }
    samples.push({
      id: bead.id,
      leadHours: hoursBetween(fromAt, deploy.at),
      mergeToMainHours: hoursBetween(fromAt, bead.closed_at),
    });
  }
  return { samples, gaps };
}

// ---------------------------------------------------------------------------
// Change failure attribution (bugs -> caused_by -> first-shipped deploy).
// ---------------------------------------------------------------------------

/** Which deploy (by commit) each bug's `caused_by` bead's change first shipped in, plus the gaps found along the way. */
function causedFailures(beads, deploys, repoDir) {
  const byId = new Map(beads.map((b) => [b.id, b]));
  const byCommit = new Map(); // deploy commit -> [bug id, ...]
  const gaps = { bugsNoCausedBy: [], causedByNoMergedCommit: [], causedByNotDeployed: [] };
  for (const bug of beads) {
    // bd's own `--json` output names this field `issue_type`; `type` is kept too for fixtures
    // (and any other caller) that already use it -- real bd output never set `type` at all, which
    // is exactly why this check matched nothing against the live store before bw-urbg (bug beads
    // were silently skipped, so change failure rate always reported 0% unattributed, never a gap).
    if (bug.issue_type !== 'bug' && bug.type !== 'bug') continue;
    const causedBy = (bug.metadata || {}).caused_by;
    if (!causedBy) {
      gaps.bugsNoCausedBy.push(bug.id);
      continue;
    }
    const causer = byId.get(causedBy);
    const mergedCommit = causer && (causer.metadata || {}).merged_commit;
    if (!mergedCommit) {
      gaps.causedByNoMergedCommit.push(bug.id);
      continue;
    }
    const deploy = firstDeployReaching(deploys, repoDir, mergedCommit);
    if (!deploy) {
      gaps.causedByNotDeployed.push(bug.id);
      continue;
    }
    byCommit.set(deploy.commit, (byCommit.get(deploy.commit) || []).concat(bug.id));
  }
  return { byCommit, gaps };
}

/** Every deploy, each tagged with whether it is a change failure and why (rollback, caused bugs, or neither). */
function classifyDeploys(deploys, rollbacks, caused) {
  return deploys.map((d) => {
    const rollback = rollbacks.get(d.commit);
    const bugs = caused.byCommit.get(d.commit) || [];
    return { deploy: d, isFailure: !!rollback || bugs.length > 0, rollback, bugs };
  });
}

function changeFailureRate(classified) {
  const of = classified.length;
  const count = classified.filter((c) => c.isFailure).length;
  return { count, of, percent: of > 0 ? (100 * count) / of : null };
}

// ---------------------------------------------------------------------------
// Time to restore.
// ---------------------------------------------------------------------------

/** For each change-failure deploy: its restore deploy (a rollback, or the first later deploy reaching the bug's own fix commit) and the hours between, or null while still open. */
function restoreTimes(classified, beads, repoDir) {
  const byId = new Map(beads.map((b) => [b.id, b]));
  const samples = [];
  let openCount = 0;
  for (const c of classified) {
    if (!c.isFailure) continue;
    if (c.rollback) {
      samples.push({ failedAt: c.deploy.at, restoredAt: c.rollback.at, hours: hoursBetween(c.deploy.at, c.rollback.at) });
      continue;
    }
    // Bug-caused: restored by the first later deploy reaching any of its bugs' own fix commits.
    const laterDeploys = classified.map((cc) => cc.deploy).filter((d) => d.at > c.deploy.at);
    let restored;
    for (const bugId of c.bugs) {
      const bug = byId.get(bugId);
      const fixCommit = bug && (bug.metadata || {}).merged_commit;
      if (!fixCommit) continue;
      const found = firstDeployReaching(laterDeploys, repoDir, fixCommit);
      if (found && (!restored || found.at < restored.at)) restored = found;
    }
    if (restored) samples.push({ failedAt: c.deploy.at, restoredAt: restored.at, hours: hoursBetween(c.deploy.at, restored.at) });
    else openCount++;
  }
  return { samples, openCount };
}

// ---------------------------------------------------------------------------
// Aggregation and the combined report.
// ---------------------------------------------------------------------------

function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The DORA four over one `{deploys, beads}` dataset read against `repoDir`. Pure and read-only. */
function report({ deploys, beads, repoDir }) {
  const freq = deployFrequency(deploys);
  const { samples: leadSamples, gaps: leadGaps } = leadAndMergeTime(beads, deploys, repoDir);
  const rollbacks = rollbackMap(deploys);
  const caused = causedFailures(beads, deploys, repoDir);
  const classified = classifyDeploys(deploys, rollbacks, caused);
  const cfr = changeFailureRate(classified);
  const restore = restoreTimes(classified, beads, repoDir);

  return {
    deployFrequency: { byWeek: Object.fromEntries(freq.byWeek), total: freq.total },
    leadTime: { medianHours: median(leadSamples.map((s) => s.leadHours)), n: leadSamples.length, samples: leadSamples },
    mergeToMain: { medianHours: median(leadSamples.map((s) => s.mergeToMainHours)), n: leadSamples.length },
    changeFailureRate: cfr,
    timeToRestore: { medianHours: median(restore.samples.map((s) => s.hours)), n: restore.samples.length, openCount: restore.openCount },
    gaps: { ...leadGaps, ...caused.gaps },
  };
}

/** A plain-text rendering of `report()`'s result, in the order AC1 names them. */
function renderReport(result) {
  const lines = [];
  const weeks = Object.keys(result.deployFrequency.byWeek).sort();
  lines.push('deploy frequency (per week):');
  for (const w of weeks) lines.push(`  ${w}: ${result.deployFrequency.byWeek[w]}`);
  lines.push(`lead time: median ${result.leadTime.medianHours === null ? 'no data' : result.leadTime.medianHours.toFixed(1) + 'h'} (n=${result.leadTime.n})`);
  lines.push(`merge-to-main: median ${result.mergeToMain.medianHours === null ? 'no data' : result.mergeToMain.medianHours.toFixed(1) + 'h'} (n=${result.mergeToMain.n})`);
  const cfr = result.changeFailureRate;
  lines.push(`change failure rate: ${cfr.percent === null ? 'no data' : Math.round(cfr.percent) + '%'} (${cfr.count}/${cfr.of})`);
  lines.push(`time to restore: median ${result.timeToRestore.medianHours === null ? 'no data' : result.timeToRestore.medianHours.toFixed(1) + 'h'} (n=${result.timeToRestore.n}, ${result.timeToRestore.openCount} still open)`);
  const g = result.gaps;
  lines.push('gaps:');
  lines.push(`  no merged_commit: ${g.noMergedCommit.length}`);
  lines.push(`  claim-time fallback: ${g.claimTimeFallback.length}`);
  lines.push(`  before the deploy log's first entry: ${g.beforeLogStart.length}`);
  lines.push(`  not yet deployed: ${g.notYetDeployed.length}`);
  lines.push(`  bugs with no caused_by: ${g.bugsNoCausedBy.length}`);
  lines.push(`  caused_by bead with no merged_commit: ${g.causedByNoMergedCommit.length}`);
  lines.push(`  caused_by bead not yet deployed: ${g.causedByNotDeployed.length}`);
  return lines.join('\n') + '\n';
}

/** Frame rows (bw-mjrs) for one report result: deploy frequency paired with change failure rate, lead time paired with time to restore -- docs/design/delivery-metrics.md#dora-four's pairing. `window` identifies the period the whole report covers (a caller-supplied label, e.g. an ISO week). */
function frameRows(result, window) {
  const weeks = Object.keys(result.deployFrequency.byWeek).sort();
  const weekCount = weeks.length || 1;
  return [
    {
      key: 'dora.deploy_frequency',
      label: 'deploy frequency',
      window,
      kind: 'number',
      decimals: 1,
      value: result.deployFrequency.total / weekCount,
      n: result.deployFrequency.total,
      definition: 'deploy-log entries (any source) per week',
      gaps: [],
      pairKey: 'dora.change_failure_rate',
    },
    {
      key: 'dora.change_failure_rate',
      label: 'change failure rate',
      window,
      kind: 'percent',
      value: result.changeFailureRate.percent,
      n: result.changeFailureRate.of,
      count: result.changeFailureRate.count,
      of: result.changeFailureRate.of,
      definition: 'deploys that are a change failure (rollback, or a caused_by bug first shipping in them) / all deploys',
      gaps: [`${result.gaps.bugsNoCausedBy.length} unattributed bug(s) excluded`, `${result.gaps.causedByNoMergedCommit.length + result.gaps.causedByNotDeployed.length} attributed bug(s) with no known shipped deploy excluded`],
      pairKey: 'dora.deploy_frequency',
    },
    {
      key: 'dora.lead_time',
      label: 'lead time for changes',
      window,
      kind: 'duration',
      value: result.leadTime.medianHours === null ? null : Math.round(result.leadTime.medianHours),
      n: result.leadTime.n,
      definition: "median hours, first commit (or claim time, a gap) to the first deploy reaching the bead's merged_commit",
      gaps: [`${result.gaps.noMergedCommit.length} bead(s) with no merged_commit excluded`, `${result.gaps.claimTimeFallback.length} bead(s) on claim-time fallback`, `${result.gaps.beforeLogStart.length} bead(s) merged before the deploy log's first entry`],
      pairKey: 'dora.time_to_restore',
    },
    {
      key: 'dora.time_to_restore',
      label: 'time to restore',
      window,
      kind: 'duration',
      value: result.timeToRestore.medianHours === null ? null : Math.round(result.timeToRestore.medianHours),
      n: result.timeToRestore.n,
      definition: 'median hours, a change-failure deploy to its restore (the rollback, or the deploy reaching its fix)',
      gaps: [`${result.timeToRestore.openCount} change failure(s) not yet restored, excluded (in progress, not zero)`],
      pairKey: 'dora.lead_time',
    },
  ];
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error('usage: node scripts/metrics/dora.js <deploy-log.jsonl> <repoDir> [--json]');
    process.exit(2);
  }
  const [deployLogFile, repoDir] = args;
  const json = args.includes('--json');
  const deploys = loadDeployLog(deployLogFile);
  const r = spawnSync('bd', ['list', '--all', '--json', '--limit', '0'], { cwd: repoDir, encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`bd list failed in ${repoDir}: ${(r.stderr || '').split('\n')[0]}`);
    process.exit(1);
  }
  // bw-puau: first_commit_at is a journaled measurement; a bead not yet converted keeps its own metadata value.
  const beads = require('./local-events.js').withMeasurements(JSON.parse(r.stdout), require('./local-events.js').beadsDirOf(repoDir));
  const result = report({ deploys, beads, repoDir });
  console.log(json ? JSON.stringify(result, null, 2) : renderReport(result));
}

module.exports = {
  parseDeployLog,
  loadDeployLog,
  isAncestor,
  firstDeployReaching,
  deployFrequency,
  rollbackMap,
  leadAndMergeTime,
  causedFailures,
  classifyDeploys,
  changeFailureRate,
  restoreTimes,
  median,
  report,
  renderReport,
  frameRows,
};
