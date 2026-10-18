import * as assert from 'assert';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import {
  FocusEpicNode,
  FocusView,
  buildFocusView,
  clampFocusHops,
  moveFocusHighlight,
  popFocusTrail,
  pushFocusTrail,
} from '../../../views/focusModel';
import { bead, blocks, NOW } from '../dispatch/model/fixture';

const PREFS = { rankMode: 'epic' as const, cap: 3, gateLabels: [], staleAfterDays: 5 };

/**
 * A Release-ladder-shaped chain (docs/design/dependency-graph.md's worked example), small enough to
 * hand-check by eye: demo-rel14 waits on demo-rel13 and the whole open epic demo-epic-cli (hop 1);
 * demo-rel13 waits on demo-rel06 and demo-rel12 (hop 2); demo-rel12 waits on demo-rel11 (hop 3, past
 * the 2-hop default). demo-rel14 unlocks nine beads directly (hop 1, one past the 7-per-column cap)
 * and one more two hops out (hop 2). A separate pair, demo-cyc-a/demo-cyc-b, blocks each other, so a
 * bead that waits on one of them exercises cycle safety on its own, away from the main chain.
 */
function demoIssues() {
  const unlockers = Array.from({ length: 9 }, (_, n) => bead(`demo-u${n + 1}`, { dependencies: blocks('demo-rel14') }));
  return [
    bead('demo-epic-cli', { issueType: 'epic', title: 'CLI polish', priority: 2, createdAt: '2026-10-01T00:00:00Z' }),
    bead('demo-rel06'),
    bead('demo-rel11'),
    bead('demo-rel12', { dependencies: blocks('demo-rel11') }),
    bead('demo-rel13', { dependencies: blocks('demo-rel12', 'demo-rel06') }),
    bead('demo-rel14', { dependencies: blocks('demo-rel13', 'demo-epic-cli') }),
    ...unlockers,
    bead('demo-u1d', { dependencies: blocks('demo-u1') }),
    bead('demo-cyc-a', { dependencies: blocks('demo-cyc-b') }),
    bead('demo-cyc-b', { dependencies: blocks('demo-cyc-a') }),
    bead('demo-cyc-center', { dependencies: blocks('demo-cyc-a') }),
  ];
}

const model = () => deriveDispatch({ issues: demoIssues(), liveSessions: new Set<string>(), now: NOW }, PREFS);

function ids(column: { nodes: Array<{ id: string }> } | undefined): string[] {
  return (column?.nodes ?? []).map((n) => n.id).sort();
}

suite('focusModel: the centre bead\'s neighbourhood and columns (bw-uczr.7)', () => {
  test('no centre: an unset or unknown id gives an empty view', () => {
    const m = model();
    assert.deepStrictEqual(buildFocusView(m, undefined), { waits: [], unlocks: [] });
    assert.deepStrictEqual(buildFocusView(m, 'nope'), { waits: [], unlocks: [] });
  });

  test('demo-rel14 at 2 hops: hop 1 and hop 2 waits are exactly its blockers, with an epic node for the whole-epic wait', () => {
    const view = buildFocusView(model(), 'demo-rel14', 2);
    assert.strictEqual(view.center?.id, 'demo-rel14');
    assert.strictEqual(view.waits.length, 2, 'hop 1 and hop 2 only -- demo-rel11 is a hop 3 blocker, past the 2 requested');

    const hop1 = view.waits[0];
    assert.strictEqual(hop1.hop, 1);
    assert.deepStrictEqual(ids(hop1), ['demo-epic-cli', 'demo-rel13']);
    assert.strictEqual(hop1.more, 0);
    const epicNode = hop1.nodes.find((n) => n.id === 'demo-epic-cli') as FocusEpicNode;
    assert.strictEqual(epicNode.kind, 'epic');
    assert.strictEqual(epicNode.title, 'CLI polish');
    const beadNode = hop1.nodes.find((n) => n.id === 'demo-rel13')!;
    assert.strictEqual(beadNode.kind, 'bead');

    const hop2 = view.waits[1];
    assert.strictEqual(hop2.hop, 2);
    assert.deepStrictEqual(ids(hop2), ['demo-rel06', 'demo-rel12']);
    assert.strictEqual(hop2.more, 0);
  });

  test('demo-rel14 at 2 hops: hop 1 unlocks caps at 7 with "+2 more"; hop 2 unlocks is exactly what hop 1 unlocks', () => {
    const view = buildFocusView(model(), 'demo-rel14', 2);
    assert.strictEqual(view.unlocks.length, 2);

    const hop1 = view.unlocks[0];
    assert.strictEqual(hop1.hop, 1);
    assert.strictEqual(hop1.nodes.length, 7, 'capped at MAX_NODES_PER_COLUMN');
    assert.strictEqual(hop1.more, 2, '9 direct unlockers, 7 shown');
    assert.deepStrictEqual(
      hop1.nodes.map((n) => n.id),
      ['demo-u1', 'demo-u2', 'demo-u3', 'demo-u4', 'demo-u5', 'demo-u6', 'demo-u7'],
    );

    const hop2 = view.unlocks[1];
    assert.strictEqual(hop2.hop, 2);
    assert.deepStrictEqual(ids(hop2), ['demo-u1d']);
    assert.strictEqual(hop2.more, 0);
  });

  test('1 hop: only the direct blockers and dependents', () => {
    const view = buildFocusView(model(), 'demo-rel14', 1);
    assert.strictEqual(view.waits.length, 1);
    assert.deepStrictEqual(ids(view.waits[0]), ['demo-epic-cli', 'demo-rel13']);
    assert.strictEqual(view.unlocks.length, 1);
  });

  test('3 hops: the chain past the default reaches demo-rel11; a column with nothing further is left off, not padded empty', () => {
    const view = buildFocusView(model(), 'demo-rel14', 3);
    assert.strictEqual(view.waits.length, 3);
    assert.deepStrictEqual(ids(view.waits[2]), ['demo-rel11']);
    // Nothing waits on demo-u1d, so unlocks never reaches a hop 3 -- the walk stops instead of posting an empty column.
    assert.strictEqual(view.unlocks.length, 2);
  });

  test('an out-of-range or fractional hop count falls back to the default', () => {
    for (const bad of [0, 4, -1, 1.5, NaN]) {
      assert.strictEqual(clampFocusHops(bad), 2, String(bad));
    }
    assert.strictEqual(clampFocusHops(1), 1);
    assert.strictEqual(clampFocusHops(3), 3);
  });

  test('a dependency cycle is walked once per member, never twice, and the walk still terminates', () => {
    const view = buildFocusView(model(), 'demo-cyc-center', 3);
    const allIds = view.waits.flatMap((c) => c.nodes.map((n) => n.id));
    assert.deepStrictEqual([...allIds].sort(), [...new Set(allIds)].sort(), 'no id repeats across hops');
    assert.ok(allIds.includes('demo-cyc-a') && allIds.includes('demo-cyc-b'), 'both sides of the cycle are still reached once');
  });
});

suite('focus keys: arrows, Enter and Backspace (bw-uczr.7)', () => {
  const node = (id: string) => ({ kind: 'epic' as const, id, title: id });
  // A small hand-built view: waits hop 2 then hop 1 (left to right), the centre, unlocks hop 1 then hop 2.
  const view: FocusView = {
    center: node('center') as unknown as FocusView['center'],
    waits: [
      { hop: 2, nodes: [node('w2a'), node('w2b')], more: 0 },
      { hop: 1, nodes: [node('w1a')], more: 0 },
    ],
    unlocks: [
      { hop: 1, nodes: [node('u1a'), node('u1b')], more: 0 },
      { hop: 2, nodes: [node('u2a')], more: 0 },
    ],
  };
  const EMPTY: FocusView = { waits: [], unlocks: [] };

  test('Right moves from the far hop toward the centre, then across to the near unlocks hop', () => {
    assert.strictEqual(moveFocusHighlight(view, 'w2a', 'ArrowRight'), 'w1a');
    assert.strictEqual(moveFocusHighlight(view, 'w1a', 'ArrowRight'), 'center');
    assert.strictEqual(moveFocusHighlight(view, 'center', 'ArrowRight'), 'u1a');
  });

  test('Left moves the other way', () => {
    assert.strictEqual(moveFocusHighlight(view, 'u1a', 'ArrowLeft'), 'center');
    assert.strictEqual(moveFocusHighlight(view, 'center', 'ArrowLeft'), 'w1a');
  });

  test('Left/Right past the first or last column holds still', () => {
    assert.strictEqual(moveFocusHighlight(view, 'w2a', 'ArrowLeft'), 'w2a');
    assert.strictEqual(moveFocusHighlight(view, 'u2a', 'ArrowRight'), 'u2a');
  });

  test('Up/Down moves within a column, clamped at its ends', () => {
    assert.strictEqual(moveFocusHighlight(view, 'u1a', 'ArrowDown'), 'u1b');
    assert.strictEqual(moveFocusHighlight(view, 'u1b', 'ArrowDown'), 'u1b', 'already at the bottom row');
    assert.strictEqual(moveFocusHighlight(view, 'w2a', 'ArrowUp'), 'w2a', 'already at the top row');
  });

  test('moving into a shorter column clamps the row instead of landing past its end', () => {
    assert.strictEqual(moveFocusHighlight(view, 'u1b', 'ArrowRight'), 'u2a', 'row 1 does not exist in the 1-row hop 2 column');
  });

  test('nothing highlighted yet, or a stale id the rebuilt view no longer has, starts from the centre', () => {
    assert.strictEqual(moveFocusHighlight(view, undefined, 'ArrowLeft'), 'w1a');
    assert.strictEqual(moveFocusHighlight(view, 'long-gone', 'ArrowLeft'), 'w1a');
  });

  test('an empty view (no centre, nothing shown) answers undefined for every key', () => {
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const) {
      assert.strictEqual(moveFocusHighlight(EMPTY, undefined, key), undefined, key);
    }
  });

  test('Enter (pushFocusTrail): the bead left behind is pushed, so Backspace can return to it', () => {
    assert.deepStrictEqual(pushFocusTrail([], 'a'), ['a']);
    assert.deepStrictEqual(pushFocusTrail(['a'], 'b'), ['a', 'b']);
  });

  test('Backspace (popFocusTrail): pops the last centre and returns to it; an empty trail has nowhere to go', () => {
    assert.deepStrictEqual(popFocusTrail(['a', 'b']), { trail: ['a'], id: 'b' });
    assert.deepStrictEqual(popFocusTrail(['a']), { trail: [], id: 'a' });
    assert.deepStrictEqual(popFocusTrail([]), { trail: [], id: undefined });
  });
});
