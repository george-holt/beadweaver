import * as assert from 'assert';
import { dropNeighbours, keyNeighbours, planMove, Slot } from '../../../../dispatch/model/epicReorder';

const row = (id: string, top: number, bottom: number) => ({ id, top, bottom });

suite('reorder: planMove writes only the moved item\'s stack rank (bw-kkqa.1)', () => {
  const ranked: Slot[] = [
    { id: 'a', rank: 'd' },
    { id: 'b', rank: 'n' },
    { id: 'c', rank: 't' },
  ];

  test('moving between two ranked neighbours writes exactly one rank, strictly between them', () => {
    const plan = planMove(ranked, 'a', 'b', 'c');
    assert.ok(plan.ok);
    assert.strictEqual(plan.writes.length, 1);
    assert.strictEqual(plan.writes[0].id, 'a');
    assert.ok(plan.writes[0].rank > 'n' && plan.writes[0].rank < 't', plan.writes[0].rank);
  });

  test('moving to the top writes a rank below the first item; to the bottom, above the last', () => {
    const top = planMove(ranked, 'c', undefined, 'a');
    assert.ok(top.ok && top.writes.length === 1 && top.writes[0].id === 'c' && top.writes[0].rank < 'd');
    const bottom = planMove(ranked, 'a', 'c', undefined);
    assert.ok(bottom.ok && bottom.writes.length === 1 && bottom.writes[0].id === 'a' && bottom.writes[0].rank > 't');
  });

  test('only `after` given: sits directly above it; only `before` given: directly below it', () => {
    const above = planMove(ranked, 'c', undefined, 'b');
    assert.ok(above.ok && above.writes[0].rank > 'd' && above.writes[0].rank < 'n');
    const below = planMove(ranked, 'a', 'b', undefined);
    assert.ok(below.ok && below.writes[0].rank > 'n' && below.writes[0].rank < 't');
  });

  test('a move that leaves the order as it is writes nothing', () => {
    const plan = planMove(ranked, 'b', 'a', 'c');
    assert.deepStrictEqual(plan, { ok: true, writes: [] });
  });

  test('the only item in its list has nowhere to move: nothing is written', () => {
    assert.deepStrictEqual(planMove([{ id: 'a' }], 'a'), { ok: true, writes: [] });
  });

  test('a neighbour that is not a sibling, or a before that is not above its after, is refused with no writes', () => {
    assert.strictEqual(planMove(ranked, 'a', 'ghost', 'c').ok, false);
    assert.strictEqual(planMove(ranked, 'a', undefined, 'ghost').ok, false);
    assert.strictEqual(planMove(ranked, 'a', 'c', 'b').ok, false);
    assert.strictEqual(planMove(ranked, 'a').ok, false);
    assert.strictEqual(planMove(ranked, 'ghost', 'a', 'b').ok, false);
  });

  test('moving below an unranked sibling seeds the unranked siblings above it, then ranks the moved item; ranked ones are untouched', () => {
    const siblings: Slot[] = [{ id: 'a', rank: 'n' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const plan = planMove(siblings, 'a', 'c', 'd');
    assert.ok(plan.ok);
    assert.deepStrictEqual(plan.writes.map((w) => w.id), ['b', 'c', 'a']);
    const [b, c, a] = plan.writes.map((w) => w.rank);
    assert.ok(b < c && c < a, `${b} ${c} ${a}`);
  });
});

suite('reorder: dropNeighbours and keyNeighbours (bw-kkqa.1)', () => {
  const rows = [row('a', 0, 40), row('b', 40, 80), row('c', 80, 120)];

  test('a drop in the upper half of a row lands above it; the lower half, below it', () => {
    assert.deepStrictEqual(dropNeighbours(50, rows, 'a'), { after: 'b' });
    assert.deepStrictEqual(dropNeighbours(70, rows, 'a'), { before: 'b', after: 'c' });
  });

  test('above every row is the top; below every row is the bottom; the dragged row is skipped', () => {
    assert.deepStrictEqual(dropNeighbours(-5, rows, 'c'), { after: 'a' });
    assert.deepStrictEqual(dropNeighbours(500, rows, 'a'), { before: 'c' });
    assert.deepStrictEqual(dropNeighbours(10, [row('a', 0, 40)], 'a'), {});
  });

  test('Alt+Up names the row above as `after`; Alt+Down the row below as `before`', () => {
    assert.deepStrictEqual(keyNeighbours('ArrowUp', true, ['a', 'b', 'c'], 'b'), { after: 'a' });
    assert.deepStrictEqual(keyNeighbours('ArrowDown', true, ['a', 'b', 'c'], 'b'), { before: 'c' });
  });

  test('nothing past either end, without Alt, for another key, or for an item not in the list', () => {
    assert.strictEqual(keyNeighbours('ArrowUp', true, ['a', 'b'], 'a'), undefined);
    assert.strictEqual(keyNeighbours('ArrowDown', true, ['a', 'b'], 'b'), undefined);
    assert.strictEqual(keyNeighbours('ArrowUp', false, ['a', 'b'], 'b'), undefined);
    assert.strictEqual(keyNeighbours('Enter', true, ['a', 'b'], 'b'), undefined);
    assert.strictEqual(keyNeighbours('ArrowUp', true, ['a', 'b'], 'z'), undefined);
  });
});
