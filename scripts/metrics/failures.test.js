'use strict';
// Run: node --test scripts/metrics/failures.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readFiles } = require('./transcripts.js');
const { episodesOf, beadSpend, attribute, costCurves, withCurves, failureReport, renderFailures, mergeBackfill, CLASSES } = require('./failures.js');

const FIX = path.join(__dirname, 'fixtures', 'failures');
const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const verify = (at, failed, reason, attempt = 1) => ev({ at, kind: 'verify', attempt, passed: failed.length === 0, failed, ...(reason ? { reason } : {}) });
const state = (at, to, reason) => ev({ at, kind: 'state', to, ...(reason ? { reason } : {}) });
const round = (n) => Math.round(n * 100) / 100;
const usage = (cost) => JSON.stringify({ total_cost_usd: cost, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });

// --- AC1: one class per failure episode, read from bead data ----------------------------------

test('every listed class is defined, plus an explicit residual', () => {
  for (const c of ['handoff-blocked', 'needs-input-malformed', 'rebase-conflict', 'rerun-red', 'rerun-red-on-main', 'session-lost', 'test-integrity']) {
    assert.ok(CLASSES.includes(c), c);
  }
  assert.ok(CLASSES.includes('unclassified'));
});

test('a failed verify event is one episode, classed by its failed check and reason', () => {
  const cases = [
    [['rebase'], 'rebase: rebase onto main conflicts in: a.ts', 'rebase-conflict'],
    [['rerun'], 'rerun: `npm test` exit 1', 'rerun-red'],
    [['test-integrity'], 'test-integrity: deleted tests', 'test-integrity'],
    [['rerun', 'test-integrity'], 'test-integrity: x', 'test-integrity'],
    [['handoff'], 'handoff: outcome is blocked: stuck on premise', 'handoff-blocked'],
    [['handoff'], 'handoff: outcome needs-input but no question was given', 'needs-input-malformed'],
    [['handoff'], 'handoff: tests_touched is not a JSON array', 'needs-input-malformed'],
    [['handoff'], 'handoff: no handoff written: the session exited with status 1 without writing one', 'session-lost'],
    [['handoff'], 'handoff: no handoff: metadata `outcome` is missing', 'session-lost'],
    [['acceptance'], 'acceptance: criterion 2 has no evidence', 'unclassified'],
  ];
  for (const [failed, reason, cls] of cases) {
    const eps = episodesOf({ id: 'bw-a', status: 'open', metadata: {} }, [verify('2026-10-15T10:00:00Z', failed, reason)]);
    assert.deepStrictEqual(eps.map((e) => e.class), [cls], `${failed} / ${reason}`);
  }
});

test('a needs-input handoff that asked a question is not a failure, and a passing verify is not either', () => {
  const eps = episodesOf({ id: 'bw-a', status: 'open', metadata: {} }, [
    verify('2026-10-15T10:00:00Z', ['handoff'], 'handoff: session asked: which option?'),
    verify('2026-10-15T11:00:00Z', []),
  ]);
  assert.deepStrictEqual(eps, []);
});

test('parked is rerun-red-on-main; a relaunch is session-lost; a queue failure after a pass is its own episode', () => {
  const eps = episodesOf({ id: 'bw-a', status: 'closed', closed_at: '2026-10-16T00:00:00Z', metadata: {} }, [
    ev({ at: '2026-10-15T09:00:00Z', kind: 'verb', name: 'relaunch', prompted: true }),
    verify('2026-10-15T10:00:00Z', []),
    state('2026-10-15T10:01:00Z', 'parked'),
    state('2026-10-15T12:00:00Z', 'failed', 'merge queue could not land bw-a: rebase onto main conflicts in x.ts'),
  ]);
  assert.deepStrictEqual(eps.map((e) => e.class), ['session-lost', 'rerun-red-on-main', 'rebase-conflict']);
});

test('a state:failed right after a failed verify is the same episode, not a second one', () => {
  const eps = episodesOf({ id: 'bw-a', status: 'open', metadata: {} }, [
    verify('2026-10-15T10:00:00Z', ['rerun'], 'rerun: exit 1', 2),
    state('2026-10-15T10:00:01Z', 'failed', 'rerun: exit 1'),
  ]);
  assert.deepStrictEqual(eps.map((e) => e.class), ['rerun-red']);
});

test('a bead with no event comments falls back to failure_reason and the handoff outcome', () => {
  const blocked = episodesOf({ id: 'bw-a', status: 'open', updated_at: '2026-10-15T10:00:00Z', metadata: { outcome: 'blocked', handoff_at: '2026-10-15T09:00:00Z' } }, []);
  assert.deepStrictEqual(blocked.map((e) => [e.class, e.source]), [['handoff-blocked', 'metadata']]);
  const failed = episodesOf({ id: 'bw-b', status: 'open', labels: ['dispatch-failed'], updated_at: '2026-10-15T10:00:00Z', metadata: { failure_reason: 'rerun: `npm test` exit 1' } }, []);
  assert.deepStrictEqual(failed.map((e) => e.class), ['rerun-red']);
  // a landed bead's leftover failure_reason (the queue's "adds nothing to main" after a merge) is not a failure
  const landed = episodesOf({ id: 'bw-c', status: 'closed', closed_at: '2026-10-16T00:00:00Z', metadata: { failure_reason: 'merge queue could not land bw-c: bead/bw-c adds nothing to main', merged_commit: 'abc' } }, []);
  assert.deepStrictEqual(landed, []);
});

// --- AC3: spend source -- transcripts over every session, else dispatch_usage ---------------------

test('transcript windows are summed over every session of a bead and win over dispatch_usage', () => {
  const windows = readFiles([path.join(FIX, 'session-a.jsonl'), path.join(FIX, 'session-b.jsonl')]);
  const s = beadSpend({ id: 'bw-aaaa', metadata: { dispatch_usage: usage(99) } }, windows);
  assert.strictEqual(s.source, 'transcripts');
  assert.strictEqual(s.sessions.length, 2);
  assert.strictEqual(Math.round(s.total * 100) / 100, 3.5); // 1.25 + 2.25
});

test('dispatch_usage is used when no transcript covers the bead; nothing at all is a gap (null), not $0', () => {
  const u = beadSpend({ id: 'bw-bbbb', metadata: { dispatch_usage: usage(4), handoff_at: '2026-10-15T10:00:00Z' } }, []);
  assert.deepStrictEqual([u.source, u.total, u.sessions.length], ['dispatch_usage', 4, 1]);
  const none = beadSpend({ id: 'bw-cccc', metadata: {} }, []);
  assert.deepStrictEqual([none.source, none.total, none.sessions.length], ['none', null, 0]);
});

test('an episode is charged the sessions that ended since the previous episode; the rest is the tail', () => {
  const sessions = [
    { sessionId: 's1', start: '2026-10-15T08:00:00Z', end: '2026-10-15T09:00:00Z', cost: 3 },
    { sessionId: 's2', start: '2026-10-15T09:30:00Z', end: '2026-10-15T10:30:00Z', cost: 5 },
    { sessionId: 's3', start: '2026-10-15T12:00:00Z', end: '2026-10-15T13:00:00Z', cost: 7 },
  ];
  const eps = [
    { at: '2026-10-15T09:05:00Z', class: 'rerun-red' },
    { at: '2026-10-15T11:00:00Z', class: 'rebase-conflict' },
  ];
  const { charged, tail } = attribute(eps, { source: 'transcripts', sessions });
  assert.deepStrictEqual(charged.map((e) => e.cost), [3, 5]);
  assert.strictEqual(tail, 7);
  // dispatch_usage knows only the last session: an episode it does not cover is a gap
  const last = attribute(eps, { source: 'dispatch_usage', sessions: [{ sessionId: 'x', start: null, end: '2026-10-15T10:30:00Z', cost: 5 }] });
  assert.deepStrictEqual(last.charged.map((e) => e.cost), [null, 5]);
  assert.strictEqual(last.tail, 0);
});

test('a session spanning an episode (a retry resuming it) is cut at the episode along its cost curve', () => {
  const files = [path.join(FIX, 'session-a.jsonl'), path.join(FIX, 'session-b.jsonl')];
  const windows = withCurves(readFiles(files), costCurves(files));
  const b = windows.find((w) => w.sessionId === 'sess-b');
  assert.deepStrictEqual(b.curve.map(([, f]) => Math.round(f * 1000) / 1000), [0.444, 1]); // $1.00 of $2.25 by 10:00
  const spend = beadSpend({ id: 'bw-aaaa', metadata: {} }, windows.filter((w) => w.sessionId === 'sess-b'));
  const { charged, tail, slices } = attribute([{ at: '2026-10-15T10:10:00Z', class: 'rerun-red' }], spend);
  assert.strictEqual(round(charged[0].cost), 1);
  assert.strictEqual(round(tail), 1.25);
  assert.deepStrictEqual(slices.map((s) => [s.at, s.charged]), [['2026-10-15T10:10:00Z', 'rerun-red'], ['2026-10-15T10:30:00.000Z', null]]);
});

test('a reasonless state:failed reads a failed step, else (if last) failure_reason; else it says no reason was recorded', () => {
  const step = ev({ at: '2026-10-15T10:00:00Z', kind: 'step', step: 'rebase', edge: 'ended', outcome: 'failed', detail: 'rebase onto main conflicts in: a.ts' });
  const pass = verify('2026-10-15T09:00:00Z', []);
  const fromStep = episodesOf({ id: 'bw-a', status: 'open', metadata: {} }, [pass, step, state('2026-10-15T10:00:01Z', 'failed')]);
  assert.deepStrictEqual(fromStep.map((e) => e.class), ['rebase-conflict']);
  const events = [pass, state('2026-10-15T10:00:01Z', 'failed'), verify('2026-10-15T11:00:00Z', []), state('2026-10-15T12:00:00Z', 'failed')];
  const eps = episodesOf({ id: 'bw-a', status: 'open', metadata: { failure_reason: 'rerun: `npm test` exit 1' } }, events);
  assert.deepStrictEqual(eps.map((e) => [e.class, !!e.noReason]), [['unclassified', true], ['rerun-red', false]]);
  assert.match(renderFailures(failureReport({ beads: [{ id: 'bw-a', status: 'open', metadata: {} }], comments: { 'bw-a': events }, windows: [] })), /2 recorded no reason/);
});

// --- AC1: spend summed per class with sample size, gaps apart ------------------------------------

function store() {
  return {
    beads: [
      { id: 'bw-aaaa', status: 'closed', closed_at: '2026-10-15T14:00:00Z', metadata: { merged_commit: 'a' } },
      { id: 'bw-bbbb', status: 'open', metadata: { dispatch_usage: usage(4), handoff_at: '2026-10-15T10:00:00Z' } },
      { id: 'bw-cccc', status: 'open', metadata: {} },
    ],
    comments: {
      'bw-aaaa': [verify('2026-10-15T09:10:00Z', ['rerun'], 'rerun: exit 1')],
      'bw-bbbb': [verify('2026-10-15T10:05:00Z', ['rerun'], 'rerun: exit 1')],
      'bw-cccc': [verify('2026-10-15T10:05:00Z', ['rerun'], 'rerun: exit 1'), verify('2026-10-15T11:05:00Z', ['rebase'], 'rebase: conflicts')],
    },
    windows: readFiles([path.join(FIX, 'session-a.jsonl'), path.join(FIX, 'session-b.jsonl')]),
  };
}

test('failureReport sums spend per class with its sample size; a bead with no spend data is a gap', () => {
  const r = failureReport(store());
  const rerun = r.classes.find((c) => c.class === 'rerun-red');
  assert.strictEqual(rerun.episodes, 3);
  assert.strictEqual(rerun.beads, 3);
  assert.strictEqual(rerun.costed, 2); // bw-aaaa (transcripts) and bw-bbbb (dispatch_usage)
  assert.strictEqual(rerun.gaps, 1); // bw-cccc: no spend data anywhere
  assert.strictEqual(Math.round(rerun.spend * 100) / 100, 5.25); // 1.25 (session a, ended 09:00) + 4
  const rebase = r.classes.find((c) => c.class === 'rebase-conflict');
  assert.deepStrictEqual([rebase.episodes, rebase.costed, rebase.gaps, rebase.spend], [1, 0, 1, null]);
  assert.deepStrictEqual(r.sources, { transcripts: 1, dispatch_usage: 1, none: 1 });
});

test('the rendered report names each class, its n, its spend source counts, and is 40 lines or fewer', () => {
  const text = renderFailures(failureReport(store()));
  assert.match(text, /rerun-red/);
  assert.match(text, /n=3/);
  assert.match(text, /transcripts 1, dispatch_usage 1, none 1/);
  assert.match(text, /gap/);
  assert.ok(text.trimEnd().split('\n').length <= 40, text);
  // a big store still renders within 40 lines
  const many = { beads: [], comments: {}, windows: [] };
  for (let i = 0; i < 300; i++) {
    const id = `bw-x${i}`;
    many.beads.push({ id, status: 'open', metadata: { dispatch_usage: usage(i) , handoff_at: '2026-10-15T10:00:00Z' } });
    many.comments[id] = [verify('2026-10-15T10:05:00Z', [['rerun', 'rebase', 'test-integrity', 'handoff'][i % 4]], i % 4 === 3 ? 'handoff: outcome is blocked: x' : 'x')];
  }
  assert.ok(renderFailures(failureReport(many)).trimEnd().split('\n').length <= 40);
});

// --- AC5's one-time backfill: windows seen once are kept after the transcript is pruned ----------

test('mergeBackfill keeps windows from earlier runs whose transcripts are gone, and prefers the fresh read', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-failures-'));
  try {
    const first = readFiles([path.join(FIX, 'session-a.jsonl'), path.join(FIX, 'session-b.jsonl')]);
    const r1 = mergeBackfill(home, first);
    assert.strictEqual(r1.windows.length, 2);
    assert.strictEqual(r1.added, 2);
    const r2 = mergeBackfill(home, first.slice(1)); // session-a's transcript was pruned
    assert.strictEqual(r2.windows.length, 2);
    assert.strictEqual(r2.added, 0);
    assert.ok(r2.windows.some((w) => w.sessionId === 'sess-a'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
