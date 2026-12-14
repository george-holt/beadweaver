import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CliDeps, runCli } from '../../cli/bw';
import { DEFAULT_LOOP, loopFieldProblem, resolveGateLoop, type GateLayers } from '../../gates/policy';
import { effectiveGates } from '../../gates/readPolicy';
import { FakeRepo } from '../fakes/fakeRepo';
import { MemoryBackend } from '../fakes/memoryBackend';

/** bw-tfwx.8: loop settings of a gate (failed rounds, stop conditions, cancel rules, runs at once, optional-run budget). */
const full = { failedRounds: 5, stopOn: ['rounds-spent', 'budget-used'], cancelOn: ['new-push', 'bead-closed'], runsAtOnce: 3, optionalRuns: 10 };

suite('gate loop policy: schema', () => {
  test('a gate accepts all five loop settings, each usable as written', () => {
    const layers = { repo: { merge: { loop: full } } } as unknown as GateLayers;
    const r = resolveGateLoop(layers, 'merge');
    assert.deepStrictEqual(r.values, full);
    assert.deepStrictEqual(r.ignored, []);
  });

  test('each field has its own validity rule', () => {
    assert.strictEqual(loopFieldProblem('failedRounds', 0), undefined);
    assert.ok(loopFieldProblem('failedRounds', -1));
    assert.ok(loopFieldProblem('runsAtOnce', 0));
    assert.ok(loopFieldProblem('optionalRuns', 1.5));
    assert.ok(loopFieldProblem('stopOn', ['nope']));
    assert.ok(loopFieldProblem('cancelOn', []));
  });
});

suite('gate loop policy: layers', () => {
  test('the most specific layer wins per field, and the others fall through', () => {
    const layers = {
      global: { merge: { loop: { failedRounds: 1, optionalRuns: 2 } } },
      repo: { merge: { loop: { failedRounds: 2 } } },
      local: { merge: { loop: { failedRounds: 4 } } },
    } as unknown as GateLayers;
    const r = resolveGateLoop(layers, 'merge');
    assert.strictEqual(r.values.failedRounds, 4);
    assert.strictEqual(r.sources.failedRounds, 'local');
    assert.strictEqual(r.values.optionalRuns, 2);
    assert.strictEqual(r.sources.optionalRuns, 'global');
    assert.strictEqual(r.sources.runsAtOnce, 'default');
  });

  test('a project lock holds the fields the project sets against local and bead', () => {
    const layers = {
      repo: { merge: { loop: { failedRounds: 2, lock: true } } },
      local: { merge: { loop: { failedRounds: 9, optionalRuns: 1 } } },
      bead: { merge: { loop: { failedRounds: 8 } } },
    } as unknown as GateLayers;
    const r = resolveGateLoop(layers, 'merge');
    assert.deepStrictEqual([r.values.failedRounds, r.sources.failedRounds, r.locked.failedRounds], [2, 'repo', true]);
    assert.strictEqual(r.values.optionalRuns, 1, 'a field the lock does not hold still takes the local value');
    assert.strictEqual(r.ignored.filter((i) => i.field === 'failedRounds').length, 2);
  });

  test('a lock in another layer is ignored with a reason', () => {
    const r = resolveGateLoop({ local: { merge: { loop: { lock: true } } } } as unknown as GateLayers, 'merge');
    assert.match(r.ignored[0].reason, /only in the project layer/);
  });
});

suite('gate loop policy: defaults', () => {
  test('with no loop settings: 3 failed rounds, 6 optional runs, stop on a repeated cause', () => {
    for (const gate of ['plan', 'launch', 'merge', 'afterMerge', 'close'] as const) {
      const r = resolveGateLoop({}, gate);
      assert.strictEqual(r.values.failedRounds, 3);
      assert.strictEqual(r.values.optionalRuns, 6);
      assert.deepStrictEqual(r.values.stopOn, ['repeated-cause']);
      assert.deepStrictEqual(r.values.runsAtOnce, DEFAULT_LOOP.runsAtOnce);
      assert.ok(Object.values(r.sources).every((s) => s === 'default'));
    }
  });
});

suite('gate loop policy: malformed', () => {
  test('a malformed field is ignored with a reason, the layer beneath answers, and the gate still resolves', () => {
    const layers = {
      global: { merge: { loop: { failedRounds: 2 } } },
      local: { merge: { loop: { failedRounds: 'many', stopOn: ['x'], runsAtOnce: 4 }, entries: [{ type: 'human', mode: 'human-after' }] } },
    } as unknown as GateLayers;
    const r = resolveGateLoop(layers, 'merge');
    assert.deepStrictEqual([r.values.failedRounds, r.sources.failedRounds], [2, 'global']);
    assert.deepStrictEqual(r.values.stopOn, ['repeated-cause']);
    assert.strictEqual(r.values.runsAtOnce, 4);
    assert.deepStrictEqual(r.ignored.map((i) => [i.layer, i.field]), [['local', 'failedRounds'], ['local', 'stopOn']]);
    assert.ok(r.ignored.every((i) => i.reason.length > 0));
  });

  test('a loop that is not an object is ignored', () => {
    const r = resolveGateLoop({ repo: { merge: { loop: 7 } } } as unknown as GateLayers, 'merge');
    assert.deepStrictEqual(r.values.failedRounds, 3);
    assert.strictEqual(r.ignored[0].field, 'loop');
  });
});

suite('bw gates show: loop', () => {
  const deps = (loop: unknown): CliDeps => {
    const layers = { repo: { merge: { loop } } } as unknown as GateLayers;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-loop-'));
    const gates = () => effectiveGates({ home, name: 'x', repoRoot: home, showRepo: () => JSON.stringify({ gates: layers.repo }) });
    return { backend: new MemoryBackend([]), workspaceFor: new FakeRepo().workspaceFor, commands: [], git: new FakeRepo().git, gates } as unknown as CliDeps;
  };

  test('--loop prints each effective loop setting with its layer', async () => {
    const out = await runCli(['gates', 'show', 'merge', '--loop'], deps({ failedRounds: 5, lock: true, runsAtOnce: 'x' }));
    assert.strictEqual(out.exitCode, 0);
    assert.match(out.stdout, /^loop\.failedRounds {2}5 {2}\(project, locked\)$/m);
    assert.match(out.stdout, /^loop\.optionalRuns {2}6 {2}\(built-in default\)$/m);
    assert.match(out.stdout, /^loop\.stopOn {2}repeated-cause {2}\(built-in default\)$/m);
    assert.match(out.stdout, /^warning: gates\.merge\.loop: project runsAtOnce ignored/m);
  });

  test('without --loop the output is the gate mode alone', async () => {
    const out = await runCli(['gates', 'show', 'merge'], deps({ failedRounds: 5 }));
    assert.strictEqual(out.stdout, 'human-before\n');
  });
});
