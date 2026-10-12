import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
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

  test('draft label: ineligible, reason names the label', () => {
    const result = checkEligibility([bead('a', { labels: ['draft'] })]);
    assert.deepStrictEqual(result.eligible, []);
    assert.strictEqual(result.ineligible.length, 1);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled']);
    assert.match(result.ineligible[0].reasons[0].message, /draft/);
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
    const result = checkEligibility([bead('a', { labels: ['draft'] })]);
    assert.strictEqual(result.ineligible[0].flagged, false);
  });

  test('a bead failing several rules gets every reason; input order is kept in both lists', () => {
    const bad = bead('b', { labels: ['draft'], acceptanceCriteria: undefined });
    const ok1 = bead('c');
    const ok2 = bead('a');
    const result = checkEligibility([ok1, bad, ok2]);
    assert.deepStrictEqual(result.eligible.map((i) => i.id), ['c', 'a']);
    assert.deepStrictEqual(result.ineligible[0].reasons.map((r) => r.rule), ['labelled', 'acceptance']);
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
