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

function harness(over: Partial<FullPassDeps> & { start?: IntervalState } = {}) {
  const { start, ...rest } = over;
  let state: IntervalState = start ?? {};
  const log: string[] = [];
  const filed: Array<{ category: string; titles: string[]; since: string | undefined }> = [];
  // bw-jxjg.2: the target's merges in landing order, one per bead; the count of a group is a distance in it.
  const history = ['0', 'a'];
  let tip = 'a';
  const deps: FullPassDeps = {
    categories: () => CATS,
    mainTip: async () => tip,
    run: async (sha, c) => {
      log.push(`${c.name}@${sha}`);
      return green;
    },
    groupSize: () => 5,
    mergeCount: async (since, sha) => history.indexOf(sha) - (since === undefined ? 0 : history.indexOf(since)),
    known: async () => new Set<string>(),
    fileNew: async (c, titles, _sha, since) => void filed.push({ category: c.name, titles: [...titles], since }),
    state: { get: async () => state, set: async (s) => void (state = s) },
    now: () => 0,
    ...rest,
  };
  return {
    pass: new FullPass(deps),
    log,
    filed,
    setTip: (t: string) => {
      tip = t;
      history.push(t);
    },
    state: () => state,
  };
}

/** A run that waits on `gate`, and ends early when its signal aborts (the real run kills its test processes). */
function gatedRun(h: () => ReturnType<typeof harness>, gate: Promise<void>, when: (sha: string, category: string) => boolean, result: IntervalRun = green) {
  return async (sha: string, c: PassCategory, signal: AbortSignal): Promise<IntervalRun> => {
    h().log.push(`${c.name}@${sha}`);
    if (when(sha, c.name)) {
      await Promise.race([gate, new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }))]);
    }
    return signal.aborted ? result : green; // what a stopped run would have reported is never used
  };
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

  test('a bead that lands while a pass covers fewer than 5 beads stops it, and a new pass on the new tip covers both (bw-jxjg.2)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let h!: ReturnType<typeof harness>;
    // The stopped run would have reported a failure had it been let finish: it must be discarded, not filed.
    h = harness({
      start: { lastRunSha: '0' },
      run: gatedRun(() => h, gate, (sha, c) => sha === 'a' && c === 'unit', { failingTests: ['stale'], failedCommands: [] }),
    });
    const first = h.pass.tick();
    await new Promise((r) => setImmediate(r));
    h.setTip('b'); // lands mid-pass: the pass covers 1 bead, fewer than 5
    assert.deepStrictEqual(await h.pass.tick(), { kind: 'stopping', sha: 'a' });
    const r = await first;
    assert.ok(r.kind === 'done' && r.sha === 'b', 'the restarted pass tested the new tip');
    assert.strictEqual(r.since, '0', 'the group still starts where the last finished pass ended, so it covers both beads: (0, b]');
    assert.deepStrictEqual(h.log, ['unit@a', 'unit@b', 'integration@b', 'e2e@b']);
    assert.deepStrictEqual(h.filed, [], 'a stopped run files nothing');
    assert.strictEqual(h.state().lastRunSha, 'b');
    release();
  });

  test('a stopped pass leaves the start of the group alone, however many times it restarts', async () => {
    let h!: ReturnType<typeof harness>;
    h = harness({
      start: { lastRunSha: '0' },
      run: async (sha, c, signal) => {
        h.log.push(`${c.name}@${sha}`);
        if (sha !== 'd') {
          await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
        }
        return green;
      },
    });
    const first = h.pass.tick();
    for (const t of ['b', 'c', 'd']) {
      await new Promise((r) => setImmediate(r));
      h.setTip(t);
      assert.strictEqual((await h.pass.tick()).kind, 'stopping');
    }
    const r = await first;
    assert.ok(r.kind === 'done' && r.since === '0' && r.sha === 'd', 'three restarts later the group is still (0, d]');
    assert.deepStrictEqual(h.log.slice(0, 3), ['unit@a', 'unit@b', 'unit@c']);
  });

  test('a pass that covers 5 beads finishes, and a bead that lands during it starts the next group (bw-jxjg.2)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let h!: ReturnType<typeof harness>;
    h = harness({
      start: { lastRunSha: '0' },
      run: gatedRun(() => h, gate, (sha, c) => sha === 'e' && c === 'unit'),
    });
    for (const t of ['b', 'c', 'd', 'e']) {
      h.setTip(t); // five beads landed before the pass: (0, e]
    }
    const first = h.pass.tick();
    await new Promise((r) => setImmediate(r));
    h.setTip('f'); // lands mid-pass
    assert.strictEqual((await h.pass.tick()).kind, 'busy', 'a pass covering 5 beads is not stopped');
    release();
    const one = await first;
    assert.ok(one.kind === 'done' && one.sha === 'e' && one.since === '0');
    const two = await h.pass.tick();
    assert.ok(two.kind === 'done' && two.sha === 'f' && two.since === 'e', 'the bead that landed during it is the next group: (e, f]');
    assert.deepStrictEqual(h.log, ['unit@e', 'integration@e', 'e2e@e', 'unit@f', 'integration@f', 'e2e@f']);
    assert.strictEqual((await h.pass.tick()).kind, 'unchanged');
  });

  test('the group size is the project setting: with 2, a pass covering 2 beads is not stopped', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let h!: ReturnType<typeof harness>;
    h = harness({
      start: { lastRunSha: '0' },
      groupSize: () => 2,
      run: gatedRun(() => h, gate, (sha, c) => sha === 'b' && c === 'unit'),
    });
    h.setTip('b');
    const first = h.pass.tick();
    await new Promise((r) => setImmediate(r));
    h.setTip('c');
    assert.strictEqual((await h.pass.tick()).kind, 'busy');
    release();
    assert.ok((await first).kind === 'done');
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
