import * as assert from 'assert';
import { computeGoalBack, GoalBackNode } from '../../../../dispatch/model/goalback';

const node = (id: string, unmet: string[] = []): GoalBackNode => ({ id, unmet });

suite('computeGoalBack', () => {
  test('route is exactly the target transitive unfinished blockers; the target itself is excluded', () => {
    const a = node('bw-a');
    const b = node('bw-b', ['bw-a']);
    const c = node('bw-c', ['bw-b']);
    const unrelated = node('bw-x');
    const { route } = computeGoalBack([a, b, c, unrelated], 'bw-c', 10);
    assert.deepStrictEqual(route, ['bw-a', 'bw-b']);
  });

  test('a target with no unmet blockers has an empty route', () => {
    const a = node('bw-a');
    const { route, waves } = computeGoalBack([a], 'bw-a', 10);
    assert.deepStrictEqual(route, []);
    assert.deepStrictEqual(waves, []);
  });

  test('a target absent from the node list (already done) has an empty route', () => {
    const a = node('bw-a');
    const { route } = computeGoalBack([a], 'bw-missing', 10);
    assert.deepStrictEqual(route, []);
  });

  test('no bead appears in a wave before any of its own route blockers', () => {
    const a = node('bw-a');
    const b = node('bw-b', ['bw-a']);
    const c = node('bw-c', ['bw-b', 'bw-a']);
    const d = node('bw-d', ['bw-c']);
    const { waves } = computeGoalBack([a, b, c, d], 'bw-d', 10);
    const waveOf = new Map<string, number>();
    waves.forEach((wave: string[], n: number) => wave.forEach((id: string) => waveOf.set(id, n)));
    for (const n of [a, b, c, d]) {
      for (const dep of n.unmet) {
        if (waveOf.has(n.id) && waveOf.has(dep)) {
          assert.ok(waveOf.get(dep)! < waveOf.get(n.id)!, `${dep} must precede ${n.id}`);
        }
      }
    }
  });

  test('every bead on the route appears in exactly one wave', () => {
    const a = node('bw-a');
    const b = node('bw-b', ['bw-a']);
    const c = node('bw-c', ['bw-b']);
    const { route, waves } = computeGoalBack([a, b, c], 'bw-c', 10);
    assert.deepStrictEqual([...waves.flat()].sort(), [...route].sort());
  });

  test('waves respect the slot cap even when more beads are eligible at once', () => {
    const a = node('bw-a');
    const b = node('bw-b');
    const c = node('bw-c');
    const target = node('bw-t', ['bw-a', 'bw-b', 'bw-c']);
    const { waves } = computeGoalBack([a, b, c, target], 'bw-t', 2);
    assert.strictEqual(waves.length, 2);
    assert.strictEqual(waves[0].length, 2);
    assert.strictEqual(waves[1].length, 1);
  });

  test('a dependency cycle on the route still terminates, placing the cycle by id', () => {
    const a = node('bw-a', ['bw-b']);
    const b = node('bw-b', ['bw-a']);
    const target = node('bw-t', ['bw-a']);
    const { route, waves } = computeGoalBack([a, b, target], 'bw-t', 10);
    assert.deepStrictEqual(route, ['bw-a', 'bw-b']);
    assert.deepStrictEqual(waves.flat().sort(), ['bw-a', 'bw-b']);
  });

  test('untouched counts open nodes neither the target nor on the route', () => {
    const a = node('bw-a');
    const b = node('bw-b', ['bw-a']);
    const other1 = node('bw-y');
    const other2 = node('bw-z');
    const { untouched } = computeGoalBack([a, b, other1, other2], 'bw-b', 10);
    assert.strictEqual(untouched, 2);
  });

  test('property: across random DAGs, every wave bead has all its route blockers in an earlier wave, and no wave exceeds the slot cap', () => {
    // Deterministic LCG so a failure is reproducible without an external property-testing library.
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let trial = 0; trial < 200; trial++) {
      const n = 3 + Math.floor(rand() * 10);
      const ids = Array.from({ length: n }, (_, i) => `bw-${i}`);
      const nodes: GoalBackNode[] = ids.map((id, i) => {
        const unmet = ids.slice(0, i).filter(() => rand() < 0.3); // only earlier ids: guarantees a DAG
        return { id, unmet };
      });
      const slots = 1 + Math.floor(rand() * 4);
      const targetId = ids[ids.length - 1];
      const { waves } = computeGoalBack(nodes, targetId, slots);
      const byId = new Map(nodes.map((nd) => [nd.id, nd]));
      const waveOf = new Map<string, number>();
      waves.forEach((wave: string[], w: number) => {
        assert.ok(wave.length <= slots, `trial ${trial}: wave ${w} exceeds slot cap`);
        wave.forEach((id: string) => waveOf.set(id, w));
      });
      for (const [id, w] of waveOf) {
        for (const dep of byId.get(id)!.unmet) {
          if (waveOf.has(dep)) {
            assert.ok(waveOf.get(dep)! < w, `trial ${trial}: ${dep} must precede ${id}`);
          }
        }
      }
    }
  });
});
