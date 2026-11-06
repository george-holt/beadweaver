import * as assert from 'assert';
import { META_STACK_RANK } from '../../../../dispatch/conventions';
import { deriveDispatch, DispatchPrefs } from '../../../../dispatch/model/dispatch';
import { compareStackRank, isStackRank, rankBetween, stackRankOf } from '../../../../dispatch/model/stackRank';
import { bead, NOW } from './fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const rank = (r: string) => ({ [META_STACK_RANK]: r });
const derive = (issues: ReturnType<typeof bead>[]) => deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);

suite('stack rank: the rank helper (bw-aggm)', () => {
  test('stack rank: a first rank exists, and one goes above and below any rank', () => {
    const first = rankBetween();
    assert.ok(isStackRank(first));
    const above = rankBetween(undefined, first);
    const below = rankBetween(first, undefined);
    assert.ok(above < first && first < below);
  });

  test('stack rank: a move between two neighbours yields a rank strictly between them and leaves both untouched', () => {
    const cases: Array<[string, string]> = [['b', 'c'], ['n', 'o'], ['b', 'bb'], ['y', 'z'], ['m', 'mb'], ['az', 'b']];
    for (const [lo, hi] of cases) {
      const mid = rankBetween(lo, hi);
      assert.ok(isStackRank(mid), `${lo}/${hi} -> ${mid}`);
      assert.ok(lo < mid && mid < hi, `${lo} < ${mid} < ${hi}`);
    }
  });

  test('stack rank: repeated insertion at the same spot never needs to rewrite a neighbour', () => {
    let lo = 'n';
    const hi = 'o';
    for (let n = 0; n < 40; n++) {
      const mid = rankBetween(lo, hi);
      assert.ok(lo < mid && mid < hi);
      lo = mid;
    }
  });

  test('stack rank: out-of-order or malformed neighbours are refused', () => {
    assert.throws(() => rankBetween('c', 'b'));
    assert.throws(() => rankBetween('b', 'b'));
    assert.throws(() => rankBetween('ba'));
    assert.strictEqual(stackRankOf('ba'), undefined);
    assert.strictEqual(stackRankOf(3), undefined);
    assert.strictEqual(stackRankOf('mm'), 'mm');
  });

  test('stack rank: ranked sorts before unranked, unranked tie', () => {
    assert.ok(compareStackRank('b', 'c') < 0);
    assert.ok(compareStackRank('b', undefined) < 0);
    assert.ok(compareStackRank(undefined, 'b') > 0);
    assert.strictEqual(compareStackRank(undefined, undefined), 0);
  });
});

suite('stack rank: deriveDispatch order (bw-aggm)', () => {
  const epics = (e1: object, e2: object) => [
    bead('bw-e1', { issueType: 'epic', priority: 0, createdAt: '2026-10-01T00:00:00Z', ...e1 }),
    bead('bw-e2', { issueType: 'epic', priority: 3, createdAt: '2026-10-02T00:00:00Z', ...e2 }),
  ];

  test('stack rank: epics are ordered by rank, overriding priority', () => {
    const m = derive(epics({ metadata: rank('n') }, { metadata: rank('d') }));
    assert.deepStrictEqual(m.epics.map((e) => e.id), ['bw-e2', 'bw-e1']);
    assert.deepStrictEqual(m.epics.map((e) => e.order), [1, 2]);
  });

  test('stack rank: unranked epics follow ranked ones in today\'s order (priority, created, id)', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic', priority: 0, createdAt: '2026-10-01T00:00:00Z' }),
      bead('bw-e2', { issueType: 'epic', priority: 3, createdAt: '2026-10-02T00:00:00Z', metadata: rank('n') }),
      bead('bw-e3', { issueType: 'epic', priority: 1, createdAt: '2026-10-03T00:00:00Z' }),
    ];
    assert.deepStrictEqual(derive(issues).epics.map((e) => e.id), ['bw-e1', 'bw-e3', 'bw-e2']);
  });

  test('stack rank: with no ranks anywhere the order is today\'s', () => {
    assert.deepStrictEqual(derive(epics({}, {})).epics.map((e) => e.id), ['bw-e1', 'bw-e2']);
  });

  test('stack rank: ready beads queue by epic rank, then child rank, overriding priority, except an unranked bead at its priority place', () => {
    const issues = [
      ...epics({ metadata: rank('n') }, { metadata: rank('d') }),
      bead('bw-a1', { parent: 'bw-e1', priority: 0 }),
      bead('bw-a2', { parent: 'bw-e1', priority: 4, metadata: rank('b') }),
      bead('bw-b1', { parent: 'bw-e2', priority: 4, metadata: rank('x') }),
      bead('bw-b2', { parent: 'bw-e2', priority: 4, metadata: rank('c') }),
    ];
    const m = derive(issues);
    assert.deepStrictEqual(m.queue, ['bw-b2', 'bw-b1', 'bw-a1', 'bw-a2']);
  });

  test('stack rank: within an epic, unranked beads sit at their priority-then-score place among ranked ones (bw-kkqa.2)', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-u1', { parent: 'bw-e1', priority: 0 }),
      bead('bw-u2', { parent: 'bw-e1', priority: 1 }),
      bead('bw-r1', { parent: 'bw-e1', priority: 4, metadata: rank('m') }),
    ];
    assert.deepStrictEqual(derive(issues).queue, ['bw-u1', 'bw-u2', 'bw-r1']);
  });

  test('stack rank: a malformed rank counts as unranked', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-x', { parent: 'bw-e1', priority: 4, metadata: rank('aa') }),
      bead('bw-y', { parent: 'bw-e1', priority: 0 }),
    ];
    assert.deepStrictEqual(derive(issues).queue, ['bw-y', 'bw-x']);
  });
});
