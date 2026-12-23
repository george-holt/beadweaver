import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CreateIssueInput, Issue } from '../../../backend/types';
import { respondToRedMain } from '../../../dispatch/autoRevert';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT, META_RED_COMMIT, META_RED_LOG, META_RED_RUN, META_RED_TEST, META_RED_TIER } from '../../../dispatch/conventions';
import { CiHost, CiJob, CiReading, CiRun, CiState } from '../../../dispatch/githubCi';
import { closeFixedRedMain, fileRedMain, IntervalState } from '../../../dispatch/intervalChecks';
import { MAIN_CI_TIER, MainCiWatch, mainCiTitle, recordSoleCulprit } from '../../../dispatch/mainCiWatch';

// bw-pwhm: main's GitHub CI is read after a merge and on a timer; a red run files a red-main bead per failing job, a green run
// closes the ones it shows fixed, and nothing is asked of Merge or of the githubCi setting.

const job = (id: number, name: string, state: CiState): CiJob => ({ id, name, state });
const run = (id: number, state: CiState, jobs: CiJob[], over: Partial<CiRun> = {}): CiRun => ({
  id,
  name: 'CI',
  state,
  url: `https://github.com/o/r/actions/runs/${id}`,
  branch: 'main',
  sha: 'tip1',
  createdAt: '2026-12-16T00:00:00Z',
  jobs,
  ...over,
});

function harness(opts: { reading: () => CiReading; issues?: Issue[]; mode?: 'revert' | 'fixForward'; commits?: string[]; tip?: string; state?: IntervalState }) {
  const issues: Issue[] = opts.issues ?? [];
  const created: CreateIssueInput[] = [];
  const closed: [string, string][] = [];
  const meta = new Map<string, Record<string, unknown>>();
  const related: [string, string, string][] = [];
  const notes: string[] = [];
  const backend = {
    list: async () => issues.map((i) => ({ ...i, metadata: { ...i.metadata, ...meta.get(i.id) }, dependencies: [...i.dependencies, ...related.filter((r) => r[0] === i.id).map((r) => ({ issueId: r[0], dependsOnId: r[1], type: r[2] }))] }) as Issue),
    create: async (input: CreateIssueInput) => {
      const issue: Issue = { id: `bw-new${created.length + 1}`, title: input.title, status: 'open', priority: input.priority, issueType: input.issueType, labels: [], dependencies: [], metadata: {} };
      created.push(input);
      issues.push(issue);
      return issue;
    },
    setMetadata: async (id: string, k: string, v: string) => {
      meta.set(id, { ...meta.get(id), [k]: v });
      const i = issues.find((x) => x.id === id);
      if (i) {
        i.metadata = { ...i.metadata, [k]: v };
      }
    },
    updateText: async () => undefined,
    close: async (id: string, reason: string) => {
      closed.push([id, reason]);
      const i = issues.find((x) => x.id === id);
      if (i) {
        i.status = 'closed';
      }
    },
    addDependency: async (a: string, b: string, t: string) => void related.push([a, b, t]),
    appendNotes: async (_id: string, n: string) => void notes.push(n),
  };
  let state: IntervalState = { ...opts.state };
  let clock = 0;
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pwhm-'));
  let reads = 0;
  const host: CiHost = {
    runs: async () => opts.reading(),
    runsOfCommit: async () => {
      reads++;
      return opts.reading();
    },
    failedLog: async (runId, jobId) => ({ ok: true, text: `FAIL log of run ${runId} job ${jobId}` }),
  };
  const watch = new MainCiWatch({
    host,
    mainTip: async () => opts.tip ?? 'tip1',
    mainBranch: () => 'main',
    file: async (titles, sha, since, r) => {
      await fileRedMain(backend as never, titles, sha, since, MAIN_CI_TIER, r);
      await recordSoleCulprit(backend as never, async () => opts.commits ?? [], titles);
      await respondToRedMain(opts.mode ?? 'fixForward', { backend } as never, titles);
    },
    settle: async (r, sha) => void (await closeFixedRedMain(backend as never, r, { tier: MAIN_CI_TIER, source: 'github-ci', sha })),
    logDir: () => logs,
    state: { get: async () => ({ ...state }), set: async (s) => void (state = { ...s }) },
    now: () => clock,
  });
  return { watch, created, closed, meta, related, notes, issues, logs, reads: () => reads, advance: (ms: number) => void (clock += ms), state: () => state };
}

const redReading = (): CiReading => ({ ok: true, runs: [run(7, 'failed', [job(71, 'kit-tests', 'failed'), job(72, 'script-tests', 'passed')])] });

suite('MainCiWatch (bw-pwhm)', () => {
  test('a red run on main files a red-main bead naming the failing job and its log', async () => {
    const h = harness({ reading: redReading });
    const tick = await h.watch.tick();
    assert.deepStrictEqual(tick, { kind: 'red', sha: 'tip1', titles: [mainCiTitle('CI', 'kit-tests')] });
    assert.strictEqual(h.created.length, 1);
    assert.strictEqual(h.created[0].title, 'Red main: GitHub CI: CI / kit-tests');
    const m = h.meta.get('bw-new1') ?? {};
    assert.strictEqual(m[META_RED_TEST], 'GitHub CI: CI / kit-tests');
    assert.strictEqual(m[META_RED_COMMIT], 'tip1');
    assert.strictEqual(m[META_RED_TIER], MAIN_CI_TIER);
    assert.strictEqual(m[META_RED_RUN], '7');
    assert.match(fs.readFileSync(String(m[META_RED_LOG]), 'utf8'), /FAIL log of run 7 job 71/);
  });

  test('a second red run on the same failing job files no second bead', async () => {
    const h = harness({ reading: redReading });
    await h.watch.tick();
    const second = harness({
      reading: () => ({ ok: true, runs: [run(9, 'failed', [job(91, 'kit-tests', 'failed')], { sha: 'tip2' })] }),
      issues: h.issues,
      tip: 'tip2',
    });
    await second.watch.tick();
    assert.strictEqual(h.created.length, 1);
    assert.strictEqual(second.created.length, 0);
    assert.strictEqual(second.meta.get('bw-new1')?.[META_RED_COMMIT], 'tip2', 'the open bead is moved to the new commit');
  });

  test('a green run on main closes the red-main beads it shows fixed, and only those', async () => {
    const issues: Issue[] = [
      { id: 'bw-fixed', title: 'x', status: 'open', priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata: { [META_RED_TEST]: mainCiTitle('CI', 'kit-tests'), [META_RED_TIER]: MAIN_CI_TIER } },
      { id: 'bw-local', title: 'y', status: 'open', priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata: { [META_RED_TEST]: 'a local test', [META_RED_TIER]: 'scripts' } },
    ];
    const h = harness({ issues, reading: () => ({ ok: true, runs: [run(8, 'passed', [job(81, 'kit-tests', 'passed')])] }) });
    assert.deepStrictEqual(await h.watch.tick(), { kind: 'green', sha: 'tip1' });
    assert.deepStrictEqual(h.closed.map((c) => c[0]), ['bw-fixed']);
    assert.strictEqual(h.state().lastGreenSha, 'tip1');
  });

  test('a cancelled run files nothing and closes nothing', async () => {
    const h = harness({ reading: () => ({ ok: true, runs: [run(5, 'stopped', [job(51, 'kit-tests', 'stopped')])] }) });
    assert.deepStrictEqual(await h.watch.tick(), { kind: 'cancelled', sha: 'tip1' });
    assert.strictEqual(h.created.length, 0);
    assert.strictEqual(h.closed.length, 0);
  });

  const noRunner = (id: number): CiRun => run(id, 'failed', [job(71, 'unit-linux', 'passed'), { ...job(72, 'kit-tests (macos)', 'stopped'), unstarted: true }], { noRunner: true });

  test('a run red only for want of a runner files no bead and is not green (bw-fkms)', async () => {
    const h = harness({ reading: () => ({ ok: true, runs: [noRunner(3), run(4, 'passed', [job(41, 'lint', 'passed')], { name: 'Lint' })] }), state: { lastGreenSha: 'tip0' } });
    assert.deepStrictEqual(await h.watch.tick(), { kind: 'no-runner', sha: 'tip1' });
    assert.strictEqual(h.created.length, 0);
    assert.strictEqual(h.state().lastGreenSha, 'tip0', 'what did not run was not shown green');
  });

  test('a run with no runner is read again after a wait, so a rerun is seen (bw-fkms)', async () => {
    let rerun = false;
    const h = harness({ reading: () => ({ ok: true, runs: [rerun ? run(3, 'passed', [job(72, 'kit-tests (macos)', 'passed')]) : noRunner(3)] }) });
    await h.watch.tick();
    rerun = true;
    assert.strictEqual((await h.watch.tick()).kind, 'no-runner');
    assert.strictEqual(h.reads(), 1, 'not asked again at once');
    h.advance(6 * 60_000);
    assert.strictEqual((await h.watch.tick()).kind, 'green');
  });

  test('a failed job beside a run with no runner is still red (bw-fkms)', async () => {
    const h = harness({ reading: () => ({ ok: true, runs: [noRunner(3), run(4, 'failed', [job(41, 'lint', 'failed')], { name: 'Lint' })] }) });
    assert.deepStrictEqual(await h.watch.tick(), { kind: 'red', sha: 'tip1', titles: [mainCiTitle('Lint', 'lint')] });
    assert.strictEqual(h.created.length, 1);
  });

  test('a run still going files nothing and is read again on the next tick', async () => {
    let state: CiState = 'running';
    const h = harness({ reading: () => ({ ok: true, runs: [run(6, state, [job(61, 'kit-tests', state)])] }) });
    assert.deepStrictEqual(await h.watch.tick(), { kind: 'pending', sha: 'tip1' });
    assert.strictEqual(h.created.length, 0);
    state = 'failed';
    assert.strictEqual((await h.watch.tick()).kind, 'red');
    assert.strictEqual(h.created.length, 1);
  });

  test('once main tip is settled GitHub is not asked again until main moves', async () => {
    const h = harness({ reading: redReading });
    await h.watch.tick();
    await h.watch.tick();
    assert.strictEqual(h.reads(), 1);
  });

  test('with onPostMergeFailure fixForward the filed bead becomes the fix bead of the one merge in range', async () => {
    const merged: Issue = { id: 'bw-culp', title: 'c', status: 'closed', priority: 2, issueType: 'task', labels: [], dependencies: [], metadata: { [META_MERGED_COMMIT]: 'abc' } };
    const h = harness({ reading: redReading, issues: [merged], commits: ['abc'], mode: 'fixForward', state: { lastGreenSha: 'tip0' } });
    await h.watch.tick();
    assert.strictEqual(h.meta.get('bw-new1')?.[META_CULPRIT_COMMIT], 'abc');
    assert.strictEqual(h.meta.get('bw-new1')?.[META_CULPRIT_BEAD], 'bw-culp');
    assert.deepStrictEqual(h.related, [['bw-new1', 'bw-culp', 'caused-by']]);
    assert.match(h.notes[0], /Fix forward/);
    assert.strictEqual(h.closed.length, 0, 'fixForward reverts nothing');
  });

  test('watching main takes no githubCi input: it runs with Merge not waiting for CI', async () => {
    // The watch's dependencies hold no project settings at all; a red main run is filed whatever `githubCi` says.
    const h = harness({ reading: redReading });
    assert.strictEqual((await h.watch.tick()).kind, 'red');
    assert.deepStrictEqual(h.watch.status(), { watching: true });
  });

  for (const [why, words] of [
    ['gh-missing', /not being watched.*gh is not installed/],
    ['signed-out', /not being watched.*signed out/],
  ] as const) {
    test(`with gh ${why}: nothing is filed, and the cockpit says main is not being watched`, async () => {
      const h = harness({ reading: () => ({ ok: false, why, message: 'x' }) });
      const tick = await h.watch.tick();
      assert.strictEqual(tick.kind, 'unwatched');
      assert.strictEqual(h.created.length, 0);
      assert.strictEqual(h.closed.length, 0);
      const status = h.watch.status();
      assert.strictEqual(status.watching, false);
      assert.match(status.watching ? '' : status.message, words);
    });
  }

  test('an unreadable gh is asked again only after the retry wait, and watching resumes when it works', async () => {
    let ok = false;
    const h = harness({ reading: () => (ok ? redReading() : { ok: false, why: 'signed-out', message: 'x' }) });
    await h.watch.tick();
    ok = true;
    assert.strictEqual((await h.watch.tick()).kind, 'unwatched', 'not asked again at once');
    h.advance(6 * 60_000);
    assert.strictEqual((await h.watch.tick()).kind, 'red');
    assert.deepStrictEqual(h.watch.status(), { watching: true });
  });
});
