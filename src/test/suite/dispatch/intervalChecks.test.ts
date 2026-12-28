import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CreateIssueInput, Issue } from '../../../backend/types';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT } from '../../../dispatch/conventions';
import {
  failureTitles,
  FixForwardBackend,
  fixForwardRedMain,
  fileIntervalStateStore,
  fileRedMain,
  redMainAcceptance,
  closeFixedRedMain,
  CloseRedMainBackend,
  tierOfTest,
  META_RED_TIER,
  IntervalChecks,
  IntervalRun,
  IntervalState,
  intervalGreen,
  neverRerunFallback,
  META_RED_COMMIT,
  META_RED_SINCE,
  META_RED_TEST,
  RedMainBackend,
} from '../../../dispatch/intervalChecks';

// bw-ebra: the suites no merge runs, on their own schedule -- every intervalMinutes, only if main moved, once per
// batch of merges, filing one bead per failing test.

const MIN = 60_000;

function harness(opts: { commands?: string[]; tips?: (string | undefined)[]; runs?: IntervalRun[]; state?: IntervalState } = {}) {
  let state: IntervalState = { ...opts.state };
  let clock = 0;
  const tips = [...(opts.tips ?? ['a'])];
  const runs = [...(opts.runs ?? [])];
  const ran: string[] = [];
  const filed: { titles: readonly string[]; sha: string; since: string | undefined }[] = [];
  const checks = new IntervalChecks({
    commands: () => opts.commands ?? ['npm run test:scripts'],
    intervalMinutes: () => 30,
    mainTip: async () => (tips.length > 1 ? tips.shift() : tips[0]),
    run: async (sha) => {
      ran.push(sha);
      return runs.shift() ?? { failingTests: [], failedCommands: [] };
    },
    file: async (titles, sha, since) => void filed.push({ titles, sha, since }),
    state: { get: async () => ({ ...state }), set: async (s) => void (state = { ...s }) },
    now: () => clock,
  });
  return { checks, ran, filed, state: () => state, advance: (ms: number) => void (clock += ms) };
}

suite('IntervalChecks (bw-ebra)', () => {
  test('no commands configured (the default): off, nothing runs', async () => {
    const h = harness({ commands: [] });
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'off' });
    assert.deepStrictEqual(h.ran, []);
  });

  test('main moved: one run on its tip, recorded green', async () => {
    const h = harness({ tips: ['a'] });
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'green', sha: 'a' });
    assert.deepStrictEqual(h.ran, ['a']);
    assert.strictEqual(h.state().lastGreenSha, 'a');
  });

  test('main has not moved since the last run: nothing runs, however long it has been, and main is looked at once per interval', async () => {
    const h = harness({ tips: ['a'] });
    await h.checks.tick();
    h.advance(5 * 60 * MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'unchanged', sha: 'a' });
    h.advance(MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'not-due' }, 'an unchanged look counts: no fetch every tick');
    assert.deepStrictEqual(h.ran, ['a']);
  });

  test('merges inside the interval batch up: not due until intervalMinutes after the last run, then one run on the latest tip', async () => {
    const h = harness({ tips: ['a', 'b', 'c', 'd'] });
    await h.checks.tick(); // runs a
    h.advance(10 * MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'not-due' });
    h.advance(10 * MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'not-due' });
    h.advance(10 * MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'green', sha: 'b' });
    assert.deepStrictEqual(h.ran, ['a', 'b'], 'b and later merges are checked by one run, not one per merge');
  });

  test('a red run files each failing test once, with the last green tip as the start of the range', async () => {
    const h = harness({ tips: ['a', 'b'], runs: [{ failingTests: [], failedCommands: [] }, { failingTests: ['t1', 't2', 't1'], failedCommands: ['npm run test:scripts'] }] });
    await h.checks.tick();
    h.advance(30 * MIN);
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'red', sha: 'b', titles: ['t1', 't2'] });
    assert.deepStrictEqual(h.filed, [{ titles: ['t1', 't2'], sha: 'b', since: 'a' }]);
    assert.strictEqual(h.state().lastGreenSha, 'a', 'a red run does not move the last green tip');
    assert.strictEqual(h.state().lastRunSha, 'b');
  });

  test('a run that throws is not retried every tick: its tip is recorded before it starts', async () => {
    let saved: IntervalState = {};
    const persisted = new IntervalChecks({
      commands: () => ['x'],
      intervalMinutes: () => 30,
      mainTip: async () => 'a',
      run: async () => {
        throw new Error('boom');
      },
      file: async () => undefined,
      state: { get: async () => saved, set: async (s) => void (saved = s) },
      now: () => 0,
    });
    await assert.rejects(persisted.tick(), /boom/);
    assert.strictEqual(saved.lastRunSha, 'a');
    assert.deepStrictEqual(await persisted.tick(), { kind: 'not-due' });
  });

  test('bw-wxjn: a last-green sha that is not on main (history rewritten) is filed as "no green run recorded yet", not as a range', async () => {
    const filed: (string | undefined)[] = [];
    const make = (onMain: (c: string, t: string) => Promise<boolean>) =>
      new IntervalChecks({
        commands: () => ['x'],
        intervalMinutes: () => 30,
        mainTip: async () => 'new',
        onMain,
        run: async () => ({ failingTests: ['t1'], failedCommands: [] }),
        file: async (_t, _s, since) => void filed.push(since),
        state: { get: async () => ({ lastGreenSha: 'old-precut' }), set: async () => undefined },
        now: () => 0,
      });
    await make(async () => false).tick();
    await make(async () => true).tick();
    assert.deepStrictEqual(filed, [undefined, 'old-precut']);
  });

  test('a tick while a run is in flight does not start a second one', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let runs = 0;
    const checks = new IntervalChecks({
      commands: () => ['x'],
      intervalMinutes: () => 30,
      mainTip: async () => 'a',
      run: async () => {
        runs++;
        await gate;
        return { failingTests: [], failedCommands: [] };
      },
      file: async () => undefined,
      state: { get: async () => ({}), set: async () => undefined },
      now: () => 0,
    });
    const first = checks.tick();
    assert.deepStrictEqual(await checks.tick(), { kind: 'busy' });
    release();
    await first;
    assert.strictEqual(runs, 1);
  });

  test('main unreadable: nothing runs', async () => {
    const h = harness({ tips: [undefined] });
    assert.deepStrictEqual(await h.checks.tick(), { kind: 'no-main' });
    assert.deepStrictEqual(h.ran, []);
  });
});

suite('queueRerun never conditions (bw-unfy.2)', () => {
  const ok = { gateCommands: ['npm test'], intervalCommands: ['npm test', 'npm run x'], onPostMergeFailureSet: true, mainIntervalGreen: true };

  test('intervalGreen: only when the last run is the last green one', () => {
    assert.strictEqual(intervalGreen({ lastRunSha: 'a', lastGreenSha: 'a' }), true);
    assert.strictEqual(intervalGreen({ lastRunSha: 'b', lastGreenSha: 'a' }), false, 'red or running');
    assert.strictEqual(intervalGreen({}), false, 'no run recorded');
    assert.strictEqual(intervalGreen({ lastGreenSha: 'a' }), false);
  });

  test('all conditions holding gives no fallback', () => {
    assert.strictEqual(neverRerunFallback(ok), undefined);
  });

  test('each failed condition is named', () => {
    assert.match(neverRerunFallback({ ...ok, intervalCommands: ['npm run x'] }) ?? '', /do not cover the gate command "npm test"/);
    assert.match(neverRerunFallback({ ...ok, onPostMergeFailureSet: false }) ?? '', /onPostMergeFailure is not set/);
    assert.match(neverRerunFallback({ ...ok, mainIntervalGreen: false }) ?? '', /main's interval checks are not green/);
  });
});

suite('failureTitles (bw-ebra)', () => {
  test('the failing tests, deduplicated', () => {
    assert.deepStrictEqual(failureTitles({ failingTests: ['a', 'b', 'a'], failedCommands: ['c'] }), ['a', 'b']);
  });

  test('a command that failed without naming a test (a compile error) is filed as the command', () => {
    assert.deepStrictEqual(failureTitles({ failingTests: [], failedCommands: ['npm run compile'] }), ['command failed: npm run compile']);
  });

  test('nothing failed: green', () => {
    assert.deepStrictEqual(failureTitles({ failingTests: [], failedCommands: [] }), []);
  });
});

suite('fileRedMain (bw-ebra)', () => {
  function backend(issues: Issue[]) {
    const created: CreateIssueInput[] = [];
    const meta: [string, string, string][] = [];
    const texts: [string, string, string][] = [];
    const b: RedMainBackend = {
      list: async () => issues,
      create: async (input) => {
        created.push(input);
        const issue: Issue = { id: `bw-new${created.length}`, title: input.title, status: 'open', priority: input.priority, issueType: input.issueType, labels: [], dependencies: [] };
        return issue;
      },
      // red_main_seen_at is the clock's (bw-ghwn, redMainEvidence.test.ts)
      setMetadata: async (id, k, v) => void (k !== 'red_main_seen_at' && meta.push([id, k, v])),
      updateText: async (id, field, value) => void texts.push([id, field, value]),
    };
    return { b, created, meta, texts };
  }
  const issue = (id: string, status: string, metadata: Record<string, unknown>): Issue => ({ id, title: id, status, priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata });

  test('a new failure creates one bead naming the test, the commit and the range, stamped for the next run to find', async () => {
    const { b, created, meta } = backend([]);
    await fileRedMain(b, ['t1'], 'b', 'a');
    assert.strictEqual(created.length, 1);
    assert.strictEqual(created[0].title, 'Red main: t1');
    assert.match(created[0].description ?? '', /a\.\.b/);
    assert.deepStrictEqual(meta, [
      ['bw-new1', META_RED_TEST, 't1'],
      ['bw-new1', META_RED_COMMIT, 'b'],
      ['bw-new1', META_RED_SINCE, 'a'],
    ]);
  });

  test('a repeat updates the open bead already filed for it (by check-main-health.js too) instead of filing another', async () => {
    const { b, created, meta } = backend([issue('bw-old', 'open', { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'a' })]);
    await fileRedMain(b, ['t1'], 'c', 'a');
    assert.strictEqual(created.length, 0);
    assert.deepStrictEqual(meta, [
      ['bw-old', META_RED_COMMIT, 'c'],
      ['bw-old', META_RED_SINCE, 'a'],
    ]);
  });

  test('a new bead is born with one acceptance criterion: its test passes on main, checked by the run log (bw-ndcu)', async () => {
    const { b, created } = backend([]);
    await fileRedMain(b, ['t1'], 'b', 'a');
    assert.strictEqual(
      created[0].acceptanceCriteria,
      '"t1" passes on main. Checked by: the first scheduled run of its tier after the fix merges shows it with no failure in test-results/runs.jsonl.',
    );
  });

  test('an open bead found again with no criteria gets the criterion; one with criteria keeps them (bw-ndcu)', async () => {
    const bare = { ...issue('bw-bare', 'open', { [META_RED_TEST]: 't1' }) };
    const kept = { ...issue('bw-kept', 'open', { [META_RED_TEST]: 't2' }), acceptanceCriteria: 'Mine.' };
    const { b, created, texts } = backend([bare, kept]);
    await fileRedMain(b, ['t1', 't2'], 'c', 'a');
    assert.strictEqual(created.length, 0);
    assert.deepStrictEqual(texts, [['bw-bare', 'acceptanceCriteria', redMainAcceptance('t1')]]);
  });

  test('a closed bead for the same test is not reused: failing again is a new regression', async () => {
    const { b, created } = backend([issue('bw-done', 'closed', { [META_RED_TEST]: 't1' })]);
    await fileRedMain(b, ['t1'], 'c', undefined);
    assert.strictEqual(created.length, 1);
    assert.match(created[0].description ?? '', /no green run recorded yet/);
  });
});

suite('closeFixedRedMain (bw-xbqv)', () => {
  const issue = (id: string, status: string, metadata: Record<string, unknown>): Issue => ({ id, title: id, status, priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata });
  function backend(issues: Issue[]) {
    const closed: [string, string][] = [];
    const b: CloseRedMainBackend = { list: async () => issues, close: async (id, reason) => void closed.push([id, reason]) };
    return { b, closed };
  }
  const ctx = { tier: 'scripts', source: 'interval', sha: 'abc1234' };

  test('a green run of the tier closes the open red-main bead of that tier, naming tier, source and commit', async () => {
    const { b, closed } = backend([issue('bw-red', 'open', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'scripts' })]);
    assert.deepStrictEqual(await closeFixedRedMain(b, { failingTests: [], failedCommands: [] }, ctx), ['bw-red']);
    assert.strictEqual(closed.length, 1);
    assert.strictEqual(closed[0][0], 'bw-red');
    assert.match(closed[0][1], /scripts/);
    assert.match(closed[0][1], /interval/);
    assert.match(closed[0][1], /abc1234/);
  });

  test('a bead whose test still fails in the run stays open; one that no longer fails closes', async () => {
    const { b, closed } = backend([
      issue('bw-still', 'open', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'scripts' }),
      issue('bw-fixed', 'open', { [META_RED_TEST]: 't2', [META_RED_TIER]: 'scripts' }),
    ]);
    await closeFixedRedMain(b, { failingTests: ['t1'], failedCommands: ['npm run test:scripts'] }, ctx);
    assert.deepStrictEqual(closed.map((c) => c[0]), ['bw-fixed']);
  });

  test('a bead of another tier, an unstamped bead with no known tier, and a closed bead are left alone', async () => {
    const { b, closed } = backend([
      issue('bw-other', 'open', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'integration' }),
      issue('bw-legacy', 'open', { [META_RED_TEST]: 't1' }),
      issue('bw-done', 'closed', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'scripts' }),
    ]);
    await closeFixedRedMain(b, { failingTests: [], failedCommands: [] }, ctx);
    assert.deepStrictEqual(closed, []);
    await closeFixedRedMain(b, { failingTests: [], failedCommands: [] }, ctx, () => undefined);
    assert.deepStrictEqual(closed, [], 'a tier that cannot be told is not guessed');
  });

  // bw-bvud: beads filed before bw-xbqv carry no red_main_tier.
  test('an unstamped bead is stamped from its test\'s tier, then closed by a passing run of that tier', async () => {
    const stamped: [string, string, string][] = [];
    const issues = [issue('bw-old', 'open', { [META_RED_TEST]: 't1' }), issue('bw-else', 'open', { [META_RED_TEST]: 't2' })];
    const closed: string[] = [];
    const b: CloseRedMainBackend = { list: async () => issues, close: async (id) => void closed.push(id), setMetadata: async (id, k, v) => void stamped.push([id, k, v]) };
    const history = [
      { command: 'npm run test:scripts', failingTests: ['t1'] },
      { command: 'npm run test:kit', failingTests: ['t2'] },
    ];
    const tiers = [
      { name: 'scripts', commands: ['npm run test:scripts'] },
      { name: 'kit', commands: ['npm run test:kit'] },
    ];
    const ids = await closeFixedRedMain(b, { failingTests: [], failedCommands: [] }, ctx, (t) => tierOfTest(t, history, tiers));
    assert.deepStrictEqual(ids, ['bw-old']);
    assert.deepStrictEqual(closed, ['bw-old']);
    assert.deepStrictEqual(stamped, [['bw-old', META_RED_TIER, 'scripts'], ['bw-else', META_RED_TIER, 'kit']]);
  });

  test('tierOfTest uses the latest failing run, and names no tier for an unknown test or an ambiguous command', () => {
    const tiers = [
      { name: 'a', commands: ['npm test'] },
      { name: 'b', commands: ['npm run x'] },
      { name: 'c', commands: ['npm run x'] },
    ];
    assert.strictEqual(tierOfTest('t', [{ command: 'npm run x', failingTests: ['t'] }, { command: 'npm test', failingTests: ['t'] }], tiers), 'a');
    assert.strictEqual(tierOfTest('never', [{ command: 'npm test', failingTests: ['t'] }], tiers), undefined);
    assert.strictEqual(tierOfTest('t', [{ command: 'npm run x', failingTests: ['t'] }], tiers), undefined);
  });

  test('a command that failed without naming a test proves nothing: nothing closes', async () => {
    const { b, closed } = backend([issue('bw-red', 'open', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'scripts' })]);
    await closeFixedRedMain(b, { failingTests: [], failedCommands: ['npm run compile'] }, ctx);
    assert.deepStrictEqual(closed, []);
  });

  test('bw-nstj: with the runner\'s passing names, only a bead whose test is named passing closes', async () => {
    const { b, closed } = backend([
      issue('bw-passed', 'open', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'scripts' }),
      issue('bw-unseen', 'open', { [META_RED_TEST]: 'renamed', [META_RED_TIER]: 'scripts' }),
      issue('bw-fails', 'open', { [META_RED_TEST]: 't3', [META_RED_TIER]: 'scripts' }),
    ]);
    const ids = await closeFixedRedMain(b, { failingTests: ['t3'], failedCommands: ['npm run test:scripts'], passingTests: ['t1', 't2'] }, ctx);
    assert.deepStrictEqual(ids, ['bw-passed']);
    assert.deepStrictEqual(closed.map((c) => c[0]), ['bw-passed']);
  });

  test('fileRedMain stamps the tier on the bead it files or updates', async () => {
    const meta: [string, string, string][] = [];
    const b: RedMainBackend = {
      list: async () => [issue('bw-old', 'open', { [META_RED_TEST]: 't2' })],
      create: async (input) => ({ id: 'bw-new', title: input.title, status: 'open', priority: 2, issueType: 'bug', labels: [], dependencies: [] }),
      setMetadata: async (id, k, v) => void meta.push([id, k, v]),
      updateText: async () => undefined,
    };
    await fileRedMain(b, ['t1', 't2'], 'b', 'a', 'scripts');
    assert.ok(meta.some((m) => m[0] === 'bw-new' && m[1] === META_RED_TIER && m[2] === 'scripts'));
    assert.ok(meta.some((m) => m[0] === 'bw-old' && m[1] === META_RED_TIER && m[2] === 'scripts'));
  });

  test('IntervalChecks hands every finished run to settle, green or red', async () => {
    const settled: [IntervalRun, string][] = [];
    const runs: IntervalRun[] = [{ failingTests: [], failedCommands: [] }, { failingTests: ['t1'], failedCommands: ['x'] }];
    let tip = 'a';
    let clock = 0;
    const checks = new IntervalChecks({
      commands: () => ['x'],
      intervalMinutes: () => 30,
      mainTip: async () => tip,
      run: async () => runs.shift() as IntervalRun,
      file: async () => undefined,
      settle: async (run, sha) => void settled.push([run, sha]),
      state: { get: async () => ({}), set: async () => undefined },
      now: () => clock,
    });
    await checks.tick();
    tip = 'b';
    clock += 31 * MIN;
    await checks.tick();
    assert.deepStrictEqual(settled.map((s) => s[1]), ['a', 'b']);
  });
});

suite('intervalChecks fixForwardRedMain (bw-zwmx.2)', () => {
  const issue = (id: string, status: string, metadata: Record<string, unknown>, dependencies: Issue['dependencies'] = []): Issue => ({
    id,
    title: id,
    status,
    priority: 2,
    issueType: 'bug',
    labels: [],
    dependencies,
    metadata,
  });
  function backend(issues: Issue[]) {
    const deps: [string, string, string][] = [];
    const notes: [string, string][] = [];
    const b: FixForwardBackend = {
      list: async () => issues,
      addDependency: async (id, on, type) => void deps.push([id, on, type]),
      appendNotes: async (id, text) => void notes.push([id, text]),
    };
    return { b, deps, notes };
  }
  const red = { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c', [META_RED_SINCE]: 'a', [META_CULPRIT_COMMIT]: 'b', [META_CULPRIT_BEAD]: 'bw-culprit' };

  test('under fixForward the red-main bead gets a relation to culprit_bead and the bisect result in its notes; nothing is created', async () => {
    const { b, deps, notes } = backend([issue('bw-red', 'open', red)]);
    await fixForwardRedMain(b, ['t1']);
    assert.deepStrictEqual(deps, [['bw-red', 'bw-culprit', 'caused-by']]);
    assert.strictEqual(notes.length, 1);
    assert.strictEqual(notes[0][0], 'bw-red');
    assert.match(notes[0][1], /bw-culprit/);
    assert.match(notes[0][1], /\bb\b/, 'names the culprit commit');
    assert.match(notes[0][1], /a\.\.c/, 'names the range searched');
    assert.ok(!('create' in b), 'the backend it is given cannot create a revert bead');
  });

  test('a bead already related to its culprit is left alone: a later run does not repeat the relation or the note', async () => {
    const { b, deps, notes } = backend([issue('bw-red', 'open', red, [{ dependsOnId: 'bw-culprit', type: 'caused-by' }])]);
    await fixForwardRedMain(b, ['t1']);
    assert.deepStrictEqual(deps, []);
    assert.deepStrictEqual(notes, []);
  });

  test('no culprit_bead (no range, or a commit no bead landed): nothing to relate, nothing written', async () => {
    const noBead = { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c', [META_RED_SINCE]: 'a', [META_CULPRIT_COMMIT]: 'b' };
    const { b, deps, notes } = backend([issue('bw-red', 'open', noBead)]);
    await fixForwardRedMain(b, ['t1']);
    assert.deepStrictEqual(deps, []);
    assert.deepStrictEqual(notes, []);
  });

  test('only the beads for the titles just filed, and only open ones', async () => {
    const { b, deps } = backend([issue('bw-other', 'open', { ...red, [META_RED_TEST]: 't2' }), issue('bw-done', 'closed', red)]);
    await fixForwardRedMain(b, ['t1']);
    assert.deepStrictEqual(deps, []);
  });
});

suite('fileIntervalStateStore (bw-ebra)', () => {
  test('round-trips the state, and a missing or unreadable file reads as none', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-interval-state-'));
    try {
      const file = path.join(dir, 'sub', 'state.json');
      const store = fileIntervalStateStore(file);
      assert.deepStrictEqual(await store.get(), {});
      await store.set({ lastRunSha: 'a', lastGreenSha: 'a', lastCheckAt: 5 });
      assert.deepStrictEqual(await store.get(), { lastRunSha: 'a', lastGreenSha: 'a', lastCheckAt: 5 });
      fs.writeFileSync(file, 'not json');
      assert.deepStrictEqual(await store.get(), {});
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
