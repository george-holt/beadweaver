#!/usr/bin/env node
'use strict';
/**
 * Merge times (bw-tjcn): how long real merges took from the Merge press to merged, rebuilt from the per-bead
 * event logs and the commits on main. Read-only: it reads the logs and runs `git log`, and writes nothing.
 *
 *   node scripts/metrics/merge-times.js <bw-events dir> --issues <issues.jsonl> --since <ISO time> --ref <ref> [--ref <ref>] [--repo <dir>]
 *
 * The inputs are required (the report's numbers came from the live `.beads/bw-events` and `.beads/issues.jsonl`).
 *
 * Method:
 *  - A merge is a commit on a `--ref` since `--since` whose subject ends in a bead id (kit reinstall commits excluded).
 *  - Merged = `close` step ended passed after the push, else (a bead kept open for review) the push ended passed.
 *  - Start = the last Merge press before the squash and after the bead's previous push: the `request` of the confirmed
 *    action when there is one, else the verb. A bead the Merge gate queued by itself starts at that event (`gate`).
 *  - Every gap between two events goes to the innermost step open in it, so a merge's steps add up to its total.
 *  - `squash` ends only after the push returns (mergeQueue.ts `landWithRecovery`), so the commit's own committer time
 *    (whole seconds) splits it into the squash and the push.
 *  - A batch land (mergeBatch.ts) writes no step events: it is timed press to the bead's `closed_at`, with no split.
 *  - A press is void if a later handoff or Merge gate hold came before the land: the bead had gone back.
 *  - A merge that lacks any of these is listed with the reason, never estimated.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PRESS_VERBS = new Set(['merge', 'merge-review', 'merge-override', 'accept-and-defer']);
const BEAD_AT_END = /\((bw-[a-z0-9]+(?:\.\d+)*)\)\s*$/;
/** A commit's time is cut to whole seconds, and the push event is stamped after it. */
const CLOCK_SLACK_MS = 2000;
const PUSH_WITHIN_MS = 60 * 60 * 1000;
/** A `request` this long before its verb belongs to it (bd writes between the two have taken over 30 s). */
const REQUEST_TO_VERB_MS = 5 * 60 * 1000;

function parseLog(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('bw-event ')) continue;
    try {
      const e = JSON.parse(line.slice('bw-event '.length));
      const t = Date.parse(e.at);
      if (!Number.isNaN(t)) events.push({ ...e, t });
    } catch {
      // a torn line says nothing
    }
  }
  return events.sort((a, b) => a.t - b.t);
}

const isStep = (e, name, edge) => e.kind === 'step' && e.step === name && e.edge === edge;

/** The start markers among `events`, oldest first. */
function presses(events) {
  const found = [];
  let request;
  for (const e of events) {
    if (e.kind === 'request' && e.action === 'merge') request = e;
    else if (e.kind === 'result') request = undefined;
    else if (e.kind === 'verb' && PRESS_VERBS.has(e.name)) {
      found.push({ t: request && e.t - request.t <= REQUEST_TO_VERB_MS ? request.t : e.t, kind: 'press' });
      request = undefined;
    } else if (isStep(e, 'Merge gate', 'ended') && e.outcome === 'queued') found.push({ t: e.t, kind: 'gate' });
  }
  return found;
}

function labelOf(open, started, squashSplit, from) {
  const top = open[open.length - 1];
  if (top === undefined) return started ? 'between steps' : 'waiting in the queue';
  if (top === 're-verify') return 'checks: preparation';
  if (top === 'squash') {
    if (squashSplit === undefined) return 'squash and push (not separable)';
    return from < squashSplit ? 'merge itself (squash commit)' : 'push (with kit reinstall)';
  }
  if (top === 'push') return 'push (with kit reinstall)';
  if (top === 'close') return 'close the bead';
  if (top === 'checks') return "waiting for GitHub's checks";
  return `check: ${top}`;
}

/** Seconds per step between `start` and `end`; `commitAt` splits the squash step. */
function breakdown(events, start, end, commitAt) {
  const marks = events.filter((e) => e.t >= start && e.t <= end);
  const ms = {};
  const open = [];
  let started = false;
  let from = start;
  let squash;
  const add = (label, n) => {
    if (n > 0) ms[label] = (ms[label] || 0) + n;
  };
  const cover = (to) => {
    const split = squash === undefined ? undefined : squash.split;
    if (split !== undefined && open[open.length - 1] === 'squash' && from < split && split < to) {
      add(labelOf(open, started, split, from), split - from);
      from = split;
    }
    add(labelOf(open, started, split, from), to - from);
    from = to;
  };
  marks.forEach((e, i) => {
    cover(e.t);
    if (e.kind !== 'step' || e.step === 'merge-gate' || e.step === 'Merge gate') return;
    if (e.edge === 'started') {
      started = true;
      open.push(e.step);
      if (e.step === 'squash') {
        const done = marks.slice(i + 1).find((x) => isStep(x, 'squash', 'ended'));
        const inside = done && commitAt >= e.t - CLOCK_SLACK_MS && commitAt <= done.t;
        squash = { split: inside ? Math.max(commitAt, e.t) : undefined };
      }
    } else {
      const at = open.lastIndexOf(e.step);
      if (at >= 0) open.splice(at);
    }
  });
  cover(end);
  return Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, v / 1000]));
}

function timeOne(events, commitAt) {
  const pushed = events.find((e) => isStep(e, 'push', 'ended') && e.outcome === 'passed' && e.t >= commitAt - CLOCK_SLACK_MS && e.t <= commitAt + PUSH_WITHIN_MS);
  if (!pushed) return { reason: 'no push recorded around the commit (not landed by the queue one bead at a time)' };
  const before = events.slice(0, events.indexOf(pushed));
  const squash = before.filter((e) => isStep(e, 'squash', 'started')).pop();
  if (!squash) return { reason: 'a push is recorded but no squash start' };
  const previous = before.filter((e) => e.t < squash.t && isStep(e, 'push', 'ended') && e.outcome === 'passed').pop();
  const closed = events.find((e) => isStep(e, 'close', 'ended') && e.outcome === 'passed' && e.t >= pushed.t && e.t <= pushed.t + PUSH_WITHIN_MS);
  const end = closed || pushed;
  // The bead back with its session: a new handoff, or the Merge gate holding it again. A press before that did not land it.
  const reopened = before
    .filter((e) => e.t < squash.t && ((e.kind === 'state' && e.cause === 'handoff') || (isStep(e, 'Merge gate', 'ended') && e.outcome === 'held')))
    .pop();
  const starts = presses(before).filter((p) => p.t <= squash.t && (!previous || p.t > previous.t));
  const start = starts.filter((p) => !reopened || p.t > reopened.t).pop();
  if (!start) {
    const queueStart = before.find((e) => isStep(e, 're-verify', 'started') && (!reopened || e.t > reopened.t) && (!previous || e.t > previous.t));
    return {
      reason: 'no Merge press or Merge gate queueing recorded before the land',
      ...(queueStart ? { queueToMerged: (end.t - queueStart.t) / 1000 } : {}),
    };
  }
  return {
    start: start.t,
    end: end.t,
    startKind: start.kind,
    endKind: closed ? 'closed' : 'pushed',
    total: (end.t - start.t) / 1000,
    fromFirstPress: (end.t - starts[0].t) / 1000,
    failedChecks: events.filter((e) => e.t >= start.t && e.t <= end.t && isStep(e, 're-verify', 'ended') && e.outcome === 'failed').length,
    steps: breakdown(events, start.t, end.t, commitAt),
  };
}

/** A batch land writes no step events: press to the bead's `closedAt` (whole seconds), no split. */
function timeBatch(events, commitAt, bead) {
  if (!bead || !/by the batch merge queue/.test(bead.closeReason || '') || !(bead.closedAt >= commitAt)) return undefined;
  const before = events.filter((e) => e.t <= bead.closedAt);
  const reopened = before.filter((e) => (e.kind === 'state' && e.cause === 'handoff') || (isStep(e, 'Merge gate', 'ended') && e.outcome === 'held')).pop();
  const starts = presses(before);
  const start = starts.filter((p) => !reopened || p.t > reopened.t).pop();
  if (!start) return undefined;
  return { startKind: start.kind, total: (bead.closedAt - start.t) / 1000, fromFirstPress: (bead.closedAt - starts[0].t) / 1000 };
}

/** `logs`: bead id to parsed events. `commits`: `{sha, at (ms), subject}`. `beads`: id to `{closedAt (ms), closeReason}`. */
function analyse(logs, commits, beads = new Map()) {
  const timed = [];
  const batch = [];
  const untimed = [];
  let noBead = 0;
  for (const c of commits) {
    if (c.subject.startsWith('Reinstall the kit after ')) continue;
    const m = BEAD_AT_END.exec(c.subject);
    if (!m) {
      noBead++;
      continue;
    }
    const id = m[1];
    const events = logs.get(id);
    const r = events ? timeOne(events, c.at) : { reason: 'no event log for the bead' };
    const b = r.reason && events ? timeBatch(events, c.at, beads.get(id)) : undefined;
    (b ? batch : r.reason ? untimed : timed).push({ id, sha: c.sha, committedAt: c.at, ...(b || r) });
  }
  return { timed, batch, untimed, noBead };
}

/** Median, and p95 by nearest rank. */
function stats(values) {
  const v = [...values].sort((a, b) => a - b);
  if (v.length === 0) return { count: 0 };
  const mid = v.length / 2;
  return {
    count: v.length,
    median: v.length % 2 ? v[Math.floor(mid)] : (v[mid - 1] + v[mid]) / 2,
    p95: v[Math.ceil(v.length * 0.95) - 1],
    max: v[v.length - 1],
    sum: v.reduce((a, b) => a + b, 0),
  };
}

/** Per step over `merges`: median and p95 over all of them (0 where a merge had no such step), and its share of all time. */
function stepStats(merges) {
  const names = [...new Set(merges.flatMap((m) => Object.keys(m.steps)))];
  const all = merges.reduce((a, m) => a + m.total, 0);
  return names
    .map((name) => {
      const values = merges.map((m) => m.steps[name] || 0);
      const s = stats(values);
      const longestIn = merges.filter((m) => m.steps[name] > 0 && m.steps[name] === Math.max(...Object.values(m.steps))).length;
      return { name, merges: values.filter((x) => x > 0).length, longestIn, median: s.median, p95: s.p95, sum: s.sum, share: s.sum / all, over1s: stats(values.filter((x) => x > 1)) };
    })
    .sort((a, b) => b.sum - a.sum);
}

const pacific = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles', dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms));

function summary(result) {
  const of = (kind) => result.timed.filter((m) => m.startKind === kind);
  const group = (merges) => ({ total: stats(merges.map((m) => m.total)), fromFirstPress: stats(merges.map((m) => m.fromFirstPress)), steps: stepStats(merges) });
  const reasons = {};
  for (const u of result.untimed) (reasons[u.reason] = reasons[u.reason] || []).push(u.id);
  const show = (m) => ({ id: m.id, committed: pacific(m.committedAt), total: m.total, fromFirstPress: m.fromFirstPress, failedChecks: m.failedChecks, steps: m.steps });
  const pressedBatch = result.batch.filter((m) => m.startKind === 'press');
  const everyPress = [...of('press'), ...pressedBatch];
  return {
    merges: result.timed.length + result.batch.length + result.untimed.length,
    commitsNamingNoBead: result.noBead,
    allPressed: { total: stats(everyPress.map((m) => m.total)), fromFirstPress: stats(everyPress.map((m) => m.fromFirstPress)) },
    batch: { merges: result.batch.length, total: stats(pressedBatch.map((m) => m.total)) },
    pressed: group(of('press')),
    gateQueued: group(of('gate')),
    endedAtPush: result.timed.filter((m) => m.endKind === 'pushed').length,
    untimed: reasons,
    untimedQueueToMerged: stats(result.untimed.flatMap((u) => (u.queueToMerged === undefined ? [] : [u.queueToMerged]))),
    slowest: [...result.timed].sort((a, b) => b.total - a.total).slice(0, 10).map(show),
  };
}

function main(argv) {
  const [dir, ...rest] = argv;
  const all = (flag) => rest.flatMap((a, i) => (a === flag ? [rest[i + 1]] : []));
  const [repo = '.'] = all('--repo');
  const [since] = all('--since');
  const refs = all('--ref');
  const [issues] = all('--issues');
  if (!dir || !since || refs.length === 0 || !issues) {
    console.error('usage: merge-times.js <bw-events dir> --issues <issues.jsonl> --since <ISO time> --ref <ref> [--ref <ref>] [--repo <dir>]');
    return 1;
  }
  const out = execFileSync('git', ['-C', repo, 'log', ...refs, `--since=${since}`, '--format=%H%x09%ct%x09%s'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const commits = out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, ct, ...subject] = line.split('\t');
      return { sha, at: Number(ct) * 1000, subject: subject.join('\t') };
    });
  const logs = new Map();
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.jsonl')) logs.set(f.slice(0, -'.jsonl'.length), parseLog(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
  const beads = new Map();
  for (const line of fs.readFileSync(issues, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const b = JSON.parse(line);
    beads.set(b.id, { closedAt: Date.parse(b.closed_at), closeReason: b.close_reason });
  }
  console.log(JSON.stringify({ asOf: pacific(Date.now()), since, ...summary(analyse(logs, commits, beads)) }, null, 1));
  return 0;
}

module.exports = { analyse, parseLog, stats, stepStats };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
