import * as assert from 'assert';
import { batchOpens, computeFixPreview, computeGraph } from '../../../../dispatch/model/graph';
import { bead, blocks } from './fixture';

const none = () => false;

suite('computeGraph', () => {
  test('unmet lists open `blocks` targets only; closed targets, unknown ids and other dependency types are ignored', () => {
    const a = bead('bw-a');
    const done = bead('bw-d', { status: 'closed' });
    const x = bead('bw-x', {
      dependencies: [...blocks('bw-a', 'bw-d', 'bw-missing'), { dependsOnId: 'bw-a', type: 'related' }],
    });
    const g = computeGraph([a, done, x], none);
    assert.deepStrictEqual(g.get('bw-x')!.unmet, ['bw-a']);
    assert.deepStrictEqual(g.get('bw-a')!.unmet, []);
    assert.strictEqual(g.has('bw-d'), false, 'closed beads get no metrics');
  });

  test('wait: 0 when nothing is unmet, 1 behind a held blocker, wait(dep)+1 behind a waiting one', () => {
    const held = bead('bw-h');
    const free = bead('bw-f');
    const behindHeld = bead('bw-b1', { dependencies: blocks('bw-h') });
    const behindFree = bead('bw-b2', { dependencies: blocks('bw-f') });
    const deep = bead('bw-b3', { dependencies: blocks('bw-b2') });
    const g = computeGraph([held, free, behindHeld, behindFree, deep], (id) => id === 'bw-h');
    assert.deepStrictEqual(
      ['bw-f', 'bw-b1', 'bw-b2', 'bw-b3'].map((id) => g.get(id)!.wait),
      [0, 1, 1, 2],
    );
  });

  test('tier: held is 0; otherwise min(3, 1 + wait)', () => {
    const held = bead('bw-h');
    const a = bead('bw-a');
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const c = bead('bw-c', { dependencies: blocks('bw-b') });
    const d = bead('bw-d', { dependencies: blocks('bw-c') });
    const e = bead('bw-e', { dependencies: blocks('bw-d') });
    const g = computeGraph([held, a, b, c, d, e], (id) => id === 'bw-h');
    assert.deepStrictEqual(
      ['bw-h', 'bw-a', 'bw-b', 'bw-c', 'bw-d', 'bw-e'].map((id) => g.get(id)!.tier),
      [0, 1, 2, 3, 3, 3],
    );
  });

  test('blocker count is the transitive unfinished blockers; the unblock set is the transitive waiters', () => {
    const a = bead('bw-a');
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const c = bead('bw-c', { dependencies: blocks('bw-b', 'bw-a') });
    const g = computeGraph([a, b, c], none);
    assert.strictEqual(g.get('bw-c')!.blockerCount, 2);
    assert.strictEqual(g.get('bw-b')!.blockerCount, 1);
    assert.deepStrictEqual(g.get('bw-a')!.unblocks, ['bw-b', 'bw-c']);
    assert.strictEqual(g.get('bw-a')!.unblockCount, 2);
    assert.strictEqual(g.get('bw-c')!.unblockCount, 0);
  });

  test('effective priority is the most urgent over the bead and its unblock set, with its source; ties go to the lowest id', () => {
    const a = bead('bw-a', { priority: 3 });
    const b = bead('bw-b', { priority: 3, dependencies: blocks('bw-a') });
    const c = bead('bw-c', { priority: 0, dependencies: blocks('bw-b') });
    const c2 = bead('bw-c0', { priority: 0, dependencies: blocks('bw-a') });
    const own = bead('bw-o', { priority: 1 });
    const same = bead('bw-s', { priority: 1, dependencies: blocks('bw-o') });
    const g = computeGraph([a, b, c, c2, own, same], none);
    assert.deepStrictEqual(
      [g.get('bw-a')!.effectivePriority, g.get('bw-a')!.priorityFrom],
      [0, 'bw-c'],
    );
    assert.deepStrictEqual([g.get('bw-o')!.effectivePriority, g.get('bw-o')!.priorityFrom], [1, undefined]);
  });

  test('steps is the longest chain of open blockers, uncapped: a 17-step chain keeps depth at 2 but reports steps 17', () => {
    const chain: ReturnType<typeof bead>[] = [bead('bw-0')];
    for (let n = 1; n <= 17; n++) {
      chain.push(bead(`bw-${n}`, { dependencies: blocks(`bw-${n - 1}`) }));
    }
    const g = computeGraph(chain, none);
    assert.strictEqual(g.get('bw-17')!.steps, 17);
    assert.strictEqual(g.get('bw-17')!.depth, 2);
    assert.strictEqual(g.get('bw-2')!.depth, 2, 'depth already caps at the third link');
    assert.strictEqual(g.get('bw-2')!.steps, 2, 'steps still reports the true, shorter length here');
  });

  test('a dependency cycle terminates steps too, with a finite (if approximate) value for every member', () => {
    const a = bead('bw-a', { dependencies: blocks('bw-b') });
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const g = computeGraph([a, b], none);
    assert.ok(Number.isFinite(g.get('bw-a')!.steps));
    assert.ok(Number.isFinite(g.get('bw-b')!.steps));
  });

  test('epicWaits is the subset of unmet that is a whole open epic, not a concrete blocker', () => {
    const epic = bead('bw-epic', { issueType: 'epic' });
    const task = bead('bw-task');
    const x = bead('bw-x', { dependencies: blocks('bw-epic', 'bw-task') });
    const g = computeGraph([epic, task, x], none);
    assert.deepStrictEqual(g.get('bw-x')!.unmet, ['bw-epic', 'bw-task']);
    assert.deepStrictEqual(g.get('bw-x')!.epicWaits, ['bw-epic']);
  });

  test('a dependency cycle terminates; every member still gets metrics', () => {
    const a = bead('bw-a', { dependencies: blocks('bw-b') });
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const g = computeGraph([a, b], none);
    assert.deepStrictEqual([...g.keys()].sort(), ['bw-a', 'bw-b']);
    assert.deepStrictEqual(g.get('bw-a')!.unmet, ['bw-b']);
    assert.ok(Number.isFinite(g.get('bw-a')!.wait));
    assert.deepStrictEqual(g.get('bw-a')!.unblocks, ['bw-b']);
  });
});

suite('computeFixPreview', () => {
  // f -> g -> e (wait(e) = 2), a standalone; d waits on both a and e, so e dominates d's wait.
  // b waits only on a (opens when a closes); c waits only on b (its wait drops, but b stays open).
  function fixture() {
    const a = bead('bw-a');
    const b = bead('bw-b', { dependencies: blocks('bw-a') });
    const c = bead('bw-c', { dependencies: blocks('bw-b') });
    const f = bead('bw-f');
    const g = bead('bw-g', { dependencies: blocks('bw-f') });
    const e = bead('bw-e', { dependencies: blocks('bw-g') });
    const d = bead('bw-d', { dependencies: blocks('bw-a', 'bw-e') });
    return [a, b, c, d, e, f, g];
  }

  test('reach is every transitive open dependent', () => {
    const { reach } = computeFixPreview(fixture(), none, 'bw-a');
    assert.deepStrictEqual(reach, ['bw-b', 'bw-c', 'bw-d']);
  });

  test('opens is the direct waiters whose only unmet blocker is the closing bead', () => {
    const { opens } = computeFixPreview(fixture(), none, 'bw-a');
    assert.deepStrictEqual(opens, ['bw-b']);
  });

  test('advances is reach minus opens whose wait actually drops; a dependent dominated by another blocker does not advance', () => {
    const { advances } = computeFixPreview(fixture(), none, 'bw-a');
    assert.deepStrictEqual(advances, ['bw-c'], 'bw-d is dominated by bw-e, so closing bw-a does not shrink its wait');
  });

  test('opens is a subset of reach and disjoint from advances', () => {
    const { reach, opens, advances } = computeFixPreview(fixture(), none, 'bw-a');
    assert.ok(opens.every((id) => reach.includes(id)));
    assert.ok(opens.every((id) => !advances.includes(id)));
  });

  test('a bead nothing waits on has empty reach, opens and advances', () => {
    const preview = computeFixPreview(fixture(), none, 'bw-d');
    assert.deepStrictEqual(preview, { reach: [], opens: [], advances: [] });
  });

  test('a dependency cycle outside the closing bead does not hang and is excluded from its reach', () => {
    const a = bead('bw-a');
    const x = bead('bw-x', { dependencies: blocks('bw-y') });
    const y = bead('bw-y', { dependencies: blocks('bw-x') });
    const preview = computeFixPreview([a, x, y], none, 'bw-a');
    assert.deepStrictEqual(preview, { reach: [], opens: [], advances: [] });
  });
});

suite('batchOpens (bw-1wr.10: When this batch lands)', () => {
  const opens = new Map<string, string[]>([
    ['bw-a', ['bw-w1', 'bw-w2']],
    ['bw-b', ['bw-w2', 'bw-w3', 'bw-c']],
    ['bw-c', ['bw-w4']],
  ]);
  const opensOf = (id: string) => opens.get(id) ?? [];

  test('is the union of each member OPENS, minus the batch, sorted and without repeats', () => {
    assert.deepStrictEqual(batchOpens(opensOf, ['bw-a', 'bw-b', 'bw-c']), ['bw-w1', 'bw-w2', 'bw-w3', 'bw-w4']);
    assert.deepStrictEqual(batchOpens(opensOf, ['bw-b']), ['bw-c', 'bw-w2', 'bw-w3']);
  });

  test('an empty batch, or one whose members open nothing, opens nothing', () => {
    assert.deepStrictEqual(batchOpens(opensOf, []), []);
    assert.deepStrictEqual(batchOpens(opensOf, ['bw-zz']), []);
  });

  test('500 open beads in a layered, cross-linked graph work out in under 400 ms, with the right counts (bw-caec)', () => {
    // 50 layers of 10 beads; each bead is blocked by two beads of the layer before, so the closures are wide.
    const beads = Array.from({ length: 500 }, (_, n) => {
      const layer = Math.floor(n / 10);
      const deps = layer === 0 ? [] : blocks(`bw-n${(layer - 1) * 10 + (n % 10)}`, `bw-n${(layer - 1) * 10 + ((n + 3) % 10)}`);
      return bead(`bw-n${n}`, { dependencies: deps });
    });
    const started = Date.now();
    const g = computeGraph(beads, none);
    const took = Date.now() - started;
    assert.strictEqual(g.get('bw-n0')!.blockerCount, 0);
    assert.strictEqual(g.get('bw-n499')!.blockerCount > 0, true);
    assert.strictEqual(g.get('bw-n499')!.unblockCount, 0);
    assert.strictEqual(g.get('bw-n0')!.unblockCount > 0, true);
    assert.deepStrictEqual(g.get('bw-n0')!.unblocks, [...g.get('bw-n0')!.unblocks].sort());
    assert.ok(took < 400, `computeGraph took ${took} ms`);
  });
});
