import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { FIRST_RUN_SHOWN_KEY, openWalkthroughOnce } from '../../../views/firstRunWalkthrough';

suite('first-run walkthrough opens once (bw-thax.5)', () => {
  const root = path.resolve(__dirname, '..', '..', '..', '..');
  const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8');
  const make = (inTestHost = false) => {
    const store = new Map<string, unknown>();
    const calls: unknown[][] = [];
    return {
      store,
      calls,
      deps: {
        state: { get: <T>(k: string) => store.get(k) as T | undefined, update: (k: string, v: unknown) => void store.set(k, v) },
        inTestHost,
        run: (...args: unknown[]) => void calls.push(args),
      },
    };
  };

  test('walkthrough: the open command is issued once per globalState key and not again', async () => {
    const { deps, calls, store } = make();
    assert.strictEqual(await openWalkthroughOnce(deps), true);
    assert.strictEqual(await openWalkthroughOnce(deps), false);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0][0], 'workbench.action.openWalkthrough');
    assert.strictEqual(calls[0][1], 'george-holt.beadweaver#beadweaver.firstRun');
    assert.strictEqual(store.get(FIRST_RUN_SHOWN_KEY), true);
    assert.strictEqual(FIRST_RUN_SHOWN_KEY, 'beadweaver.firstRunShown');
  });

  test('walkthrough: never opens in the test host', async () => {
    const { deps, calls } = make(true);
    assert.strictEqual(await openWalkthroughOnce(deps), false);
    assert.strictEqual(calls.length, 0);
  });

  test('walkthrough: extension.ts calls it on activation', () => {
    assert.match(read('src', 'extension.ts'), /openWalkthroughOnce\(/);
  });

  test('walkthrough: step texts name the views that exist and no retired words', () => {
    for (const f of fs.readdirSync(path.join(root, 'media', 'walkthrough'))) {
      assert.doesNotMatch(read('media', 'walkthrough', f), /Queue view|Sessions view|held|eligible/, f);
    }
    const pkg = JSON.parse(read('package.json'));
    const steps = pkg.contributes.walkthroughs[0].steps as Array<{ description: string }>;
    for (const s of steps) {
      assert.doesNotMatch(s.description, /held|eligible/);
    }
    assert.match(read('media', 'walkthrough', 'sling.md'), /Active Beads/);
    assert.match(read('media', 'walkthrough', 'dispatch.md'), /Dispatch strip/);
  });
});
