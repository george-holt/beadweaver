import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileMainBaselineStore, mainBaselineGate, notOnMain, parkable } from '../../../dispatch/mainBaseline';

// bw-eptd.9: main's own test baseline, per commit -- what is already failing on `main` itself, so the merge
// queue can tell a bead's own regression apart from main already being red.

suite('notOnMain / parkable (bw-eptd.9 AC1/AC3)', () => {
  test('every failing test is in the baseline: nothing left over, parkable', () => {
    assert.deepStrictEqual(notOnMain(['a', 'b'], ['a', 'b', 'c']), []);
    assert.strictEqual(parkable(['a', 'b'], ['a', 'b', 'c']), true);
  });

  test('a failing test the baseline does not carry is not parkable (AC3)', () => {
    assert.deepStrictEqual(notOnMain(['a', 'b'], ['a']), ['b']);
    assert.strictEqual(parkable(['a', 'b'], ['a']), false);
  });

  test('no baseline at all: every failing test counts as the bead\'s own, never parkable', () => {
    assert.deepStrictEqual(notOnMain(['a'], undefined), ['a']);
    assert.strictEqual(parkable(['a'], undefined), false);
  });

  test('nothing failing is never parkable, baseline or not', () => {
    assert.strictEqual(parkable([], ['a']), false);
    assert.strictEqual(parkable([], undefined), false);
  });
});

suite('fileMainBaselineStore (bw-eptd.9)', () => {
  let dir: string;

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-baseline-store-'));
  });

  teardown(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('round-trips failing tests by sha, and reports absent for an unknown sha', async () => {
    const store = fileMainBaselineStore(dir);
    assert.strictEqual(await store.get('sha1'), undefined);
    await store.set('sha1', ['a > b', 'c > d']);
    assert.deepStrictEqual(await store.get('sha1'), ['a > b', 'c > d']);
    assert.strictEqual(await store.get('sha2'), undefined, 'a different sha is still unrecorded');
  });

  test('an empty list round-trips too (main fully green at that sha)', async () => {
    const store = fileMainBaselineStore(dir);
    await store.set('sha1', []);
    assert.deepStrictEqual(await store.get('sha1'), []);
  });

  test('a malformed file on disk reads back as absent, not a thrown error', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sha1.json'), 'not json');
    const store = fileMainBaselineStore(dir);
    assert.strictEqual(await store.get('sha1'), undefined);
  });
});

suite('mainBaselineGate (bw-eptd.9)', () => {
  test('a cache hit never calls compute', async () => {
    const store = { get: async () => ['cached'], set: async () => undefined };
    let computed = false;
    const gate = mainBaselineGate(store, async () => {
      computed = true;
      return [];
    });
    assert.deepStrictEqual(await gate.failingTestsOnMain('sha1'), ['cached']);
    assert.strictEqual(computed, false);
  });

  test('a cache miss computes fresh and caches the result for next time', async () => {
    const recorded: Array<[string, readonly string[]]> = [];
    const data = new Map<string, readonly string[]>();
    const store = {
      get: async (sha: string) => data.get(sha),
      set: async (sha: string, failingTests: readonly string[]) => {
        recorded.push([sha, failingTests]);
        data.set(sha, failingTests);
      },
    };
    let computeCalls = 0;
    const gate = mainBaselineGate(store, async (sha) => {
      computeCalls += 1;
      return [`failing at ${sha}`];
    });
    assert.deepStrictEqual(await gate.failingTestsOnMain('sha1'), ['failing at sha1']);
    assert.strictEqual(computeCalls, 1);
    assert.deepStrictEqual(recorded, [['sha1', ['failing at sha1']]]);
    // Now cached: a second call for the same sha does not compute again.
    assert.deepStrictEqual(await gate.failingTestsOnMain('sha1'), ['failing at sha1']);
    assert.strictEqual(computeCalls, 1);
  });
});
