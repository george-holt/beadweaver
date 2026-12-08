import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { META_CULPRIT_LOGS, META_CULPRIT_RUNS, META_RED_LOG, META_RED_RUN } from '../../../dispatch/conventions';
import { bisectCulprits, BisectDeps, CulpritBackend, locateCulprits } from '../../../dispatch/culprit';
import { fileRedMain, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST, RedMainBackend } from '../../../dispatch/intervalChecks';
import { redMainRunIds } from '../../../dispatch/runProtection';
import { listRuns, pruneRuns, RunHandle, runLogPath } from '../../../dispatch/runRecord';

// bw-tbws: every run keeps a record and a full log; Red main beads and culprits name the logs; old logs go by a stated rule.

const DAY = 24 * 60 * 60 * 1000;

suite('run record without test results (bw-tbws)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runs-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a compile error: the command fails, and the run still leaves a record and a log with the output', async () => {
    const run = new RunHandle(dir, { check: 'queue', source: 'queue', beads: ['bw-x'], commit: 'abc123' });
    await run.command('npm run compile', async (onOutput) => {
      onOutput('src/a.ts(1,1): error TS2304: Cannot find name');
      return { exitCode: 2, output: 'src/a.ts(1,1): error TS2304: Cannot find name' };
    });
    run.finishFromCommands();
    const [record] = await listRuns(dir);
    assert.strictEqual(record.state, 'failed');
    assert.strictEqual(record.commit, 'abc123');
    assert.strictEqual(record.source, 'queue');
    assert.deepStrictEqual(record.beads, ['bw-x']);
    assert.strictEqual(record.commands[0].command, 'npm run compile');
    assert.strictEqual(record.commands[0].exitCode, 2);
    assert.ok(record.commands[0].startedAt && record.commands[0].endedAt, 'the command has its times');
    const log = fs.readFileSync(record.log, 'utf8');
    assert.ok(log.includes('$ npm run compile') && log.includes('error TS2304') && log.includes('[exit 2'), log);
  });

  test('a command that cannot start is logged, recorded as exit -1, and the run fails', async () => {
    const run = new RunHandle(dir, { check: 'baseline', source: 'baseline' });
    await assert.rejects(run.command('nope', async () => Promise.reject(new Error('spawn failed'))), /spawn failed/);
    run.finish('failed');
    const [record] = await listRuns(dir);
    assert.strictEqual(record.commands[0].exitCode, -1);
    assert.ok(fs.readFileSync(record.log, 'utf8').includes('spawn failed'));
  });

  test('output the runner kept but did not stream (a timeout line) is still in the log', async () => {
    const run = new RunHandle(dir, { check: 'queue', source: 'queue' });
    await run.command('slow', async (onOutput) => {
      onOutput('partial');
      return { exitCode: -1, output: 'partial\ncommand timed out after 5 ms and was killed' };
    });
    assert.ok(fs.readFileSync(run.logPath, 'utf8').includes('command timed out after 5 ms'));
  });
});

suite('red main bead names its run log (bw-tbws)', () => {
  function issue(id: string, metadata: Record<string, string>, status = 'open'): Issue {
    return { id, title: id, status, priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata } as Issue;
  }

  test('a filed bead carries the id and log path of the run that filed it', async () => {
    const meta: [string, string, string][] = [];
    const backend = {
      list: async () => [],
      create: async () => issue('bw-red', {}),
      setMetadata: async (id: string, k: string, v: string) => void meta.push([id, k, v]),
      updateText: async () => undefined,
    } as unknown as RedMainBackend;
    await fileRedMain(backend, ['t1'], 'sha1', undefined, 'interval', { runId: 'r-1', logPath: '/g/runs/r-1.log' });
    assert.ok(meta.some(([id, k, v]) => id === 'bw-red' && k === META_RED_RUN && v === 'r-1'));
    assert.ok(meta.some(([id, k, v]) => id === 'bw-red' && k === META_RED_LOG && v === '/g/runs/r-1.log'));
  });

  test('a culprit names the logs of the steps that decided it: the culprit commit and the last good one before it', async () => {
    const commits = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
    const d: BisectDeps = {
      commits: async () => commits,
      run: async (sha) => ({
        failingTests: commits.indexOf(sha) >= commits.indexOf('c5') ? ['t1'] : [],
        failedCommands: [],
        runId: `run-${sha}`,
        logPath: `/g/runs/run-${sha}.log`,
      }),
    };
    const meta: [string, string, string][] = [];
    const b: CulpritBackend = {
      list: async () => [issue('bw-red', { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c8', [META_RED_SINCE]: 'c0' })],
      setMetadata: async (id, k, v) => void meta.push([id, k, v]),
    };
    await locateCulprits(b, d, ['npm test'], ['t1']);
    const runs = meta.find(([, k]) => k === META_CULPRIT_RUNS)?.[2] ?? '';
    const logs = meta.find(([, k]) => k === META_CULPRIT_LOGS)?.[2] ?? '';
    assert.deepStrictEqual(runs.split(','), ['run-c4', 'run-c5']);
    assert.deepStrictEqual(logs.split(','), ['/g/runs/run-c4.log', '/g/runs/run-c5.log']);
  });

  test('the bisect reports no decided steps for a run with no record, and still finds the culprit', async () => {
    const decided = new Map();
    const d: BisectDeps = { commits: async () => ['c1', 'c2'], run: async (sha) => ({ failingTests: sha === 'c2' ? ['t'] : [], failedCommands: [] }) };
    const found = await bisectCulprits(d, ['x'], 'c0', 'c2', ['t'], decided);
    assert.strictEqual(found.get('t'), 'c2');
    assert.deepStrictEqual(decided.get('t')?.map((r: { runId?: string }) => r.runId), [undefined]);
  });

  test('an open red-main bead protects its run and its culprit steps; a closed one protects nothing', () => {
    const ids = redMainRunIds([
      issue('a', { [META_RED_TEST]: 't', [META_RED_RUN]: 'r-filed', [META_CULPRIT_RUNS]: 'r-1,r-2' }),
      issue('b', { [META_RED_TEST]: 't2', [META_RED_RUN]: 'r-closed' }, 'closed'),
      issue('c', { [META_RED_RUN]: 'r-not-red-main' }),
    ]);
    assert.deepStrictEqual([...ids].sort(), ['r-1', 'r-2', 'r-filed']);
  });
});

suite('run log pruning (bw-tbws)', () => {
  let dir: string;
  const NOW = Date.parse('2026-12-08T12:00:00Z');
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-prune-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** Writes a record and a log of `bytes` bytes. */
  function put(id: string, check: string, state: string, ageMs: number, bytes = 10): void {
    const startedAt = new Date(NOW - ageMs).toISOString();
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, check, source: check, beads: [], state, startedAt, commands: [], log: runLogPath(dir, id) }));
    fs.writeFileSync(path.join(dir, `${id}.log`), 'x'.repeat(bytes));
  }
  const left = (): string[] => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

  test('the latest 20 runs of each check stay; older green runs of it go', async () => {
    for (let i = 0; i < 25; i++) {
      put(`a${String(i).padStart(2, '0')}`, 'a', 'passed', (30 - i) * DAY);
    }
    put('b00', 'b', 'passed', 40 * DAY);
    const removed = await pruneRuns(dir, { now: NOW });
    assert.deepStrictEqual(removed.sort(), ['a00', 'a01', 'a02', 'a03', 'a04']);
    assert.ok(left().includes('b00'), 'another check keeps its own latest');
  });

  test('a failed run of the last 14 days stays beyond the 20; an older failed one goes', async () => {
    for (let i = 0; i < 22; i++) {
      put(`ok${String(i).padStart(2, '0')}`, 'a', 'passed', (100 - i) * 60_000);
    }
    put('fresh-red', 'a', 'failed', 13 * DAY);
    put('old-red', 'a', 'failed', 15 * DAY);
    await pruneRuns(dir, { now: NOW });
    assert.ok(left().includes('fresh-red'));
    assert.ok(!left().includes('old-red'));
  });

  test('a run still running, and a run an open red-main bead points at, are never removed', async () => {
    for (let i = 0; i < 22; i++) {
      put(`n${String(i).padStart(2, '0')}`, 'a', 'passed', (i + 1) * 60_000);
    }
    put('live', 'a', 'running', 3 * 60 * 60 * 1000);
    put('pointed', 'a', 'passed', 90 * DAY);
    await pruneRuns(dir, { now: NOW, protectedIds: new Set(['pointed']) });
    assert.ok(left().includes('live'));
    assert.ok(left().includes('pointed'));
  });

  test('a run marked running for over a day is a dead host\'s: it is pruned like any other', async () => {
    put('ghost', 'a', 'running', 3 * DAY);
    for (let i = 0; i < 20; i++) {
      put(`n${String(i).padStart(2, '0')}`, 'a', 'passed', (i + 1) * 60_000);
    }
    await pruneRuns(dir, { now: NOW });
    assert.ok(!left().includes('ghost'));
  });

  test('over the size limit, the oldest unprotected runs go first, and protected ones stay whatever the size', async () => {
    put('r1', 'a', 'passed', 3 * DAY, 400);
    put('r2', 'a', 'passed', 2 * DAY, 400);
    put('r3', 'a', 'passed', 1 * DAY, 400);
    put('keep', 'a', 'passed', 4 * DAY, 400);
    const size = (id: string): number => ['json', 'log'].reduce((n, ext) => n + fs.statSync(path.join(dir, `${id}.${ext}`)).size, 0);
    // room for exactly the protected run and the newest one
    const removed = await pruneRuns(dir, { now: NOW, maxBytes: size('keep') + size('r3'), protectedIds: new Set(['keep']) });
    assert.deepStrictEqual(removed.sort(), ['r1', 'r2']);
    assert.deepStrictEqual(left(), ['keep', 'r3']);
  });

  test('removing a run removes its record and its log', async () => {
    put('gone', 'a', 'passed', 90 * DAY);
    await pruneRuns(dir, { now: NOW, keepLatest: 0 });
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });
});
