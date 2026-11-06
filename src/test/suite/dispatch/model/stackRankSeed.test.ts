import * as assert from 'assert';
import { isStackRank } from '../../../../dispatch/model/stackRank';
import { SeedItem, seedWrites, seededOrder, sortWrites } from '../../../../dispatch/model/stackRankSeed';

const item = (id: string, priority: number, score: number, rank?: string): SeedItem => ({ id, priority, score, ...(rank !== undefined ? { rank } : {}) });
const ids = (xs: readonly SeedItem[]): string[] => xs.map((x) => x.id);

suite('stack rank seed: unranked items take their priority-then-score place among ranked ones (bw-kkqa.2 AC1)', () => {
  test('seed: with nothing ranked, the order is priority ascending then score descending', () => {
    assert.deepStrictEqual(ids(seededOrder([item('c', 2, 9), item('a', 1, 1), item('b', 1, 5)])), ['b', 'a', 'c']);
  });

  test('seed: ranked items keep their order and places, whatever their priority and score', () => {
    const order = seededOrder([item('x', 3, 1, 'n'), item('y', 0, 99, 'p'), item('z', 1, 5, 'b')]);
    assert.deepStrictEqual(ids(order), ['z', 'x', 'y']);
  });

  test('seed: an unranked item slots in before the first ranked one it precedes, else after the last', () => {
    const ranked = [item('r1', 0, 5, 'b'), item('r2', 2, 5, 'n'), item('r3', 4, 5, 'z')];
    assert.deepStrictEqual(ids(seededOrder([...ranked, item('u', 1, 5)])), ['r1', 'u', 'r2', 'r3']);
    assert.deepStrictEqual(ids(seededOrder([...ranked, item('u', 9, 0)])), ['r1', 'r2', 'r3', 'u']);
    assert.deepStrictEqual(ids(seededOrder([...ranked, item('u', 0, 9)])), ['u', 'r1', 'r2', 'r3']);
  });

  test('seed: unranked items landing in one gap keep priority-then-score order among themselves', () => {
    const order = seededOrder([item('r1', 0, 5, 'b'), item('r2', 3, 5, 'n'), item('lo', 1, 1), item('hi', 1, 8)]);
    assert.deepStrictEqual(ids(order), ['r1', 'hi', 'lo', 'r2']);
  });

  test('seed: a malformed rank counts as unranked', () => {
    assert.deepStrictEqual(ids(seededOrder([item('a', 2, 1, 'B!'), item('b', 1, 1)])), ['b', 'a']);
  });

  test('seed: seedWrites ranks only the unranked items, and the stored ranks alone reproduce the displayed order', () => {
    const order = seededOrder([item('r1', 0, 5, 'b'), item('r2', 3, 5, 'n'), item('lo', 1, 1), item('hi', 1, 8), item('last', 9, 0)]);
    const writes = seedWrites(order);
    assert.deepStrictEqual(writes.map((w) => w.id).sort(), ['hi', 'last', 'lo']);
    for (const w of writes) {
      assert.ok(isStackRank(w.rank), w.rank);
    }
    const ranks = new Map(writes.map((w) => [w.id, w.rank]));
    const stored = order.map((i) => ({ ...i, rank: i.rank ?? ranks.get(i.id) }));
    assert.deepStrictEqual(ids(seededOrder(stored)), ids(order));
    assert.deepStrictEqual(
      [...stored].sort((a, b) => (a.rank! < b.rank! ? -1 : 1)).map((i) => i.id),
      ids(order),
    );
  });

  test('seed: seedWrites writes nothing when every item is ranked', () => {
    assert.deepStrictEqual(seedWrites(seededOrder([item('a', 1, 1, 'b'), item('b', 1, 1, 'c')])), []);
  });
});

suite('stack rank seed: Sort by score ranks exactly its scope in priority-then-score order (bw-kkqa.2 AC2)', () => {
  test('seed: sortWrites gives every item of the scope a fresh ascending rank, whatever it held', () => {
    const scope = [item('c', 2, 9, 'b'), item('a', 1, 1, 'z'), item('b', 1, 5)];
    const writes = sortWrites(scope);
    assert.deepStrictEqual(writes.map((w) => w.id), ['b', 'a', 'c']);
    assert.ok(writes.every((w) => isStackRank(w.rank)));
    assert.deepStrictEqual(writes.map((w) => w.rank), [...writes.map((w) => w.rank)].sort());
    assert.strictEqual(new Set(writes.map((w) => w.rank)).size, 3);
  });

  test('seed: sortWrites of an empty scope writes nothing', () => {
    assert.deepStrictEqual(sortWrites([]), []);
  });
});
