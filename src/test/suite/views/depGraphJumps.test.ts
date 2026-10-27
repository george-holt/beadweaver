import * as assert from 'assert';
import * as jumpsModule from '../../../views/depGraphJumps';
import { DrawnPiece, depJumps, depPathsWithJumps } from '../../../views/depGraphJumps';

suite('depGraphJumps: crossing jumps do not depend on zoom (bw-trds.4)', () => {
  const H: DrawnPiece = { key: 'h', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] };
  const vAt = (x: number): DrawnPiece => ({ key: `v${x}`, points: [{ x, y: 0 }, { x, y: 100 }] });
  const pieces = [H, vAt(40), vAt(48), vAt(70)];
  // Any scale a caller might once have passed: far below the old 3-screen-px gate, at it, and above it.
  const scales = [0.01, 0.1, 0.5, 0.59, 0.6, 1, 2, 10];

  test('depJumps gives the same arcs at every scale, including where JUMP_R would be under 3 screen px', () => {
    const atRest = depJumps(pieces);
    assert.strictEqual(atRest.length, 2, JSON.stringify(atRest));
    const call = depJumps as (...args: unknown[]) => ReturnType<typeof depJumps>;
    for (const s of scales) {
      assert.deepStrictEqual(call(pieces, {}, s), atRest, `scale ${s}`);
    }
  });

  test('depPathsWithJumps draws the same paths at every scale', () => {
    const atRest = depPathsWithJumps(pieces);
    const call = depPathsWithJumps as (...args: unknown[]) => ReturnType<typeof depPathsWithJumps>;
    for (const s of scales) {
      assert.deepStrictEqual(call(pieces, {}, s), atRest, `scale ${s}`);
    }
  });

  test('there is no screen-radius threshold left to gate on', () => {
    assert.ok(!('MIN_JUMP_SCREEN_R' in jumpsModule));
  });
});
