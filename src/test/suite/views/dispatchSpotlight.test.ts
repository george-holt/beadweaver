import * as assert from 'assert';
import { bandLit, edgeLit, isActive, laneLit, lit, shownGroup, togglePin } from '../../../views/dispatchSpotlight';

suite('dispatchSpotlight: the rev-4 spotlight predicate (bw-vczt.6)', () => {
  test('no spotlight lights everything and is not active', () => {
    assert.strictEqual(isActive({}), false);
    assert.strictEqual(lit({}, { laneId: 'e1', group: 'ready' }), true);
    assert.strictEqual(laneLit({}, 'e1'), true);
    assert.strictEqual(bandLit({}, 'e1'), true);
  });

  test('a state spotlight lights only that group, in every lane', () => {
    const sp = { group: 'you' } as const;
    assert.strictEqual(isActive(sp), true);
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'you' }), true);
    assert.strictEqual(lit(sp, { laneId: 'e2', group: 'you' }), true);
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'ready' }), false);
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'done' }), false, 'a done card is no state group');
    assert.strictEqual(laneLit(sp, 'e1'), true, 'a state spotlight dims cards, not lanes');
  });

  test('an epic spotlight lights only that epic: its cards and its lane', () => {
    const sp = { epic: 'e1' };
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'blocked' }), true);
    assert.strictEqual(lit(sp, { laneId: 'e2', group: 'blocked' }), false);
    assert.strictEqual(laneLit(sp, 'e1'), true);
    assert.strictEqual(laneLit(sp, 'e2'), false);
  });

  test('epic AND state combine', () => {
    const sp = { epic: 'e1', group: 'ready' } as const;
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'ready' }), true);
    assert.strictEqual(lit(sp, { laneId: 'e1', group: 'you' }), false);
    assert.strictEqual(lit(sp, { laneId: 'e2', group: 'ready' }), false);
  });

  test('the Needs planning band dims unless the state is plan or empty and the epic matches', () => {
    assert.strictEqual(bandLit({ group: 'plan' }, 'e1'), true);
    assert.strictEqual(bandLit({ group: 'ready' }, 'e1'), false);
    assert.strictEqual(bandLit({ epic: 'e1' }, 'e1'), true);
    assert.strictEqual(bandLit({ epic: 'e1' }, 'e2'), false);
    assert.strictEqual(bandLit({ epic: 'e1', group: 'plan' }, 'e2'), false);
    assert.strictEqual(bandLit({ epic: 'e1', group: 'plan' }, 'e1'), true);
  });

  test('an edge is lit only when both ends are lit', () => {
    const sp = { group: 'ready' } as const;
    const a = { laneId: 'e1', group: 'ready' } as const;
    const b = { laneId: 'e1', group: 'blocked' } as const;
    assert.strictEqual(edgeLit(sp, a, a), true);
    assert.strictEqual(edgeLit(sp, a, b), false);
    assert.strictEqual(edgeLit(sp, b, a), false);
    assert.strictEqual(edgeLit({}, a, b), true);
  });

  test('hover previews a state and overrides the pinned one while it lasts', () => {
    assert.strictEqual(shownGroup('you', undefined), 'you');
    assert.strictEqual(shownGroup('you', 'ready'), 'ready');
    assert.strictEqual(shownGroup(undefined, 'ready'), 'ready');
    assert.strictEqual(shownGroup(undefined, undefined), undefined);
  });

  test('clicking a chip pins its group; clicking it again unpins; another chip replaces it', () => {
    assert.strictEqual(togglePin(undefined, 'you'), 'you');
    assert.strictEqual(togglePin('you', 'you'), undefined);
    assert.strictEqual(togglePin('you', 'ready'), 'ready');
  });
});
