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
 * Session time (bw-sheg), from `session` events (docs/design/conventions.md "Event log"), dispatched
 * and manual alike, grouped into the ISO week each session started in:
 *   - **flow efficiency**: active session hours over elapsed session hours (started/resumed to
 *     ended), where active is elapsed minus parked.
 *   - **parked time by reason**: hours from a `went-quiet` (its `since`, the last output) to the next
 *     `active-again` (its `since`) or `ended`, split by why the session might be parked, first match
 *     wins: a pending human wait, then throttling, then an open blocker, else deprioritized/idle. If the
 *     agent reported a `phase` event (bw-ajwn.2) inside the span, the span up to that phase is
 *     `unobserved` instead: the session was working, its output just never reached the dispatcher
 *     (bw-zttx.2). The rest of the span keeps the went-quiet's own reason.
 * A session with no `ended` (still running, or the end was not recorded) contributes no sample.
 *
 * A bead missing a timestamp a metric needs contributes no sample to that metric -- it is counted
 * in the row's `gaps`, never treated as a zero.
 */
const { spawnSync } = require('node:child_process');
const frame = require('./frame.js');

const EVENT_PREFIX = 'bw-event ';
const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state', 'session', 'phase']);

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

/** Bucket of a failed `handoff` check's verify reason (src/dispatch/verify.ts readHandoff/unfinished
 * wording; the text itself is never printed). */
function handoffCauseOf(reason) {
  const t = String(reason || '');
  if (t === '') return 'no reason recorded';
  if (/from an earlier attempt/.test(t)) return 'stale handoff (earlier attempt)';
  if (/session exited with status/.test(t)) return 'exited without handoff';
  if (/metadata `outcome` is missing/.test(t)) return 'no handoff (no exit code)';
  if (/session asked:/.test(t)) return 'question (needs-input)';
  if (/needs-input but no question/.test(t)) return 'needs-input without question';
  if (/outcome is blocked/.test(t)) return 'blocked';
  if (/is not one of|is not a JSON array/.test(t)) return 'malformed handoff';
  if (/outcome is /.test(t)) return 'other outcome';
  return 'other';
}

const ESCALATION_CAUSES = new Set(['blocked', 'question (needs-input)', 'needs-input without question']);

/** The rework bucket of one failed verify event (bw-sdkc), exactly one of: `no-reason` (the event
 * carries no reason, so it cannot be classified), `escalation` (a handoff that stopped for the
 * human: blocked, a session question, needs-input), `integration` (the rebase onto main
 * conflicted), else `defect` (rerun, test-integrity, acceptance, a malformed/stale/missing handoff). */
function reworkBucketOf(e) {
  if (!e.reason) return 'no-reason';
  const failed = e.failed || [];
  if (failed.includes('handoff')) return ESCALATION_CAUSES.has(handoffCauseOf(e.reason)) ? 'escalation' : 'defect';
  if (failed.includes('rebase')) return 'integration';
  return 'defect';
}

/** Per-bead flow facts. `*Gap` is true when the bead landed (or, for WIP, is open) but lacks the
 * timestamp its metric needs -- the caller must surface that as a gap, not fold it in as zero. */
function analyse(bead, texts) {
  const meta = bead.metadata || {};
  const landed = bead.status === 'closed' && !!bead.closed_at;
  const events = (texts || []).flatMap((t) => parseEvent(t) || []);
  const failedVerifies = events.filter((e) => e.kind === 'verify' && e.passed === false);
  const verifyRetries = failedVerifies.length;
  const reworkBuckets = { defect: 0, escalation: 0, integration: 0, 'no-reason': 0 };
  for (const e of failedVerifies) reworkBuckets[reworkBucketOf(e)]++;
  return {
    reworkBuckets,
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

/** The rework total split by cause (bw-sdkc); the four sum to the `flow.rework` total. */
const REWORK_SPLIT = [
  { key: 'defect', bucket: 'defect', label: 'defect retries', definition: 'failed verify attempts that were the work\'s fault: rerun (build/test), test-integrity or acceptance failures, a malformed, stale or missing handoff' },
  { key: 'escalation', bucket: 'escalation', label: 'escalations', definition: 'failed verify attempts where the session stopped for the human by design: handoff blocked, a session question, needs-input -- not defects' },
  { key: 'integration', bucket: 'integration', label: 'integration', definition: 'failed verify attempts where the rebase onto main conflicted because main moved -- not a defect in the bead' },
  { key: 'no_reason', bucket: 'no-reason', label: 'no reason recorded', definition: 'failed verify attempts with no recorded reason (verify events gained one 2026-10-19): unclassifiable, neither defect nor escalation' },
];

/** The per-close-week flow rows for one week's analysed beads. */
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
    ...REWORK_SPLIT.map((s) => ({
      key: `flow.rework.${s.key}`, label: `rework: ${s.label}`, window: week, kind: 'count',
      value: sum(items.map((i) => i.reworkBuckets[s.bucket])), n: items.length,
      definition: s.definition,
      gaps: s.gaps || [],
    })),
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

/** Every commit reachable from any of `deployCommits`, as one Set: one `git rev-list` per deploy
 * commit instead of one `git merge-base --is-ancestor` per (merged commit, deploy commit) pair --
 * the pair loop was ~40k spawns (~11 min) on this repo's store (bw-pctd). A deploy commit git does
 * not know contributes nothing, as `gitIsAncestor` treats it as "not an ancestor". */
function deployedCommits(cwd, deployCommits) {
  const set = new Set();
  for (const d of new Set(deployCommits)) {
    const r = spawnSync('git', ['rev-list', d], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) continue;
    for (const sha of r.stdout.split('\n')) if (sha) set.add(sha);
  }
  return set;
}

const FULL_SHA = /^[0-9a-f]{40}$/;

/** The merged-not-deployed backlog: closed beads whose merged_commit has not reached any deploy.
 * `deployCommits` is the deploy log's own commits (docs/design/delivery-metrics.md "Deploy log");
 * `cwd` is the repo to check reachability in. Attached to the current (never-completed) ISO week
 * so it is reported live and `frame.freezeWeek` never freezes it as a finished week's fact. */
function mergedNotDeployedRow(beads, deployCommits, { cwd = process.cwd(), now = new Date() } = {}) {
  const landedThroughQueue = beads.filter((b) => b.status === 'closed' && !!b.closed_at && b.metadata && b.metadata.handoff_at);
  const withCommit = landedThroughQueue.filter((b) => b.metadata.merged_commit);
  const noCommitGap = landedThroughQueue.length - withCommit.length;
  const deployed = deployedCommits(cwd, deployCommits);
  // A full sha is looked up in the reachable set; anything else (abbreviated, a ref) still goes through git.
  const isShipped = (c) => deployed.has(c) || deployCommits.includes(c) || (!FULL_SHA.test(c) && isDeployed(cwd, c, deployCommits));
  const notDeployed = withCommit.filter((b) => !isShipped(b.metadata.merged_commit));
  return {
    key: 'flow.merged_not_deployed', label: 'merged, not deployed', window: isoWeek(now.toISOString()), kind: 'count',
    value: notDeployed.length, n: withCommit.length,
    definition: 'closed beads whose merged_commit is not yet reachable from any deploy-log commit -- landed but not shipped, right now',
    gaps: gapNote(noCommitGap, "bead(s) reached Ready to merge and closed but carry no merged_commit; cannot tell whether they shipped, not counted as zero"),
  };
}

/** Why a quiet session might be parked, from its `went-quiet` event: first match wins. */
function parkedReason(quietEvent) {
  if ((quietEvent.waits || []).length > 0) return 'waiting_human';
  if ((quietEvent.throttled || []).length > 0) return 'throttled';
  if ((quietEvent.blockers || []).length > 0) return 'blocked';
  return 'deprioritized';
}

const PARKED = [
  ['blocked', 'blocked', 'an open blocks dependency, and no human wait or throttling'],
  ['waiting_human', 'waiting on human', 'a pending human wait (needs-input, Ready to merge, failed, or an ask in Needs You)'],
  ['throttled', 'throttled', 'a used-up plan rate-limit window, and no human wait'],
  ['deprioritized', 'deprioritized', 'nothing recorded to explain it: no human wait, throttling or open blocker'],
  ['unobserved', 'unobserved', 'the agent still reporting phases: from the quiet\'s start to the last phase inside it, working but unseen by the dispatcher'],
];

/** One bead's sessions from its events: `{start, elapsedMs, parked: [{reason, ms}]}` per ended session,
 * and the start of each session that has no end (a gap). An end with no start is ignored. */
function sessionsOf(texts) {
  const events = (texts || [])
    .flatMap((t) => parseEvent(t) || [])
    .filter((e) => e.kind === 'session' || e.kind === 'phase')
    .sort((a, b) => a.at.localeCompare(b.at));
  const done = [];
  const unended = [];
  let open = null;
  const closeQuiet = (until) => {
    if (open && open.quiet) {
      const { from, reason } = open.quiet;
      // up to the last phase reported inside the span the agent was working, unseen; the rest is the went-quiet's own reason
      const seen = Math.min(Math.max(open.lastPhaseMs, from), until);
      if (seen > from) open.parked.push({ reason: 'unobserved', ms: seen - from });
      if (seen === from || until > seen) open.parked.push({ reason, ms: Math.max(0, until - seen) });
      open.quiet = null;
    }
  };
  for (const e of events) {
    if (e.edge === 'started' || e.edge === 'resumed') {
      if (open) unended.push(open.start);
      open = { start: e.at, startMs: ms(e.at), parked: [], quiet: null, lastPhaseMs: -Infinity };
    } else if (!open) {
      continue;
    } else if (e.kind === 'phase') {
      // the went-quiet is written a threshold after its `since`, so a phase can land before or after it
      open.lastPhaseMs = ms(e.at);
    } else if (e.edge === 'went-quiet') {
      if (!open.quiet) open.quiet = { from: ms(e.since || e.at), reason: parkedReason(e) };
    } else if (e.edge === 'active-again') {
      closeQuiet(ms(e.since || e.at));
    } else if (e.edge === 'ended') {
      const end = ms(e.at);
      closeQuiet(end);
      done.push({ start: open.start, elapsedMs: Math.max(0, end - open.startMs), parked: open.parked });
      open = null;
    }
  }
  if (open) unended.push(open.start);
  return { done, unended };
}

/** Flow efficiency and parked-time-by-reason rows, one set per ISO week a session started in. No
 * session events at all: no rows, rather than a false 0% or 0h. */
function sessionRows(beads, comments = {}) {
  const weeks = new Map();
  const week = (w) => {
    if (!weeks.has(w)) weeks.set(w, { sessions: [], unended: 0 });
    return weeks.get(w);
  };
  for (const b of beads) {
    const s = sessionsOf(comments[b.id]);
    for (const d of s.done) week(isoWeek(d.start)).sessions.push(d);
    for (const start of s.unended) week(isoWeek(start)).unended++;
  }
  const hours = (n) => round2(n / 3600000);
  const rows = [];
  for (const w of [...weeks.keys()].sort()) {
    const { sessions, unended } = weeks.get(w);
    const elapsed = sum(sessions.map((s) => s.elapsedMs));
    const parked = sum(sessions.flatMap((s) => s.parked.map((p) => p.ms)));
    const unendedGap = gapNote(unended, 'session(s) started this week have no ended event (still running, or the end was not recorded); not counted');
    rows.push({
      key: 'flow.efficiency', label: 'flow efficiency', window: w, kind: 'percent',
      value: elapsed > 0 ? round2((100 * (elapsed - parked)) / elapsed) : null, n: sessions.length,
      definition: 'active session hours over elapsed session hours (started to ended), active being elapsed minus parked (quiet past the stall threshold), over sessions started that week',
      gaps: unendedGap,
    });
    for (const [reason, label, why] of PARKED) {
      const spans = sessions.flatMap((s) => s.parked.filter((p) => p.reason === reason));
      rows.push({
        key: `flow.parked_${reason}`, label: `parked, ${label}`, window: w, kind: 'duration',
        value: hours(sum(spans.map((p) => p.ms))), n: spans.length,
        definition: `hours sessions started that week sat quiet past the stall threshold with ${why}`,
        gaps: unendedGap,
      });
    }
  }
  return rows;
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
  rows.push(...sessionRows(beads, comments));
  rows.push(mergedNotDeployedRow(beads, deploys.map((d) => d.commit).filter(Boolean), { cwd, now }));
  return rows;
}

/** The flow report: every row above, rendered through the shared frame. */
function report(data) {
  return frame.renderFrame(flowFrameRows(data));
}

module.exports = { handoffCauseOf, reworkBucketOf, report, flowFrameRows, analyse, weeklyGroups, weekRows, wipRows, sessionRows, mergedNotDeployedRow, isDeployed, deployedCommits, gitIsAncestor, parseEvent, isoWeek, median };
