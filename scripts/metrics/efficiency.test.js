'use strict';
// Run: node --test scripts/metrics/efficiency.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readFiles } = require('./transcripts.js');
const { bootstrapCI, median, quantile } = require('./failures.js');
const { efficiencyReport, renderEfficiency, loadInterventions, groupOf, isLandedWork, PRIORITY_WEIGHT, HUMAN_VERBS } = require('./efficiency.js');

const FIX = path.join(__dirname, 'fixtures', 'failures');
const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const verify = (at, failed, reason) => ev({ at, kind: 'verify', attempt: 1, passed: failed.length === 0, failed, ...(reason ? { reason } : {}) });
const verb = (at, name) => ev({ at, kind: 'verb', name, prompted: true });
const usage = (cost) => JSON.stringify({ total_cost_usd: cost, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });

// W42 = 2026-10-12..18, W43 = 2026-10-19..25
function store() {
  return {
    beads: [
      // transcripts: session a (ended 09:00, $1.25) failed rerun at 09:10 -> waste; session b ($2.25) landed
      { id: 'bw-aaaa', issue_type: 'task', priority: 1, status: 'closed', closed_at: '2026-10-15T14:00:00Z', close_reason: 'Merged to main in abc by the merge queue.', metadata: { merged_commit: 'abc' } },
      // dispatch_usage only, landed, never failed
      { id: 'bw-bbbb', issue_type: 'bug', priority: 0, status: 'closed', closed_at: '2026-10-16T12:00:00Z', close_reason: 'Merged', metadata: { dispatch_usage: usage(6), handoff_at: '2026-10-16T10:00:00Z', merged_commit: 'b' } },
      // closed without landing: all its spend is waste
      { id: 'bw-cccc', issue_type: 'task', priority: 2, status: 'closed', closed_at: '2026-10-16T13:00:00Z', close_reason: 'Abandoned: premise contradicted', metadata: { dispatch_usage: usage(2), handoff_at: '2026-10-16T11:00:00Z' } },
      // still open, no failure: pending, not waste
      { id: 'bw-dddd', issue_type: 'task', priority: 2, status: 'in_progress', metadata: { dispatch_usage: usage(1), handoff_at: '2026-10-20T11:00:00Z' } },
      // landed, but no spend data at all: a gap in unit cost
      { id: 'bw-eeee', issue_type: 'task', priority: 3, status: 'closed', closed_at: '2026-10-21T12:00:00Z', close_reason: 'Merged', metadata: { priority_at_creation: '1' } },
      // spike and decision: reported apart, never in waste
      { id: 'bw-ffff', issue_type: 'task', labels: ['spike'], priority: 2, status: 'closed', closed_at: '2026-10-15T12:00:00Z', close_reason: 'Findings recorded', metadata: { dispatch_usage: usage(10), handoff_at: '2026-10-15T11:00:00Z' } },
      { id: 'bw-gggg', issue_type: 'decision', priority: 2, status: 'closed', closed_at: '2026-10-15T12:00:00Z', close_reason: 'Decided', metadata: { dispatch_usage: usage(3), handoff_at: '2026-10-15T11:00:00Z' } },
    ],
    comments: {
      'bw-aaaa': [verify('2026-10-15T09:10:00Z', ['rerun'], 'rerun: exit 1'), verb('2026-10-15T13:00:00Z', 'merge'), verb('2026-10-15T12:00:00Z', 'answer'), verb('2026-10-15T12:30:00Z', 'verify-now')],
      'bw-bbbb': [verb('2026-10-16T11:00:00Z', 'take-over'), verb('2026-10-16T11:30:00Z', 'merge')],
    },
    windows: readFiles([path.join(FIX, 'session-a.jsonl'), path.join(FIX, 'session-b.jsonl')]),
  };
}

const week = (r, w) => r.weeks.find((x) => x.week === w);
const round = (n) => Math.round(n * 100) / 100;

test('groups: spike, decision and epic beads are apart; landed means closed and not abandoned', () => {
  const b = store().beads;
  assert.deepStrictEqual(b.map(groupOf), ['work', 'work', 'work', 'work', 'work', 'spike', 'decision']);
  assert.strictEqual(groupOf({ id: 'bw-e', issue_type: 'epic' }), 'epic');
  assert.deepStrictEqual(b.map(isLandedWork), [true, true, false, false, true, true, true]);
});

// --- AC2: waste share per ISO week -------------------------------------------------------------

test('waste share = spend on sessions whose work never landed / total spend, per ISO week', () => {
  const r = efficiencyReport(store());
  const w42 = week(r, '2026-W42');
  // work spend in W42: a 1.25 (waste) + b 2.25 (landed) + bbbb 6 (landed) + cccc 2 (waste) = 11.5
  assert.strictEqual(round(w42.spend), 11.5);
  assert.strictEqual(round(w42.wasted), 3.25);
  assert.strictEqual(round(w42.wasteShare), round((100 * 3.25) / 11.5));
  const w43 = week(r, '2026-W43');
  assert.strictEqual(round(w43.pending), 1); // bw-dddd, open: not waste, in the total
  assert.strictEqual(w43.wasted, 0);
});

test('spikes and decisions are reported apart from waste', () => {
  const r = efficiencyReport(store());
  assert.deepStrictEqual(
    r.apart.map((a) => [a.group, a.beads, round(a.spend)]),
    [['spike', 1, 10], ['decision', 1, 3]],
  );
  assert.ok(week(r, '2026-W42').spend < 13); // their $13 is not in the week's work spend
});

// --- AC2: unit cost with bootstrap intervals; value; human attention -----------------------------

test('unit cost per landed bead is a median and p90 with 1000-sample bootstrap 95% intervals; a bead with no spend is a gap', () => {
  const r = efficiencyReport(store());
  const w42 = week(r, '2026-W42');
  assert.strictEqual(w42.landed, 2);
  assert.deepStrictEqual(w42.unitCosts.map(round).sort(), [3.5, 6]);
  assert.strictEqual(round(w42.unitMedian), 4.75);
  assert.strictEqual(round(w42.unitP90), 6);
  assert.ok(w42.unitMedianCI[0] >= 3.5 && w42.unitMedianCI[1] <= 6);
  const w43 = week(r, '2026-W43');
  assert.strictEqual(w43.landed, 1);
  assert.strictEqual(w43.unitGaps, 1);
  assert.strictEqual(w43.unitMedian, null);
});

test('bootstrapCI is reproducible, brackets the estimate, and uses 1000 samples by default', () => {
  const xs = [1, 2, 3, 4, 50, 6, 7, 8, 9, 200];
  const a = bootstrapCI(xs, median);
  assert.deepStrictEqual(a, bootstrapCI(xs, median));
  assert.ok(a[0] <= median(xs) && median(xs) <= a[1]);
  assert.deepStrictEqual(bootstrapCI([5, 5, 5], median), [5, 5]);
  let calls = 0;
  bootstrapCI(xs, (s) => (calls++, median(s)));
  assert.strictEqual(calls, 1000);
  assert.strictEqual(quantile(xs, 0.9), 50);
});

test('value-weighted output weighs landed beads by priority at creation (metadata), else current priority', () => {
  const r = efficiencyReport(store());
  assert.strictEqual(week(r, '2026-W42').value, PRIORITY_WEIGHT[1] + PRIORITY_WEIGHT[0]);
  assert.strictEqual(week(r, '2026-W43').value, PRIORITY_WEIGHT[1]); // bw-eeee: created P1, now P3
  assert.strictEqual(week(r, '2026-W42').valueFromCurrent, 2);
  assert.strictEqual(week(r, '2026-W43').valueFromCurrent, 0);
});

test('human attention per landed bead counts take-over, answer, merge and set-aside verbs only', () => {
  assert.deepStrictEqual(HUMAN_VERBS, ['take-over', 'answer', 'merge', 'set-aside']);
  const r = efficiencyReport(store());
  assert.strictEqual(week(r, '2026-W42').attention, 4); // aaaa: merge, answer; bbbb: take-over, merge (verify-now is not one)
  assert.strictEqual(week(r, '2026-W42').attentionPerLanded, 2);
});

test('per bead type: the same measures, grouped by issue_type', () => {
  const r = efficiencyReport(store());
  const task = r.types.find((t) => t.type === 'task');
  const bug = r.types.find((t) => t.type === 'bug');
  assert.strictEqual(round(task.wasted), 3.25);
  assert.strictEqual(task.landed, 2);
  assert.strictEqual(bug.landed, 1);
  assert.strictEqual(round(bug.unitMedian), 6);
});

// --- AC3: each row says which spend source it used --------------------------------------------

test('each weekly and type row counts its beads by spend source', () => {
  const r = efficiencyReport(store());
  assert.deepStrictEqual(week(r, '2026-W42').sources, { transcripts: 1, dispatch_usage: 2, none: 0 });
  assert.deepStrictEqual(week(r, '2026-W43').sources, { transcripts: 0, dispatch_usage: 1, none: 1 });
  const text = renderEfficiency(r);
  assert.match(text, /2026-W42 .*t1 u2 -0/);
});

// --- AC4: intervention dates marked on the weekly output -------------------------------------

test('interventions.json is checked in and seeded with this epic\'s landed children', () => {
  const list = loadInterventions();
  assert.ok(Array.isArray(list) && list.length >= 2);
  for (const i of list) assert.match(i.date, /^\d{4}-\d{2}-\d{2}$/), assert.match(i.bead, /^bw-/);
  assert.ok(list.some((i) => i.bead === 'bw-jbnb.1'));
});

test('an intervention is marked on the week it falls in', () => {
  const r = efficiencyReport(store(), { interventions: [{ date: '2026-10-20', bead: 'bw-jbnb.1', what: 'needs-input with decision' }] });
  assert.deepStrictEqual(week(r, '2026-W43').marks, ['bw-jbnb.1']);
  assert.deepStrictEqual(week(r, '2026-W42').marks, []);
  const text = renderEfficiency(r);
  assert.match(text, /2026-W43 .*<- bw-jbnb\.1/);
  // a week with an intervention but no spend still shows, so the mark is never lost
  const r2 = efficiencyReport(store(), { interventions: [{ date: '2026-11-03', bead: 'bw-zzzz', what: 'x' }] });
  assert.match(renderEfficiency(r2), /2026-W45 .*<- bw-zzzz/);
});

// --- AC5: default output is 40 lines or fewer ----------------------------------------------------

test('default output is 40 lines or fewer, however many weeks and types', () => {
  const big = { beads: [], comments: {}, windows: [] };
  for (let i = 0; i < 400; i++) {
    const d = new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString();
    big.beads.push({ id: `bw-x${i}`, issue_type: ['task', 'bug', 'feature', 'chore', 'epic', 'docs', 'test', 'refactor', 'perf', 'ux'][i % 10], priority: i % 5, status: 'closed', closed_at: d, close_reason: 'Merged', metadata: { dispatch_usage: usage(i % 17), handoff_at: d } });
  }
  const interventions = [{ date: '2026-03-01', bead: 'bw-a', what: 'x' }, { date: '2026-12-01', bead: 'bw-b', what: 'y' }];
  const text = renderEfficiency(efficiencyReport(big, { interventions }));
  assert.ok(text.trimEnd().split('\n').length <= 40, `${text.split('\n').length} lines`);
  assert.match(text, /earlier weeks/);
  const all = renderEfficiency(efficiencyReport(big, { interventions }), { all: true });
  assert.ok(all.split('\n').length > 40);
});

test('the checked-in interventions.json parses as JSON', () => {
  JSON.parse(fs.readFileSync(path.join(__dirname, 'interventions.json'), 'utf8'));
});
