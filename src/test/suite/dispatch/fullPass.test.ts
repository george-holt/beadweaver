import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { FullPass, FullPassDeps, knownFailureTitles, PassCategory, passCategoriesOf } from '../../../dispatch/fullPass';
import { IntervalRun, IntervalState } from '../../../dispatch/intervalChecks';
import { META_RED_TEST } from '../../../dispatch/intervalChecks';

// bw-qhkb.6: the one full pass after merges.

const CATS: PassCategory[] = [
  { name: 'unit', commands: ['npm test'] },
  { name: 'integration', commands: ['npm run test:integration'] },
  { name: 'e2e', commands: ['npm run test:e2e'] },
];
const green: IntervalRun = { failingTests: [], failedCommands: [] };

function harness(over: Partial<FullPassDeps> & { tips?: string[] } = {}) {
  let state: IntervalState = {};
  const log: string[] = [];
  const filed: Array<{ category: string; titles: string[]; since: string | undefined }> = [];
  let tip = 'a';
  const deps: FullPassDeps = {
    categories: () => CATS,
    mainTip: async () => tip,
    run: async (sha, c) => {
      log.push(`${c.name}@${sha}`);
      return green;
    },
    known: async () => new Set<string>(),
    fileNew: async (c, titles, _sha, since) => void filed.push({ category: c.name, titles: [...titles], since }),
    state: { get: async () => state, set: async (s) => void (state = s) },
    now: () => 0,
    ...over,
  };
  return { pass: new FullPass(deps), log, filed, setTip: (t: string) => (tip = t), state: () => state };
}

suite('full pass (bw-qhkb.6)', () => {
  test('categories come from the pass validations, in table order', () => {
    const table = [
      { name: 'gate', commands: ['g'], trigger: 'event' as const, on: 'bead.merge-gate' },
      { name: 'unit', commands: ['u'], trigger: 'pass' as const },
      { name: 'e2e', commands: ['e'], trigger: 'pass' as const },
    ];
    assert.deepStrictEqual(passCategoriesOf(table), [
      { name: 'unit', commands: ['u'] },
      { name: 'e2e', commands: ['e'] },
    ]);
  });

  test('categories run one at a time, and a second tick during a pass does not start another', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let inFlight = 0;
    let maxInFlight = 0;
    const h = harness({
      run: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await gate;
        inFlight--;
        return green;
      },
    });
    const first = h.pass.tick();
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(await h.pass.tick(), { kind: 'busy' });
    release();
    assert.strictEqual((await first).kind, 'done');
    assert.strictEqual(maxInFlight, 1);
  });

  test('a merge that lands during a pass is grouped into the next pass, which runs only once the first is done', async () => {
    let clock = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let h!: ReturnType<typeof harness>;
    h = harness({
      now: () => clock,
      run: async (sha, c) => {
        h.log.push(`${c.name}@${sha}`);
        if (c.name === 'unit' && sha === 'a') {
          await gate;
        }
        return green;
      },
    });
    const first = h.pass.tick();
    await new Promise((r) => setImmediate(r));
    h.setTip('b'); // lands mid-pass
    h.setTip('c'); // and another
    clock += 60_000;
    assert.strictEqual((await h.pass.tick()).kind, 'busy', 'no second pass while the first runs');
    release();
    const one = await first;
    assert.ok(one.kind === 'done' && one.sha === 'a', 'the first pass tested the tip it started on');
    const two = await h.pass.tick();
    assert.ok(two.kind === 'done' && two.sha === 'c' && two.since === 'a', 'both mid-pass merges are one group: (a, c]');
    assert.deepStrictEqual(h.log, ['unit@a', 'integration@a', 'e2e@a', 'unit@c', 'integration@c', 'e2e@c']);
    assert.strictEqual((await h.pass.tick()).kind, 'unchanged');
  });

  test('a failure an open red-main bead already tracks is not reported as new', async () => {
    const known = new Set(['old failing test']);
    const h = harness({
      known: async () => known,
      run: async (_sha, c) => (c.name === 'integration' ? { failingTests: ['old failing test', 'brand new failure'], failedCommands: [] } : green),
    });
    const r = await h.pass.tick();
    assert.ok(r.kind === 'done');
    assert.deepStrictEqual(r.failed, ['integration']);
    assert.deepStrictEqual(r.newFailures, ['brand new failure']);
    assert.deepStrictEqual(h.filed, [{ category: 'integration', titles: ['brand new failure'], since: undefined }]);
  });

  test('a pass whose only failures are already tracked files nothing', async () => {
    const h = harness({
      known: async () => new Set(['tracked']),
      run: async () => ({ failingTests: ['tracked'], failedCommands: [] }),
    });
    await h.pass.tick();
    assert.deepStrictEqual(h.filed, []);
    assert.strictEqual(h.state().lastGreenSha, undefined, 'a red pass is not a green one');
  });

  test('knownFailureTitles reads the seeded open red-main beads, not closed ones', async () => {
    const issue = (id: string, status: string, test?: string): Issue =>
      ({ id, title: id, status, priority: 2, issueType: 'bug', labels: [], dependencies: [], ...(test ? { metadata: { [META_RED_TEST]: test } } : {}) }) as Issue;
    const titles = await knownFailureTitles({ list: async () => [issue('r1', 'open', 'a'), issue('r2', 'closed', 'b'), issue('t', 'open')] });
    assert.deepStrictEqual([...titles], ['a']);
  });

  test('no categories turns the pass off', async () => {
    assert.deepStrictEqual(await harness({ categories: () => [] }).pass.tick(), { kind: 'off' });
  });
});
