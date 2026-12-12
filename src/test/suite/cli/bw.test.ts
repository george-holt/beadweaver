import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CliDeps, runCli } from '../../../cli/bw';
import { checkEligibility } from '../../../dispatch/eligibility';
import { MergeBatch } from '../../../dispatch/mergeBatch';
import { MergeQueue } from '../../../dispatch/mergeQueue';
import { verifyBead, VerifyWorkspace } from '../../../dispatch/verify';
import type { Validation } from '../../../dispatch/validations';
import { resolveGatePolicy } from '../../../gates/policy';
import type { EffectiveGates } from '../../../gates/readPolicy';
import { FIELDS, resolveSettings } from '../../../settings/settingsLayers';
import { FakeRepo } from '../../fakes/fakeRepo';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/**
 * `bw`'s CLI layer against the same fakes the rest of the suite holds verify.ts/mergeQueue.ts/eligibility.ts
 * to (bw-smgt.2 AC1): each verb's own output, parsed back, equals calling the wrapped module directly on an
 * equivalent fixture repo and store. No real `bd` or `git` process runs here (unit tier); a real process is
 * `dist/bw.js` itself, which `runCli` also drives -- `main()` in src/cli/bw.ts just wires real ports to it.
 */

function depsFor(repo: FakeRepo, backend: MemoryBackend): CliDeps {
  return { backend, workspaceFor: repo.workspaceFor, commands: ['pass'], git: repo.git, batchGit: repo.batchGit };
}

/** The bead with the `at` stamp dropped from its stored `verify` record. */
function withoutVerifyAt(issue: Issue | undefined): unknown {
  const verify = JSON.parse(issue?.metadata?.verify as string) as { at?: string };
  delete verify.at;
  return { ...issue, metadata: { ...issue?.metadata, verify } };
}

/**
 * `value` with every `durationMs` field removed, recursively (bw-ajwn.3): real wall-clock timing of two
 * separate command runs -- one through the CLI, one direct -- never agrees to the millisecond, same reasoning
 * as `withoutVerifyAt` for `verify`'s own `at` stamp.
 */
function stripDurations(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDurations);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k !== 'durationMs') {
        out[k] = stripDurations(v);
      }
    }
    return out;
  }
  return value;
}

/** Make every `new Date()` land one millisecond after the last: the adjacent-millisecond case, on demand (bw-mdrs). */
function tickingClock(): () => void {
  const RealDate = Date;
  let t = RealDate.UTC(2026, 9, 15);
  class Ticking extends RealDate {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [t++]) as [number]));
    }
  }
  (globalThis as { Date: DateConstructor }).Date = Ticking as unknown as DateConstructor;
  return () => {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
  };
}

suite('bw cli', () => {
  suite('verify', () => {
    test('AC1: the printed result equals calling verifyBead directly, and the bead ends up relabelled the same way', async () => {
      const restoreClock = tickingClock();
      try {
        await verifyAc1();
      } finally {
        restoreClock();
      }
    });

    async function verifyAc1(): Promise<void> {
      const repo = new FakeRepo();
      const { dir: wt } = repo.makeBead('bw-x', 'x.txt');
      const cliBackend = new MemoryBackend([queuedBead('bw-x', wt)]);
      const directBackend = new MemoryBackend([queuedBead('bw-x', wt)]);

      const cliResult = await runCli(['verify', 'bw-x'], depsFor(repo, cliBackend));
      assert.strictEqual(cliResult.exitCode, 0);
      const printed = JSON.parse(cliResult.stdout);

      const issue = await directBackend.show('bw-x');
      const direct = await verifyBead('bw-x', directBackend, repo.workspaceFor(issue) as VerifyWorkspace, { commands: ['pass'] });

      assert.deepStrictEqual(stripDurations(printed), stripDurations(direct));
      // The stored verify record carries a wall-clock `at` that each call stamps itself (verify.ts), so it
      // can never agree to the millisecond (bw-mdrs); everything else in the bead must.
      assert.deepStrictEqual(stripDurations(withoutVerifyAt(cliBackend.all.get('bw-x'))), stripDurations(withoutVerifyAt(directBackend.all.get('bw-x'))));
      assert.strictEqual(direct.label, 'dispatch-needs-merge');
    }

    test('usage: no id prints usage and exits 2 without touching the backend', async () => {
      const repo = new FakeRepo();
      const backend = new MemoryBackend([]);
      const result = await runCli(['verify'], depsFor(repo, backend));
      assert.strictEqual(result.exitCode, 2);
      assert.match(result.stdout, /usage: bw verify <id>/);
    });

    test('a bead with no git_worktree_path throws, same as the direct call would have nothing to verify in', async () => {
      const repo = new FakeRepo();
      const backend = new MemoryBackend([queuedBead('bw-none', '', { metadata: { outcome: 'done', summary: 's', ac_evidence: '[]' } })]);
      await assert.rejects(runCli(['verify', 'bw-none'], depsFor(repo, backend)), /records no git_worktree_path/);
    });
  });

  suite('land', () => {
    test('AC1: no --batch wraps MergeQueue; the printed outcome and the resulting bead state equal a direct MergeQueue.process call on an equivalent repo', async () => {
      const cliRepo = new FakeRepo();
      const { dir: cliWt } = cliRepo.makeBead('bw-a', 'a.txt');
      const cliBackend = new MemoryBackend([queuedBead('bw-a', cliWt)]);

      const directRepo = new FakeRepo();
      const { dir: directWt } = directRepo.makeBead('bw-a', 'a.txt');
      const directBackend = new MemoryBackend([queuedBead('bw-a', directWt)]);

      const cliResult = await runCli(['land'], depsFor(cliRepo, cliBackend));
      assert.strictEqual(cliResult.exitCode, 0);
      const printed = JSON.parse(cliResult.stdout);

      const direct = await new MergeQueue({ backend: directBackend, git: directRepo.git, workspaceFor: directRepo.workspaceFor, commands: ['pass'] }).process([...directBackend.all.values()]);

      assert.deepStrictEqual(printed, direct);
      assert.strictEqual(printed[0].kind, 'merged');
      assert.strictEqual(cliRepo.mainSha(), directRepo.mainSha());
      assert.deepStrictEqual(cliBackend.all.get('bw-a'), directBackend.all.get('bw-a'));
    });

    test('nothing dispatch-merging: prints [] (same shape as eligible: nothing)', async () => {
      const repo = new FakeRepo();
      const backend = new MemoryBackend([]);
      const result = await runCli(['land'], depsFor(repo, backend));
      assert.strictEqual(result.stdout, '[]\n');
    });

    test('--batch: nothing dispatch-merging prints [] too, with no real git touched', async () => {
      const repo = new FakeRepo();
      const backend = new MemoryBackend([]);
      const result = await runCli(['land', '--batch'], depsFor(repo, backend));
      assert.strictEqual(result.exitCode, 0);
      assert.strictEqual(result.stdout, '[]\n');
    });

    test('--batch: an unapproved [review] criterion is stuck the same way a direct MergeBatch.process call reports it, main untouched', async () => {
      const criteria = '1. it works\n2. [review] looks right';
      const metaFor = (wt: string) => ({
        outcome: 'done',
        summary: 'did it',
        ac_evidence: JSON.stringify([
          { criterion: 1, met: true, evidence: 'ran it' },
          { criterion: 2, met: true, evidence: 'ran it', review: 'see it' },
        ]),
        git_branch: `bead/bw-r`,
        git_worktree_path: wt,
      });

      const cliRepo = new FakeRepo();
      const { dir: cliWt } = cliRepo.makeBead('bw-r', 'r.txt');
      const cliBackend = new MemoryBackend([queuedBead('bw-r', cliWt, { acceptanceCriteria: criteria, metadata: metaFor(cliWt) })]);

      const directRepo = new FakeRepo();
      const { dir: directWt } = directRepo.makeBead('bw-r', 'r.txt');
      const directBackend = new MemoryBackend([queuedBead('bw-r', directWt, { acceptanceCriteria: criteria, metadata: metaFor(directWt) })]);

      const cliResult = await runCli(['land', '--batch'], depsFor(cliRepo, cliBackend));
      const printed = JSON.parse(cliResult.stdout);
      const direct = await new MergeBatch({ backend: directBackend, git: directRepo.batchGit, workspaceFor: directRepo.workspaceFor, commands: ['pass'] }).process([...directBackend.all.values()]);

      assert.deepStrictEqual(printed, direct);
      assert.strictEqual(printed[0].kind, 'stuck');
      assert.match(printed[0].reason, /\[review\]/);
      assert.strictEqual(cliRepo.mainSha(), cliRepo.originMainSha());
    });
  });

  suite('eligible', () => {
    function bead(id: string, over: Partial<Issue> = {}): Issue {
      return { id, title: id, status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', dependencies: [], ...over };
    }

    test('AC1: the printed eligible array equals checkEligibility(backend.ready()).eligible, called directly', async () => {
      const backend = new MemoryBackend([bead('bw-e1'), bead('bw-e2', { labels: ['draft'] })]);
      const repo = new FakeRepo();
      const result = await runCli(['eligible', '--json'], depsFor(repo, backend));
      assert.strictEqual(result.exitCode, 0);
      const printed = JSON.parse(result.stdout);

      const direct = checkEligibility(await backend.ready()).eligible;
      assert.deepStrictEqual(printed, direct);
      assert.deepStrictEqual(printed.map((i: Issue) => i.id), ['bw-e1']);
    });

    test('AC2: nothing eligible prints []', async () => {
      const backend = new MemoryBackend([bead('bw-only', { labels: ['draft'] })]);
      const repo = new FakeRepo();
      const result = await runCli(['eligible', '--json'], depsFor(repo, backend));
      assert.strictEqual(result.stdout, '[]\n');
    });
  });

  suite('bw validations list (bw-tfwx.1)', () => {
    const table: Validation[] = [
      { name: 'gate', commands: ['npm test'], trigger: 'event', on: 'bead.merge-gate' },
      { name: 'unit', commands: ['npm run unit'], trigger: 'manual', agentMayRequest: true },
      { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', job: 'test', agentMayRequest: true },
    ];

    test('prints every validation with where it runs and whether an agent may ask for it', async () => {
      const result = await runCli(['validations', 'list'], { ...depsFor(new FakeRepo(), new MemoryBackend([])), validations: () => table });
      assert.strictEqual(result.exitCode, 0);
      assert.match(result.stdout, /^gate\s+this computer\s+agent may not ask$/m);
      assert.match(result.stdout, /^unit\s+this computer\s+agent may ask$/m);
      assert.match(result.stdout, /^ci\s+GitHub CI: ci\.yml, job test\s+agent may ask$/m);
    });

    test('says so when the project declares none, and rejects other arguments', async () => {
      const deps = { ...depsFor(new FakeRepo(), new MemoryBackend([])), validations: () => [] };
      assert.match((await runCli(['validations', 'list'], deps)).stdout, /no validations/);
      assert.strictEqual((await runCli(['validations'], deps)).exitCode, 2);
    });
  });

  suite('settings show (bw-mjzh.9)', () => {
    test('prints every field with the layer it came from, and says what was ignored', async () => {
      const report = resolveSettings({ local: { idPrefix: 'l-' }, repo: { landStrategy: 'merge', allowedCommands: ['x'] }, global: { catchUpMinutes: 2 } });
      const result = await runCli(['settings', 'show'], { ...depsFor(new FakeRepo(), new MemoryBackend([])), settings: () => report });
      assert.strictEqual(result.exitCode, 0);
      for (const f of FIELDS) {
        assert.ok(new RegExp(`^${f.key}\\s+.+\\s+\\((local|project|user|default)\\)$`, 'm').test(result.stdout), `${f.key} is printed with its layer:\n${result.stdout}`);
      }
      assert.match(result.stdout, /^idPrefix\s+"l-"\s+\(local\)$/m);
      assert.match(result.stdout, /^landStrategy\s+"merge"\s+\(project\)$/m);
      assert.match(result.stdout, /^catchUpMinutes\s+2\s+\(user\)$/m);
      assert.match(result.stdout, /^warning: project settings: allowedCommands ignored/m);
      assert.doesNotMatch(result.stdout, /\((repo|global|team)\)|\b(repo|global|team) settings/);
    });

    test('also prints the gates and areas with the layer each came from (bw-uvke.4)', async () => {
      const gates = (): EffectiveGates => ({
        policy: resolveGatePolicy({ repo: { merge: { entries: [{ type: 'human', mode: 'sampled', sample: 3 }] } } }),
        areas: { kit: { paths: ['kit/'], layer: 'global' } },
        beadAreas: [],
        warnings: [],
      });
      const result = await runCli(['settings', 'show'], { ...depsFor(new FakeRepo(), new MemoryBackend([])), settings: () => resolveSettings({}), gates });
      assert.match(result.stdout, /^gates\.merge\s+human sampled 1 in 3\s+\(project\)$/m);
      assert.match(result.stdout, /^gates\.launch\s+check automatic\s+\(default\)$/m);
      assert.match(result.stdout, /^areas\.kit\s+\["kit\/"\]\s+\(user\)$/m);
    });

    test('gates show prints one gate\'s effective mode, and rejects an unknown gate (bw-uvke.13)', async () => {
      const gates = (): EffectiveGates => ({
        policy: resolveGatePolicy({ repo: { plan: { entries: [{ type: 'human', mode: 'human-after' }] } } }),
        areas: {},
        beadAreas: [],
        warnings: [],
      });
      const deps = { ...depsFor(new FakeRepo(), new MemoryBackend([])), gates };
      assert.deepStrictEqual(await runCli(['gates', 'show', 'plan'], deps), { exitCode: 0, stdout: 'human-after\n' });
      assert.strictEqual((await runCli(['gates', 'show', 'merge'], deps)).stdout, 'human-before\n');
      assert.strictEqual((await runCli(['gates', 'show', 'nope'], deps)).exitCode, 2);
    });

    test('settings without show, or with no settings port, prints usage and exits 2', async () => {
      const deps = depsFor(new FakeRepo(), new MemoryBackend([]));
      assert.strictEqual((await runCli(['settings'], { ...deps, settings: () => resolveSettings({}) })).exitCode, 2);
      assert.strictEqual((await runCli(['settings', 'show'], deps)).exitCode, 2);
    });
  });

  test('an unknown verb prints usage and exits 2', async () => {
    const repo = new FakeRepo();
    const backend = new MemoryBackend([]);
    const result = await runCli(['frobnicate'], depsFor(repo, backend));
    assert.strictEqual(result.exitCode, 2);
    assert.match(result.stdout, /usage: bw verify/);
  });
});
