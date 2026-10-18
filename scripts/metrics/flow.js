#!/usr/bin/env node
'use strict';
/**
 * Flow metrics (bw-knbh, epic bw-zttx): how work moves through the queue, independent of deploys
 * (docs/design/delivery-metrics.md "Flow metrics"). Every row renders through the shared frame
 * (scripts/metrics/frame.js), so a value is never read without its sample size, definition and
 * data gaps beside it.
 *
 * Definitions, per landed (closed, with `closed_at`) bead, grouped into the ISO week of its close:
 *   - **cycle time**: hours from claim (`started_at`) to close.
 *   - **claim to first commit**: hours from claim to the branch's first commit
 *     (`first_commit_at` metadata, bw-bnak; absent on beads that landed before that bead).
 *   - **throughput**: count of beads closed that week; pairs with **rework**.
 *   - **rework**: verify retries (failed `verify` events, docs/design/conventions.md "Event log")
 *     over beads closed that week. Reopens are part of the agreed definition but are not counted:
 *     `bd` exposes no reopen event or status history, so every rework row carries that as a
 *     standing gap rather than silently reporting reopens as zero.
 *   - **wait at Ready to merge**: hours from handoff (`handoff_at` metadata) to close -- the
 *     queue's own latency, not the agent's work time.
 * Two metrics are point-in-time rather than per-close-week:
 *   - **WIP**: beads claimed (`started_at`) on or before a week's end and not yet closed by
 *     then -- any non-terminal dispatch state, over both paths.
 *   - **merged, not deployed**: closed beads whose `merged_commit` is on `main` but not reachable
 *     from any deploy-log commit (docs/design/delivery-metrics.md "Deploy log") -- the backlog of
 *     value that has landed but not shipped. Always reported against the current (incomplete)
 *     week, so `frame.freezeWeek` never freezes it as though it were a finished week's fact.
 *
 * A bead missing a timestamp a metric needs contributes no sample to that metric -- it is counted
 * in the row's `gaps`, never treated as a zero.
 */
const { spawnSync } = require('node:child_process');
const frame = require('./frame.js');

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state']);

/** The event a comment carries, or undefined (same rules as report.js's parseEvent). */
function parseEvent(text) {
  if (typeof text !== 'string' || !text.startsWith(EVENT_PREFIX)) return undefined;
  let b;
  try {
    b = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return undefined;
  if (b.v !== 1 || typeof b.at !== 'string' || typeof b.kind !== 'string' || !KINDS.has(b.kind)) return undefined;
  return b;
}

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
/** Rounds to 2 decimals (1 is too coarse: it turns an exact 0.75 into 0.8). */
const round2 = (n) => Math.round(n * 100) / 100;

/** Hours between two instants, rounded to 2 decimals; null if either side is missing/unparseable. */
function hoursBetween(fromIso, toIso) {
  const a = ms(fromIso);
  const b = ms(toIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return round2((b - a) / 3600000);
}
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return round2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}

const isoWeek = frame.isoWeek;

/** Per-bead flow facts. `*Gap` is true when the bead landed (or, for WIP, is open) but lacks the
 * timestamp its metric needs -- the caller must surface that as a gap, not fold it in as zero. */
function analyse(bead, texts) {
  const meta = bead.metadata || {};
  const landed = bead.status === 'closed' && !!bead.closed_at;
  const events = (texts || []).flatMap((t) => parseEvent(t) || []);
  const verifyRetries = events.filter((e) => e.kind === 'verify' && e.passed === false).length;
  return {
    id: bead.id,
    status: bead.status,
    startedAt: bead.started_at || null,
    closedAt: bead.closed_at || null,
    landed,
    week: landed ? isoWeek(bead.closed_at) : null,
    mergedCommit: meta.merged_commit || null,
    handoffAt: meta.handoff_at || null,
    cycleHours: landed ? hoursBetween(bead.started_at, bead.closed_at) : null,
    cycleGap: landed && !bead.started_at,
    claimToCommitHours: landed && meta.first_commit_at ? hoursBetween(bead.started_at, meta.first_commit_at) : null,
    claimToCommitGap: landed && !meta.first_commit_at,
    waitReadyHours: landed && meta.handoff_at ? hoursBetween(meta.handoff_at, bead.closed_at) : null,
    waitReadyGap: landed && !meta.handoff_at,
    verifyRetries,
  };
}

/** Analysed, landed beads grouped by the ISO week of their close. */
function weeklyGroups(beads, comments = {}) {
  const groups = new Map();
  for (const b of beads) {
    const a = analyse(b, comments[b.id]);
    if (!a.week) continue;
    groups.set(a.week, (groups.get(a.week) || []).concat(a));
  }
  return groups;
}

function gapNote(n, text) {
  return n > 0 ? [`${n} ${text}`] : [];
}

const REWORK_GAP = "reopens are not counted: bd records no reopen event or status history, so this is verify retries only, not a full rework count";

/** The five per-close-week flow rows for one week's analysed beads. */
function weekRows(week, items) {
  const cycleSamples = items.map((i) => i.cycleHours).filter((n) => n !== null);
  const commitSamples = items.map((i) => i.claimToCommitHours).filter((n) => n !== null);
  const waitSamples = items.map((i) => i.waitReadyHours).filter((n) => n !== null);
  const cycleGaps = items.filter((i) => i.cycleGap).length;
  const commitGaps = items.filter((i) => i.claimToCommitGap).length;
  const waitGaps = items.filter((i) => i.waitReadyGap).length;
  return [
    {
      key: 'flow.cycle_time', label: 'cycle time', window: week, kind: 'duration',
      value: median(cycleSamples), n: cycleSamples.length,
      definition: 'median hours from claim (started_at) to close, over beads closed that week',
      gaps: gapNote(cycleGaps, "closed bead(s) this week have no started_at; cycle time unknown, not zero"),
    },
    {
      key: 'flow.claim_to_first_commit', label: 'claim to first commit', window: week, kind: 'duration',
      value: median(commitSamples), n: commitSamples.length,
      definition: "median hours from claim (started_at) to the bead branch's first commit, over beads closed that week",
      gaps: gapNote(commitGaps, 'closed bead(s) this week have no first_commit_at (pre-bw-bnak or not recorded); no sample, not zero'),
    },
    {
      key: 'flow.throughput', label: 'throughput', window: week, kind: 'count',
      value: items.length, n: items.length,
      definition: 'beads closed (merged) that week',
      gaps: [],
      pairKey: 'flow.rework',
    },
    {
      key: 'flow.rework', label: 'rework', window: week, kind: 'count',
      value: sum(items.map((i) => i.verifyRetries)), n: items.length,
      definition: 'verify retries (failed verify attempts) over beads closed that week',
      gaps: [REWORK_GAP],
    },
    {
      key: 'flow.wait_ready', label: 'wait at Ready to merge', window: week, kind: 'duration',
      value: median(waitSamples), n: waitSamples.length,
      definition: 'median hours from handoff (Ready to merge) to close, over beads closed that week',
      gaps: gapNote(waitGaps, 'closed bead(s) this week have no handoff_at; wait time unknown, not zero'),
    },
  ];
}

/** WIP at the end of each of `weeks` ("YYYY-Www"): beads claimed on or before that instant and
 * not yet closed by then. A bead with no `started_at` that is still open cannot be placed in any
 * past week, so it is counted as a gap for every week rather than silently excluded. */
function wipRows(beads, weeks, now) {
  const missingClaim = beads.filter((b) => !b.started_at && b.status !== 'closed').length;
  return weeks.map((week) => {
    const end = frame.weekEnd(week) || now;
    const endMs = end.getTime();
    let count = 0;
    for (const b of beads) {
      if (!b.started_at) continue;
      const started = ms(b.started_at);
      const closed = ms(b.closed_at);
      const stillOpenAtEnd = Number.isNaN(closed) || closed > endMs;
      if (started <= endMs && stillOpenAtEnd) count++;
    }
    return {
      key: 'flow.wip', label: 'WIP', window: week, kind: 'count',
      value: count, n: count,
      definition: "beads claimed (started_at) on or before the week's end and not yet closed by then",
      gaps: gapNote(missingClaim, 'bead(s) open now with no started_at; cannot place in a past week\'s WIP, not counted as zero'),
    };
  });
}

/** Real ancestry check: is `commit` reachable from `ofCommit` in the git repo at `cwd`? */
function gitIsAncestor(cwd, commit, ofCommit) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', commit, ofCommit], { cwd });
  return r.status === 0;
}

/** `mergedCommit` counts as deployed when it equals, or is an ancestor of, some commit in
 * `deployCommits` (the deploy log's commits) -- "reachable from a deploy-log commit". */
function isDeployed(cwd, mergedCommit, deployCommits) {
  return deployCommits.some((d) => d === mergedCommit || gitIsAncestor(cwd, mergedCommit, d));
}

/** The merged-not-deployed backlog: closed beads whose merged_commit has not reached any deploy.
 * `deployCommits` is the deploy log's own commits (docs/design/delivery-metrics.md "Deploy log");
 * `cwd` is the repo to check reachability in. Attached to the current (never-completed) ISO week
 * so it is reported live and `frame.freezeWeek` never freezes it as a finished week's fact. */
function mergedNotDeployedRow(beads, deployCommits, { cwd = process.cwd(), now = new Date() } = {}) {
  const landedThroughQueue = beads.filter((b) => b.status === 'closed' && !!b.closed_at && b.metadata && b.metadata.handoff_at);
  const withCommit = landedThroughQueue.filter((b) => b.metadata.merged_commit);
  const noCommitGap = landedThroughQueue.length - withCommit.length;
  const notDeployed = withCommit.filter((b) => !isDeployed(cwd, b.metadata.merged_commit, deployCommits));
  return {
    key: 'flow.merged_not_deployed', label: 'merged, not deployed', window: isoWeek(now.toISOString()), kind: 'count',
    value: notDeployed.length, n: withCommit.length,
    definition: 'closed beads whose merged_commit is not yet reachable from any deploy-log commit -- landed but not shipped, right now',
    gaps: gapNote(noCommitGap, "bead(s) reached Ready to merge and closed but carry no merged_commit; cannot tell whether they shipped, not counted as zero"),
  };
}

/** Every flow frame row for `data = {beads, comments, deploys, cwd, now, weeks}`. `deploys` is the
 * deploy log's entries (each with a `commit`); `weeks` overrides the ISO weeks WIP is reported at
 * (default: every week with a closed bead, plus the current week). */
function flowFrameRows(data) {
  const { beads, comments = {}, deploys = [], cwd = process.cwd(), now = new Date() } = data;
  const groups = weeklyGroups(beads, comments);
  const weekKeys = [...groups.keys()].sort();
  const rows = weekKeys.flatMap((week) => weekRows(week, groups.get(week)));
  const wipWeeks = data.weeks || [...new Set([...weekKeys, isoWeek(now.toISOString())])].sort();
  rows.push(...wipRows(beads, wipWeeks, now));
  rows.push(mergedNotDeployedRow(beads, deploys.map((d) => d.commit).filter(Boolean), { cwd, now }));
  return rows;
}

/** The flow report: every row above, rendered through the shared frame. */
function report(data) {
  return frame.renderFrame(flowFrameRows(data));
}

module.exports = { report, flowFrameRows, analyse, weeklyGroups, weekRows, wipRows, mergedNotDeployedRow, isDeployed, gitIsAncestor, parseEvent, isoWeek, median };
