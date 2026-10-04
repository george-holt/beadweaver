import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildQueue } from '../../../views/queueModel';

const NOW = Date.parse('2026-10-10T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `T ${id}`,
    status: 'open',
    priority: 2,
    issueType: 'task',
    acceptanceCriteria: 'does the thing',
    metadata: { footprint: '["src/' + id + '/**"]' },
    createdAt: '2026-10-09T00:00:00Z',
    dependencies: [],
    ...over,
  };
}

const blocks = (...ids: string[]) => ids.map((dependsOnId) => ({ dependsOnId, type: 'blocks' }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

suite('buildQueue', () => {
  test('lower priority number ranks first', () => {
    const all = [bead('bw-a', { priority: 2 }), bead('bw-b', { priority: 0 }), bead('bw-c', { priority: 1 })];
    assert.deepStrictEqual(ids(buildQueue(all, all, NOW).eligible), ['bw-b', 'bw-c', 'bw-a']);
  });

  test('effective priority: a bead blocking a more urgent bead inherits its priority, transitively', () => {
    const a = bead('bw-a', { priority: 3 });
    const b = bead('bw-b', { priority: 3, dependencies: blocks('bw-a') });
    const c = bead('bw-c', { priority: 0, dependencies: blocks('bw-b') });
    const d = bead('bw-d', { priority: 1 });
    const all = [a, b, c, d];
    const q = buildQueue([a, d], all, NOW).eligible;
    assert.deepStrictEqual(ids(q), ['bw-a', 'bw-d']);
    assert.strictEqual(q[0].effectivePriority, 0);
    assert.strictEqual(q[0].priority, 3);
    assert.strictEqual(q[0].priorityFrom, 'bw-c');
    assert.strictEqual(q[1].priorityFrom, undefined);
  });

  test('within an effective priority, more transitively waiting beads ranks first', () => {
    const a = bead('bw-a');
    const b = bead('bw-b');
    const w1 = bead('bw-w1', { dependencies: blocks('bw-b') });
    const w2 = bead('bw-w2', { dependencies: blocks('bw-w1') });
    const q = buildQueue([a, b], [a, b, w1, w2], NOW).eligible;
    assert.deepStrictEqual(ids(q), ['bw-b', 'bw-a']);
    assert.strictEqual(q[0].unblocks, 2);
    assert.strictEqual(q[1].unblocks, 0);
  });

  test('closed waiters and non-blocks dependencies are not counted', () => {
    const a = bead('bw-a');
    const closed = bead('bw-x', { status: 'closed', priority: 0, dependencies: blocks('bw-a') });
    const child = bead('bw-y', { priority: 0, dependencies: [{ dependsOnId: 'bw-a', type: 'parent-child' }] });
    const q = buildQueue([a], [a, closed, child], NOW).eligible;
    assert.strictEqual(q[0].unblocks, 0);
    assert.strictEqual(q[0].effectivePriority, 2);
  });

  test('a dependency cycle does not loop', () => {
    const a = bead('bw-a', { dependencies: blocks('bw-b') });
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const q = buildQueue([a], [a, b], NOW).eligible;
    assert.deepStrictEqual(ids(q), ['bw-a']);
  });

  test('within priority and unblocks, older beads rank first; id breaks a full tie', () => {
    const young = bead('bw-a', { createdAt: '2026-10-09T00:00:00Z' });
    const old = bead('bw-b', { createdAt: '2026-10-01T00:00:00Z' });
    const twinX = bead('bw-d', { createdAt: '2026-10-09T00:00:00Z' });
    const all = [twinX, young, old];
    assert.deepStrictEqual(ids(buildQueue(all, all, NOW).eligible), ['bw-b', 'bw-a', 'bw-d']);
  });

  test('age in whole days from createdAt; a missing createdAt ranks last and has no age', () => {
    const a = bead('bw-a', { createdAt: new Date(NOW - 5 * DAY - 1000).toISOString() });
    const b = bead('bw-b', { createdAt: undefined });
    const q = buildQueue([b, a], [a, b], NOW).eligible;
    assert.deepStrictEqual(ids(q), ['bw-a', 'bw-b']);
    assert.strictEqual(q[0].ageDays, 5);
    assert.strictEqual(q[1].ageDays, undefined);
  });

  test('why-this-bead names the priority source, the unblock count and the age', () => {
    const a = bead('bw-a', { priority: 3, createdAt: new Date(NOW - 5 * DAY).toISOString() });
    const w = bead('bw-w', { priority: 0, dependencies: blocks('bw-a') });
    const [e] = buildQueue([a], [a, w], NOW).eligible;
    assert.ok(e.why.includes('P0 via bw-w'), e.why);
    assert.ok(e.why.includes('unblocks 1'), e.why);
    assert.ok(e.why.includes('5 days old'), e.why);
  });

  test('ineligible beads are listed with every reason, after the eligible ones, in rank order', () => {
    const ok = bead('bw-ok', { priority: 4 });
    const drafty = bead('bw-d', { priority: 0, labels: ['draft'] });
    const noFp = bead('bw-n', { priority: 1, metadata: {}, acceptanceCriteria: '' });
    const q = buildQueue([drafty, noFp, ok], [drafty, noFp, ok], NOW);
    assert.deepStrictEqual(ids(q.eligible), ['bw-ok']);
    assert.deepStrictEqual(ids(q.ineligible), ['bw-d', 'bw-n']);
    assert.ok(q.ineligible[0].reasons.some((r) => r.includes('draft')));
    assert.strictEqual(q.ineligible[1].reasons.length, 2);
    assert.strictEqual(q.ineligible[1].flagged, true);
    assert.strictEqual(q.ineligible[0].flagged, false);
  });

  test('footprint overlap with a held bead (a dispatch-* label, not closed) makes a ready bead ineligible', () => {
    const held = bead('bw-h', { status: 'in_progress', labels: ['dispatch-running'], metadata: { footprint: '["src/x/**"]' } });
    const r = bead('bw-r', { metadata: { footprint: '["src/x/a.ts"]' } });
    const q = buildQueue([r], [held, r], NOW);
    assert.deepStrictEqual(ids(q.ineligible), ['bw-r']);
    assert.ok(q.ineligible[0].reasons[0].includes('bw-h'));
  });

  test('nothing ready: both lists empty', () => {
    const q = buildQueue([], [], NOW);
    assert.deepStrictEqual([q.eligible, q.ineligible], [[], []]);
  });
});
