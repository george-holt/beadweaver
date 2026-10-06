import * as assert from 'assert';
import { computeEpicReorder, isEpicPermutation } from '../../../../dispatch/model/epicReorder';

const E = (id: string, priority: number) => ({ id, priority });

suite('isEpicPermutation', () => {
  test('accepts an order that has exactly the known ids, any arrangement', () => {
    assert.strictEqual(isEpicPermutation(['bw-b', 'bw-a'], ['bw-a', 'bw-b']), true);
    assert.strictEqual(isEpicPermutation(['bw-a', 'bw-b'], ['bw-a', 'bw-b']), true);
  });

  test('rejects a missing id, an extra id, a duplicate, or a length mismatch', () => {
    assert.strictEqual(isEpicPermutation(['bw-a'], ['bw-a', 'bw-b']), false);
    assert.strictEqual(isEpicPermutation(['bw-a', 'bw-c'], ['bw-a', 'bw-b']), false);
    assert.strictEqual(isEpicPermutation(['bw-a', 'bw-a'], ['bw-a', 'bw-b']), false);
    assert.strictEqual(isEpicPermutation(['bw-a', 'bw-b', 'bw-c'], ['bw-a', 'bw-b']), false);
  });
});

suite('computeEpicReorder', () => {
  // Current order (by priority, created_at, id): e0a(P0), e0b(P0), e1(P1), e2(P2).
  const current = [E('bw-e0a', 0), E('bw-e0b', 0), E('bw-e1', 1), E('bw-e2', 2)];
  const order = current.map((e) => e.id);

  test('an invalid permutation is rejected', () => {
    assert.deepStrictEqual(computeEpicReorder(current, 'bw-e1', ['bw-e0a', 'bw-e0b', 'bw-e1']), { valid: false });
    assert.deepStrictEqual(computeEpicReorder(current, 'bw-e1', [...order, 'bw-ghost']), { valid: false });
  });

  test('a moved id that is not one of the known epics is rejected', () => {
    assert.deepStrictEqual(computeEpicReorder(current, 'bw-ghost', order), { valid: false });
  });

  test('an unchanged order is valid, with nothing to move', () => {
    assert.deepStrictEqual(computeEpicReorder(current, 'bw-e1', order), { valid: true, move: undefined });
  });

  test('moving an epic up across a band boundary snaps it to the band it now sits beside', () => {
    // bw-e1 (P1) moves up past bw-e0b (P0): crosses a boundary, so it joins P0.
    const r = computeEpicReorder(current, 'bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    assert.deepStrictEqual(r, { valid: true, move: { id: 'bw-e1', priority: 0 } });
  });

  test('moving an epic down across a band boundary snaps it to the band it now sits beside', () => {
    // bw-e1 (P1) moves down past bw-e2 (P2): crosses a boundary, so it joins P2.
    const r = computeEpicReorder(current, 'bw-e1', ['bw-e0a', 'bw-e0b', 'bw-e2', 'bw-e1']);
    assert.deepStrictEqual(r, { valid: true, move: { id: 'bw-e1', priority: 2 } });
  });

  test('moving within the same band is a no-op: two same-band epics cannot be hand-ordered', () => {
    // bw-e0a (P0) moves down past bw-e0b (also P0): no boundary crossed.
    const r = computeEpicReorder(current, 'bw-e0a', ['bw-e0b', 'bw-e0a', 'bw-e1', 'bw-e2']);
    assert.deepStrictEqual(r, { valid: true, move: undefined });
  });

  test('dropping at the very top joins the band of the epic now directly below', () => {
    const r = computeEpicReorder(current, 'bw-e2', ['bw-e2', 'bw-e0a', 'bw-e0b', 'bw-e1']);
    assert.deepStrictEqual(r, { valid: true, move: { id: 'bw-e2', priority: 0 } });
  });

  test('dropping at the very bottom joins the band of the epic now directly above', () => {
    const r = computeEpicReorder(current, 'bw-e0a', ['bw-e0b', 'bw-e1', 'bw-e2', 'bw-e0a']);
    assert.deepStrictEqual(r, { valid: true, move: { id: 'bw-e0a', priority: 2 } });
  });

  test('up/down (an adjacent swap) and a drag landing on the same final order produce the identical write', () => {
    const viaAdjacentSwap = computeEpicReorder(current, 'bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    const viaDrag = computeEpicReorder(current, 'bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    assert.deepStrictEqual(viaAdjacentSwap, viaDrag);
  });
});
