import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { effectiveBlockers, epicHumanOnlyIds, epicSlingIds, openBlockers, slingEpicSummary } from '../../../dispatch/epicSling';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'open', priority: 2, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [], ...over };
}
const blocks = (...ids: string[]) => ids.map((dependsOnId) => ({ dependsOnId, type: 'blocks' }));

suite('openBlockers (bw-fuzw)', () => {
  test('lists the open targets of blocks, conditional-blocks and waits-for deps', () => {
    const all = [bead('bw-x'), bead('bw-y'), bead('bw-z')];
    const a = bead('bw-a', {
      dependencies: [
        { dependsOnId: 'bw-x', type: 'blocks' },
        { dependsOnId: 'bw-y', type: 'conditional-blocks' },
        { dependsOnId: 'bw-z', type: 'waits-for' },
      ],
    });
    assert.deepStrictEqual(openBlockers(a, all), ['bw-x', 'bw-y', 'bw-z']);
  });

  test('parent-child and related deps never block', () => {
    const all = [bead('bw-epic', { issueType: 'epic' }), bead('bw-r')];
    const a = bead('bw-a', { dependencies: [{ dependsOnId: 'bw-epic', type: 'parent-child' }, { dependsOnId: 'bw-r', type: 'related' }] });
    assert.deepStrictEqual(openBlockers(a, all), []);
  });

  test('a closed blocker, or one absent from the list (bd list omits closed beads), does not block', () => {
    const all = [bead('bw-x', { status: 'closed' })];
    assert.deepStrictEqual(openBlockers(bead('bw-a', { dependencies: blocks('bw-x', 'bw-gone') }), all), []);
  });

  test('an in-progress or deferred blocker still blocks', () => {
    const all = [bead('bw-x', { status: 'in_progress' }), bead('bw-y', { status: 'deferred' })];
    assert.deepStrictEqual(openBlockers(bead('bw-a', { dependencies: blocks('bw-x', 'bw-y') }), all), ['bw-x', 'bw-y']);
  });
});

suite('effectiveBlockers (bw-ukrn)', () => {
  test('own-dep-blocked: its own open blockers, as openBlockers', () => {
    const all = [bead('bw-x'), bead('bw-y', { status: 'closed' })];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { dependencies: blocks('bw-x', 'bw-y') }), all), ['bw-x']);
  });

  test('parent-blocked: an open parent\'s open blockers are inherited; the parent itself is not one', () => {
    const all = [bead('bw-x'), bead('bw-epic', { issueType: 'epic', dependencies: blocks('bw-x') })];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { parent: 'bw-epic' }), all), ['bw-x']);
  });

  test('grandparent-blocked: inherited transitively, own first, each id once', () => {
    const all = [
      bead('bw-x'),
      bead('bw-y'),
      bead('bw-top', { issueType: 'epic', dependencies: blocks('bw-x', 'bw-y') }),
      bead('bw-mid', { issueType: 'epic', parent: 'bw-top' }),
    ];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { parent: 'bw-mid', dependencies: blocks('bw-y') }), all), ['bw-y', 'bw-x']);
  });

  test('a parent named only by a parent-child dep counts too', () => {
    const all = [bead('bw-x'), bead('bw-epic', { issueType: 'epic', dependencies: blocks('bw-x') })];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { dependencies: [{ dependsOnId: 'bw-epic', type: 'parent-child' }] }), all), ['bw-x']);
  });

  test('a closed or absent parent passes nothing down, and a parent cycle terminates', () => {
    const closed = [bead('bw-x'), bead('bw-epic', { status: 'closed', dependencies: blocks('bw-x') })];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { parent: 'bw-epic' }), closed), []);
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { parent: 'bw-gone' }), []), []);
    const cycle = [bead('bw-p', { parent: 'bw-q' }), bead('bw-q', { parent: 'bw-p' })];
    assert.deepStrictEqual(effectiveBlockers(bead('bw-a', { parent: 'bw-p' }), cycle), []);
  });
});

suite('epicSlingIds (bw-fuzw)', () => {
  test('every open child of the epic, blockers before the beads they block', () => {
    const all = [
      bead('bw-e', { issueType: 'epic' }),
      bead('bw-e.3', { parent: 'bw-e', dependencies: blocks('bw-e.2') }),
      bead('bw-e.2', { parent: 'bw-e', dependencies: blocks('bw-e.1') }),
      bead('bw-e.1', { parent: 'bw-e' }),
    ];
    assert.deepStrictEqual(epicSlingIds(all, 'bw-e'), ['bw-e.1', 'bw-e.2', 'bw-e.3']);
  });

  test('within a wave, more urgent priority first, then id', () => {
    const all = [bead('bw-e.b', { parent: 'bw-e', priority: 2 }), bead('bw-e.c', { parent: 'bw-e', priority: 1 }), bead('bw-e.a', { parent: 'bw-e', priority: 2 })];
    assert.deepStrictEqual(epicSlingIds(all, 'bw-e'), ['bw-e.c', 'bw-e.a', 'bw-e.b']);
  });

  test('skips other epics\' beads, closed and in-progress children, nested epics and decisions, and already-dispatched children', () => {
    const all = [
      bead('bw-e.1', { parent: 'bw-e' }),
      bead('bw-f.1', { parent: 'bw-f' }),
      bead('bw-e.2', { parent: 'bw-e', status: 'closed' }),
      bead('bw-e.3', { parent: 'bw-e', status: 'in_progress' }),
      bead('bw-e.4', { parent: 'bw-e', issueType: 'epic' }),
      bead('bw-e.5', { parent: 'bw-e', issueType: 'decision' }),
      bead('bw-e.6', { parent: 'bw-e', labels: ['dispatch-queued'] }),
    ];
    assert.deepStrictEqual(epicSlingIds(all, 'bw-e'), ['bw-e.1']);
  });

  test('a blocker outside the slung set does not stop ordering the rest', () => {
    const all = [bead('bw-out'), bead('bw-e.1', { parent: 'bw-e', dependencies: blocks('bw-out') }), bead('bw-e.2', { parent: 'bw-e', dependencies: blocks('bw-e.1') })];
    assert.deepStrictEqual(epicSlingIds(all, 'bw-e'), ['bw-e.1', 'bw-e.2']);
  });

  test('a dependency cycle inside the epic still returns every child once', () => {
    const all = [bead('bw-e.1', { parent: 'bw-e', dependencies: blocks('bw-e.2') }), bead('bw-e.2', { parent: 'bw-e', dependencies: blocks('bw-e.1') })];
    assert.deepStrictEqual([...epicSlingIds(all, 'bw-e')].sort(), ['bw-e.1', 'bw-e.2']);
  });

  test('human-only (bw-jbnb.9): skips human-only children; epicHumanOnlyIds names them, open work children only', () => {
    const all = [
      bead('bw-e.1', { parent: 'bw-e' }),
      bead('bw-e.2', { parent: 'bw-e', labels: ['human-only'] }),
      bead('bw-e.3', { parent: 'bw-e', labels: ['human-only'], dependencies: blocks('bw-e.1') }),
      bead('bw-e.4', { parent: 'bw-e', labels: ['human-only'], status: 'closed' }),
      bead('bw-f.1', { parent: 'bw-f', labels: ['human-only'] }),
    ];
    assert.deepStrictEqual(epicSlingIds(all, 'bw-e'), ['bw-e.1']);
    assert.deepStrictEqual(epicHumanOnlyIds(all, 'bw-e'), ['bw-e.2', 'bw-e.3']);
  });
});

suite('slingEpicSummary (bw-jbnb.9)', () => {
  test('counts started and queued beads', () => {
    assert.strictEqual(
      slingEpicSummary('bw-e', [{ id: 'bw-e.1', launched: true }, { id: 'bw-e.2', launched: true, queued: true }, { id: 'bw-e.3', launched: false }]),
      'bw-e: started 2 of 3 (1 running now, 1 queued behind blockers or the session cap)',
    );
  });

  test('human-only: skipped children are named, and not counted among the slung', () => {
    assert.strictEqual(
      slingEpicSummary('bw-e', [
        { id: 'bw-e.1', launched: true },
        { id: 'bw-e.2', launched: false, reason: 'human-only' },
        { id: 'bw-e.3', launched: false, reason: 'human-only' },
      ]),
      'bw-e: started 1 of 1 (1 running now, 0 queued behind blockers or the session cap); skipped human-only bw-e.2, bw-e.3 (work them with /bead)',
    );
  });

  test('human-only: an epic whose only open children are human-only says so', () => {
    assert.strictEqual(
      slingEpicSummary('bw-e', [{ id: 'bw-e.2', launched: false, reason: 'human-only' }]),
      'bw-e: no child to start; skipped human-only bw-e.2 (work them with /bead)',
    );
  });
});
