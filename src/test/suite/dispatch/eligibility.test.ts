import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { checkEligibility, fullPool, poolOccupancy, poolUsage } from '../../../dispatch/eligibility';
import { Issue } from '../../../backend/types';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'open',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    dependencies: [],
    ...over,
  };
}

suite('checkEligibility', () => {
  test('a ready bead with acceptance criteria and no metadata.footprint is eligible', () => {
    const a = bead('a');
    const result = checkEligibility([a]);
    assert.deepStrictEqual(result.eligible, [a]);
    assert.deepStrictEqual(result.ineligible, []);
  });

  // bw-qktp: the draft state is gone, but a bead an existing store still labels draft must not become eligible silently.
  test('a leftover draft label (retired hold): ineligible, reason names the label', () => {
    const result = checkEligibility([bead('a', { labels: ['draft'] })]);
    assert.deepStrictEqual(result.eligible, []);
    assert.strictEqual(result.ineligible.length, 1);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled']);
    assert.match(result.ineligible[0].reasons[0].message, /draft/);
  });

  test('human-only label (bw-jbnb.9): ineligible, reason is "human-only: work it with /bead"', () => {
    const result = checkEligibility([bead('a', { labels: ['human-only'] })]);
    assert.deepStrictEqual(result.eligible, []);
    assert.deepStrictEqual(result.ineligible[0].reasons, [{ rule: 'labelled', message: 'human-only: work it with /bead' }]);
    assert.strictEqual(result.ineligible[0].flagged, false);
  });

  // bw-hfze.10: bd's own `blocked` status is a decision the user owes; openStateOf and Sling both ignored it.
  test('bd status blocked (bw-hfze.10): ineligible, reason says a decision is needed', () => {
    const result = checkEligibility([bead('a', { status: 'blocked' })]);
    assert.deepStrictEqual(result.eligible, []);
    assert.deepStrictEqual(result.ineligible[0].reasons, [{ rule: 'status', message: 'Decision needed: bd status is blocked' }]);
    assert.strictEqual(result.ineligible[0].flagged, false);
  });

  test('any dispatch-* label, known or not: ineligible, reason names the label', () => {
    for (const label of ['dispatch-failed', 'dispatch-from-the-future']) {
      const result = checkEligibility([bead('a', { labels: ['area:x', label] })]);
      assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled']);
      assert.ok(result.ineligible[0].reasons[0].message.includes(label));
    }
  });

  test('missing acceptance criteria: ineligible and flagged for the human, not dropped', () => {
    for (const acceptanceCriteria of [undefined, '', '  \n ']) {
      const a = bead('a', { acceptanceCriteria });
      const result = checkEligibility([a]);
      assert.deepStrictEqual(result.eligible, []);
      assert.strictEqual(result.ineligible.length, 1);
      assert.strictEqual(result.ineligible[0].issue, a);
      assert.strictEqual(result.ineligible[0].flagged, true);
      assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['acceptance']);
    }
  });

  test('only the missing-acceptance rule flags; other ineligible beads are not flagged', () => {
    const result = checkEligibility([bead('a', { labels: ['human-only'] })]);
    assert.strictEqual(result.ineligible[0].flagged, false);
  });

  test('a bead failing several rules gets every reason; input order is kept in both lists', () => {
    const bad = bead('b', { labels: ['human-only'], acceptanceCriteria: undefined });
    const ok1 = bead('c');
    const ok2 = bead('a');
    const result = checkEligibility([ok1, bad, ok2]);
    assert.deepStrictEqual(result.eligible.map((i) => i.id), ['c', 'a']);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled', 'acceptance']);
  });
});

suite('checkEligibility: resource pools (rule 4, bw-hjrn.4)', () => {
  test('with no pools argument, a pool:<name> label is ignored (v0 behaviour unchanged)', () => {
    const a = bead('a', { labels: ['pool:gpu'] });
    assert.deepStrictEqual(checkEligibility([a]).eligible, [a]);
  });

  test('a full pool: ineligible, reason names the pool, rule is "pool"', () => {
    const a = bead('a', { labels: ['pool:gpu'] });
    const result = checkEligibility([a], { sizes: { gpu: 1 }, used: { gpu: 1 } });
    assert.deepStrictEqual(result.eligible, []);
    assert.strictEqual(result.ineligible.length, 1);
    assert.strictEqual(result.ineligible[0].flagged, false);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['pool']);
    assert.strictEqual(result.ineligible[0].reasons[0].pool, 'gpu');
    assert.match(result.ineligible[0].reasons[0].message, /gpu/);
  });

  test('a pool with room: eligible', () => {
    const a = bead('a', { labels: ['pool:gpu'] });
    const result = checkEligibility([a], { sizes: { gpu: 2 }, used: { gpu: 1 } });
    assert.deepStrictEqual(result.eligible, [a]);
  });

  test('a pool:<name> label naming an undeclared pool is unconstrained (not in beadweaver.pools)', () => {
    const a = bead('a', { labels: ['pool:undeclared'] });
    const result = checkEligibility([a], { sizes: { gpu: 1 }, used: { gpu: 1 } });
    assert.deepStrictEqual(result.eligible, [a]);
  });

  test('a bead needing two pools, only one full: still ineligible, naming only the full one', () => {
    const a = bead('a', { labels: ['pool:gpu', 'pool:cpu'] });
    const result = checkEligibility([a], { sizes: { gpu: 1, cpu: 4 }, used: { gpu: 1, cpu: 1 } });
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.pool), ['gpu']);
  });

  test('fullPool: the pure building block checkEligibility uses', () => {
    assert.strictEqual(fullPool(['pool:gpu'], { sizes: { gpu: 1 }, used: { gpu: 1 } })?.pool, 'gpu');
    assert.strictEqual(fullPool(['pool:gpu'], { sizes: { gpu: 2 }, used: { gpu: 1 } }), undefined);
    assert.strictEqual(fullPool(['draft'], { sizes: { gpu: 0 }, used: {} }), undefined);
  });

  test('poolOccupancy: a plan pool slot is held until the bead is merged or closed; other pools count only running/retrying (bw-sstr.2)', () => {
    const held = [
      bead('a', { status: 'in_progress', labels: ['pool:plan-x-1', 'pool:gpu', 'dispatch-needs-merge'] }),
      bead('b', { status: 'in_progress', labels: ['pool:plan-x-1', 'dispatch-queued'] }),
      bead('c', { status: 'in_progress', labels: ['pool:gpu', 'dispatch-retrying'] }),
      bead('d', { status: 'in_progress', labels: ['pool:plan-x-1', 'dispatch-cleanup-pending'] }),
      bead('e', { status: 'closed', labels: ['pool:plan-x-1', 'dispatch-failed'] }),
    ];
    const occ = poolOccupancy(held);
    assert.deepStrictEqual(occ.used, { 'plan-x-1': 1, gpu: 1 });
    assert.deepStrictEqual(occ.holders, { 'plan-x-1': [{ id: 'a', state: 'needs-merge' }] });
    const full = fullPool(['pool:plan-x-1'], { sizes: { 'plan-x-1': 1 }, ...occ });
    assert.strictEqual(full?.message, 'pool "plan-x-1" has no free unit (1/1 in use; held by a (needs-merge))');
    assert.deepStrictEqual(full?.holder, { id: 'a', state: 'needs-merge' });
  });

  test('poolUsage: counts active beads per pool:<name> label', () => {
    const active = [bead('x', { labels: ['pool:gpu'] }), bead('y', { labels: ['pool:gpu', 'pool:cpu'] }), bead('z', { labels: ['draft'] })];
    assert.deepStrictEqual(poolUsage(active), { gpu: 2, cpu: 1 });
  });
});

suite('footprints are shelved (bw-mafk): nothing re-imports footprint.ts', () => {
  const SRC = path.resolve(__dirname, '..', '..', '..', '..', 'src', 'dispatch');

  test('eligibility.ts, launcher.ts and conventions.ts import nothing from footprint.ts', () => {
    for (const name of ['eligibility.ts', 'launcher.ts', 'conventions.ts']) {
      const text = fs.readFileSync(path.join(SRC, name), 'utf8');
      assert.ok(!/from\s+['"]\.\/footprint['"]/.test(text), `${name} imports from footprint.ts`);
    }
  });
});
