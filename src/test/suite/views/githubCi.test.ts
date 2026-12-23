import * as assert from 'assert';
import { CI_RUNS_WITH_JOBS, CI_SLOW_REREAD_MS, CiWatcher, classifyGhFailure, ghCiHost, parseJobs, parseRunList, type CiHost, type CiReading } from '../../../dispatch/githubCi';
import { backgroundRunRows, rowDescription, splitFailed, stepDescription } from '../../../views/backgroundRunsModel';
import { ciChecksForMerge, ciRunsForBead, githubCiRows, isCiStep } from '../../../views/githubCiModel';

// bw-uwjy: GitHub CI runs appear beside Beadweaver's own, from recorded `gh` output.

const NOW = Date.parse('2026-12-08T12:00:00Z');

/** `gh run list --json ...`, as recorded. */
const RUN_LIST = JSON.stringify([
  { databaseId: 301, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.com/o/r/actions/runs/301', headBranch: 'main', headSha: 'aaa111', createdAt: '2026-12-08T11:40:00Z', updatedAt: '2026-12-08T11:46:00Z' },
  { databaseId: 302, name: 'CI', workflowName: 'CI', status: 'in_progress', conclusion: '', url: 'https://github.com/o/r/actions/runs/302', headBranch: 'bead/bw-abcd', headSha: 'bbb222', createdAt: '2026-12-08T11:55:00Z', updatedAt: '2026-12-08T11:57:00Z' },
  { databaseId: 303, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/303', headBranch: 'main', headSha: 'ccc333', createdAt: '2026-12-08T10:00:00Z', updatedAt: '2026-12-08T10:05:00Z' },
  { databaseId: 304, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/304', headBranch: 'someone-elses-pr', headSha: 'ddd444', createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T09:05:00Z' },
  { databaseId: 305, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/305', headBranch: 'bead/bw-abcd', headSha: 'eee555', createdAt: '2026-12-08T09:30:00Z', updatedAt: '2026-12-08T09:35:00Z' },
]);

/** `gh run view <id> --json jobs`, as recorded: one failed run's jobs, and a running run's. */
const JOBS: Record<string, string> = {
  '301': JSON.stringify({
    jobs: [
      { databaseId: 9001, name: 'build', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/301/job/9001', startedAt: '2026-12-08T11:40:10Z', completedAt: '2026-12-08T11:42:10Z' },
      { databaseId: 9002, name: 'test', status: 'completed', conclusion: 'failure', url: 'https://github.com/o/r/actions/runs/301/job/9002', startedAt: '2026-12-08T11:42:20Z', completedAt: '2026-12-08T11:45:20Z' },
      { databaseId: 9003, name: 'lint', status: 'completed', conclusion: 'skipped', url: 'https://github.com/o/r/actions/runs/301/job/9003', startedAt: '0001-01-01T00:00:00Z', completedAt: '0001-01-01T00:00:00Z' },
    ],
  }),
  '302': JSON.stringify({
    jobs: [
      { databaseId: 9101, name: 'build', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/302/job/9101', startedAt: '2026-12-08T11:55:10Z', completedAt: '2026-12-08T11:56:10Z' },
      { databaseId: 9102, name: 'test', status: 'in_progress', conclusion: '', url: 'https://github.com/o/r/actions/runs/302/job/9102', startedAt: '2026-12-08T11:56:20Z', completedAt: '0001-01-01T00:00:00Z' },
    ],
  }),
};

const ok = (stdout: string) => ({ code: 0, stdout, stderr: '' });

/** A `run` that answers `gh run list` and `gh run view` from the recorded output, and logs each call. */
function recordedGh(calls: string[] = []) {
  return async (_cmd: string, args: string[]) => {
    calls.push(args.join(' '));
    if (args[0] === 'run' && args[1] === 'list') return ok(RUN_LIST);
    if (args[0] === 'run' && args[1] === 'view' && args.includes('--json')) return ok(JOBS[args[2]] ?? '{"jobs":[]}');
    return { code: 1, stdout: '', stderr: 'unexpected call' };
  };
}

async function read(): Promise<CiReading> {
  return ghCiHost(() => '/repo', recordedGh()).runs();
}

suite('github ci run rows (bw-uwjy)', () => {
  test('parses recorded gh output into runs with their jobs, and maps GitHub status and conclusion to a state', async () => {
    const runs = parseRunList(RUN_LIST);
    assert.deepStrictEqual(runs.map((r) => [r.id, r.state]), [[301, 'failed'], [302, 'running'], [303, 'passed'], [304, 'passed'], [305, 'passed']]);
    const jobs = parseJobs(JOBS['301']);
    assert.deepStrictEqual(jobs.map((j) => [j.name, j.state]), [['build', 'passed'], ['test', 'failed'], ['lint', 'passed']]);
    assert.strictEqual(jobs[2].startedAt, undefined, 'GitHub\'s zero time for a job that never started is not a time');
  });

  test('a CI run on main is a GitHub CI row with its state, and expands to its jobs as steps', async () => {
    const { rows } = githubCiRows(await read(), 'main', NOW);
    const failed = rows.find((r) => r.id === 'ci:301');
    assert.ok(failed, 'the failed run on main is listed');
    assert.strictEqual(failed.kind, 'GitHub CI');
    assert.strictEqual(failed.state, 'failed');
    assert.strictEqual(failed.bead, undefined);
    assert.deepStrictEqual(failed.steps?.map((s) => [s.command, s.state]), [['build', 'done'], ['test', 'failed'], ['lint', 'done']]);
    assert.strictEqual(failed.stepWords, 'failed at step 2 of 3: test');
    assert.strictEqual(rowDescription(failed), 'CI · failed in 6m · failed at step 2 of 3: test');
    assert.strictEqual(stepDescription(failed.steps![1]), 'failed · 3m');
    assert.strictEqual(failed.ci?.url, 'https://github.com/o/r/actions/runs/301');
  });

  test('a running run says which job it is on, and rows from other branches are left out', async () => {
    const { rows } = githubCiRows(await read(), 'main', NOW);
    const running = rows.find((r) => r.id === 'ci:302')!;
    assert.strictEqual(running.state, 'running');
    assert.strictEqual(rowDescription(running), 'CI · running 5m · step 2 of 2: test');
    assert.ok(!rows.some((r) => r.id === 'ci:304'), "someone else's branch is not Beadweaver's");
  });

  test('the Checks view lists GitHub CI rows beside Beadweaver\'s own, running ones first', async () => {
    const { rows: ci } = githubCiRows(await read(), 'main', NOW);
    const all = backgroundRunRows({ now: NOW, slots: [], finished: [], redMainTests: new Set(), priority: 'balanced', ciRows: ci });
    assert.deepStrictEqual(all.map((r) => r.id), ['ci:302', 'ci:301', 'ci:303']);
  });

  test('a failed job is the step Open Log fetches; its other jobs open their page', async () => {
    const { rows } = githubCiRows(await read(), 'main', NOW);
    const steps = rows.find((r) => r.id === 'ci:301')!.steps!;
    assert.ok(steps.every(isCiStep));
    const failedJob = steps.find((s) => s.state === 'failed')!;
    assert.strictEqual(isCiStep(failedJob) && failedJob.jobId, 9002);
  });
});

suite('github ci cancelled jobs (bw-xqev)', () => {
  // As gh reports a cancelled run: a job still queued for a runner has a startedAt (when it was queued) and no steps.
  const CANCELLED = JSON.stringify({
    jobs: [
      { databaseId: 1, name: 'ran', status: 'completed', conclusion: 'cancelled', startedAt: '2026-12-08T11:20:00Z', completedAt: '2026-12-08T11:45:00Z', steps: [{ startedAt: '2026-12-08T11:20:01Z', completedAt: '2026-12-08T11:45:00Z' }] },
      { databaseId: 2, name: 'queued', status: 'completed', conclusion: 'cancelled', startedAt: '2026-12-08T11:20:00Z', completedAt: '2026-12-08T11:35:00Z', steps: [] },
    ],
  });
  const steps = () => {
    const run = { id: 401, name: 'CI', state: 'stopped' as const, url: 'https://github.com/o/r/actions/runs/401', branch: 'main', sha: 'fff', createdAt: '2026-12-08T11:20:00Z', jobs: parseJobs(CANCELLED) };
    return githubCiRows({ ok: true, runs: [run] }, 'main', NOW).rows[0].steps!;
  };

  test('a job that never started reads not run, with no duration', () => {
    assert.strictEqual(steps()[1].durationMs, undefined);
    assert.strictEqual(stepDescription(steps()[1]), 'not run');
  });

  test('a job cancelled partway reads cancelled and how long it ran', () => {
    assert.strictEqual(stepDescription(steps()[0]), 'cancelled · 25m');
  });
});

suite('github ci no runner (bw-fkms)', () => {
  type Job = [name: string, conclusion: string, steps: number];
  const RAN: Job = ['unit-linux', 'success', 7];
  const UNSTARTED: Job = ['script-tests (macos-latest)', 'cancelled', 0];

  const listed = (id: number, conclusion: string) => ({ databaseId: id, workflowName: 'CI', status: 'completed', conclusion, url: `https://github.com/o/r/actions/runs/${id}`, headBranch: 'main', headSha: `sha${id}`, createdAt: '2026-12-08T11:00:00Z', updatedAt: '2026-12-08T11:15:00Z' });
  // As `gh run view --json jobs` reports run 51431260564: a job nobody ran has a startedAt, a conclusion of cancelled and no steps.
  const jobsJson = (jobs: Job[]) =>
    JSON.stringify({ jobs: jobs.map(([name, conclusion, n], i) => ({ databaseId: i + 1, name, status: 'completed', conclusion, startedAt: '2026-12-08T11:00:00Z', completedAt: '2026-12-08T11:15:00Z', steps: Array.from({ length: n }, () => ({})) })) });

  function gh(runs: Array<{ id: number; conclusion: string; jobs: Job[] }>, calls: string[] = []) {
    return ghCiHost(() => '/repo', async (_cmd, args) => {
      calls.push(args.join(' '));
      if (args[1] === 'list') return ok(JSON.stringify(runs.map((r) => listed(r.id, r.conclusion))));
      return ok(jobsJson(runs.find((r) => String(r.id) === args[2])!.jobs));
    });
  }

  async function row(conclusion: string, jobs: Job[]) {
    return githubCiRows(await gh([{ id: 1, conclusion, jobs }]).runs(), 'main', NOW).rows[0];
  }

  test('a run red only because jobs got no runner reads no runner, not failed', async () => {
    const r = await row('failure', [RAN, UNSTARTED]);
    assert.strictEqual(r.state, 'no-runner');
    assert.match(rowDescription(r), /^CI · no runner/);
    assert.ok(!rowDescription(r).includes('failed'), rowDescription(r));
    assert.deepStrictEqual(splitFailed([r]).failed, [], 'it is not in the Failed group');
  });

  // Each of the next three pairs the case with its control: the same run without the deciding fact reads no runner.
  test('a run where a job ran and failed still reads failed, though others got no runner', async () => {
    const r = await row('failure', [['unit-linux', 'failure', 7], UNSTARTED]);
    assert.strictEqual(r.state, 'failed');
    assert.match(rowDescription(r), /failed/);
    assert.strictEqual((await row('failure', [RAN, UNSTARTED])).state, 'no-runner');
  });

  test('a job cancelled after it started does not count as no runner', async () => {
    assert.strictEqual((await row('failure', [RAN, ['slow', 'cancelled', 3], UNSTARTED])).state, 'failed');
    assert.strictEqual((await row('failure', [RAN, ['slow', 'cancelled', 0], UNSTARTED])).state, 'no-runner');
  });

  test('a run stopped by a person or a newer push still reads stopped', async () => {
    const r = await row('cancelled', [RAN, UNSTARTED]);
    assert.strictEqual(r.state, 'stopped');
    assert.match(rowDescription(r), /stopped/);
    assert.strictEqual((await row('failure', [RAN, UNSTARTED])).state, 'no-runner');
  });

  test('a failed run older than the newest ones also has its jobs read, once', async () => {
    const calls: string[] = [];
    const passed = Array.from({ length: CI_RUNS_WITH_JOBS }, (_, i) => ({ id: i + 10, conclusion: 'success', jobs: [RAN] }));
    const host = gh([...passed, { id: 99, conclusion: 'failure', jobs: [RAN, UNSTARTED] }], calls);
    const first = await host.runs();
    await host.runs();
    assert.strictEqual(first.ok && first.runs.find((r) => r.id === 99)?.noRunner, true);
    assert.strictEqual(calls.filter((c) => c.startsWith('run view 99 ')).length, 1);
  });
});

suite('github ci row age (bw-drtw)', () => {
  const day = (at: Date) => at.toLocaleDateString([], { month: 'short', day: 'numeric' });

  async function failedOnMain(now: Date): Promise<string> {
    return rowDescription(githubCiRows(await read(), 'main', now.getTime()).rows.find((r) => r.id === 'ci:301')!);
  }

  /** The row's run ended at 2026-12-08T11:46:00Z; `days` later on the local calendar, at the given local time. */
  const localDaysLater = (days: number, hours = 12, minutes = 0): Date => {
    const ran = new Date('2026-12-08T11:46:00Z');
    return new Date(ran.getFullYear(), ran.getMonth(), ran.getDate() + days, hours, minutes);
  };

  test('a row from before today says the date it ran', async () => {
    const date = day(new Date('2026-12-08T11:46:00Z'));
    assert.strictEqual(await failedOnMain(localDaysLater(3)), `CI · failed in 6m · ${date} · failed at step 2 of 3: test`);
  });

  test('a row from a minute past local midnight ago is already from before today', async () => {
    assert.ok((await failedOnMain(localDaysLater(1, 0, 1))).includes(day(new Date('2026-12-08T11:46:00Z'))));
  });

  test('a row from an earlier year says the year too', async () => {
    const date = new Date('2026-12-08T11:46:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    assert.ok((await failedOnMain(localDaysLater(400))).includes(date));
  });

  test('a row from today reads as before', async () => {
    assert.strictEqual(await failedOnMain(localDaysLater(0, 23, 59)), 'CI · failed in 6m · failed at step 2 of 3: test');
  });

  test("the date is the one in the user's time zone, not UTC's", async () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      // 10:24 PM on Dec 17 in the user's zone, already Dec 18 in UTC.
      const at = '2026-12-18T06:24:00Z';
      const reading: CiReading = { ok: true, runs: [{ id: 1, name: 'CI', state: 'failed', url: '', branch: 'main', sha: 'a', createdAt: at, updatedAt: at, jobs: [] }] };
      const words = rowDescription(githubCiRows(reading, 'main', Date.parse('2026-12-21T22:00:00Z')).rows[0]);
      const pacific = new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' });
      assert.strictEqual(words, `CI · failed in 0s · ${pacific}`);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

suite('github ci on a bead (bw-uwjy)', () => {
  test("a run on a bead's branch is in that bead's runs, newest first, and no other bead's", async () => {
    const reading = await read();
    const mine = ciRunsForBead(reading, 'bw-abcd', NOW);
    assert.deepStrictEqual(mine.map((r) => [r.id, r.state, r.bead]), [['ci:302', 'running', 'bw-abcd'], ['ci:305', 'passed', 'bw-abcd']]);
    assert.deepStrictEqual(ciRunsForBead(reading, 'bw-zzzz', NOW), []);
    assert.deepStrictEqual(mine[0].steps?.map((s) => s.command), ['build', 'test'], 'its jobs expand as steps');
  });

  test('the Merge screen lists them only where the project requires GitHub\'s checks', async () => {
    const reading = await read();
    assert.deepStrictEqual(ciChecksForMerge(reading, 'bw-abcd', true, NOW).map((r) => r.id), ['ci:302', 'ci:305']);
    assert.deepStrictEqual(ciChecksForMerge(reading, 'bw-abcd', false, NOW), []);
  });

  test('the Checks view also lists a bead branch run, with its bead', async () => {
    const { rows } = githubCiRows(await read(), 'main', NOW);
    assert.strictEqual(rows.find((r) => r.id === 'ci:302')?.bead, 'bw-abcd');
  });
});

suite('github ci unavailable (bw-uwjy)', () => {
  const failing = (code: number, stderr: string) => ghCiHost(() => '/repo', async () => ({ code, stdout: '', stderr }));

  test('gh not installed reads as a row saying so, with no rows and nothing thrown', async () => {
    const reading = await failing(-1, 'spawn gh ENOENT').runs();
    assert.strictEqual(reading.ok, false);
    const { rows, notice } = githubCiRows(reading, 'main', NOW);
    assert.deepStrictEqual(rows, []);
    assert.strictEqual(notice, 'GitHub CI: gh is not installed');
  });

  test('gh signed out reads as a row saying so', async () => {
    const reading = await failing(4, 'To get started with GitHub CLI, please run:  gh auth login').runs();
    assert.strictEqual(githubCiRows(reading, 'main', NOW).notice, 'GitHub CI: gh is signed out (gh auth login)');
  });

  test('any other failure is named in the row, not thrown', async () => {
    const reading = await failing(1, 'could not resolve host\nmore').runs();
    assert.strictEqual(githubCiRows(reading, 'main', NOW).notice, 'GitHub CI: could not be read (could not resolve host)');
    assert.deepStrictEqual(classifyGhFailure(1, ''), { why: 'unreadable', message: 'gh exited 1' });
  });

  test('a host that throws is still a reading, not an error message', async () => {
    const reading = await ghCiHost(() => '/repo', async () => { throw new Error('boom'); }).runs();
    assert.deepStrictEqual(reading, { ok: false, why: 'unreadable', message: 'boom' });
  });

  test('nothing has been read yet: no rows and no notice', () => {
    assert.deepStrictEqual(githubCiRows(undefined, 'main', NOW), { rows: [] });
  });
});

suite('github ci idle (bw-uwjy)', () => {
  /** A host that counts each read: one read is one `runs()` call, i.e. one burst of network calls. */
  function countingHost(reading: CiReading) {
    const host: CiHost & { reads: number } = {
      reads: 0,
      async runs() {
        host.reads++;
        return reading;
      },
      async failedLog() {
        return { ok: true, text: '' };
      },
    };
    return host;
  }

  test('with nothing read yet, a tick makes no network call', async () => {
    const host = countingHost({ ok: true, runs: [] });
    const watcher = new CiWatcher(host);
    assert.strictEqual(await watcher.tick(), false);
    assert.strictEqual(host.reads, 0);
  });

  test('when every run is finished, ticks make no network call however many pass', async () => {
    const host = countingHost(await read().then((r) => ({ ok: true as const, runs: r.ok ? r.runs.filter((x) => x.state !== 'running') : [] })));
    const watcher = new CiWatcher(host);
    await watcher.refresh();
    assert.strictEqual(host.reads, 1, 'the user asked once');
    for (let i = 0; i < 10; i++) {
      assert.strictEqual(await watcher.tick(), false);
    }
    assert.strictEqual(host.reads, 1);
  });

  test('when gh is unavailable, ticks make no network call either', async () => {
    const host = countingHost({ ok: false, why: 'gh-missing', message: 'x' });
    const watcher = new CiWatcher(host);
    await watcher.refresh();
    await watcher.tick();
    assert.strictEqual(host.reads, 1);
  });

  test('while a run is unfinished a tick reads, and stops reading once it finishes', async () => {
    const runs = await read().then((r) => (r.ok ? r.runs : []));
    const running = runs.filter((r) => r.state === 'running');
    const finished = running.map((r) => ({ ...r, state: 'passed' as const }));
    const answers: CiReading[] = [{ ok: true, runs: running }, { ok: true, runs: running }, { ok: true, runs: finished }];
    let n = 0;
    const host: CiHost & { reads: number } = {
      reads: 0,
      async runs() {
        host.reads++;
        return answers[Math.min(n++, answers.length - 1)];
      },
      async failedLog() {
        return { ok: true, text: '' };
      },
    };
    const watcher = new CiWatcher(host);
    await watcher.refresh();
    assert.strictEqual(watcher.waiting(), true);
    assert.strictEqual(await watcher.tick(), true);
    assert.strictEqual(await watcher.tick(), true);
    assert.strictEqual(watcher.waiting(), false);
    assert.strictEqual(await watcher.tick(), false);
    assert.strictEqual(host.reads, 3);
  });

  test('a visible view reads when main moves, until the new head has a run (bw-txze)', async () => {
    const run = (sha: string) => ({ id: 1, name: 'ci', sha, branch: 'main', state: 'passed' as const, url: '' }) as unknown as CiReading & object;
    const first: CiReading = { ok: true, runs: [run('aaa1111') as never] };
    const second: CiReading = { ok: true, runs: [run('aaa1111') as never, run('bbb2222') as never] };
    const answers: CiReading[] = [first, first, second];
    let n = 0;
    const host: CiHost & { reads: number } = {
      reads: 0,
      async runs() {
        host.reads++;
        return answers[Math.min(n++, answers.length - 1)];
      },
      async failedLog() {
        return { ok: true, text: '' };
      },
    };
    const watcher = new CiWatcher(host, undefined, () => 0);
    await watcher.refresh();
    let head = 'aaa1111';
    const view = { visible: true, mainHead: async () => head };
    assert.strictEqual(await watcher.tick(view), false, 'main has not moved');
    head = 'bbb2222';
    assert.strictEqual(await watcher.tick(view), true, 'main moved: read at once');
    assert.strictEqual(await watcher.tick(view), true, 'GitHub did not list the new run yet: read again');
    assert.strictEqual(await watcher.tick(view), false, 'the new head has its run: stop');
    assert.strictEqual(host.reads, 3);
  });

  test('a visible view with every run finished re-reads after five minutes (bw-txze)', async () => {
    const host = countingHost({ ok: true, runs: [] });
    let now = 0;
    const watcher = new CiWatcher(host, undefined, () => now);
    await watcher.refresh();
    now = CI_SLOW_REREAD_MS - 1;
    assert.strictEqual(await watcher.tick({ visible: true }), false);
    now = CI_SLOW_REREAD_MS;
    assert.strictEqual(await watcher.tick({ visible: true }), true);
    assert.strictEqual(host.reads, 2);
    assert.strictEqual(await watcher.tick({ visible: true }), false, 'the clock restarts at each read');
  });

  test('a hidden view makes no GitHub call, whatever is unfinished, moved or old (bw-txze)', async () => {
    const host = countingHost({ ok: true, runs: [{ id: 1, name: 'ci', sha: 'a', branch: 'main', state: 'running', url: '' } as never] });
    let now = 0;
    const watcher = new CiWatcher(host, undefined, () => now);
    await watcher.refresh();
    now = 10 * CI_SLOW_REREAD_MS;
    let head = 'a';
    const view = { visible: false, mainHead: async () => head };
    await watcher.tick(view);
    head = 'b';
    assert.strictEqual(await watcher.tick(view), false);
    assert.strictEqual(host.reads, 1);
  });

  test('concurrent refreshes share one read', async () => {
    const host = countingHost({ ok: true, runs: [] });
    const watcher = new CiWatcher(host);
    await Promise.all([watcher.refresh(), watcher.refresh(), watcher.refresh()]);
    assert.strictEqual(host.reads, 1);
  });
});
