import * as assert from 'assert';
import type { CiRun } from '../../../dispatch/githubCi';
import type { RunRecord } from '../../../dispatch/runRecord';
import { backgroundRunRows, splitFailed, type RunRow } from '../../../views/backgroundRunsModel';
import { mainCondition, mainDescription, redMainBeadsOf, redTestDescription, type RedMainBead } from '../../../views/mainCondition';
import { mainStatusSegment } from '../../../views/mainStatus';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const HOUR = 3_600_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const HEAD = 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111';
const OLDER = 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222';

const record = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
  check: 'shadow',
  source: 'shadow',
  beads: [],
  commit: HEAD,
  state: 'passed',
  startedAt: iso(NOW - 3 * HOUR - 60_000),
  endedAt: iso(NOW - 3 * HOUR),
  commands: [],
  log: `/runs/${o.id}.log`,
  ...o,
});

const red = (id: string, test: string, extra: Partial<RedMainBead> = {}): RedMainBead => ({ id, test, status: 'open', ...extra });

suite('main row (bw-dtux)', () => {
  const headRun = (sha: string, state: CiRun['state'], noRunner = false): CiRun => ({ id: 1, name: 'CI', state, url: '', branch: 'main', sha, createdAt: iso(NOW - HOUR), updatedAt: iso(NOW - HOUR), jobs: [], ...(noRunner ? { noRunner } : {}) });

  test('main row: a CI run red only for want of a runner says no runner, not red (bw-fkms)', () => {
    const c = mainCondition({ now: NOW, head: HEAD, records: [], redMain: [], ci: { runs: [headRun(HEAD, 'failed', true), { ...headRun(HEAD, 'passed'), name: 'Lint' }], branch: 'main' } });
    assert.strictEqual(mainDescription(c), 'no runner · GitHub CI did not check aaaa111');
    assert.strictEqual(mainStatusSegment(c, () => undefined), undefined, 'main red is not in the status bar');
  });

  test('main row: a failed CI run beside one with no runner is still red (bw-fkms)', () => {
    const say = (runs: CiRun[]) => mainDescription(mainCondition({ now: NOW, head: HEAD, records: [], redMain: [], ci: { runs, branch: 'main' } }));
    assert.strictEqual(say([headRun(HEAD, 'failed', true), headRun(HEAD, 'failed')]), 'red · GitHub CI failed · no bead is fixing it yet');
    assert.strictEqual(say([headRun(HEAD, 'failed', true)]), 'no runner · GitHub CI did not check aaaa111');
  });

  test('main row: an older commit with no runner does not end a green streak (bw-fkms)', () => {
    const at = (r: CiRun, hours: number): CiRun => ({ ...r, createdAt: iso(NOW - hours * HOUR), updatedAt: iso(NOW - hours * HOUR) });
    const oldest = at(headRun('cccc3333', 'passed'), 5);
    const c = mainCondition({ now: NOW, head: HEAD, records: [], redMain: [], ci: { runs: [headRun(HEAD, 'passed'), at(headRun(OLDER, 'failed', true), 3), oldest], branch: 'main' } });
    assert.strictEqual(mainDescription(c), 'green since cccc333 · 5h 00m');
  });

  test('main row states: green since a commit and for how long, checking, red with a count, not checked since a commit', () => {
    const green = mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'g1' })], redMain: [] });
    assert.strictEqual(mainDescription(green), 'green since aaaa111 · 3h 00m');

    // the streak starts after the last failure: the failed run at -9h and the pass at -6h are not what "since" names
    const streak = mainCondition({
      now: NOW,
      head: HEAD,
      records: [
        record({ id: 'f', state: 'failed', commit: OLDER, endedAt: iso(NOW - 9 * HOUR) }),
        record({ id: 'p1', commit: OLDER, endedAt: iso(NOW - 6 * HOUR) }),
        record({ id: 'p2', commit: HEAD, endedAt: iso(NOW - HOUR) }),
      ],
      redMain: [],
    });
    assert.strictEqual(mainDescription(streak), 'green since bbbb222 · 6h 00m');

    const live = record({
      id: 'live',
      check: 'interval',
      source: 'interval',
      state: 'running',
      startedAt: iso(NOW - 60_000),
      endedAt: undefined,
      planned: ['npm run compile', 'npm test'],
      commands: [
        { command: 'npm run compile', startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 30_000), exitCode: 0 },
        { command: 'npm test', startedAt: iso(NOW - 30_000) },
      ],
    });
    assert.strictEqual(mainDescription(mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'g1' }), live], redMain: [] })), 'checking · Scheduled check step 2 of 2');

    const two = mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'g1' })], redMain: [red('bw-r1', 'a test'), red('bw-r2', 'b test')] });
    assert.strictEqual(mainDescription(two), 'red · 2 tests · no bead is fixing it yet');
    assert.strictEqual(mainDescription(mainCondition({ now: NOW, head: HEAD, records: [], redMain: [red('bw-r1', 'a test')] })), 'red · 1 test · no bead is fixing it yet');

    assert.strictEqual(mainDescription(mainCondition({ now: NOW, head: 'cccc3333cccc3333', records: [record({ id: 'g1' })], redMain: [] })), 'not checked since aaaa111');
    assert.strictEqual(mainDescription(mainCondition({ now: NOW, head: HEAD, records: [], redMain: [] })), 'not checked yet');
  });

  test('main row when red: says what is happening, and lists each failing test with its Red main bead and culprit bead', () => {
    const search = record({
      id: 'search',
      check: 'culprit',
      source: 'culprit',
      state: 'running',
      startedAt: iso(NOW - 60_000),
      endedAt: undefined,
      commit: undefined,
      commands: [
        { command: 'test 1111111', startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 40_000), exitCode: 0 },
        { command: 'test 2222222', startedAt: iso(NOW - 40_000), endedAt: iso(NOW - 20_000), exitCode: 1 },
        { command: 'test 3333333', startedAt: iso(NOW - 20_000) },
      ],
    });
    const tests = [red('bw-r1', 'merges a clean branch'), red('bw-r2', 'prunes stale worktrees', { culpritBead: 'bw-kdnq', culpritCommit: HEAD })];
    const finding = mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'fail', state: 'failed' }), search], redMain: tests });
    assert.strictEqual(mainDescription(finding), 'red · 2 tests · finding the culprit (step 3 of 3)');

    const fixing = mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'fail', state: 'failed' })], redMain: [red('bw-r1', 'a', { status: 'in_progress' }), red('bw-r2', 'b')] });
    assert.strictEqual(mainDescription(fixing), 'red · 2 tests · bw-r1 is fixing it');

    assert.ok(finding.state === 'red');
    assert.deepStrictEqual(finding.tests.map((t) => [t.test, redTestDescription(t)]), [
      ['merges a clean branch', 'Red main bead bw-r1 · culprit not found yet'],
      ['prunes stale worktrees', 'Red main bead bw-r2 · culprit bw-kdnq'],
    ]);
  });

  test('main row when red: a failed check with no Red main bead filed yet still reads red, and open beads come from their metadata', () => {
    const c = mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'fail', state: 'failed' })], redMain: [] });
    assert.strictEqual(mainDescription(c), 'red · Post-merge check failed · no bead is fixing it yet');
    const beads = redMainBeadsOf([
      { id: 'bw-r1', status: 'open', metadata: { red_main_test: 't1', culprit_commit: HEAD, culprit_bead: 'bw-k' } },
      { id: 'bw-r2', status: 'closed', metadata: { red_main_test: 't2' } },
      { id: 'bw-x', status: 'open', metadata: {} },
    ]);
    assert.deepStrictEqual(beads, [{ id: 'bw-r1', test: 't1', status: 'open', culpritCommit: HEAD, culpritBead: 'bw-k' }]);
  });

  test('status bar main red segment exists only while red, and is one action that shows the Checks view', () => {
    let shown = 0;
    const redCondition = mainCondition({ now: NOW, head: HEAD, records: [], redMain: [red('bw-r1', 'a')] });
    const segment = mainStatusSegment(redCondition, () => void shown++);
    assert.strictEqual(segment?.text, 'main red');
    segment?.actions?.[0].run();
    assert.strictEqual(shown, 1);
    for (const c of [
      mainCondition({ now: NOW, head: HEAD, records: [record({ id: 'g' })], redMain: [] }),
      mainCondition({ now: NOW, head: HEAD, records: [], redMain: [] }),
    ]) {
      assert.strictEqual(mainStatusSegment(c, () => undefined), undefined);
    }
  });

  const ciRun = (state: CiRun['state'], o: Partial<CiRun> = {}): CiRun => ({
    id: 1,
    name: 'CI',
    state,
    url: 'https://github.test/run/1',
    branch: 'main',
    sha: HEAD,
    createdAt: iso(NOW - HOUR - 60_000),
    updatedAt: iso(NOW - HOUR),
    jobs: [],
    ...o,
  });
  // The last local check is days old and covered an older commit: without CI the row reads `not checked since`.
  const stale = record({ id: 'stale', commit: OLDER, startedAt: iso(NOW - 100 * HOUR), endedAt: iso(NOW - 99 * HOUR) });
  const withCi = (runs: CiRun[], records: RunRecord[] = [stale]) => mainCondition({ now: NOW, head: HEAD, records, redMain: [], ci: { runs, branch: 'main' } });

  test('main row and GitHub CI: checking while a CI run is going on main\'s latest commit', () => {
    assert.strictEqual(mainDescription(withCi([ciRun('running')])), 'checking · GitHub CI');
    assert.strictEqual(mainDescription(withCi([ciRun('waiting')], [])), 'checking · GitHub CI');
    // a run on another branch or an older commit is not a check of main's latest commit
    assert.strictEqual(mainDescription(withCi([ciRun('running', { branch: 'bead/bw-x' })])), 'not checked since bbbb222');
    assert.strictEqual(mainDescription(withCi([ciRun('running', { sha: OLDER })])), 'not checked since bbbb222');
  });

  test('main row and GitHub CI: green since the commit once the CI run passes', () => {
    assert.strictEqual(mainDescription(withCi([ciRun('passed')])), 'green since aaaa111 · 1h 00m');
    // the streak runs back over earlier commits CI passed on, and stops at a failed one
    const earlier = (state: CiRun['state'], sha: string, hours: number): CiRun => ciRun(state, { id: hours, sha, createdAt: iso(NOW - hours * HOUR - 60_000), updatedAt: iso(NOW - hours * HOUR) });
    const c = 'cccc3333cccc3333cccc3333cccc3333cccc3333';
    assert.strictEqual(mainDescription(withCi([ciRun('passed'), earlier('passed', OLDER, 5), earlier('failed', c, 8)])), 'green since bbbb222 · 5h 00m');
    // nor does the streak reach back past a failed check on this machine
    const failedHere = record({ id: 'f', state: 'failed', commit: c, endedAt: iso(NOW - 3 * HOUR) });
    assert.strictEqual(mainDescription(withCi([ciRun('passed'), earlier('passed', OLDER, 5)], [failedHere])), 'green since aaaa111 · 1h 00m');
    // a cancelled run says nothing either way
    assert.strictEqual(mainDescription(withCi([ciRun('stopped')])), 'not checked since bbbb222');
  });

  test('main row and GitHub CI: red once the CI run fails, whatever else is still going', () => {
    assert.strictEqual(mainDescription(withCi([ciRun('failed')])), 'red · GitHub CI failed · no bead is fixing it yet');
    assert.strictEqual(mainDescription(withCi([ciRun('failed'), ciRun('running', { id: 2, name: 'Nightly' })])), 'red · GitHub CI failed · no bead is fixing it yet');
    // one workflow passing does not make the commit green while another is still going
    assert.strictEqual(mainDescription(withCi([ciRun('passed'), ciRun('running', { id: 2, name: 'Nightly' })])), 'checking · GitHub CI');
    // a check on this machine that failed on the same commit stays red when CI passes
    assert.strictEqual(mainDescription(withCi([ciRun('passed')], [record({ id: 'fail', state: 'failed' })])), 'red · Post-merge check failed · no bead is fixing it yet');
  });

  const row = (o: Partial<RunRow> & { id: string }): RunRow =>({ state: 'failed', kind: 'Scheduled check', what: 'integration', at: NOW - 60_000, ...o });

  test('failed group: a failed run leaves when a later run of the same check on the same target passes', () => {
    const failed = row({ id: 'f1' });
    const sameLater = row({ id: 'p1', state: 'passed', at: NOW });
    assert.deepStrictEqual(splitFailed([failed]).failed.map((r) => r.id), ['f1']);
    assert.deepStrictEqual(splitFailed([sameLater, failed]).failed.map((r) => r.id), []);
    // a pass of another check, another tier or another bead does not clear it
    for (const other of [row({ id: 'o1', state: 'passed', at: NOW, kind: 'Re-check' }), row({ id: 'o2', state: 'passed', at: NOW, what: 'unit' }), row({ id: 'o3', state: 'passed', at: NOW, bead: 'bw-x' })]) {
      assert.deepStrictEqual(splitFailed([other, failed]).failed.map((r) => r.id), ['f1'], other.id);
    }
    // an earlier pass does not clear a later failure
    assert.deepStrictEqual(splitFailed([failed, row({ id: 'old', state: 'passed', at: NOW - 3_600_000 })]).failed.map((r) => r.id), ['f1']);
  });

  test('failed group: a failed run leaves when its bead is merged or closed, and the rest keep their order', () => {
    const forBead = row({ id: 'f2', bead: 'bw-aaaa' });
    const other = row({ id: 'f3', bead: 'bw-bbbb' });
    const running = row({ id: 'r1', state: 'running' });
    const { failed, rest } = splitFailed([forBead, other, running], new Set(['bw-aaaa']));
    assert.deepStrictEqual(failed.map((r) => r.id), ['f3']);
    assert.deepStrictEqual(rest.map((r) => r.id), ['f2', 'r1']);
  });

  test('failed group: a culprit search is one row, and the commits it tested leave no rows of their own', () => {
    const search = record({
      id: 'search',
      check: 'culprit',
      source: 'culprit',
      commit: undefined,
      startedAt: iso(NOW - 120_000),
      endedAt: iso(NOW - 10_000),
      commands: [
        { command: 'test 1111111', startedAt: iso(NOW - 120_000), endedAt: iso(NOW - 60_000), exitCode: 0 },
        { command: 'test 2222222', startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 10_000), exitCode: 1 },
      ],
    });
    const rows = backgroundRunRows({
      now: NOW,
      slots: [],
      redMainTests: new Set(),
      priority: 'balanced',
      records: [search],
      finished: [
        { id: 'a', endedAt: NOW - 60_000, tier: 'unit', command: 'npm test', source: 'interval', beads: [], durationMs: 1, passed: 3, failed: 0, failingTests: [] },
        { id: 'b', endedAt: NOW - 10_000, tier: 'unit', command: 'npm test', source: 'interval', beads: [], durationMs: 1, passed: 2, failed: 1, failingTests: ['t'] },
      ],
    });
    assert.deepStrictEqual(rows.map((r) => [r.kind, r.state, r.steps?.length]), [['Culprit search', 'passed', 2]]);
  });
});
