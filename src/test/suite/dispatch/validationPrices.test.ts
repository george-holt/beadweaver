import * as assert from 'assert';
import { formatEvent } from '../../../dispatch/events';
import type { RunRecord } from '../../../dispatch/runRecord';
import { listPrices, PricePorts } from '../../../dispatch/validationPrices';
import type { Validation } from '../../../dispatch/validations';
import { runCli } from '../../../cli/bw';
import { FakeRepo } from '../../fakes/fakeRepo';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.13: `bw validate --list <bead>`, against fake ports (no git, no child process). */

const TABLE: Validation[] = [
  { name: 'unit', commands: ['npm run unit'], trigger: 'manual', agentMayRequest: true },
  { name: 'slow', commands: ['npm run slow'], trigger: 'manual', agentMayRequest: true },
  { name: 'gate', commands: ['npm test'], trigger: 'event', on: 'bead.merge-gate', agentMayRequest: true },
  { name: 'hidden', commands: ['x'], trigger: 'manual' },
];

const MIN = 60_000;
const T0 = Date.parse('2026-12-12T10:00:00.000Z');

function run(id: string, validation: string, state: 'passed' | 'failed', seconds: number, over: Partial<RunRecord> = {}): RunRecord {
  return {
    id, check: 'validate', source: 'validate', beads: ['bw-other'], state, validation,
    startedAt: new Date(T0).toISOString(), endedAt: new Date(T0 + seconds * 1000).toISOString(),
    commands: [], log: `/logs/${id}.log`, commit: `commit-${id}`, ...over,
  };
}

function ports(runs: RunRecord[], over: { files?: Record<string, string[]>; areas?: Record<string, string[]>; optionalRuns?: number; runsAtOnce?: number } = {}): PricePorts {
  return {
    table: () => TABLE,
    runs: async () => runs,
    beadFiles: async () => ['src/dispatch/a.ts'],
    runFiles: async (_wt, r) => over.files?.[r.id] ?? ['src/dispatch/b.ts'],
    areas: () => over.areas ?? { dispatch: ['src/dispatch/'], views: ['src/views/'] },
    loop: () => ({ optionalRuns: over.optionalRuns ?? 6, runsAtOnce: over.runsAtOnce ?? 2 }),
    now: () => T0 + 10 * MIN,
  };
}

async function backendWith(spent: Array<{ validation: string; state: 'passed' | 'failed' | 'stopped' | 'refused'; reused?: true }> = []): Promise<MemoryBackend> {
  const backend = new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]);
  for (const s of spent) {
    await backend.addComment('bw-v', formatEvent({ kind: 'validation', edge: 'result', validation: s.validation, state: s.state, ...(s.reused ? { reused: true as const } : {}) }, new Date(T0).toISOString()));
  }
  return backend;
}

const many = (validation: string, failed: number, passed: number, seconds = 120): RunRecord[] => [
  ...Array.from({ length: failed }, (_, i) => run(`${validation}-f${i}`, validation, 'failed', seconds)),
  ...Array.from({ length: passed }, (_, i) => run(`${validation}-p${i}`, validation, 'passed', seconds)),
];

suite('bw validate: prices (bw-tfwx.13)', () => {
  test('each validation shows its typical duration, the wait for a runner and how often it failed for the same areas', async () => {
    const runs = [...many('unit', 2, 8, 120), ...many('slow', 6, 4, 600)];
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports(runs), backend: await backendWith() });
    const unit = out.split('\n').find((l) => l.startsWith('unit'))!;
    const slow = out.split('\n').find((l) => l.startsWith('slow'))!;
    assert.match(unit, /typically 2m/);
    assert.match(unit, /wait: none/);
    assert.match(unit, /failed 2 of 10 \(20%\) for changes to dispatch/);
    assert.match(slow, /typically 10m/);
    assert.match(slow, /failed 6 of 10 \(60%\)/);
  });

  test('only runs that changed the same areas as the bead count toward the rate', async () => {
    const runs = many('unit', 5, 5);
    const files: Record<string, string[]> = {};
    runs.filter((r) => r.id.includes('-f')).forEach((r) => (files[r.id] = ['src/views/x.ts']));
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports(runs, { files }), backend: await backendWith() });
    // 5 passing runs touched src/dispatch/ like the bead; the 5 failures touched views only.
    assert.match(out.split('\n').find((l) => l.startsWith('unit'))!, /failed 0 of 5 \(0%\) for changes to dispatch/);
  });

  test('when every runner is busy the wait is the recent typical wait, otherwise none', async () => {
    const busy = [run('r1', 'unit', 'passed', 60, { state: 'running', endedAt: undefined, runnerWaitMs: 90_000 }), run('r2', 'unit', 'passed', 60, { state: 'running', endedAt: undefined, runnerWaitMs: 30_000 })];
    const done = [run('d1', 'unit', 'passed', 60, { runnerWaitMs: 120_000 })];
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports([...busy, ...done]), backend: await backendWith() });
    assert.match(out.split('\n').find((l) => l.startsWith('unit'))!, /wait: about 1m 30s \(runners busy\)/);
  });

  test('the bead is refused when it records no worktree', async () => {
    const backend = new MemoryBackend([{ ...queuedBead('bw-v', ''), metadata: {} }]);
    await assert.rejects(listPrices({ beadId: 'bw-v' }, { ...ports([]), backend }), /git_worktree_path/);
  });

  test('the verb is wired: bw validate --list <bead> prints the list; a validation named with --list is usage', async () => {
    const backend = await backendWith();
    const deps = { backend, workspaceFor: new FakeRepo().workspaceFor, commands: [], git: new FakeRepo().git, batchGit: new FakeRepo().batchGit, prices: { ...ports(many('unit', 1, 9)), backend } };
    const r = await runCli(['validate', '--list', 'bw-v'], deps);
    assert.strictEqual(r.exitCode, 0);
    assert.match(r.stdout, /^unit /m);
    const usage = await runCli(['validate', '--list'], deps);
    assert.strictEqual(usage.exitCode, 2);
  });
});

suite('bw validate: budget left (bw-tfwx.13)', () => {
  test('shows the optional runs left of the budget, counting only real runs of validations the gate does not require', async () => {
    const backend = await backendWith([
      { validation: 'unit', state: 'passed' },
      { validation: 'slow', state: 'failed' },
      { validation: 'unit', state: 'passed', reused: true }, // answered from a kept result: no run
      { validation: 'hidden', state: 'refused' }, // nothing ran
      { validation: 'gate', state: 'passed' }, // the gate requires it anyway: not optional
    ]);
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports([]), backend });
    assert.match(out, /optional runs left: 4 of 6/);
  });

  test('never shows a negative budget and says when it is spent', async () => {
    const backend = await backendWith([{ validation: 'unit', state: 'passed' }, { validation: 'unit', state: 'failed' }]);
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports([], { optionalRuns: 1 }), backend });
    assert.match(out, /optional runs left: 0 of 1/);
  });

  test('marks the validations the gate requires anyway, and lists no validation an agent may not ask for', async () => {
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports([]), backend: await backendWith() });
    assert.match(out.split('\n').find((l) => l.startsWith('gate'))!, /the gate requires it anyway/);
    assert.doesNotMatch(out.split('\n').find((l) => l.startsWith('unit'))!, /gate requires/);
    assert.doesNotMatch(out, /^hidden/m);
  });
});

suite('bw validate: too few results (bw-tfwx.13)', () => {
  test('a validation with fewer than five recorded results shows "too few results" in place of a rate', async () => {
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports(many('unit', 3, 1)), backend: await backendWith() });
    const unit = out.split('\n').find((l) => l.startsWith('unit'))!;
    assert.match(unit, /too few results/);
    assert.doesNotMatch(unit, /failed \d+ of/);
    assert.doesNotMatch(unit, /%/);
  });

  test('five results are enough for a rate; a validation never run says too few results too', async () => {
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports(many('unit', 1, 4)), backend: await backendWith() });
    assert.match(out.split('\n').find((l) => l.startsWith('unit'))!, /failed 1 of 5 \(20%\)/);
    assert.match(out.split('\n').find((l) => l.startsWith('slow'))!, /too few results/);
  });

  test('a stopped or still-running run is not a result', async () => {
    const runs = [...many('unit', 0, 4), run('s', 'unit', 'passed', 10, { state: 'stopped' as RunRecord['state'] }), run('x', 'unit', 'passed', 10, { state: 'running', endedAt: undefined })];
    const out = await listPrices({ beadId: 'bw-v' }, { ...ports(runs), backend: await backendWith() });
    assert.match(out.split('\n').find((l) => l.startsWith('unit'))!, /too few results/);
  });
});
