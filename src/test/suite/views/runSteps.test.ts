import * as assert from 'assert';
import { RunHandle, listRuns, type RunRecord } from '../../../dispatch/runRecord';
import { runSteps } from '../../../dispatch/runSteps';
import { backgroundRunRows, rowDescription, stepDescription } from '../../../views/backgroundRunsModel';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// bw-gtzc: a run shows its steps and which one it is on.

const NOW = Date.parse('2026-12-08T12:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

const record = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
  check: 'verify',
  source: 'verify',
  beads: ['bw-aaaa'],
  state: 'running',
  startedAt: iso(NOW - 200_000),
  commands: [],
  log: `/runs/${o.id}.log`,
  ...o,
});

const cmd = (command: string, from: number, to: number | undefined, exitCode?: number, logLine?: number) => ({
  command,
  startedAt: iso(NOW - from),
  ...(to !== undefined ? { endedAt: iso(NOW - to) } : {}),
  ...(exitCode !== undefined ? { exitCode } : {}),
  ...(logLine !== undefined ? { logLine } : {}),
});

const base = { now: NOW, slots: [], finished: [], redMainTests: new Set<string>(), priority: 'balanced' as const };
const plan = ['npm ci', 'npm run compile', 'npm test', 'npm run lint', 'npm run build'];

suite('run step rows (bw-gtzc)', () => {
  test('a live run lists its steps in order: done, running, waiting, each with its duration', () => {
    const rec = record({
      id: 'live',
      planned: plan,
      commands: [cmd('npm ci', 190_000, 150_000, 0, 1), cmd('npm run compile', 150_000, 100_000, 0, 4), cmd('npm test', 100_000, undefined, undefined, 9)],
    });
    const steps = runSteps(rec, NOW);
    assert.deepStrictEqual(steps.map((s) => [s.n, s.command, s.state]), [
      [1, 'npm ci', 'done'],
      [2, 'npm run compile', 'done'],
      [3, 'npm test', 'running'],
      [4, 'npm run lint', 'waiting'],
      [5, 'npm run build', 'waiting'],
    ]);
    assert.deepStrictEqual(steps.map((s) => s.durationMs), [40_000, 50_000, 100_000, undefined, undefined]);
    assert.deepStrictEqual(steps.map((s) => s.logLine), [1, 4, 9, undefined, undefined]);
    assert.strictEqual(stepDescription(steps[0]), 'done · 40s');
    assert.strictEqual(stepDescription(steps[3]), 'waiting');
  });

  test('a failed run marks the failing step failed and the steps after it not run', () => {
    const rec = record({
      id: 'red',
      state: 'failed',
      endedAt: iso(NOW - 10_000),
      planned: plan.slice(0, 4),
      commands: [cmd('npm ci', 190_000, 150_000, 0), cmd('npm run compile', 150_000, 100_000, 2)],
    });
    assert.deepStrictEqual(runSteps(rec, NOW).map((s) => s.state), ['done', 'failed', 'not-run', 'not-run']);
    assert.strictEqual(stepDescription(runSteps(rec, NOW)[3]), 'not run');
  });

  test('without a plan the steps are the commands that ran', () => {
    const rec = record({ id: 'np', state: 'passed', endedAt: iso(NOW - 1000), commands: [cmd('a', 3000, 2000, 0), cmd('b', 2000, 1000, 0)] });
    assert.deepStrictEqual(runSteps(rec, NOW).map((s) => [s.command, s.state]), [['a', 'done'], ['b', 'done']]);
  });

  test('a planned step the run skipped does not shift the ones after it', () => {
    const rec = record({ id: 'skip', state: 'passed', endedAt: iso(NOW - 1000), planned: ['a', 'b', 'c'], commands: [cmd('a', 3000, 2000, 0), cmd('c', 2000, 1000, 0)] });
    assert.deepStrictEqual(runSteps(rec, NOW).map((s) => s.state), ['done', 'not-run', 'done']);
  });

  test('the row carries the steps from its record', () => {
    const rows = backgroundRunRows({ ...base, records: [record({ id: 'r', planned: ['x', 'y'], commands: [cmd('x', 5000, undefined)] })] });
    assert.deepStrictEqual(rows[0].steps?.map((s) => s.state), ['running', 'waiting']);
  });
});

suite('run row description (bw-gtzc)', () => {
  test('a running run says which step it is on and how many there are', () => {
    const rec = record({
      id: 'live',
      planned: plan,
      commands: [cmd('npm ci', 190_000, 150_000, 0), cmd('npm run compile', 150_000, 100_000, 0), cmd('npm test', 100_000, undefined)],
    });
    const [row] = backgroundRunRows({ ...base, records: [rec] });
    assert.match(rowDescription(row), /step 3 of 5: npm test/);
    assert.match(rowDescription(row), /running 3m/);
  });

  test('a run between two commands is on the next step', () => {
    const rec = record({ id: 'gap', planned: ['a', 'b'], commands: [cmd('a', 5000, 1000, 0)] });
    const [row] = backgroundRunRows({ ...base, records: [rec] });
    assert.match(rowDescription(row), /step 2 of 2: b/);
  });

  test('a failed run names the step that failed', () => {
    const rec = record({
      id: 'red',
      state: 'failed',
      endedAt: iso(NOW - 10_000),
      planned: plan,
      commands: [cmd('npm ci', 190_000, 150_000, 0), cmd('npm run compile', 150_000, 100_000, 0), cmd('npm test', 100_000, 10_000, 1)],
    });
    const [row] = backgroundRunRows({ ...base, records: [rec] });
    assert.match(rowDescription(row), /failed in/);
    assert.match(rowDescription(row), /failed at step 3 of 5: npm test/);
  });

  test('a passed run adds no step words', () => {
    const rec = record({ id: 'ok', state: 'passed', endedAt: iso(NOW - 10_000), planned: ['a'], commands: [cmd('a', 5000, 1000, 0)] });
    const [row] = backgroundRunRows({ ...base, records: [rec] });
    assert.doesNotMatch(rowDescription(row), /step/);
  });
});

suite('could not run (bw-gtzc)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-couldnot-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a command that cannot start makes the row read "could not run" with the reason, not "failed"', async () => {
    const run = new RunHandle(dir, { check: 'verify', source: 'verify', beads: ['bw-aaaa'] });
    run.plan(['nope']);
    await assert.rejects(run.command('nope', async () => Promise.reject(new Error('spawn ENOENT'))), /ENOENT/);
    run.couldNotRun('ignored: the command already said why');
    const [rec] = await listRuns(dir);
    assert.strictEqual(rec.state, 'failed');
    assert.match(rec.couldNotRun ?? '', /nope: spawn ENOENT/);
    const [row] = backgroundRunRows({ ...base, now: Date.now(), records: [rec] });
    assert.match(rowDescription(row), /could not run: nope: spawn ENOENT/);
    assert.doesNotMatch(rowDescription(row), /failed/);
  });

  test('a run that never got to its commands (the checkout failed) says why', async () => {
    const run = new RunHandle(dir, { check: 'baseline', source: 'baseline' });
    run.plan(['npm test']);
    run.couldNotRun('git worktree add failed: bad revision');
    const [rec] = await listRuns(dir);
    const [row] = backgroundRunRows({ ...base, now: Date.now(), records: [rec] });
    assert.match(rowDescription(row), /could not run: git worktree add failed: bad revision/);
    assert.deepStrictEqual(row.steps?.map((s) => s.state), ['not-run']);
  });

  test('a command that ran and exited non-zero is failed, not could not run', async () => {
    const run = new RunHandle(dir, { check: 'verify', source: 'verify' });
    await run.command('npm test', async () => ({ exitCode: 1, output: 'x' }));
    run.finishFromCommands();
    const [rec] = await listRuns(dir);
    const [row] = backgroundRunRows({ ...base, now: Date.now(), records: [rec] });
    assert.match(rowDescription(row), /failed in/);
    assert.doesNotMatch(rowDescription(row), /could not run/);
  });

  test('each step records the log line its command starts on', async () => {
    const run = new RunHandle(dir, { check: 'verify', source: 'verify' });
    await run.command('one', async (o) => {
      o('a\nb\n');
      return { exitCode: 0, output: 'a\nb\n' };
    });
    await run.command('two', async () => ({ exitCode: 0, output: '' }));
    const [rec] = await listRuns(dir);
    const lines = fs.readFileSync(rec.log, 'utf8').split('\n');
    for (const c of rec.commands) {
      assert.strictEqual(lines[(c.logLine ?? 0) - 1], `$ ${c.command}`);
    }
  });
});
