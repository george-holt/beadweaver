import * as assert from 'assert';
import { checkEligibility } from '../../../dispatch/eligibility';
import { Issue } from '../../../backend/types';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'open',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    metadata: { footprint: JSON.stringify([`src/${id}/**`]) },
    dependencies: [],
    ...over,
  };
}

function held(id: string, footprint: string[], label = 'dispatch-running'): Issue {
  return bead(id, { status: 'in_progress', labels: [label], metadata: { footprint: JSON.stringify(footprint) } });
}

suite('checkEligibility', () => {
  test('a ready bead with footprint and acceptance criteria and no conflicts is eligible', () => {
    const a = bead('a');
    const result = checkEligibility([a], []);
    assert.deepStrictEqual(result.eligible, [a]);
    assert.deepStrictEqual(result.ineligible, []);
  });

  test('draft label: ineligible, reason names the label', () => {
    const result = checkEligibility([bead('a', { labels: ['draft'] })], []);
    assert.deepStrictEqual(result.eligible, []);
    assert.strictEqual(result.ineligible.length, 1);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled']);
    assert.match(result.ineligible[0].reasons[0].message, /draft/);
  });

  test('any dispatch-* label, known or not: ineligible, reason names the label', () => {
    for (const label of ['dispatch-failed', 'dispatch-from-the-future']) {
      const result = checkEligibility([bead('a', { labels: ['area:x', label] })], []);
      assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled']);
      assert.ok(result.ineligible[0].reasons[0].message.includes(label));
    }
  });

  test('no footprint: ineligible, reason carries the parse failure', () => {
    for (const metadata of [undefined, {}, { footprint: '[]' }, { footprint: 'not json' }, { footprint: '["/abs"]' }]) {
      const result = checkEligibility([bead('a', { metadata })], []);
      assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['footprint']);
      assert.ok(result.ineligible[0].reasons[0].message.length > 0);
    }
  });

  test('footprint overlapping a held bead: ineligible, reason names the held bead and the globs', () => {
    const result = checkEligibility(
      [bead('a', { metadata: { footprint: '["src/dispatch/eligibility.ts"]' } })],
      [held('bw-held', ['src/dispatch/**'])],
    );
    assert.deepStrictEqual(result.eligible, []);
    const reason = result.ineligible[0].reasons[0];
    assert.strictEqual(reason.rule, 'overlap');
    assert.strictEqual(reason.heldBead, 'bw-held');
    assert.ok(reason.message.includes('bw-held'));
    assert.ok(reason.message.includes('src/dispatch/**'));
  });

  test('every held bead whose footprint overlaps is named, a disjoint held bead is not', () => {
    const result = checkEligibility(
      [bead('a', { metadata: { footprint: '["src/dispatch/**"]' } })],
      [held('h1', ['src/dispatch/x.ts']), held('h2', ['docs/**']), held('h3', ['src/**'], 'dispatch-needs-merge')],
    );
    const overlaps = result.ineligible[0].reasons.filter((r) => r.rule === 'overlap').map((r) => r.heldBead);
    assert.deepStrictEqual(overlaps, ['h1', 'h3']);
  });

  test('a held bead with no usable footprint blocks nothing it can be compared against', () => {
    const noFootprint = bead('h', { status: 'in_progress', labels: ['dispatch-human'], metadata: {} });
    const result = checkEligibility([bead('a')], [noFootprint]);
    assert.strictEqual(result.eligible.length, 1);
  });

  test('missing acceptance criteria: ineligible and flagged for the human, not dropped', () => {
    for (const acceptanceCriteria of [undefined, '', '  \n ']) {
      const a = bead('a', { acceptanceCriteria });
      const result = checkEligibility([a], []);
      assert.deepStrictEqual(result.eligible, []);
      assert.strictEqual(result.ineligible.length, 1);
      assert.strictEqual(result.ineligible[0].issue, a);
      assert.strictEqual(result.ineligible[0].flagged, true);
      assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['acceptance']);
    }
  });

  test('only the missing-acceptance rule flags; other ineligible beads are not flagged', () => {
    const result = checkEligibility([bead('a', { labels: ['draft'] })], []);
    assert.strictEqual(result.ineligible[0].flagged, false);
  });

  test('a bead failing several rules gets every reason; input order is kept in both lists', () => {
    const bad = bead('b', { labels: ['draft'], acceptanceCriteria: undefined, metadata: {} });
    const ok1 = bead('c');
    const ok2 = bead('a');
    const result = checkEligibility([ok1, bad, ok2], []);
    assert.deepStrictEqual(result.eligible.map((i) => i.id), ['c', 'a']);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled', 'footprint', 'acceptance']);
  });
});
