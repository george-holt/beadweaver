import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { CiHost, CiRun } from '../../../dispatch/githubCi';
// js-yaml ships no types in this repo; only `load` is used.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const yaml = require('js-yaml') as { load(text: string): unknown };
import { Issue } from '../../../backend/types';
import { META_BRANCH_COMMIT_COUNT, META_FAILURE_REASON, META_FIRST_COMMIT_AT, META_MERGED_COMMIT, META_PARKED_ON, META_PUSH_PENDING, META_VERIFY, META_WAITING_REASON } from '../../../dispatch/conventions';
import { BeadEvent, boundReason } from '../../../dispatch/events';
import { MainBaselineGate } from '../../../dispatch/mainBaseline';
import { MergeQueue, MergeQueueDeps, QueueBackend, QueueGit, withOverride } from '../../../dispatch/mergeQueue';
import type { IntegrationFailure, MergeFixOutcome } from '../../../dispatch/retry';
import { batchRunTag, MergeBatch } from '../../../dispatch/mergeBatch';
import { addOutside, CheckResult, VerifyResult, VerifyWorkspace } from '../../../dispatch/verify';
import type { TestSelection } from '../../../dispatch/testSelection';
import type { ValidationResult } from '../../../dispatch/validationResults';
import type { ValidationReuse } from '../../../dispatch/validationReuse';
import type { Validation } from '../../../dispatch/validations';
import { runLogEnv } from '../../../dispatch/verifyWorkspace';
import { FakeRepo } from '../../fakes/fakeRepo';
import { MemoryBackend, memoryBackend, queuedBead as bead } from '../../fakes/memoryBackend';

/**
 * The merge queue's logic against an in-memory repository (bw-qhru.5). The same behaviours used to run through a
 * scratch git repo and a bare origin (47 s); FakeRepo is held to git by the QueueGit contract
 * (src/test/contracts), and one end-to-end run against real git stays in src/test/integration/mergeQueue.test.ts.
 */
let repo: FakeRepo;

const PASS = ['pass'];

function queueFor(backend: QueueBackend, commands: string[] = PASS, git: QueueGit = repo.git): MergeQueue {
  return new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands });
}

suite('MergeQueue (in-memory repo)', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  test('a held dispatch-merging bead is skipped: never landed, never touched (bw-eptd.5)', async () => {
    const { dir: wt } = repo.makeBead('bw-held', 'held.txt');
    const before = repo.mainSha();
    const held = bead('bw-held', wt, { labels: ['dispatch-merging', 'hold'] });
    const backend = memoryBackend([held]);
    const outcomes = await queueFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(outcomes, []);
    assert.strictEqual(repo.mainSha(), before, 'main untouched');
    const after = backend.all.get('bw-held') as Issue;
    assert.deepStrictEqual(after.labels, ['dispatch-merging', 'hold'], 'bead untouched');
    assert.strictEqual(after.status, 'in_progress');
  });

  test('a passing bead is squash-merged with the handoff summary, pushed, recorded, closed and cleaned up', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = repo.mainSha();
    assert.strictEqual(repo.mainCommitCount(), 2, 'one new commit on main, however many the branch had');
    assert.strictEqual(repo.parentCount(squash), 1, 'a squash commit has one parent');
    assert.match(repo.commitMessage(squash), /Title of bw-a[\s\S]*Summary of bw-a/);
    assert.strictEqual(repo.checkoutFile('a.txt'), undefined, 'the main checkout is not touched by a land (bw-mjzh.2)');
    assert.ok(repo.mainFile('a.txt') !== undefined, 'the ref has the work');
    assert.strictEqual(repo.originMainSha(), squash, 'main pushed');
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(repo.localBranchExists('bead/bw-a'), false, 'local branch deleted');
    assert.strictEqual(repo.remoteBranchExists('bead/bw-a'), false, 'remote branch deleted');
    assert.ok(!repo.folderExists(wt), 'worktree removed');
  });

  suite('Merge compares what is outside the worktree again (bw-dhns.2)', () => {
    const since = '2026-12-22T00:00:00.000Z';
    const recorded = JSON.stringify({
      passed: true,
      checks: [{ name: 'outside-changes', ok: true, warning: true, detail: '1 path', outside: { since, paths: ['/main/a.txt'], others: ['bw-y'], total: 1 } }],
    });
    const outsideOf = (i: Issue) => (JSON.parse(i.metadata?.[META_VERIFY] as string) as VerifyResult).checks.filter((c) => c.name === 'outside-changes');

    async function land(compare: MergeQueueDeps['outsideChanges'], verify: string | undefined, commands: string[] = PASS) {
      const { dir: wt } = repo.makeBead('bw-out', 'out.txt');
      const base = bead('bw-out', wt);
      const backend = memoryBackend([{ ...base, metadata: { ...base.metadata, ...(verify ? { [META_VERIFY]: verify } : {}) } }]);
      const reports: string[] = [];
      const [out] = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands, outsideChanges: compare, report: (m) => void reports.push(m) }).process([...backend.all.values()]);
      return { out, after: backend.all.get('bw-out') as Issue, reports };
    }

    test('a path written after Verify is added to the list, the earlier one stays, and the bead still merges', async () => {
      const { out, after, reports } = await land(async () => ({ since, paths: ['/main/later.txt'], others: ['bw-z'] }), recorded);
      assert.strictEqual(out.kind, 'merged');
      const [check, ...rest] = outsideOf(after);
      assert.strictEqual(rest.length, 0);
      assert.deepStrictEqual(check.outside, { since, paths: ['/main/a.txt', '/main/later.txt'], others: ['bw-y', 'bw-z'], total: 2 });
      assert.ok(reports.some((m) => m.includes('bw-out') && m.includes('/main/later.txt')), 'the user is told');
    });

    test('a first write after a clean Verify is listed', async () => {
      const clean = JSON.stringify({ passed: true, checks: [{ name: 'outside-changes', ok: true, detail: 'nothing changed outside the worktree' }] });
      const { after } = await land(async () => ({ since, paths: ['/main/later.txt'], others: [] }), clean);
      assert.deepStrictEqual(outsideOf(after)[0].outside?.paths, ['/main/later.txt']);
    });

    test('a bead the re-check sends to the user keeps the whole list on its new record', async () => {
      const { out, after } = await land(async () => ({ since, paths: ['/main/later.txt'], others: [] }), recorded, ['fail']);
      assert.notStrictEqual(out.kind, 'merged');
      assert.deepStrictEqual(outsideOf(after)[0].outside?.paths, ['/main/a.txt', '/main/later.txt']);
    });

    test('a comparison that fails is reported and does not stop the merge', async () => {
      const { out, after, reports } = await land(async () => {
        throw new Error('git is busy');
      }, recorded);
      assert.strictEqual(out.kind, 'merged');
      assert.deepStrictEqual(outsideOf(after)[0].outside?.paths, ['/main/a.txt']);
      assert.ok(reports.some((m) => m.includes('git is busy')));
    });

    test('a failed check the user overrode is marked so on the record the queue writes back (bw-dhns.11)', async () => {
      const { dir: wt } = repo.makeBead('bw-ov', 'ov.txt');
      const base = bead('bw-ov', wt);
      const verify = JSON.stringify({ passed: false, checks: [{ name: 'outside-changes', ok: false, detail: 'held', outside: { since, paths: ['/main/a.txt'], others: [], total: 1 } }] });
      const override = JSON.stringify({ checks: ['outside-changes'], reason: 'the user wrote it', by: 'g', at: '2026-12-22T12:00:00.000Z' });
      const backend = memoryBackend([{ ...base, metadata: { ...base.metadata, [META_VERIFY]: verify, verify_override: override } }]);
      // The second command fails, so the queue writes its record back.
      await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: ['fail'] }).process([...backend.all.values()]);
      const [check] = outsideOf(backend.all.get('bw-ov') as Issue);
      assert.strictEqual(check.ok, true);
      assert.strictEqual(check.detail, 'overridden at Merge: held');
    });

    test('a check Verify failed stays failed when Merge adds a path to it (bw-dhns.11)', () => {
      const failed: CheckResult = { name: 'outside-changes', ok: false, holdForUser: true, detail: 'held', outside: { since, paths: ['/main/a.txt'], others: [], total: 1 } };
      const later: CheckResult = { name: 'outside-changes', ok: true, warning: true, detail: 'x', outside: { since, paths: ['/main/later.txt'], others: [], total: 1 } };
      const found = addOutside(failed, later);
      assert.strictEqual(found?.check.ok, false);
      assert.strictEqual(found?.check.holdForUser, true);
      assert.deepStrictEqual(found?.check.outside?.paths, ['/main/a.txt', '/main/later.txt']);
      assert.strictEqual(found?.check.detail, 'held; found at Merge: /main/later.txt');
    });
  });

  test('bw-bbjt AC2 mergeQueue: an after-merge bead moves from dispatch-merging to dispatch-review in one relabel write, and stays open', async () => {
    const { dir: wt } = repo.makeBead('bw-am', 'am.txt');
    const base = bead('bw-am', wt);
    const evidence = [
      { criterion: 1, met: true, evidence: 'ran it' },
      { criterion: 2, met: true, evidence: 'a person does it after merge', after_merge: 'Reinstall the VSIX and see the badge' },
    ];
    const relabels: string[] = [];
    const inner = new MemoryBackend([{ ...base, acceptanceCriteria: '1. it works\n2. [after-merge] reinstall the VSIX', metadata: { ...base.metadata, ac_evidence: JSON.stringify(evidence) } }]);
    const backend = {
      show: (id: string) => inner.show(id),
      addLabel: (id: string, l: string) => inner.addLabel(id, l),
      removeLabel: (id: string, l: string) => inner.removeLabel(id, l),
      relabel: async (id: string, add: string, remove: readonly string[]) => {
        relabels.push(`${add} <- ${remove.join(',')}`);
        await inner.relabel(id, add, remove);
      },
      setMetadata: (id: string, k: string, v: string) => inner.setMetadata(id, k, v),
      close: (id: string, r: string) => inner.close(id, r),
    } satisfies QueueBackend;
    const out = await queueFor(backend).process([...inner.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.deepStrictEqual(relabels, ['dispatch-review <- dispatch-merging']);
    const after = inner.all.get('bw-am') as Issue;
    assert.deepStrictEqual(after.labels, ['dispatch-review']);
    assert.notStrictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_MERGED_COMMIT], repo.mainSha());
  });

  suite('queueRerun (bw-unfy.1)', () => {
    /** A bead whose `verify` record names `tree` as the tree verify passed. */
    const verified = (id: string, wt: string, tree: string | undefined): Issue => {
      const base = bead(id, wt);
      return { ...base, metadata: { ...base.metadata, verify: JSON.stringify({ passed: true, checks: [], ...(tree ? { verifiedTree: tree } : {}) }) } };
    };
    const gateCalls = (): string[] => {
      const calls: string[] = [];
      repo.runner = (command) => {
        calls.push(command);
        return 0;
      };
      return calls;
    };

    test('AC1: whenChanged, the rebased tree is the verified tree: no gate command runs and the bead lands', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([verified('bw-a', wt, repo.rebasedTreeOf(branch))]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, queueRerun: () => 'whenChanged' }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(calls, [], 'the gate was not run');
      assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'closed');
    });

    test('AC1: the default (no queueRerun dep) is whenChanged', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([verified('bw-a', wt, repo.rebasedTreeOf(branch))]);
      const out = await queueFor(backend).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(calls, []);
    });

    test('AC1: whenChanged, main moved so the rebased tree differs from the verified one: the rerun runs', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      const tree = repo.rebasedTreeOf(branch);
      repo.commitMain('other.txt'); // verify passed before this landed
      const calls = gateCalls();
      const backend = memoryBackend([verified('bw-a', wt, tree)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, queueRerun: () => 'whenChanged' }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(calls, PASS, 'the gate ran once');
    });

    test('AC1: whenChanged with no verified tree on record (an older bead): the rerun runs', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([verified('bw-a', wt, undefined)]);
      await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, queueRerun: () => 'whenChanged' }).process([...backend.all.values()]);
      assert.deepStrictEqual(calls, PASS);
    });

    test('AC2: always, the identical-tree case still reruns', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([verified('bw-a', wt, repo.rebasedTreeOf(branch))]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, queueRerun: () => 'always' }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(calls, PASS);
    });

    test('AC4: a skipped rerun writes a state event and a run-log entry, each carrying the reason', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      const tree = repo.rebasedTreeOf(branch);
      const recorded: Array<[string, BeadEvent]> = [];
      const runs: Array<{ bead: string; commands: readonly string[]; reason: string }> = [];
      const backend = memoryBackend([verified('bw-a', wt, tree)]);
      await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: repo.workspaceFor,
        commands: PASS,
        events: { record: async (id, e) => void recorded.push([id, e]) },
        recordSkippedRun: (entry) => void runs.push(entry),
      }).process([...backend.all.values()]);
      const state = recorded.map(([, e]) => e).find((e) => e.kind === 'state' && e.cause === 'rerun-skipped');
      assert.ok(state && state.kind === 'state', 'a rerun-skipped state event');
      assert.match(state.reason ?? '', /skipped/);
      assert.ok((state.reason ?? '').includes(tree.slice(0, 12)), 'names the tree');
      assert.strictEqual(runs.length, 1);
      assert.strictEqual(runs[0].bead, 'bw-a');
      assert.deepStrictEqual(runs[0].commands, PASS);
      assert.strictEqual(runs[0].reason, state.reason);
    });

    test('AC4: a rerun that runs writes no skipped entry', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const runs: unknown[] = [];
      const backend = memoryBackend([verified('bw-a', wt, undefined)]);
      await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, recordSkippedRun: (e) => void runs.push(e) }).process([...backend.all.values()]);
      assert.deepStrictEqual(runs, []);
    });
  });

  suite('queue: reuse of kept validation results (bw-tfwx.12)', () => {
    const result = (validation: string, tree: string, over: Partial<ValidationResult> = {}): ValidationResult => ({
      validation,
      tree,
      requestedBy: 'agent',
      state: 'passed',
      recordedAt: '2026-12-12T00:00:00.000Z',
      beads: [],
      where: 'local',
      ...over,
    });
    const gate = (name: string, commands: string[]): Validation => ({ name, commands, trigger: 'event', on: 'bead.merge-gate' });
    const ciGate: Validation = { name: 'ci', commands: [], trigger: 'event', on: 'bead.merge-gate', runsOn: 'githubCi', workflow: 'ci.yml' };
    const reuseOf = (table: Validation[], results: ValidationResult[]): ValidationReuse => ({
      table: () => table,
      lookup: async (v, t) => results.filter((r) => r.validation === v && r.tree === t && (r.state === 'passed' || r.state === 'failed')).pop(),
    });
    const gateCalls = (): string[] => {
      const calls: string[] = [];
      repo.runner = (command) => {
        calls.push(command);
        return 0;
      };
      return calls;
    };
    const rerunDetail = (events: Array<[string, BeadEvent]>): string => {
      const ended = events.map(([, e]) => e).find((e) => e.kind === 'step' && e.step === 'rerun' && e.edge === 'ended');
      return ended && ended.kind === 'step' ? (ended.detail ?? '') : '';
    };
    /** One bead through the queue: `resultsFor` is given the branch tip's tree and the merged tree once the bead and `before` (e.g. main moving) are in place. */
    const run = async (table: Validation[], resultsFor: (ctx: { tip: string; merged: string }) => ValidationResult[], commands: string[], over: Partial<MergeQueueDeps> = {}, before?: () => void) => {
      const events: Array<[string, BeadEvent]> = [];
      const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
      before?.();
      const calls = gateCalls();
      const results = resultsFor({ tip: repo.tipTreeOf(branch), merged: repo.rebasedTreeOf(branch) });
      const backend = memoryBackend([bead('bw-a', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands, validationReuse: reuseOf(table, results), events: { record: async (i, e) => void events.push([i, e]) }, ...over }).process([...backend.all.values()]);
      return { out, events, calls };
    };

    suite('queue: ci on the tip', () => {
      test('a GitHub CI validation that passed on the branch tip counts: it is named as reused and the rest still runs', async () => {
        const { out, events, calls } = await run([gate('unit', PASS), ciGate], ({ tip }) => [result('ci', tip, { where: 'github-ci' })], PASS);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.deepStrictEqual(calls, PASS, 'the local validation ran; CI is never run by the queue');
        assert.match(rerunDetail(events), /reused[^;]*ci \(passed on the branch tip, [0-9a-f]{12} \(GitHub CI\), asked by agent\)/);
      });

      test('with only a GitHub CI validation required and it passed on the tip, the bead lands with nothing run, though main moved', async () => {
        // Main moved after the branch was cut: the merged tree is not the tip's tree, and CI still counts on the tip.
        const { out, events, calls } = await run([ciGate], ({ tip, merged }) => (assert.notStrictEqual(tip, merged), [result('ci', tip, { where: 'github-ci' })]), [], {}, () => repo.commitMain('other.txt'));
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.deepStrictEqual(calls, []);
        assert.match(rerunDetail(events), /every required validation already passed on this code/);
      });

      test('a GitHub CI result for other code, a failed one, or one that ran locally does not count', async () => {
        const cases: Array<[string, (tip: string) => ValidationResult]> = [
          ['other code', () => result('ci', 'not-this-tree', { where: 'github-ci' })],
          ['failed', (tip) => result('ci', tip, { where: 'github-ci', state: 'failed' })],
          ['cancelled', (tip) => result('ci', tip, { where: 'github-ci', state: 'cancelled' })],
          ['ran locally', (tip) => result('ci', tip, { where: 'local' })],
        ];
        for (const [name, make] of cases) {
          repo = new FakeRepo();
          const { out } = await run([ciGate], ({ tip }) => [make(tip)], []);
          assert.notStrictEqual(out[0].kind, 'merged', name);
        }
      });
    });

    suite('queue: rerun always', () => {
      test('every gate command runs even though each required validation already passed on the merged tree', async () => {
        const table = [gate('unit', ['unit-cmd']), gate('lint', ['lint-cmd'])];
        const { out, calls } = await run(table, ({ merged }) => [result('unit', merged), result('lint', merged)], ['unit-cmd', 'lint-cmd'], { queueRerun: () => 'always' });
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.deepStrictEqual(calls, ['unit-cmd', 'lint-cmd']);
      });

      test('the same results are used when the project is on whenChanged, so the setting is what made the difference', async () => {
        const table = [gate('unit', ['unit-cmd']), gate('lint', ['lint-cmd'])];
        const { out, calls } = await run(table, ({ merged }) => [result('unit', merged), result('lint', merged)], ['unit-cmd', 'lint-cmd'], { queueRerun: () => 'whenChanged' });
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.deepStrictEqual(calls, []);
      });
    });
  });

  suite('queueRerun never (bw-unfy.2)', () => {
    const gateCalls = (): string[] => {
      const calls: string[] = [];
      repo.runner = (command) => {
        calls.push(command);
        return 0;
      };
      return calls;
    };
    /** A queue under `never`; each condition defaults to holding, and `over` breaks one. */
    const neverQueue = (backend: QueueBackend, over: Partial<MergeQueueDeps> = {}, events?: Array<[string, BeadEvent]>) =>
      new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: repo.workspaceFor,
        commands: PASS,
        queueRerun: () => 'never',
        intervalCommands: () => PASS,
        onPostMergeFailureSet: () => true,
        mainIntervalGreen: async () => true,
        ...(events ? { events: { record: async (id, e) => void events.push([id, e]) } } : {}),
        ...over,
      });
    /** The detail the `rerun` check ended with, as the bead's timeline shows it. */
    const rerunDetail = (events: Array<[string, BeadEvent]>): string => {
      const ended = events.map(([, e]) => e).find((e) => e.kind === 'step' && e.step === 'rerun' && e.edge === 'ended');
      return ended && ended.kind === 'step' ? (ended.detail ?? '') : '';
    };

    test('AC1: interval commands cover the gate, onPostMergeFailure set, main green: lands without running a gate command', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([bead('bw-a', wt)]);
      const out = await neverQueue(backend).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(calls, [], 'the gate was not run');
      assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'closed');
    });

    test('AC2: a gate command missing from intervalCommands falls back to whenChanged, and the detail names it', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([bead('bw-a', wt)]);
      const events: Array<[string, BeadEvent]> = [];
      const out = await neverQueue(backend, { intervalCommands: () => ['other'] }, events).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(calls, PASS, 'the gate ran, as under whenChanged');
      assert.match(rerunDetail(events), /queueRerun "never" acts as "whenChanged": the interval checks do not cover the gate command "pass"/);
    });

    test('AC3: main\'s last interval run red falls back to whenChanged and says main\'s interval checks are not green', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([bead('bw-a', wt)]);
      const events: Array<[string, BeadEvent]> = [];
      await neverQueue(backend, { mainIntervalGreen: async () => false }, events).process([...backend.all.values()]);
      assert.deepStrictEqual(calls, PASS, 'the gate ran');
      assert.match(rerunDetail(events), /main's interval checks are not green/);
    });

    test('AC3: no interval information at all (no mainIntervalGreen dep) falls back to whenChanged and runs the gate', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([bead('bw-a', wt)]);
      await neverQueue(backend, { mainIntervalGreen: undefined }).process([...backend.all.values()]);
      assert.deepStrictEqual(calls, PASS);
    });

    test('onPostMergeFailure not set falls back to whenChanged', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const calls = gateCalls();
      const backend = memoryBackend([bead('bw-a', wt)]);
      const events: Array<[string, BeadEvent]> = [];
      await neverQueue(backend, { onPostMergeFailureSet: () => false }, events).process([...backend.all.values()]);
      assert.deepStrictEqual(calls, PASS);
      assert.match(rerunDetail(events), /onPostMergeFailure is not set/);
    });

    test('AC4: a bead landed under never is told to its workspace as untested and recorded "landed untested; covered by interval checks", not verified', async () => {
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const declared: string[] = [];
      const events: Array<[string, BeadEvent]> = [];
      const backend = memoryBackend([bead('bw-a', wt)]);
      const q = neverQueue(
        backend,
        {
          workspaceFor: (issue) => {
            const ws = repo.workspaceFor(issue);
            return (
              ws && {
                ...ws,
                declareUntested: (r: string) => void declared.push(r),
                checkLanded: async () => ({ ok: true as const, untested: declared[0] }),
              }
            );
          },
        },
        events,
      );
      const out = await q.process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.deepStrictEqual(declared, ['landed untested; covered by interval checks']);
      const landed = events.map(([, e]) => e).find((e) => e.kind === 'step' && e.step === 'verify-landed');
      assert.ok(landed && landed.kind === 'step');
      assert.strictEqual(landed.detail, 'landed untested; covered by interval checks');
    });
  });

  test('bw-qhkb.5 AC3: the queue rerun runs the gate commands and then the same selected commands verify builds', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const ran: string[] = [];
    const selection: TestSelection = {
      everything: false,
      everythingBecause: [],
      selected: [
        { file: 'src/test/suite/views/a.test.ts', tier: 'host', reasons: [] },
        { file: 'src/test/integration/b.test.ts', tier: 'integration', reasons: [] },
      ],
      counts: { host: 54, integration: 48, kit: 35, tooling: 80 },
    };
    const backend = memoryBackend([bead('bw-a', wt)]);
    const q = new MergeQueue({
      backend,
      git: repo.git,
      commands: PASS,
      workspaceFor: (issue) => {
        const ws = repo.workspaceFor(issue);
        return (
          ws && {
            ...ws,
            selectTests: async () => selection,
            run: async (command: string) => {
              ran.push(command);
              return { exitCode: 0, output: '' };
            },
          }
        );
      },
    });
    const out = await q.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.ok(ran.length >= 3, ran.join(' | '));
    assert.deepStrictEqual(ran.slice(0, 3), ['pass', 'node scripts/run-selected.js host src/test/suite/views/a.test.ts', 'node scripts/run-selected.js integration src/test/integration/b.test.ts']);
  });

  test('origin\'s bead branch holding a commit the local branch never had stops the bead at Needs you, naming both tips; nothing merged or deleted (bw-rkyk AC3)', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
    const theirs = repo.pushToOriginBranch(branch, 'theirs.txt');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const [out] = await queueFor(backend).process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'stuck');
    const after = backend.all.get('bw-a') as Issue;
    const reason = String(after.metadata?.[META_FAILURE_REASON]);
    assert.ok(reason.includes(theirs.slice(0, 12)) && reason.includes(repo.branchTip(branch).slice(0, 12)), reason);
    assert.match(reason, /never held/);
    assert.deepStrictEqual(after.labels, ['dispatch-waiting']);
    assert.strictEqual(repo.mainSha(), before, 'main untouched');
    assert.strictEqual(repo.originBranchTip(branch), theirs, 'their commit is still on origin');
    assert.ok(repo.localBranchExists(branch) && repo.folderExists(wt), 'branch and worktree kept');
  });

  test('a bead rebased locally after its last push lands, and origin\'s pre-rebase copy is deleted (bw-rkyk AC3)', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
    repo.rewriteBranch(branch, 'rebased.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const [out] = await queueFor(backend).process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'merged', JSON.stringify(out));
    assert.strictEqual(repo.remoteBranchExists(branch), false, 'origin copy deleted');
    assert.strictEqual(repo.localBranchExists(branch), false);
  });

  test('AC2 (bw-eptd.2): landing closes the bead\'s session, after the bead is closed and before its worktree is removed', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const seen: Array<{ id: string; status: string | undefined; worktree: boolean }> = [];
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      closeSession: async (id) => void seen.push({ id, status: (backend.all.get(id) as Issue).status, worktree: repo.folderExists(wt) }),
    });
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.deepStrictEqual(seen, [{ id: 'bw-a', status: 'closed', worktree: true }]);
    assert.ok(!repo.folderExists(wt), 'the worktree is still removed afterwards');
  });

  test('bw-atnb AC2: afterMerge (the shadow runs) is told the bead and its squash once it is closed; one that never settles or throws never blocks or delays the merge', async () => {
    const { dir: a } = repo.makeBead('bw-a', 'a.txt');
    const { dir: b } = repo.makeBead('bw-b', 'b.txt');
    const backend = memoryBackend([bead('bw-a', a), bead('bw-b', b)]);
    const told: Array<{ id: string; commit: string; status: string | undefined }> = [];
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      afterMerge: (id, commit) => {
        told.push({ id, commit, status: (backend.all.get(id) as Issue).status });
        if (id === 'bw-a') {
          return new Promise(() => undefined); // a shadow run that never settles: the queue must not wait for it
        }
        throw new Error('shadow runner broke');
      },
    });
    const out = await queue.process([...backend.all.values()]);
    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged'], JSON.stringify(out));
    assert.deepStrictEqual(told.map((t) => [t.id, t.status]), [['bw-a', 'closed'], ['bw-b', 'closed']]);
    assert.deepStrictEqual(told.map((t) => t.commit), out.map((o) => (o.kind === 'merged' ? o.commit : '')), 'the squash commit each bead landed in');
    assert.strictEqual((backend.all.get('bw-b') as Issue).status, 'closed');
    assert.ok(!repo.folderExists(b), 'cleanup still ran after a throwing afterMerge');
  });

  test('a session that cannot be closed never undoes the land (bw-eptd.2)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, closeSession: async () => Promise.reject(new Error('no terminal')) });
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'closed');
  });

  test('bw-rdcs.19 AC5: a manual bead (no dispatch_sling or dispatch_session) that reached dispatch-needs-merge is squash-merged, recorded and closed the same way', async () => {
    const { dir: wt } = repo.makeBead('bw-man', 'man.txt');
    // dispatch-human on manual claims (bw-zywh.4): the bead never carries dispatch_sling or dispatch_session.
    const manual = bead('bw-man', wt, { metadata: { outcome: 'done', summary: 'Summary of bw-man', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]), git_branch: 'bead/bw-man', git_worktree_path: wt, claude_session_id: 'c-1' } });
    assert.strictEqual(manual.metadata?.dispatch_sling, undefined);
    assert.strictEqual(manual.metadata?.dispatch_session, undefined);
    const backend = memoryBackend([manual]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = repo.mainSha();
    const done = backend.all.get('bw-man') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(done.metadata?.dispatch_sling, undefined);
    assert.strictEqual(done.metadata?.dispatch_session, undefined);
  });

  test('a [review] criterion not in review_approval is stuck naming it, main unchanged; a covering approval squashes and closes (bw-puwb.1)', async () => {
    const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
    const before = repo.mainSha();
    const criteria = '1. it works\n2. [review] looks right\n3. [review] reads well';
    const reviewed = (dir: string) => ({
      ...bead('bw-r', dir).metadata,
      ac_evidence: JSON.stringify([1, 2, 3].map((n) => ({ criterion: n, met: true, evidence: 'ran it', ...(n > 1 ? { review: 'see r.txt' } : {}) }))),
    });
    const unapproved = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: reviewed(wt) })]);
    const partial = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: { ...reviewed(wt), review_approval: JSON.stringify({ criteria: [2], by: 'g', at: '2026-10-09T10:00:00.000Z' }) } })]);
    for (const backend of [unapproved, partial]) {
      const out = await queueFor(backend).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      const b = backend.all.get('bw-r') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.match(String(b.metadata?.failure_reason), /\[review\].*\b3\b/);
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    }
    const approved = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: { ...reviewed(wt), review_approval: JSON.stringify({ criteria: [2, 3], by: 'g', at: '2026-10-09T10:00:00.000Z' }) } })]);
    const out = await queueFor(approved).process([...approved.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((approved.all.get('bw-r') as Issue).status, 'closed');
    assert.notStrictEqual(repo.mainSha(), before);
  });

  test('bw-vwgq.2: stuck() records a state: failed event carrying the same reason stamped on failure_reason', async () => {
    const { dir: wt } = repo.makeBead('bw-rr', 'rr.txt');
    const criteria = '1. it works\n2. [review] looks right';
    const unapproved = memoryBackend([
      bead('bw-rr', wt, {
        acceptanceCriteria: criteria,
        metadata: { ...bead('bw-rr', wt).metadata, ac_evidence: JSON.stringify([1, 2].map((n) => ({ criterion: n, met: true, evidence: 'ran it', ...(n > 1 ? { review: 'see rr.txt' } : {}) }))) },
      }),
    ]);
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const queue = new MergeQueue({ backend: unapproved, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events });
    const out = await queue.process([...unapproved.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    const b = unapproved.all.get('bw-rr') as Issue;
    const reason = String(b.metadata?.failure_reason);
    assert.match(reason, /\[review\]/);
    assert.deepStrictEqual(recorded, [['bw-rr', { kind: 'state', to: 'failed', reason }]]);
  });

  const failing = ['fail'];

  test('a failing check leaves main and the branch untouched and the bead stuck with the reason', async () => {
    const { dir: wt } = repo.makeBead('bw-f', 'f.txt');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-f', wt)]);
    const out = await queueFor(backend, failing).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.originMainSha(), before);
    const b = backend.all.get('bw-f') as Issue;
    assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
    assert.strictEqual(b.status, 'in_progress');
    // bw-eptd.8: a sole rerun failure at the queue is a post-rebase test failure, named as such.
    assert.match(String(b.metadata?.failure_reason), /tests fail after merging the ref: `fail` exit 1/);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
    assert.ok(repo.folderExists(wt), 'worktree kept');
    assert.ok(repo.remoteBranchExists('bead/bw-f'), 'remote branch kept');
  });

  test('the check reruns against current main: work that passed alone fails once main has moved', async () => {
    const { dir: wt } = repo.makeBead('bw-m', 'm.txt');
    repo.commitMain('poison.txt'); // lands on main after the bead branched
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-m', wt)]);
    const out = await queueFor(backend, ['absent:poison.txt']).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(repo.mainSha(), before);
  });

  suite('bw-eptd.9: tests already failing on main park the bead until main changes', () => {
    /** `repo.workspaceFor`'s own workspace, with `failingTests()` stubbed to `names` -- the rerun check's own
     * signal (`CheckResult.failingTests`) a real `gitVerifyWorkspace` would read back from the shared test-run
     * log; here it is simply given, so the decision logic is tested independently of that log. */
    const withFailingTests =
      (names: string[]) =>
      (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, failingTests: async () => names };
      };

    test('AC1: every failing test is also failing on main -- dispatch-parked with parked_on, a state event, no session messaged', async () => {
      const { dir: wt } = repo.makeBead('bw-p', 'p.txt');
      const mainSha = repo.mainSha();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async (sha) => (sha === mainSha ? ['suite > flaky'] : []) };
      const backend = memoryBackend([bead('bw-p', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: withFailingTests(['suite > flaky']),
        commands: failing,
        mainBaseline,
        events,
      }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'parked');
      assert.strictEqual((out[0] as { mainSha: string }).mainSha, mainSha);
      const b = backend.all.get('bw-p') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-parked']);
      assert.strictEqual(b.metadata?.[META_PARKED_ON], mainSha);
      assert.strictEqual(b.status, 'in_progress', 'nothing to merge yet: status stays in_progress');
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind === 'state'), [['bw-p', { kind: 'state', to: 'parked' }]]);
      assert.strictEqual(repo.mainSha(), mainSha, 'main untouched');
    });

    test("AC3: a failing test main's own baseline does not carry is not parked -- Stuck, same as before this existed", async () => {
      const { dir: wt } = repo.makeBead('bw-q', 'q.txt');
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async () => ['some other, unrelated test'] };
      const backend = memoryBackend([bead('bw-q', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: withFailingTests(['suite > flaky']), commands: failing, mainBaseline }).process([
        ...backend.all.values(),
      ]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.deepStrictEqual((backend.all.get('bw-q') as Issue).labels, ['dispatch-waiting']);
    });

    test('AC3: with no mainBaseline gate configured, parking is never attempted -- Stuck, same as before this existed', async () => {
      const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
      const backend = memoryBackend([bead('bw-r', wt)]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
    });

    test('a non-rerun failure (acceptance) is never parked, even with a matching mainBaseline configured', async () => {
      const { dir: wt } = repo.makeBead('bw-s', 's.txt');
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async () => ['suite > flaky'] };
      const backend = memoryBackend([bead('bw-s', wt, { acceptanceCriteria: '1. it works\n2. also this' })]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, mainBaseline }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /criterion 2 has no ac_evidence/);
    });
  });

  suite('bw-eptd.4 AC4: the re-check skips exactly the checks overridden at Merge', () => {
    const override = (checks: string[], at = '2026-10-23T12:00:00.000Z') => JSON.stringify({ checks, reason: 'flaky on this machine', by: 'g', at });

    test('only an overridden check fails: the bead lands, and the skipped check is named on the record', async () => {
      const { dir: wt } = repo.makeBead('bw-o', 'o.txt');
      const backend = memoryBackend([bead('bw-o', wt, { metadata: { ...bead('bw-o', wt).metadata, verify_override: override(['rerun']) } })]);
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: failing, events }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.strictEqual((backend.all.get('bw-o') as Issue).status, 'closed');
      const reverify = recorded.find(([, e]) => e.kind === 'step' && e.step === 're-verify' && e.edge === 'ended')?.[1] as { outcome?: string } | undefined;
      assert.strictEqual(reverify?.outcome, 'passed');
    });

    test('a check that was not overridden fails: stuck, main untouched, the reason names it', async () => {
      const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
      const before = repo.mainSha();
      const backend = memoryBackend([
        bead('bw-n', wt, { acceptanceCriteria: '1. it works\n2. also this', metadata: { ...bead('bw-n', wt).metadata, verify_override: override(['rerun']) } }),
      ]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /acceptance: criterion 2 has no ac_evidence/);
      assert.doesNotMatch((out[0] as { reason: string }).reason, /rerun:/);
      assert.strictEqual(repo.mainSha(), before);
      assert.deepStrictEqual((backend.all.get('bw-n') as Issue).labels, ['dispatch-waiting']);
    });

    test('an override given before the current handoff does not apply: the failure is the session\'s again', async () => {
      const { dir: wt } = repo.makeBead('bw-s', 's.txt');
      const meta = { ...bead('bw-s', wt).metadata, verify_override: override(['rerun'], '2026-10-23T12:00:00.000Z'), handoff_at: '2026-10-23T13:00:00.000Z' };
      const backend = memoryBackend([bead('bw-s', wt, { metadata: meta })]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /tests fail after merging the ref/);
    });
  });

  test('a branch that conflicts with main is stuck, main untouched', async () => {
    const { dir: wt } = repo.makeBead('bw-c', 'root', 'branch edit');
    repo.commitMain('root', 'main edit');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-c', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /conflict/);
    assert.strictEqual(repo.originMainSha(), before);
    assert.strictEqual(repo.mainSha(), before);
  });

  test('a rejected push leaves local and remote main untouched and the bead stuck', async () => {
    const { dir: wt } = repo.makeBead('bw-p', 'p.txt');
    repo.rejectPushesToMain();
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-p', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /push/);
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.originMainSha(), before);
    assert.strictEqual(repo.checkoutFile('p.txt'), undefined);
    assert.ok(repo.folderExists(wt));
  });

  test('bw-mjzh.2: origin unreachable is no longer a failed land: the bead merges on the ref with push_pending, and its branch and worktree wait', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-t', 't.txt');
    repo.breakOrigin();
    const originBefore = repo.originMainSha();
    const backend = memoryBackend([bead('bw-t', wt)]);
    const [out] = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS }).process([...backend.all.values()]);

    assert.strictEqual(out.kind, 'merged', JSON.stringify(out));
    const after = backend.all.get('bw-t') as Issue;
    assert.strictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_PUSH_PENDING], after.metadata?.[META_MERGED_COMMIT]);
    assert.strictEqual(repo.mainSha(), after.metadata?.[META_MERGED_COMMIT], 'the ref has the land');
    assert.strictEqual(repo.originMainSha(), originBefore, 'origin does not');
    assert.ok(repo.localBranchExists(branch) && repo.folderExists(wt), 'branch and worktree kept until the push lands');
  });

  test('bw-mjzh.2: a push that dies on the transport also stands as push_pending, without the retry loop', async () => {
    const { dir: wt } = repo.makeBead('bw-t', 't.txt');
    repo.rejectPushesToMain(Infinity, "fatal: unable to access 'https://github.com/x/y.git/': Could not resolve host: github.com");
    const backend = memoryBackend([bead('bw-t', wt)]);
    const [out] = await queueFor(backend).process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'merged', JSON.stringify(out));
    assert.ok((backend.all.get('bw-t') as Issue).metadata?.[META_PUSH_PENDING]);
  });

  test('bw-hyuf AC2: the split -- a remote that declines the push, and a rebase conflict, still go to failed; only the transport failure returns', async () => {
    const declined = repo.makeBead('bw-d', 'd.txt').dir;
    repo.rejectPushesToMain(Infinity, 'remote rejected (pre-receive hook declined)');
    const backendD = memoryBackend([bead('bw-d', declined)]);
    const [d] = await queueFor(backendD).process([...backendD.all.values()]);
    assert.strictEqual(d.kind, 'stuck');
    assert.deepStrictEqual((backendD.all.get('bw-d') as Issue).labels, ['dispatch-waiting']);
    assert.ok((backendD.all.get('bw-d') as Issue).metadata?.[META_FAILURE_REASON]);

    repo.rejectPushesToMain(0);
    const conflicted = repo.makeBead('bw-c', 'root', 'branch edit').dir;
    repo.commitMain('root', 'main edit');
    const backendC = memoryBackend([bead('bw-c', conflicted)]);
    const [c] = await queueFor(backendC).process([...backendC.all.values()]);
    assert.strictEqual(c.kind, 'stuck');
    assert.deepStrictEqual((backendC.all.get('bw-c') as Issue).labels, ['dispatch-waiting']);
  });

  test('beads are processed one at a time, oldest first, each checked on top of the one before', async () => {
    const wtA = repo.makeBead('bw-1', 'one.txt').dir;
    const wtB = repo.makeBead('bw-2', 'two.txt').dir;
    const events: string[] = [];
    const inner = memoryBackend([
      bead('bw-1', wtA, { updatedAt: '2026-10-07T10:00:00Z' }),
      bead('bw-2', wtB, { updatedAt: '2026-10-07T09:00:00Z' }),
    ]);
    // bw-auda.6: `inner` is now a class instance (FakeIssueBackend), so its methods are on the prototype, not its
    // own enumerable properties -- `{...inner, ...}` would drop addLabel/removeLabel/setMetadata. Forward each
    // QueueBackend method explicitly instead.
    const backend: QueueBackend = {
      addLabel: (id, l) => inner.addLabel(id, l),
      removeLabel: (id, l) => inner.removeLabel(id, l),
      relabel: (id, add, remove) => inner.relabel(id, add, remove),
      setMetadata: (id, k, v) => inner.setMetadata(id, k, v),
      show: async (id) => {
        events.push(`start ${id}`);
        return inner.show(id);
      },
      close: async (id, r) => {
        events.push(`closed ${id}`);
        return inner.close(id, r);
      },
    };
    const out = await queueFor(backend).process([...inner.all.values()]);

    assert.deepStrictEqual(events, ['start bw-2', 'closed bw-2', 'start bw-1', 'closed bw-1']); // bw-2 is older although listed second
    assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-2', 'merged bw-1']);
    const squash2 = repo.mainSha();
    assert.strictEqual(repo.parentOf(squash2), (inner.all.get('bw-2') as Issue).metadata?.[META_MERGED_COMMIT], 'bw-1 landed on top of bw-2');
    assert.strictEqual(repo.mainCommitCount(), 3);
  });

  test('bw-fgum: a passing merge removes the bead\'s verify-run logs along with its worktree and branch', async () => {
    const { dir: wt } = repo.makeBead('bw-v', 'v.txt');
    repo.makeVerifyLog('bw-v');
    const backend = memoryBackend([bead('bw-v', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.verifyLogExists('bw-v'), false);
  });

  test('a cleanup failure after the merge labels the closed bead cleanup-pending, merged_commit kept', async () => {
    const { dir: wt } = repo.makeBead('bw-k', 'k.txt');
    const backend = memoryBackend([bead('bw-k', wt)]);
    const q = queueFor(backend, PASS, { ...repo.git, removeBranch: async () => { throw new Error('branch is locked'); } });
    const out = await q.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'cleanup-pending');
    const b = backend.all.get('bw-k') as Issue;
    assert.strictEqual(b.status, 'closed');
    assert.deepStrictEqual(b.labels, ['dispatch-cleanup-pending']);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], repo.mainSha());
  });

  test('a bead whose recorded commit is already on main is closed without a second squash', async () => {
    const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
    const landed = await repo.git.land('bead/bw-r', 'manual landing');
    assert.ok(landed.ok);
    const before = repo.mainSha();
    const seed = bead('bw-r', wt);
    const backend = memoryBackend([{ ...seed, metadata: { ...seed.metadata, [META_MERGED_COMMIT]: before } }]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual((backend.all.get('bw-r') as Issue).status, 'closed');
  });

  test('bw-buqh: a crash between land() landing the squash and the merged_commit write is recovered -- a fresh pass finds the already-landed commit by its exact message and closes the bead without squashing twice', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    // The crash: `one()` would land with this exact message (Title of bw-a / Summary of bw-a, per `queuedBead`); here
    // it already landed and pushed to main, but the process died before `setMetadata(merged_commit, ...)` ran, so the
    // bead still has no merged_commit when the next pass reads it.
    const landed = await repo.git.land('bead/bw-a', 'Title of bw-a (bw-a)\n\nSummary of bw-a');
    assert.ok(landed.ok);
    const before = repo.mainSha();

    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.mainSha(), before, 'no second squash: the crash-landed commit was reused, not re-landed');
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], (landed as { commit: string }).commit);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
  });

  test('bw-buqh: a land that adds nothing to main for an unrelated reason (not a crashed recovery) still reports stuck, since no commit matches the bead\'s own message', async () => {
    const { dir: wt } = repo.makeBead('bw-z', 'z.txt');
    repo.commitMain('z.txt'); // coincidentally identical content lands on main through some other commit
    const backend = memoryBackend([bead('bw-z', wt)]);

    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /adds nothing/);
    const b = backend.all.get('bw-z') as Issue;
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
    assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
  });

  test('a trailing pass queued with a snapshot read before the first pass finished never re-reports an already-merged bead (bw-hfhc)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const q = queueFor(backend);
    const first = [...backend.all.values()]; // still dispatch-merging, not closed
    const p1 = q.process(first);
    // A second caller reads the same stale snapshot and calls in while the first pass is still running.
    const p2 = q.process(first);
    assert.strictEqual(p2, p1, 'both calls resolve to the one run, trailing pass included');

    const out = await p1;
    assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-a'], 'no second, misleading "no longer queued" outcome for the bead that already merged');
  });

  test('bw-tugd: a close rejected after a successful land (e.g. still blocked) does not leave the bead silently dispatch-merging -- it is surfaced in Needs You with the close error, merged_commit kept', async () => {
    const { dir: wt } = repo.makeBead('bw-x', 'x.txt');
    const inner = memoryBackend([bead('bw-x', wt)]);
    const backend: QueueBackend = {
      addLabel: (id, l) => inner.addLabel(id, l),
      removeLabel: (id, l) => inner.removeLabel(id, l),
      relabel: (id, add, remove) => inner.relabel(id, add, remove),
      setMetadata: (id, k, v) => inner.setMetadata(id, k, v),
      show: (id) => inner.show(id),
      close: async () => { throw new Error('cannot close blocked issue: bw-x is blocked by [bw-y] (use --force to override)'); },
    };
    const out = await queueFor(backend).process([...inner.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck', 'not a bare error outcome');
    assert.match((out[0] as { reason: string }).reason, /blocked by \[bw-y\]/);
    const b = inner.all.get('bw-x') as Issue;
    assert.strictEqual(b.status, 'in_progress', 'the close failed, so the bead is not closed');
    assert.deepStrictEqual(b.labels, ['dispatch-waiting'], 'moved out of dispatch-merging into Needs You');
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], repo.mainSha(), 'the land already on main is not reverted');
    assert.match(String(b.metadata?.failure_reason), /blocked by \[bw-y\]/);
  });

  test('bw-bnak: a merged branch with three commits records first_commit_at (the earliest one\'s author time) and branch_commit_count 3', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-s', 's1.txt');
    const first = repo.branchTip(branch);
    repo.commitBranch(branch, 's2.txt');
    repo.commitBranch(branch, 's3.txt');
    const backend = memoryBackend([bead('bw-s', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const done = backend.all.get('bw-s') as Issue;
    assert.strictEqual(done.metadata?.[META_FIRST_COMMIT_AT], repo.commitAuthorTime(first));
    assert.strictEqual(done.metadata?.[META_BRANCH_COMMIT_COUNT], '3');
  });

  test('bw-bnak: a failure to compute first_commit_at/branch_commit_count is recorded as absent and never blocks the merge', async () => {
    const { dir: wt } = repo.makeBead('bw-t', 't.txt');
    const backend = memoryBackend([bead('bw-t', wt)]);
    const q = queueFor(backend, PASS, { ...repo.git, branchStats: async () => { throw new Error('boom'); } });
    const out = await q.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const done = backend.all.get('bw-t') as Issue;
    assert.strictEqual(done.metadata?.[META_FIRST_COMMIT_AT], undefined);
    assert.strictEqual(done.metadata?.[META_BRANCH_COMMIT_COUNT], undefined);
  });

  test('beads without dispatch-merging are left alone', async () => {
    const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
    const backend = memoryBackend([bead('bw-n', wt, { labels: ['dispatch-needs-merge'] })]);
    const out = await queueFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(out, []);
  });

  test('bead branch checked out in the main checkout: cleanup-pending names the checkout and the two ways out, and the retry succeeds once it has moved (bw-axzc.3 AC3)', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-co', 'co.txt');
    repo.checkOutInMain(branch);
    const backend = memoryBackend([bead('bw-co', wt)]);
    const q = queueFor(backend);
    const [out] = await q.process([...backend.all.values()]);

    assert.strictEqual(out.kind, 'cleanup-pending');
    const message = (out as { message: string }).message;
    assert.match(message, /bead\/bw-co is checked out in .+; switch it to another branch, or use Open bead worktree/);
    assert.doesNotMatch(message, /git branch failed|cannot delete branch/);
    assert.strictEqual((backend.all.get('bw-co') as Issue).status, 'closed');

    repo.checkOutMainBranch();
    await q.retryCleanup('bw-co');
    assert.strictEqual(repo.localBranchExists(branch), false);
    assert.deepStrictEqual((backend.all.get('bw-co') as Issue).labels, []);
  });

  suite('retryCleanup (bw-rzuv.4)', () => {
    /** A bead merged by the queue whose cleanup failed once: closed, cleanup-pending, merged_commit on main. */
    async function pendingBead(id: string) {
      const { dir: wt } = repo.makeBead(id, `${id}.txt`);
      const backend = memoryBackend([bead(id, wt)]);
      let fail = true;
      const q = queueFor(backend, PASS, { ...repo.git, removeWorktree: async (d) => (fail ? Promise.reject(new Error('locked')) : repo.git.removeWorktree(d)) });
      const out = await q.process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'cleanup-pending');
      fail = false;
      return { q, backend, wt, id };
    }

    test('removes the worktree, branch and verify-run logs through the queue cleanup and drops the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-p');
      repo.makeVerifyLog(id);
      await q.retryCleanup(id);
      assert.strictEqual(repo.folderExists(wt), false);
      assert.strictEqual(repo.localBranchExists(`bead/${id}`), false);
      assert.strictEqual(repo.verifyLogExists(id), false);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('cleanupFacts: merged and clean, then dirty after an untracked file appears', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-d');
      const issue = backend.all.get(id) as Issue;
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: false });
      repo.makeUntracked(wt, 'scratch.txt');
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: true });
    });

    test('refuses a dirty worktree and leaves the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-e');
      repo.makeUntracked(wt, 'scratch.txt');
      await assert.rejects(q.retryCleanup(id), /uncommitted or untracked/);
      assert.ok(repo.folderExists(wt));
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, ['dispatch-cleanup-pending']);
    });

    test('refuses while a pass is running', async () => {
      const { q, id } = await pendingBead('bw-f');
      (q as unknown as { running: Promise<unknown> }).running = new Promise(() => undefined);
      assert.strictEqual(q.busy(), true);
      await assert.rejects(q.retryCleanup(id), /merge queue/);
    });

    test('a worktree that is already gone still cleans up and drops the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-g');
      repo.dropWorktree(wt);
      await q.retryCleanup(id);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('an orphaned folder (git forgot the worktree, a lock kept the files) reads clean in a dirty main checkout and is removed (bw-ezvg)', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-h');
      // what a locked file leaves behind on Windows: the .git link gone, the worktree pruned, the rest still on disk
      repo.orphan(wt);
      repo.makeStray('stray.txt');
      assert.ok(repo.folderExists(wt));

      assert.deepStrictEqual(await q.cleanupFacts(backend.all.get(id) as Issue), { mergedOnMain: true, worktreeDirty: false });
      await q.retryCleanup(id);
      assert.strictEqual(repo.folderExists(wt), false);
      assert.strictEqual(repo.localBranchExists(`bead/${id}`), false);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
      assert.ok(repo.strayExists('stray.txt'), 'the main checkout is untouched');
    });
  });

  suite('unlabeledCleanupFacts / markUnlabeledCleanupPending (bw-ftbk)', () => {
    /** A bead closed OUTSIDE the queue entirely (a raw `bd close`, or any close action from before
     * bw-ftbk): never labeled dispatch-cleanup-pending, `over.metadata` decides what it recorded. */
    function closedOutsideQueue(id: string, wt: string, over: Partial<Issue> = {}) {
      return bead(id, wt, { status: 'closed', labels: [], ...over });
    }

    test('a squash-merged bead whose recorded merged_commit IS on main: eligible, and marking it adds the label', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-k', 'k.txt');
      const land = await repo.git.land(branch, 'Title of bw-k (bw-k)');
      assert.ok(land.ok);
      const backend = memoryBackend([closedOutsideQueue('bw-k', wt, { metadata: { git_branch: branch, git_worktree_path: wt, merged_commit: (land as { commit: string }).commit } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-k') as Issue);
      assert.deepStrictEqual(facts, { hasLeftover: true, commit: (land as { commit: string }).commit, worktreeDirty: false });

      await q.markUnlabeledCleanupPending('bw-k');
      assert.deepStrictEqual((backend.all.get('bw-k') as Issue).labels, ['dispatch-cleanup-pending']);
      assert.strictEqual((backend.all.get('bw-k') as Issue).metadata?.merged_commit, (land as { commit: string }).commit);
    });

    test('a fast-forward-merged bead: no merged_commit recorded, but its branch tip is on main -- still eligible', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-j', 'j.txt');
      repo.fastForwardMain(branch); // the one merge shape the queue's own squash-only `land` never produces
      const backend = memoryBackend([closedOutsideQueue('bw-j', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-j') as Issue);
      assert.strictEqual(facts.hasLeftover, true);
      assert.strictEqual(facts.commit, repo.branchTip(branch));

      await q.markUnlabeledCleanupPending('bw-j');
      assert.deepStrictEqual((backend.all.get('bw-j') as Issue).labels, ['dispatch-cleanup-pending']);
      assert.strictEqual((backend.all.get('bw-j') as Issue).metadata?.merged_commit, repo.branchTip(branch));
    });

    test('a squash-merged bead with NEITHER merged_commit recorded NOR a branch tip on main: not eligible, never guessed (bw-reme.10-shaped)', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-r', 'r.txt');
      await repo.git.land(branch, 'Title of bw-r (bw-r)'); // squashed: the branch's own tip never becomes an ancestor
      const backend = memoryBackend([closedOutsideQueue('bw-r', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-r') as Issue);
      assert.deepStrictEqual(facts, { hasLeftover: true, commit: undefined, worktreeDirty: false });

      await assert.rejects(q.markUnlabeledCleanupPending('bw-r'), /provably on main/);
      assert.deepStrictEqual((backend.all.get('bw-r') as Issue).labels, []);
    });

    test('a dirty leftover worktree: eligible (fast-forward-merged) but not markable until it is clean', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-d2', 'd2.txt');
      repo.fastForwardMain(branch); // provably merged, so the dirty check is what actually blocks it
      repo.makeUntracked(wt, 'scratch.txt');
      const backend = memoryBackend([closedOutsideQueue('bw-d2', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-d2') as Issue);
      assert.strictEqual(facts.commit, repo.branchTip(branch));
      assert.strictEqual(facts.worktreeDirty, true);
      await assert.rejects(q.markUnlabeledCleanupPending('bw-d2'), /uncommitted or untracked/);
      assert.deepStrictEqual((backend.all.get('bw-d2') as Issue).labels, []);
    });

    test('worktree and branch both already gone: not a leftover, nothing to mark', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-g2', 'g2.txt');
      repo.dropWorktree(wt);
      await repo.git.removeBranch(branch);
      const backend = memoryBackend([closedOutsideQueue('bw-g2', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      assert.deepStrictEqual(await q.unlabeledCleanupFacts(backend.all.get('bw-g2') as Issue), { hasLeftover: false, worktreeDirty: false });
      await q.markUnlabeledCleanupPending('bw-g2'); // no-op, must not throw
      assert.deepStrictEqual((backend.all.get('bw-g2') as Issue).labels, []);
    });

    test('a bead already dispatch-cleanup-pending, or no longer closed: markUnlabeledCleanupPending is a no-op', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-p2', 'p2.txt');
      const backend = memoryBackend([closedOutsideQueue('bw-p2', wt, { labels: ['dispatch-cleanup-pending'], metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);
      await q.markUnlabeledCleanupPending('bw-p2');
      assert.deepStrictEqual((backend.all.get('bw-p2') as Issue).labels, ['dispatch-cleanup-pending'], 'untouched -- R3 owns it now, not this method');
    });
  });

  suite('bw-hvjk: land recovery (retry, rebase, auto-resolve)', () => {
    function queueWith(backend: QueueBackend, over: Partial<MergeQueueDeps> = {}): MergeQueue {
      return new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, ...over });
    }

    test('AC1: a push rejected because main moved is retried (re-fetch, re-squash, re-push), landing once it stops being rejected', async () => {
      const { dir: wt } = repo.makeBead('bw-r1', 'r1.txt');
      repo.rejectPushesToMain(2); // red, red, then green -- within the default cap of 3
      const backend = memoryBackend([bead('bw-r1', wt)]);
      const out = await queueWith(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
    });

    test('AC1: still rejected once the cap is spent goes Stuck with the final reason, main untouched', async () => {
      const { dir: wt } = repo.makeBead('bw-r2', 'r2.txt');
      repo.rejectPushesToMain(); // forever
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-r2', wt)]);
      const out = await queueWith(backend, { landRetries: () => 2 }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /push.*after 2 attempts/s);
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    });

    test('AC2: a squash conflict that a real rebase resolves cleanly lands via the queue, never Stuck, with the rebased tip verified', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-r3', 'root', 'branch edit');
      repo.commitMain('root', 'main edit'); // the squash would conflict
      repo.forceRebaseResolves(branch); // a real merge would not (bw-hvjk test seam)
      const backend = memoryBackend([bead('bw-r3', wt)]);
      const out = await queueWith(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
    });
  });

  suite('bw-jbnb.4: the merge queue reinstalls the kit when a landed change touches kit/', () => {
    test('reinstalls the kit: after landing a bead whose diff touches kit/, main\'s tip passes install.js --check', async () => {
      repo.installKitTooling();
      const { dir: wt } = repo.makeBead('bw-k', 'kit/hooks/new-guard.js', 'guard v2');
      const recorded: Array<[string, BeadEvent]> = [];
      const backend = memoryBackend([bead('bw-k', wt)]);
      const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events: { record: async (id, e) => void recorded.push([id, e]) } });
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      const check = repo.kitCheck();
      assert.ok(check.ok, check.output);
      const done = backend.all.get('bw-k') as Issue;
      assert.strictEqual(repo.parentOf(repo.mainSha()), done.metadata?.[META_MERGED_COMMIT], 'merged_commit is the squash; the reinstall sits on top of it');
      assert.strictEqual(repo.originMainSha(), repo.mainSha(), 'both pushed');
      assert.strictEqual(done.status, 'closed');
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind === 'step' && e.step === 'reinstall-kit').map(([, e]) => e),
        [
          { kind: 'step', step: 'reinstall-kit', edge: 'started' },
          { kind: 'step', step: 'reinstall-kit', edge: 'ended', outcome: 'passed' },
        ],
      );
    });

    test('reinstalls the kit only for a kit/ change: landing a bead that does not touch kit/ runs no install', async () => {
      repo.installKitTooling();
      const before = repo.mainCommitCount();
      const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
      const recorded: Array<[string, BeadEvent]> = [];
      const backend = memoryBackend([bead('bw-n', wt)]);
      const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events: { record: async (id, e) => void recorded.push([id, e]) } });
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.strictEqual(repo.mainCommitCount(), before + 1, 'the squash alone');
      assert.strictEqual((backend.all.get('bw-n') as Issue).metadata?.[META_MERGED_COMMIT], repo.mainSha());
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind === 'step' && e.step === 'reinstall-kit'), []);
    });

    test('reinstalls the kit or nothing: a failing install sends the bead to Stuck with the install error as failure_reason, main unchanged', async () => {
      repo.installKitTooling();
      repo.breakKitInstall('install exploded: settings.json is not JSON');
      const { dir: wt } = repo.makeBead('bw-f', 'kit/hooks/new-guard.js', 'guard v2');
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-f', wt)]);
      const out = await queueFor(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
      const b = backend.all.get('bw-f') as Issue;
      assert.match(String(b.metadata?.[META_FAILURE_REASON]), /^kit reinstall failed for bw-f, nothing was merged: .*install exploded: settings\.json is not JSON/s);
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
      assert.strictEqual(repo.mainSha(), before, 'main unchanged');
      assert.strictEqual(repo.originMainSha(), before, 'origin unchanged');
      assert.ok(repo.folderExists(wt), 'worktree kept');
    });
  });

  suite('bw-eptd.8: a conflict or a post-rebase test failure goes to the bead\'s own session', () => {
    const sentTo = () => {
      const calls: Array<{ id: string; failure: IntegrationFailure }> = [];
      const fixInSession = async (issue: Issue, failure: IntegrationFailure): Promise<MergeFixOutcome> => {
        calls.push({ id: issue.id, failure });
        return { sent: true, attempt: 1, via: 'message' };
      };
      return { calls, fixInSession };
    };

    test('a squash conflict a plain rebase cannot clear is sent to the session once, the rebase left paused for it; main untouched, a conflict event recorded', async () => {
      const { dir: wt } = repo.makeBead('bw-r4', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const { calls, fixInSession } = sentTo();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-r4', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events, fixInSession }).process([...backend.all.values()]);

      assert.deepStrictEqual(out[0], { kind: 'sent-back', id: 'bw-r4', reason: 'merging the ref conflicts in: root' });
      assert.deepStrictEqual(calls, [{ id: 'bw-r4', failure: { kind: 'conflict', files: ['root'] } }]);
      assert.strictEqual(await repo.git.mergeInProgress(wt), true, 'left paused for the session to finish');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [['bw-r4', { kind: 'conflict', files: ['root'] }]], 'no failed state: it did not wait on the human');
    });

    test('a refused send (budget spent) aborts the rebase and waits on the human: conflict, failure_reason naming the files and why', async () => {
      const { dir: wt } = repo.makeBead('bw-r5', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-r5', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: repo.workspaceFor,
        commands: PASS,
        fixInSession: async () => ({ sent: false, reason: 'budget-spent', message: 'bw-r5 has used 2 of 2 merge fixes (beadweaver.lite.mergeFixRetries)' }),
      }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      const b = backend.all.get('bw-r5') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
      assert.match(String(b.metadata?.[META_FAILURE_REASON]), /conflicts in: root; not sent to its session: bw-r5 has used 2 of 2 merge fixes/);
      assert.strictEqual(await repo.git.mergeInProgress(wt), false, 'aborted, worktree clean');
      assert.strictEqual(repo.mainSha(), before);
    });

    test('with no fixInSession configured a conflict waits on the human at once, the rebase aborted', async () => {
      const { dir: wt } = repo.makeBead('bw-r6', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-r6', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(await repo.git.mergeInProgress(wt), false);
      assert.strictEqual((backend.all.get('bw-r6') as Issue).metadata?.[META_WAITING_REASON], 'conflict');
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind !== 'step'),
        [
          ['bw-r6', { kind: 'conflict', files: ['root'] }],
          ['bw-r6', { kind: 'state', to: 'failed', reason: 'merge queue check failed: merging the ref conflicts in: root' }],
        ],
      );
    });

    test('a pre-land test failure (sole failing check: rerun) is sent to the session as a test failure; main untouched', async () => {
      const { dir: wt } = repo.makeBead('bw-t1', 't1.txt');
      const before = repo.mainSha();
      const { calls, fixInSession } = sentTo();
      const backend = memoryBackend([bead('bw-t1', wt)]);
      const workspaceFor = (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, failingTests: async () => ['suite > breaks on main'] };
      };
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor, commands: failing, fixInSession }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'sent-back', JSON.stringify(out[0]));
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].failure.kind, 'tests');
      assert.deepStrictEqual((calls[0].failure as { tests: string[] }).tests, ['suite > breaks on main']);
      assert.strictEqual(repo.mainSha(), before);
    });

    suite('bw-cbqz.3: a verify that never got a test slot is not a test failure', () => {
      const WAITING = 'waiting for a test slot (position 2) -- 2 slot(s), held by pid 3132, 111896; BW_TEST_SLOTS sets the count';
      const withRunOutput = (exitCode: number, output: string) => (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, run: async () => ({ exitCode, output }), failingTests: async () => ['suite > would not be read'] };
      };

      test('AC1+AC2: a run killed while waiting for a slot spends no merge fix and messages no session; the bead is back at Ready to merge with a reason naming the slot contention', async () => {
        const { dir: wt } = repo.makeBead('bw-s1', 's1.txt');
        const before = repo.mainSha();
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-s1', wt)]);
        const states: BeadEvent[] = [];
        const out = await new MergeQueue({
          backend,
          git: repo.git,
          workspaceFor: withRunOutput(-1, `${WAITING}\n${WAITING}\ncommand timed out after 600000 ms and was killed`),
          commands: failing,
          fixInSession,
          events: { record: async (_id, e) => void states.push(e) },
        }).process([...backend.all.values()]);

        assert.strictEqual(out[0].kind, 'returned', JSON.stringify(out[0]));
        assert.match((out[0] as { reason: string }).reason, /test slots? busy/i);
        assert.deepStrictEqual(calls, [], 'nothing is sent to the session');
        const after = backend.all.get('bw-s1') as Issue;
        assert.strictEqual(after.metadata?.merge_fix_count, undefined, 'merge_fix_count unchanged');
        assert.deepStrictEqual(after.labels, ['dispatch-needs-merge']);
        assert.strictEqual(after.metadata?.[META_FAILURE_REASON], undefined, 'not recorded as a failure');
        assert.ok(states.some((e) => e.kind === 'state' && e.to === 'needs-merge' && /test slots? busy/i.test(e.reason ?? '')), JSON.stringify(states));
        assert.strictEqual(repo.mainSha(), before, 'main untouched');
      });

      test('AC3: a run that waited, got its slot and then failed a test still goes to the session as a test failure', async () => {
        const { dir: wt } = repo.makeBead('bw-s2', 's2.txt');
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-s2', wt)]);
        const out = await new MergeQueue({
          backend,
          git: repo.git,
          workspaceFor: withRunOutput(1, `${WAITING}\ngot a test slot\n1 passing\n1 failing`),
          commands: failing,
          fixInSession,
        }).process([...backend.all.values()]);

        assert.strictEqual(out[0].kind, 'sent-back', JSON.stringify(out[0]));
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].failure.kind, 'tests');
      });

      test('a plain failing run that never waited for a slot still goes to the session', async () => {
        const { dir: wt } = repo.makeBead('bw-s3', 's3.txt');
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-s3', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: withRunOutput(1, '0 passing\n1 failing'), commands: failing, fixInSession }).process([...backend.all.values()]);

        assert.strictEqual(out[0].kind, 'sent-back', JSON.stringify(out[0]));
        assert.strictEqual(calls.length, 1);
      });
    });

    test('a pre-land failure that is not integration (acceptance) is never sent to the session', async () => {
      const { dir: wt } = repo.makeBead('bw-t2', 't2.txt');
      const { calls, fixInSession } = sentTo();
      const backend = memoryBackend([bead('bw-t2', wt, { acceptanceCriteria: '1. it works\n2. also this' })]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, fixInSession }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.deepStrictEqual(calls, []);
      // bw-derz: a failed acceptance check is the work's own kind of failure, not a generic failed check.
      assert.strictEqual((backend.all.get('bw-t2') as Issue).metadata?.[META_WAITING_REASON], 'criteria-unmet');
    });
  });

  suite('bw-vwgq.3: pre-land rebase conflict recovery', () => {
    test('AC3: a pre-land failure that is not a rebase conflict (acceptance) goes straight to Stuck without ever attempting a rebase', async () => {
      const { dir: wt } = repo.makeBead('bw-ac', 'ac.txt');
      const before = repo.mainSha();
      let rebaseCalls = 0;
      const git: QueueGit = {
        ...repo.git,
        mergeRefInto: async (branch, dir) => {
          rebaseCalls += 1;
          return repo.git.mergeRefInto(branch, dir);
        },
      };
      const seed = bead('bw-ac', wt);
      const backend = memoryBackend([
        { ...seed, acceptanceCriteria: '1. it works\n2. also this', metadata: { ...seed.metadata, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]) } },
      ]);
      const out = await new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands: PASS }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /criterion 2 has no ac_evidence/);
      assert.strictEqual(rebaseCalls, 0, 'a non-rebase failure never attempts a rebase');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    });
  });

  suite('bw-ajwn.3: mergeQueue step events', () => {
    const allSteps = (recorded: Array<[string, BeadEvent]>) =>
      recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);
    // The queue's own steps: re-verify's inner checks (bw-qxcq) are filtered out, and asserted by their own test.
    const steps = (recorded: Array<[string, BeadEvent]>) => {
      let inside = false;
      return allSteps(recorded).filter((s) => {
        if (s === 're-verify started') inside = true;
        const keep = !inside || s.startsWith('re-verify');
        if (s === 're-verify ended') inside = false;
        return keep;
      });
    };

    test('a fake landing emits re-verify, squash, push, close step events in order with durations', async () => {
      const { dir: wt } = repo.makeBead('bw-sq', 'sq.txt');
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sq', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started',
        'squash ended',
        'push started',
        'push ended',
        'close started',
        'close ended',
      ]);
      // Each pair's own 'ended' carries the outcome `timelineOf` (bw-ajwn.1) reads alongside the started/ended
      // timestamps `EventLog` stamps when it actually writes these -- durations are that model's job, already
      // covered by src/test/suite/timeline.test.ts; this only checks the right pairs are emitted, in order.
      assert.deepStrictEqual(
        recorded
          .filter(([, e]) => e.kind === 'step' && e.edge === 'ended' && ['re-verify', 'squash', 'push', 'close'].includes(e.step))
          .map(([, e]) => (e as { outcome?: string }).outcome),
        ['passed', 'passed', 'passed', 'passed'],
      );
    });

    test('bw-qxcq: re-verify records its inner checks (handoff, acceptance, rerun, ...) as step pairs nested inside it', async () => {
      const { dir: wt } = repo.makeBead('bw-inr', 'inr.txt');
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-inr', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      const all = allSteps(recorded);
      const from = all.indexOf('re-verify started');
      const to = all.indexOf('re-verify ended');
      const inner = all.slice(from + 1, to);
      assert.ok(inner.includes('handoff started') && inner.includes('handoff ended'), `inner steps nested in re-verify: ${inner.join(', ')}`);
      assert.ok(inner.includes('acceptance started') && inner.includes('acceptance ended'), `inner steps nested in re-verify: ${inner.join(', ')}`);
    });

    test('a conflict path (squash conflict, rebase recovers) adds a rebase step between the failed squash and the retried landing', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-sqc', 'root', 'branch edit');
      repo.commitMain('root', 'main edit'); // the squash would conflict
      repo.forceRebaseResolves(branch); // a real merge would not (bw-hvjk test seam)
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sqc', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started', // attempt 1: conflicts
        'squash ended',
        'merge started', // land recovery
        'merge ended',
        're-verify started', // rebaseAndResolve's own reverify
        're-verify ended',
        'squash started', // attempt 2: on the rebased tip
        'squash ended',
        'push started',
        'push ended',
        'close started',
        'close ended',
      ]);
      const failedSquash = recorded.find(([, e]) => e.kind === 'step' && e.step === 'squash' && e.edge === 'ended' && e.outcome === 'failed');
      assert.ok(failedSquash, 'the first squash attempt is recorded as failed, carrying the conflict reason');
      assert.match(String((failedSquash![1] as { detail?: string }).detail), /conflict in root/);
    });

    test('a push race adds retry steps with attempt numbers', async () => {
      const { dir: wt } = repo.makeBead('bw-sqp', 'sqp.txt');
      repo.rejectPushesToMain(2); // red, red, then green -- within the default cap of 3
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sqp', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started',
        'squash ended',
        'push started', // attempt 1: rejected
        'push ended',
        'squash started',
        'squash ended',
        'push started', // attempt 2: rejected
        'push ended',
        'squash started',
        'squash ended',
        'push started', // attempt 3: lands
        'push ended',
        'close started',
        'close ended',
      ]);
      const pushEnds = recorded.filter(([, e]) => e.kind === 'step' && e.step === 'push' && e.edge === 'ended');
      assert.deepStrictEqual(
        pushEnds.map(([, e]) => [(e as { outcome?: string }).outcome, (e as { detail?: string }).detail]),
        [
          ['failed', 'attempt 1 of 3'],
          ['failed', 'attempt 2 of 3'],
          ['passed', undefined],
        ],
      );
    });
  });

  suite('bw-eawb: mergeQueue run log tagging', () => {
    test('the queue asks for a workspace whose test runs are tagged source "queue" with the bead under test', async () => {
      const { dir: wt } = repo.makeBead('bw-tag', 'tag.txt');
      const tags: unknown[] = [];
      const backend = memoryBackend([bead('bw-tag', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: (issue, tag) => {
          tags.push(tag);
          return repo.workspaceFor(issue);
        },
        commands: PASS,
      }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(tags, [{ source: 'queue', beads: ['bw-tag'] }]);
    });

    test('runLogEnv carries the tag to the runners as BW_RUN_SOURCE / BW_RUN_BEADS; no tag, no env', () => {
      assert.deepStrictEqual(runLogEnv({ source: 'queue', beads: ['bw-a'] }), { BW_RUN_SOURCE: 'queue', BW_RUN_BEADS: 'bw-a' });
      assert.deepStrictEqual(runLogEnv(undefined), {});
    });

    test('a mergeQueue batch check lists every bead in the batch, in batch order', () => {
      const tag = batchRunTag([{ id: 'bw-a' }, { id: 'bw-b' }, { id: 'bw-c' }]);
      assert.deepStrictEqual(tag, { source: 'queue', beads: ['bw-a', 'bw-b', 'bw-c'] });
      assert.deepStrictEqual(runLogEnv(tag), { BW_RUN_SOURCE: 'queue', BW_RUN_BEADS: 'bw-a,bw-b,bw-c' });
    });
  });

  /**
   * Gaps a mutation-testing pass over mergeQueue.ts found (bw-jztx.5): behaviour no test above pinned down -- the
   * override arithmetic, guards on stale snapshots and on metadata a bead may lack, the paths a pre-land rebase
   * conflict takes, the step events the timeline reads, and the lines `report` shows the human.
   */
  suite('bw-jztx.5: behaviour the mutation sample found unpinned', () => {
    // an added line carrying a focus marker, assembled so this file's own source never contains one (verify's test-integrity check greps it)
    const FOCUSED_LINE = { path: 'src/a.test.ts', text: ['test', "only('a', () => {});"].join('.') };
    const recorder = () => {
      const recorded: Array<[string, BeadEvent]> = [];
      return { recorded, events: { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) } };
    };
    const stepEvents = (recorded: Array<[string, BeadEvent]>, step: string) => recorded.filter(([, e]) => e.kind === 'step' && e.step === step).map(([, e]) => e);
    const reporter = () => {
      const lines: string[] = [];
      return { lines, report: (m: string) => void lines.push(m) };
    };
    /**
     * `repo.git`, refusing an empty commit, branch or directory: real git (mergeGit.ts) resolves `dir/.git` against
     * the process cwd and fetches for every `isOnMain`, so an argument a missing metadata field left empty is a wrong
     * git call there even where the fake would quietly answer false.
     */
    const strictGit = (over: Partial<QueueGit> = {}): QueueGit => {
      const g = repo.git;
      const nonEmpty = (what: string, v: string): void => {
        if (v === '') {
          throw new Error(`${what} called with an empty argument`);
        }
      };
      return {
        ...g,
        land: async (b, m) => (nonEmpty('land', b), g.land(b, m)),
        isOnMain: async (c) => (nonEmpty('isOnMain', c), g.isOnMain(c)),
        worktreeDirty: async (d) => (nonEmpty('worktreeDirty', d), g.worktreeDirty(d)),
        worktreeExists: async (d) => (nonEmpty('worktreeExists', d), g.worktreeExists(d)),
        branchExists: async (b) => (nonEmpty('branchExists', b), g.branchExists(b)),
        branchMergedTip: async (b) => (nonEmpty('branchMergedTip', b), g.branchMergedTip(b)),
        removeWorktree: async (d) => (nonEmpty('removeWorktree', d), g.removeWorktree(d)),
        removeBranch: async (b) => (nonEmpty('removeBranch', b), g.removeBranch(b)),
        originBranch: async (b) => (nonEmpty('originBranch', b), g.originBranch(b)),
        mergeRefInto: async (b, d) => (nonEmpty('mergeRefInto', b), nonEmpty('mergeRefInto', d), g.mergeRefInto(b, d)),
        abortMerge: async (d) => (nonEmpty('abortMerge', d), g.abortMerge(d)),
        branchStats: async (b) => (nonEmpty('branchStats', b), g.branchStats(b)),
        ...over,
      };
    };
    /** `repo.workspaceFor`'s workspace with some of its methods replaced (e.g. a scripted `prepare`, the pre-land rebase check). */
    const scripted =
      (over: Partial<VerifyWorkspace>) =>
      (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, ...over };
      };
    /** A `prepare` answering each call in turn from `answers` (the last one repeating). */
    const prepares = (...answers: Array<{ ok: true } | { ok: false; conflicts: string[] }>) => {
      let n = 0;
      return async () => answers[Math.min(n++, answers.length - 1)];
    };
    const sentTo = () => {
      const calls: Array<{ id: string; failure: IntegrationFailure }> = [];
      const fixInSession = async (issue: Issue, failure: IntegrationFailure): Promise<MergeFixOutcome> => {
        calls.push({ id: issue.id, failure });
        return { sent: true, attempt: 1, via: 'message' };
      };
      return { calls, fixInSession };
    };
    const verifyRecord = (b: Issue) => JSON.parse(String(b.metadata?.[META_VERIFY])) as VerifyResult & { at: string };

    suite('withOverride', () => {
      const ok = (name: CheckResult['name'], detail = `${name} ok`): CheckResult => ({ name, ok: true, detail });
      const bad = (name: CheckResult['name'], detail: string): CheckResult => ({ name, ok: false, detail });
      const failedResult = (checks: CheckResult[], extra: Partial<VerifyResult> = {}): VerifyResult => ({
        passed: false,
        label: 'dispatch-waiting',
        waitingReason: 'checks-failed',
        reason: checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' | '),
        checks,
        ...extra,
      });

      test('nothing overridden, or a handoff that failed, returns the result itself, untouched', () => {
        const failing = failedResult([ok('handoff'), ok('acceptance'), bad('rerun', 'x exit 1')], { awaiting_review: [2] });
        assert.strictEqual(withOverride(failing, []), failing);
        const asked: VerifyResult = { passed: false, label: 'dispatch-waiting', waitingReason: 'question', reason: 'handoff: session asked: which?', checks: [bad('handoff', 'session asked: which?')] };
        assert.strictEqual(withOverride(asked, ['rerun']), asked);
      });

      test('an overridden failed check passes with a warning and its detail prefixed; nothing is added beside it; logPath is kept', () => {
        const checks = [ok('handoff'), ok('acceptance'), ok('merge'), bad('rerun', 'x exit 1'), ok('test-integrity')];
        assert.deepStrictEqual(withOverride(failedResult(checks, { logPath: '/logs/run.log' }), ['rerun']), {
          checks: [ok('handoff'), ok('acceptance'), ok('merge'), { name: 'rerun', ok: true, warning: true, detail: 'overridden at Merge: x exit 1' }, ok('test-integrity')],
          logPath: '/logs/run.log',
          passed: true,
          label: 'dispatch-needs-merge',
        });
      });

      test('the check found as the handoff is the handoff, wherever another check sits first after it', () => {
        assert.deepStrictEqual(withOverride(failedResult([ok('handoff'), bad('rerun', 'x exit 1')]), ['rerun']), {
          checks: [ok('handoff'), { name: 'rerun', ok: true, warning: true, detail: 'overridden at Merge: x exit 1' }],
          passed: true,
          label: 'dispatch-needs-merge',
        });
      });

      test('an overridden rerun that never ran (skipRerun) is recorded once as skipped -- unless the rebase failed', () => {
        const skipped = { name: 'rerun', ok: true, warning: true, detail: 'skipped: overridden at Merge' };
        assert.deepStrictEqual(withOverride({ passed: true, label: 'dispatch-needs-merge', checks: [ok('handoff'), ok('acceptance'), ok('merge'), ok('test-integrity')] }, ['rerun']), {
          checks: [ok('handoff'), ok('acceptance'), ok('merge'), ok('test-integrity'), skipped],
          passed: true,
          label: 'dispatch-needs-merge',
        });
        // another check still failing: the skip is still recorded, and the bead fails on that check alone
        assert.deepStrictEqual(withOverride(failedResult([ok('handoff'), bad('acceptance', 'criterion 2 has no ac_evidence'), ok('merge'), ok('test-integrity')]), ['rerun']), {
          checks: [ok('handoff'), bad('acceptance', 'criterion 2 has no ac_evidence'), ok('merge'), ok('test-integrity'), skipped],
          passed: false,
          label: 'dispatch-waiting',
          waitingReason: 'criteria-unmet',
          reason: 'acceptance: criterion 2 has no ac_evidence',
        });
        // a failed rebase: nothing was rerun or skipped, and the bead waits on a conflict
        assert.deepStrictEqual(withOverride(failedResult([ok('handoff'), bad('acceptance', 'a'), bad('merge', 'conflicts in: root')]), ['rerun']), {
          checks: [ok('handoff'), bad('acceptance', 'a'), bad('merge', 'conflicts in: root')],
          passed: false,
          label: 'dispatch-waiting',
          waitingReason: 'conflict',
          reason: 'acceptance: a | merge: conflicts in: root',
        });
      });

      test('overriding a check other than rerun records no rerun at all', () => {
        assert.deepStrictEqual(withOverride(failedResult([ok('handoff'), ok('acceptance'), bad('test-integrity', 'adds .only')]), ['test-integrity']), {
          checks: [ok('handoff'), ok('acceptance'), { name: 'test-integrity', ok: true, warning: true, detail: 'overridden at Merge: adds .only' }],
          passed: true,
          label: 'dispatch-needs-merge',
        });
      });
    });

    suite('which beads a pass takes, and in what order', () => {
      test('a trailing pass over a copied (truly stale) snapshot never re-processes the bead the first pass merged', async () => {
        const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
        const backend = memoryBackend([bead('bw-a', wt)]);
        const q = queueFor(backend);
        const stale = structuredClone([...backend.all.values()]);
        const p1 = q.process(stale);
        q.process(stale);
        assert.deepStrictEqual((await p1).map((o) => `${o.kind} ${o.id}`), ['merged bw-a']);
      });

      test('a bead the snapshot calls merging but bd no longer does (un-merged, or closed) is "no longer queued", never landed', async () => {
        const { dir: wtA } = repo.makeBead('bw-u', 'u.txt');
        const { dir: wtB } = repo.makeBead('bw-c', 'c.txt');
        const before = repo.mainSha();
        const backend = memoryBackend([bead('bw-u', wtA, { labels: ['dispatch-needs-merge'], updatedAt: '2026-10-07T09:00:00Z' }), bead('bw-c', wtB, { status: 'closed', updatedAt: '2026-10-07T10:00:00Z' })]);
        const snapshot = [bead('bw-u', wtA, { updatedAt: '2026-10-07T09:00:00Z' }), bead('bw-c', wtB, { updatedAt: '2026-10-07T10:00:00Z' })];
        const out = await queueFor(backend).process(snapshot);
        assert.deepStrictEqual(out, [
          { kind: 'error', id: 'bw-u', message: 'no longer queued' },
          { kind: 'error', id: 'bw-c', message: 'no longer queued' },
        ]);
        assert.strictEqual(repo.mainSha(), before);
        assert.deepStrictEqual((backend.all.get('bw-u') as Issue).labels, ['dispatch-needs-merge']);
      });

      test('a closed bead still labeled dispatch-merging in the snapshot is skipped outright', async () => {
        const { dir: wt } = repo.makeBead('bw-z', 'z.txt');
        const backend = memoryBackend([bead('bw-z', wt, { status: 'closed' })]);
        assert.deepStrictEqual(await queueFor(backend).process(structuredClone([...backend.all.values()])), []);
      });

      test('oldest first, a bead with no updatedAt last', async () => {
        const wt1 = repo.makeBead('bw-1', 'one.txt').dir;
        const wt2 = repo.makeBead('bw-2', 'two.txt').dir;
        const wt3 = repo.makeBead('bw-3', 'three.txt').dir;
        // listed mid-snapshot, so the sort compares the undated bead from either side
        const backend = memoryBackend([bead('bw-2', wt2, { updatedAt: '2026-10-07T10:00:00Z' }), bead('bw-1', wt1), bead('bw-3', wt3, { updatedAt: '2026-10-07T09:00:00Z' })]);
        const out = await queueFor(backend).process(structuredClone([...backend.all.values()]));
        assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-3', 'merged bw-2', 'merged bw-1']);
      });
    });

    suite('what a pass reports, and a bead that throws', () => {
      test('a bead whose landed commit is not on main afterwards is an error outcome (merged_commit kept, branch kept); the next bead still lands; both reported', async () => {
        const wt1 = repo.makeBead('bw-1', 'one.txt').dir;
        const wt2 = repo.makeBead('bw-2', 'two.txt').dir;
        const backend = memoryBackend([bead('bw-1', wt1, { updatedAt: '2026-10-07T09:00:00Z' }), bead('bw-2', wt2, { updatedAt: '2026-10-07T10:00:00Z' })]);
        let lie = true;
        const git = strictGit({ isOnMain: async (c) => (lie ? ((lie = false), false) : repo.git.isOnMain(c)) });
        const { lines, report } = reporter();
        const out = await new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands: PASS, report }).process([...backend.all.values()]);

        const first = backend.all.get('bw-1') as Issue;
        const commit1 = String(first.metadata?.[META_MERGED_COMMIT]);
        const message = `bw-1: squash commit ${commit1} is not on main after landing; branch and worktree kept`;
        const commit2 = repo.mainSha();
        assert.deepStrictEqual(out, [
          { kind: 'error', id: 'bw-1', message },
          { kind: 'merged', id: 'bw-2', commit: commit2 },
        ]);
        assert.strictEqual(first.status, 'in_progress');
        assert.ok(repo.localBranchExists('bead/bw-1') && repo.folderExists(wt1), 'branch and worktree kept');
        assert.deepStrictEqual(lines, [`Merge queue: bw-1 failed: ${message}`, `bw-2: merged to main in ${commit2}.`]);
      });

      test('a land that pushed but could not move local main is merged with its warning, outcome and report both', async () => {
        const { dir: wt } = repo.makeBead('bw-w', 'w.txt');
        const backend = memoryBackend([bead('bw-w', wt)]);
        const git = strictGit({ land: async (b, m) => ({ ...(await repo.git.land(b, m)), warning: 'local main checkout not moved' }) as Awaited<ReturnType<QueueGit['land']>> });
        const { lines, report } = reporter();
        const out = await new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands: PASS, report }).process([...backend.all.values()]);
        const commit = repo.mainSha();
        assert.deepStrictEqual(out, [{ kind: 'merged', id: 'bw-w', commit, warning: 'local main checkout not moved' }]);
        assert.deepStrictEqual(lines, [`bw-w: merged to main in ${commit}. Warning: local main checkout not moved`]);
      });

      test('a cleanup failure, and a park, are reported one line each', async () => {
        const { dir: wtK } = repo.makeBead('bw-k', 'k.txt');
        const backendK = memoryBackend([bead('bw-k', wtK)]);
        const k = reporter();
        await new MergeQueue({ backend: backendK, git: { ...repo.git, removeBranch: async () => Promise.reject(new Error('branch is locked')) }, workspaceFor: repo.workspaceFor, commands: PASS, report: k.report }).process([
          ...backendK.all.values(),
        ]);
        assert.deepStrictEqual(k.lines, [`bw-k: merged in ${repo.mainSha()}, but cleanup did not finish: branch is locked`]);

        // parked with no event sink configured at all
        const { dir: wtP } = repo.makeBead('bw-p', 'p.txt');
        const sha = repo.mainSha();
        const backendP = memoryBackend([bead('bw-p', wtP)]);
        const p = reporter();
        const out = await new MergeQueue({
          backend: backendP,
          git: repo.git,
          workspaceFor: scripted({ failingTests: async () => ['suite > flaky'] }),
          commands: failing,
          mainBaseline: { failingTestsOnMain: async () => ['suite > flaky'] },
          report: p.report,
        }).process([...backendP.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'parked', id: 'bw-p', mainSha: sha }]);
        assert.deepStrictEqual(p.lines, [`bw-p: parked, main (${sha}) is already failing the same tests.`]);
      });
    });

    suite('Stuck: what it records', () => {
      test('a bead with no checkout waits with waiting_reason checks-failed, its earlier verify record left as it was', async () => {
        const { dir: wt } = repo.makeBead('bw-x', 'x.txt');
        const backend = memoryBackend([bead('bw-x', wt, { metadata: { ...bead('bw-x', wt).metadata, [META_VERIFY]: 'the verify record that sent it to Ready to merge' } })]);
        const { lines, report } = reporter();
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: () => undefined, commands: PASS, report }).process([...backend.all.values()]);
        const reason = 'bw-x records no git_worktree_path, so there is no checkout to verify';
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-x', reason }]);
        const b = backend.all.get('bw-x') as Issue;
        assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'checks-failed');
        assert.strictEqual(b.metadata?.[META_FAILURE_REASON], reason);
        assert.strictEqual(b.metadata?.[META_VERIFY], 'the verify record that sent it to Ready to merge');
        assert.deepStrictEqual(lines, [`bw-x: stuck, not merged. ${reason}`]);
      });

      test("origin's branch unreadable: Stuck naming why, nothing landed", async () => {
        const { dir: wt } = repo.makeBead('bw-o', 'o.txt');
        const before = repo.mainSha();
        let lands = 0;
        const git = strictGit({ originBranch: async () => Promise.reject(new Error('ls-remote output was garbled')), land: async (b, m) => ((lands += 1), repo.git.land(b, m)) });
        const backend = memoryBackend([bead('bw-o', wt)]);
        const out = await queueFor(backend, PASS, git).process([...backend.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-o', reason: "could not read origin's bead/bw-o, so nothing was merged: ls-remote output was garbled" }]);
        assert.strictEqual(lands, 0);
        assert.strictEqual(repo.mainSha(), before);
        assert.deepStrictEqual((backend.all.get('bw-o') as Issue).labels, ['dispatch-waiting']);
      });

      test('a sole rerun failure with no session to send it to: the branch is left as approved (no rebase), the failing tests named, the verify record and a failed re-verify event kept', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-h', 'h.txt');
        const tip = repo.branchTip(branch);
        let rebases = 0;
        const git = strictGit({ mergeRefInto: async (b, d) => ((rebases += 1), repo.git.mergeRefInto(b, d)) });
        const { recorded, events } = recorder();
        const backend = memoryBackend([bead('bw-h', wt)]);
        const out = await new MergeQueue({ backend, git, workspaceFor: scripted({ failingTests: async () => ['suite > t1'] }), commands: failing, events }).process([...backend.all.values()]);

        const reason = 'merge queue check failed: tests fail after merging the ref: suite > t1';
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-h', reason }]);
        assert.strictEqual(rebases, 0, 'never rebased');
        assert.strictEqual(repo.branchTip(branch), tip);
        const b = backend.all.get('bw-h') as Issue;
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
        const record = verifyRecord(b);
        assert.strictEqual(record.passed, false);
        assert.deepStrictEqual(record.checks.find((c) => c.name === 'rerun')?.failingTests, ['suite > t1']);
        assert.ok(!Number.isNaN(Date.parse(record.at)), record.at);
        assert.deepStrictEqual(stepEvents(recorded, 're-verify'), [
          { kind: 'step', step: 're-verify', edge: 'started' },
          { kind: 'step', step: 're-verify', edge: 'ended', outcome: 'failed', detail: boundReason(record.reason) },
        ]);
      });

      test('a rerun failure plus another failed check is Stuck: never parked, never sent to the session', async () => {
        const { dir: wt } = repo.makeBead('bw-2f', '2f.txt');
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-2f', wt)]);
        const out = await new MergeQueue({
          backend,
          git: repo.git,
          workspaceFor: scripted({ failingTests: async () => ['suite > flaky'], addedLines: async () => [FOCUSED_LINE] }),
          commands: failing,
          mainBaseline: { failingTestsOnMain: async () => ['suite > flaky'] },
          fixInSession,
        }).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
        assert.match((out[0] as { reason: string }).reason, /^merge queue check failed: rerun: .* \| test-integrity: /s);
        assert.deepStrictEqual(calls, []);
        const b = backend.all.get('bw-2f') as Issue;
        assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'checks-failed');
      });
    });

    suite('integration failures: rebase, re-check, send to the session', () => {
      test('a pre-land rerun failure with a session: the worktree is rebased once, the failure sent as it is -- the tests are not run a second time', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-i', 'i.txt');
        let runs = 0;
        repo.runner = () => (runs++ === 0 ? 1 : 0);
        const rebased: string[] = [];
        const git = strictGit({ mergeRefInto: async (b, d) => (rebased.push(`${b} ${d}`), repo.git.mergeRefInto(b, d)) });
        const { calls, fixInSession } = sentTo();
        const { recorded, events } = recorder();
        const backend = memoryBackend([bead('bw-i', wt)]);
        const out = await new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands: ['x'], fixInSession, events }).process([...backend.all.values()]);

        assert.strictEqual(out[0].kind, 'sent-back', JSON.stringify(out[0]));
        assert.deepStrictEqual(rebased, [`${branch} ${wt}`]);
        assert.strictEqual(runs, 1);
        assert.strictEqual(calls.length, 1);
        assert.deepStrictEqual(stepEvents(recorded, 'merge'), [
          { kind: 'step', step: 'merge', edge: 'started' },
          { kind: 'step', step: 'merge', edge: 'ended', outcome: 'passed' },
        ]);
        assert.deepStrictEqual(stepEvents(recorded, 'send-to-session'), [
          { kind: 'step', step: 'send-to-session', edge: 'started' },
          { kind: 'step', step: 'send-to-session', edge: 'ended', outcome: 'passed' },
        ]);
      });

      test('a pre-land rebase conflict (the check\'s own rebase) with no session: the real rebase is tried, aborted, and the bead waits on a conflict', async () => {
        const { dir: wt } = repo.makeBead('bw-j1', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        const before = repo.mainSha();
        const { recorded, events } = recorder();
        const backend = memoryBackend([bead('bw-j1', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: scripted({ prepare: prepares({ ok: false, conflicts: ['root'] }) }), commands: PASS, events }).process([
          ...backend.all.values(),
        ]);

        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-j1', reason: 'merge queue check failed: merging the ref conflicts in: root' }]);
        const b = backend.all.get('bw-j1') as Issue;
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
        assert.deepStrictEqual(verifyRecord(b).checks.find((c) => c.name === 'merge'), { name: 'merge', ok: false, detail: 'merging the ref conflicts in: root' });
        assert.strictEqual(await repo.git.mergeInProgress(wt), false, 'aborted');
        assert.strictEqual(repo.mainSha(), before);
        assert.deepStrictEqual(stepEvents(recorded, 'merge'), [
          // the check's own inner rebase (bw-qxcq), then the queue's real rebase attempt
          { kind: 'step', step: 'merge', edge: 'started' },
          { kind: 'step', step: 'merge', edge: 'ended', outcome: 'failed', detail: 'merging the ref conflicts in: root' },
          { kind: 'step', step: 'merge', edge: 'started' },
          { kind: 'step', step: 'merge', edge: 'ended', outcome: 'failed', detail: 'merge conflicts in: root' },
        ]);
      });

      test('a pre-land rebase conflict a real rebase clears, re-checked clean, lands', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-j2', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        repo.forceRebaseResolves(branch);
        const backend = memoryBackend([bead('bw-j2', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: scripted({ prepare: prepares({ ok: false, conflicts: ['root'] }, { ok: true }) }), commands: PASS }).process([
          ...backend.all.values(),
        ]);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.strictEqual((backend.all.get('bw-j2') as Issue).status, 'closed');
      });

      test('rebased, but the re-check still fails on the rebase: Stuck on a conflict with the re-check\'s own record', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-j3', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        repo.forceRebaseResolves(branch);
        const before = repo.mainSha();
        const backend = memoryBackend([bead('bw-j3', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: scripted({ prepare: prepares({ ok: false, conflicts: ['root'] }) }), commands: PASS, fixInSession: sentTo().fixInSession }).process([
          ...backend.all.values(),
        ]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-j3', reason: 'merged the ref but the check failed: merge: merging the ref conflicts in: root' }]);
        const b = backend.all.get('bw-j3') as Issue;
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
        assert.strictEqual(verifyRecord(b).reason, 'merge: merging the ref conflicts in: root');
        assert.strictEqual(repo.mainSha(), before);
      });

      test('rebased, and the re-check fails only its tests: sent back as a test failure, the re-check\'s detail named; with no session, waits on a conflict', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-j4', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        repo.forceRebaseResolves(branch);
        const before = repo.mainSha();
        const backend = memoryBackend([bead('bw-j4', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: scripted({ prepare: prepares({ ok: false, conflicts: ['root'] }, { ok: true }) }), commands: failing }).process([
          ...backend.all.values(),
        ]);
        assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
        assert.match((out[0] as { reason: string }).reason, /^merge queue check failed: tests fail after merging the ref: `fail` exit 1/);
        const b = backend.all.get('bw-j4') as Issue;
        assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
        assert.strictEqual(verifyRecord(b).checks.find((c) => c.name === 'rerun')?.ok, false, "the re-check's record, not the pre-land one");
        assert.strictEqual(repo.mainSha(), before);
      });

      test('rebased, and the re-check fails its tests and another check: Stuck, not sent back', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-j5', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        repo.forceRebaseResolves(branch);
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-j5', wt)]);
        const out = await new MergeQueue({
          backend,
          git: repo.git,
          workspaceFor: scripted({ prepare: prepares({ ok: false, conflicts: ['root'] }, { ok: true }), addedLines: async () => [FOCUSED_LINE] }),
          commands: failing,
          fixInSession,
        }).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
        assert.match((out[0] as { reason: string }).reason, /^merged the ref but the check failed: rerun: .* \| test-integrity: /s);
        assert.deepStrictEqual(calls, []);
      });

      test('a rebase that fails without conflicts (a dirty worktree) is Stuck on a conflict naming why; nothing sent to the session', async () => {
        const { dir: wt } = repo.makeBead('bw-k1', 'root', 'branch edit');
        repo.commitMain('root', 'main edit'); // the squash conflicts, so land recovery rebases the worktree
        repo.makeUntracked(wt, 'scratch.txt');
        const { calls, fixInSession } = sentTo();
        const backend = memoryBackend([bead('bw-k1', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, fixInSession }).process([...backend.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-k1', reason: `merge queue could not merge the ref into bw-k1: ${wt} is not clean: cannot merge the ref into it there` }]);
        assert.deepStrictEqual(calls, []);
        assert.strictEqual((backend.all.get('bw-k1') as Issue).metadata?.[META_WAITING_REASON], 'conflict');
      });

      test('a session that cannot be started: the rebase is aborted and the bead waits, failure_reason and the send step naming why', async () => {
        const { dir: wt } = repo.makeBead('bw-r7', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        const { recorded, events } = recorder();
        const backend = memoryBackend([bead('bw-r7', wt)]);
        const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events, fixInSession: async () => Promise.reject(new Error('no terminal')) }).process([
          ...backend.all.values(),
        ]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-r7', reason: 'merge queue check failed: merging the ref conflicts in: root; not sent to its session: no terminal' }]);
        assert.strictEqual(await repo.git.mergeInProgress(wt), false, 'aborted');
        assert.deepStrictEqual(stepEvents(recorded, 'send-to-session'), [
          { kind: 'step', step: 'send-to-session', edge: 'started' },
          { kind: 'step', step: 'send-to-session', edge: 'ended', outcome: 'failed', detail: 'no terminal' },
        ]);
      });

      test('a conflict sent to the session is reported as sent back', async () => {
        const { dir: wt } = repo.makeBead('bw-r8', 'root', 'branch edit');
        repo.commitMain('root', 'main edit');
        const { lines, report } = reporter();
        const backend = memoryBackend([bead('bw-r8', wt)]);
        await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, fixInSession: sentTo().fixInSession, report }).process([...backend.all.values()]);
        assert.deepStrictEqual(lines, ['bw-r8: not merged; sent back to its session to fix (merging the ref conflicts in: root). Its fixed diff comes back to Ready to merge.']);
      });
    });

    suite('landing', () => {
      test('a landed commit that fails post-land verification parks the bead Stuck, merged_commit kept, not closed (bw-fpmn)', async () => {
        const { dir: wt } = repo.makeBead('bw-pv', 'pv.txt');
        const checked: string[] = [];
        const backend = memoryBackend([bead('bw-pv', wt)]);
        const queue = new MergeQueue({
          backend,
          git: repo.git,
          workspaceFor: scripted({ checkLanded: async (c) => (checked.push(c), { ok: false, detail: 'its tree abc is not the verified rebased tree def' }) }),
          commands: PASS,
        });
        const out = await queue.process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
        assert.match((out[0] as { reason: string }).reason, /was not verified as landed: its tree abc is not the verified rebased tree def/);
        assert.deepStrictEqual(checked, [repo.mainSha()]);
        const after = backend.all.get('bw-pv') as Issue;
        assert.strictEqual(after.status, 'in_progress');
        assert.strictEqual(after.metadata?.[META_MERGED_COMMIT], repo.mainSha());
      });

      test('a landed commit that passes post-land verification closes the bead as before (bw-fpmn)', async () => {
        const { dir: wt } = repo.makeBead('bw-pw', 'pw.txt');
        const backend = memoryBackend([bead('bw-pw', wt)]);
        const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: scripted({ checkLanded: async () => ({ ok: true }) }), commands: PASS });
        const out = await queue.process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.strictEqual((backend.all.get('bw-pw') as Issue).status, 'closed');
      });

      test('a squash that still conflicts after one rebase gives up: rebased once, Stuck with the land\'s reason', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-l', 'l.txt');
        repo.forceRebaseResolves(branch);
        let rebases = 0;
        const git = strictGit({
          land: async (b) => ({ ok: false, reason: `squash of ${b} onto main failed: merge conflict in root` }),
          mergeRefInto: async (b, d) => ((rebases += 1), repo.git.mergeRefInto(b, d)),
        });
        const backend = memoryBackend([bead('bw-l', wt)]);
        const out = await queueFor(backend, PASS, git).process([...backend.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-l', reason: 'merge queue could not land bw-l: squash of bead/bw-l onto main failed: merge conflict in root' }]);
        assert.strictEqual(rebases, 1);
      });

      test('a land failing for a reason other than a push race is not retried, and no landed commit is looked up', async () => {
        const { dir: wt } = repo.makeBead('bw-f', 'f.txt');
        let lands = 0;
        let lookups = 0;
        const git = strictGit({
          land: async () => ((lands += 1), { ok: false, reason: 'squash of bead/bw-f onto main failed: unknown branch' }),
          findCommitsByMessage: async () => ((lookups += 1), [repo.mainSha()]),
        });
        const backend = memoryBackend([bead('bw-f', wt)]);
        const out = await queueFor(backend, PASS, git).process([...backend.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'stuck', id: 'bw-f', reason: 'merge queue could not land bw-f: squash of bead/bw-f onto main failed: unknown branch' }]);
        assert.strictEqual(lands, 1);
        assert.strictEqual(lookups, 0);
      });

      test('"adds nothing" with a merged_commit recorded that is NOT on main is Stuck: no self-heal by message (bw-buqh)', async () => {
        const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
        let lookups = 0;
        const git = strictGit({ land: async (b) => ({ ok: false, reason: `${b} adds nothing to main` }), findCommitsByMessage: async () => ((lookups += 1), [repo.mainSha()]) });
        const seed = bead('bw-n', wt);
        const backend = memoryBackend([{ ...seed, metadata: { ...seed.metadata, [META_MERGED_COMMIT]: 'f'.repeat(40) } }]);
        const out = await queueFor(backend, PASS, git).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
        assert.strictEqual(lookups, 0);
        assert.strictEqual((backend.all.get('bw-n') as Issue).status, 'in_progress');
      });

      test('a bead with no git_branch recorded lands, records and deletes bead/<id>', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-nb', 'nb.txt');
        const seed = bead('bw-nb', wt);
        const { git_branch: _drop, ...meta } = seed.metadata ?? {};
        const backend = memoryBackend([{ ...seed, metadata: meta }]);
        const out = await queueFor(backend, PASS, strictGit()).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        const done = backend.all.get('bw-nb') as Issue;
        assert.strictEqual(done.metadata?.[META_BRANCH_COMMIT_COUNT], '1');
        assert.strictEqual(repo.localBranchExists(branch), false);
        assert.strictEqual(repo.remoteBranchExists(branch), false);
      });

      test('a bead with an empty summary is squashed under its subject line alone', async () => {
        const { dir: wt } = repo.makeBead('bw-s', 's.txt');
        const backend = memoryBackend([bead('bw-s', wt, { metadata: { ...bead('bw-s', wt).metadata, summary: '' } })]);
        const out = await queueFor(backend).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
        assert.strictEqual(repo.commitMessage(repo.mainSha()), 'Title of bw-s (bw-s)');
      });

      test('the close reason names the squash commit (closeout/evidence.ts reads it back)', async () => {
        const { dir: wt } = repo.makeBead('bw-cr', 'cr.txt');
        const backend = memoryBackend([bead('bw-cr', wt)]);
        await queueFor(backend).process([...backend.all.values()]);
        assert.strictEqual((backend.all.get('bw-cr') as Issue).notes, `Merged to main in ${repo.mainSha()} by the merge queue (squash).`);
      });

      test('an already-landed bead with no git_worktree_path closes and cleans up its branch without asking git about an empty worktree', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-nw', 'nw.txt');
        const landed = await repo.git.land(branch, 'Title of bw-nw (bw-nw)');
        assert.ok(landed.ok);
        const seed = bead('bw-nw', wt);
        const { git_worktree_path: _drop, ...meta } = seed.metadata ?? {};
        const backend = memoryBackend([{ ...seed, metadata: { ...meta, [META_MERGED_COMMIT]: landed.commit } }]);
        const out = await queueFor(backend, PASS, strictGit()).process([...backend.all.values()]);
        assert.deepStrictEqual(out, [{ kind: 'merged', id: 'bw-nw', commit: landed.commit }]);
        assert.strictEqual(repo.localBranchExists(branch), false);
      });

      test('a kit/ change lands with no event sink configured (the CLI\'s queue)', async () => {
        repo.installKitTooling();
        const { dir: wt } = repo.makeBead('bw-kc', 'kit/hooks/new-guard.js', 'guard v2');
        const backend = memoryBackend([bead('bw-kc', wt)]);
        const out = await queueFor(backend).process([...backend.all.values()]);
        assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      });

      test('a failed kit reinstall records the reinstall-kit step as failed, with the install\'s error', async () => {
        repo.installKitTooling();
        repo.breakKitInstall('install exploded');
        const { dir: wt } = repo.makeBead('bw-kf', 'kit/hooks/new-guard.js', 'guard v2');
        const { recorded, events } = recorder();
        const backend = memoryBackend([bead('bw-kf', wt)]);
        await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);
        const kit = stepEvents(recorded, 'reinstall-kit') as Array<{ edge: string; outcome?: string; detail?: string }>;
        assert.deepStrictEqual(kit.map((e) => [e.edge, e.outcome]), [
          ['started', undefined],
          ['ended', 'failed'],
        ]);
        assert.match(String(kit[1].detail), /install exploded/);
      });

      test('a rejected close records the close step as failed', async () => {
        const { dir: wt } = repo.makeBead('bw-cx', 'cx.txt');
        const inner = memoryBackend([bead('bw-cx', wt)]);
        const backend: QueueBackend = {
          addLabel: (id, l) => inner.addLabel(id, l),
          removeLabel: (id, l) => inner.removeLabel(id, l),
          relabel: (id, add, remove) => inner.relabel(id, add, remove),
          setMetadata: (id, k, v) => inner.setMetadata(id, k, v),
          show: (id) => inner.show(id),
          close: async () => Promise.reject(new Error('blocked')),
        };
        const { recorded, events } = recorder();
        await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...inner.all.values()]);
        assert.deepStrictEqual(stepEvents(recorded, 'close'), [
          { kind: 'step', step: 'close', edge: 'started' },
          { kind: 'step', step: 'close', edge: 'ended', outcome: 'failed' },
        ]);
      });
    });

    suite('cleanup retries and leftovers', () => {
      /** Closed, merged by the queue, its cleanup failed: `dispatch-cleanup-pending`, merged_commit on main. */
      async function pendingBead(id: string) {
        const { dir: wt } = repo.makeBead(id, `${id}.txt`);
        const backend = memoryBackend([bead(id, wt)]);
        let fail = true;
        const q = queueFor(backend, PASS, { ...repo.git, removeWorktree: async (d) => (fail ? Promise.reject(new Error('locked')) : repo.git.removeWorktree(d)) });
        assert.strictEqual((await q.process([...backend.all.values()]))[0].kind, 'cleanup-pending');
        fail = false;
        return { q, backend, wt };
      }

      test('retryCleanup leaves alone a closed bead without the label, and an open bead with it', async () => {
        const closed = await pendingBead('bw-c1');
        await closed.backend.removeLabel('bw-c1', 'dispatch-cleanup-pending');
        await closed.q.retryCleanup('bw-c1');
        assert.ok(repo.folderExists(closed.wt), 'closed, unlabeled: untouched');

        const { dir: wt } = repo.makeBead('bw-c2', 'c2.txt');
        const backend = memoryBackend([bead('bw-c2', wt, { labels: ['dispatch-cleanup-pending'], metadata: { ...bead('bw-c2', wt).metadata, [META_MERGED_COMMIT]: repo.mainSha() } })]);
        await queueFor(backend).retryCleanup('bw-c2');
        assert.ok(repo.folderExists(wt), 'open: untouched');
        assert.deepStrictEqual((backend.all.get('bw-c2') as Issue).labels, ['dispatch-cleanup-pending']);
      });

      test('retryCleanup refuses a merged_commit that is not on main, removing nothing and keeping the label', async () => {
        const { q, backend, wt } = await pendingBead('bw-c3');
        await backend.setMetadata('bw-c3', META_MERGED_COMMIT, 'f'.repeat(40));
        assert.deepStrictEqual(await q.cleanupFacts(backend.all.get('bw-c3') as Issue), { mergedOnMain: false, worktreeDirty: false });
        await assert.rejects(q.retryCleanup('bw-c3'), /bw-c3: merged_commit is missing or not on main; nothing removed/);
        assert.ok(repo.folderExists(wt));
        assert.deepStrictEqual((backend.all.get('bw-c3') as Issue).labels, ['dispatch-cleanup-pending']);
      });

      test('cleanupFacts with no merged_commit and no worktree recorded asks git nothing about empty values', async () => {
        const q = queueFor(memoryBackend([]), PASS, strictGit());
        assert.deepStrictEqual(await q.cleanupFacts(bead('bw-e', '', { status: 'closed', metadata: {} })), { mergedOnMain: false, worktreeDirty: false });
      });

      const closedOutsideQueue = (id: string, wt: string, over: Partial<Issue> = {}) => bead(id, wt, { status: 'closed', labels: [], ...over });

      test('unlabeledCleanupFacts: a worktree left behind with its branch already gone is still a leftover', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-w1', 'w1.txt');
        await repo.git.removeBranch(branch);
        const q = queueFor(memoryBackend([]));
        const facts = await q.unlabeledCleanupFacts(closedOutsideQueue('bw-w1', wt, { metadata: { git_branch: branch, git_worktree_path: wt } }));
        assert.strictEqual(facts.hasLeftover, true);
      });

      test('unlabeledCleanupFacts: no git_branch recorded falls back to bead/<id>', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-w2', 'w2.txt');
        repo.fastForwardMain(branch);
        repo.dropWorktree(wt);
        const q = queueFor(memoryBackend([]), PASS, strictGit());
        assert.deepStrictEqual(await q.unlabeledCleanupFacts(closedOutsideQueue('bw-w2', wt, { metadata: { git_worktree_path: wt } })), { hasLeftover: true, commit: repo.branchTip(branch), worktreeDirty: false });
      });

      test('unlabeledCleanupFacts / markUnlabeledCleanupPending: only a git_branch recorded -- no git call with an empty worktree or commit', async () => {
        const { branch } = repo.makeBead('bw-w3', 'w3.txt');
        repo.fastForwardMain(branch);
        const backend = memoryBackend([closedOutsideQueue('bw-w3', '', { metadata: { git_branch: branch } })]);
        const q = queueFor(backend, PASS, strictGit());
        assert.deepStrictEqual(await q.unlabeledCleanupFacts(backend.all.get('bw-w3') as Issue), { hasLeftover: true, commit: repo.branchTip(branch), worktreeDirty: false });
        await q.markUnlabeledCleanupPending('bw-w3');
        assert.deepStrictEqual((backend.all.get('bw-w3') as Issue).labels, ['dispatch-cleanup-pending']);
      });

      test('unlabeledCleanupFacts: a recorded merged_commit that is not on main is never taken as the commit', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-w4', 'w4.txt');
        const q = queueFor(memoryBackend([]));
        const facts = await q.unlabeledCleanupFacts(closedOutsideQueue('bw-w4', wt, { metadata: { git_branch: branch, git_worktree_path: wt, [META_MERGED_COMMIT]: 'f'.repeat(40) } }));
        assert.deepStrictEqual(facts, { hasLeftover: true, commit: undefined, worktreeDirty: false });
      });

      test('markUnlabeledCleanupPending leaves an open bead alone, however merged its leftover looks', async () => {
        const { dir: wt, branch } = repo.makeBead('bw-w5', 'w5.txt');
        repo.fastForwardMain(branch);
        const backend = memoryBackend([bead('bw-w5', wt, { labels: [] })]);
        await queueFor(backend).markUnlabeledCleanupPending('bw-w5');
        assert.deepStrictEqual((backend.all.get('bw-w5') as Issue).labels, []);
        assert.strictEqual((backend.all.get('bw-w5') as Issue).metadata?.[META_MERGED_COMMIT], undefined);
      });
    });
  });
});

suite('MergeQueue batching (bw-vvke, B3)', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  /** A queue wired to a real MergeBatch over the fake repo; `groups` records the ids each batch call was handed. */
  function batchingQueue(backend: QueueBackend, size: number, commands: string[] = PASS) {
    const groups: string[][] = [];
    const inner = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands });
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands,
      batchSize: () => size,
      batch: {
        process: (issues) => {
          groups.push(issues.map((i) => i.id).sort());
          return inner.process(issues);
        },
      },
    });
    return { queue, groups };
  }

  function beads(ids: string[], badId?: string) {
    const worktrees = new Map(ids.map((id) => [id, repo.makeBead(id, id === badId ? 'bad.txt' : `${id}.txt`).dir]));
    return memoryBackend(ids.map((id) => bead(id, worktrees.get(id) as string)));
  }

  test('AC1: ready beads are grouped up to the batch size; a leftover bead merges alone', async () => {
    const backend = beads(['bw-a', 'bw-b', 'bw-c']);

    const { queue, groups } = batchingQueue(backend, 2);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged', 'merged']);
    assert.deepStrictEqual(groups, [['bw-a', 'bw-b']], 'one group of two; the third bead merged alone');
    for (const id of ['bw-a', 'bw-b', 'bw-c']) {
      assert.strictEqual((backend.all.get(id) as Issue).status, 'closed', `${id} closed`);
    }
  });

  test('AC1: the group handed to the batch holds at most batchSize beads, the rest follow in later groups', async () => {
    const backend = beads(['bw-a', 'bw-b', 'bw-c', 'bw-d', 'bw-e']);
    const { queue, groups } = batchingQueue(backend, 2);

    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out.filter((o) => o.kind === 'merged').length, 5);
    assert.deepStrictEqual(groups.map((g) => g.length), [2, 2], 'two groups of two; the fifth bead merged alone');
  });

  test('AC1: batch size 1 (the default) never calls the batch; each bead merges alone', async () => {
    const backend = beads(['bw-a', 'bw-b']);
    const { queue, groups } = batchingQueue(backend, 1);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    assert.deepStrictEqual(groups, []);
  });

  test('AC1: a group is checked once — the command runs once for the group, not once per bead', async () => {
    const backend = beads(['bw-a', 'bw-b', 'bw-c', 'bw-d']);
    let runs = 0;
    const inner = repo.runner;
    repo.runner = (command, files, env) => {
      runs += 1;
      return inner(command, files, env);
    };
    const { queue } = batchingQueue(backend, 4);

    await queue.process([...backend.all.values()]);

    assert.strictEqual(runs, 1);
  });

  test('bw-unfy.3 AC1: batch size 3 with three beads runs the gate once and lands all three, each with its own merged_commit', async () => {
    const backend = beads(['bw-a', 'bw-b', 'bw-c']);
    let runs = 0;
    const inner = repo.runner;
    repo.runner = (command, files, env) => {
      runs += 1;
      return inner(command, files, env);
    };
    const { queue, groups } = batchingQueue(backend, 3);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged', 'merged']);
    assert.strictEqual(runs, 1, 'the gate command ran once');
    assert.deepStrictEqual(groups, [['bw-a', 'bw-b', 'bw-c']]);
    const commits = ['bw-a', 'bw-b', 'bw-c'].map((id) => String((backend.all.get(id) as Issue).metadata?.[META_MERGED_COMMIT]));
    assert.ok(commits.every((c) => c !== '' && c !== 'undefined'), 'each has a merged_commit');
    assert.strictEqual(new Set(commits).size, 3, 'each its own');
  });

  test('bw-unfy.3 AC4: main\'s tip tree equals the tree the batch tested, and the beads close', async () => {
    const backend = beads(['bw-a', 'bw-b']);
    const { queue } = batchingQueue(backend, 2);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    const tip = String((backend.all.get('bw-b') as Issue).metadata?.[META_MERGED_COMMIT]);
    assert.strictEqual(await repo.batchGit.landedTree(), await repo.batchGit.treeOf(tip), 'the last landed commit is the chain tip');
  });

  test('bw-unfy.3 AC4: a landed tree that is not the tested one parks every bead of the batch instead of closing it', async () => {
    const backend = beads(['bw-a', 'bw-b']);
    repo.landedTreeSkew = 'not-the-tested-tree';
    const { queue } = batchingQueue(backend, 2);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['stuck', 'stuck']);
    for (const id of ['bw-a', 'bw-b']) {
      const issue = backend.all.get(id) as Issue;
      assert.notStrictEqual(issue.status, 'closed', `${id} not closed`);
      assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
      assert.match(String(issue.metadata?.[META_FAILURE_REASON]), /not verified as landed.*not-the-tested-tree/);
    }
  });

  test('AC2: a red batch bisects to the bad bead, which waits on the human; the rest merge', async () => {
    const ids = ['bw-a', 'bw-b', 'bw-c', 'bw-d'];
    const backend = beads(ids, 'bw-c');
    const { queue } = batchingQueue(backend, 4, ['absent:bad.txt']);

    const out = await queue.process([...backend.all.values()]);

    const byId = new Map(out.map((o) => [o.id, o.kind]));
    assert.strictEqual(byId.get('bw-c'), 'stuck');
    for (const id of ['bw-a', 'bw-b', 'bw-d']) {
      assert.strictEqual(byId.get(id), 'merged', `${id} merged despite bw-c`);
      assert.ok(repo.mainFile(`${id}.txt`) !== undefined, `${id}.txt on main`);
    }
    assert.strictEqual(repo.mainFile('bad.txt'), undefined, 'the bad bead did not land');
    assert.deepStrictEqual((backend.all.get('bw-c') as Issue).labels, ['dispatch-waiting']);
  });

  test('a merged bead in a batch still has its session closed and afterMerge told, as when it merges alone', async () => {
    const backend = beads(['bw-a', 'bw-b']);
    const closed: string[] = [];
    const told: string[] = [];
    const inner = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands: PASS });
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      batchSize: () => 2,
      batch: inner,
      closeSession: async (id) => void closed.push(id),
      afterMerge: (id) => void told.push(id),
    });

    await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(closed.sort(), ['bw-a', 'bw-b']);
    assert.deepStrictEqual(told.sort(), ['bw-a', 'bw-b']);
  });

  test('a batch that throws leaves its beads queued and reports an error for each', async () => {
    const backend = beads(['bw-a', 'bw-b']);
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      batchSize: () => 2,
      batch: { process: async () => Promise.reject(new Error('disk full')) },
    });

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['error', 'error']);
    assert.deepStrictEqual((backend.all.get('bw-a') as Issue).labels, ['dispatch-merging']);
  });
});

suite('the independent removal check reaches every queue entry point (bw-ksjc)', () => {
  const F = 'src/foo.test.ts';
  const unexplained: VerifyWorkspace['removedLines'] = async () => [{ path: F, text: "  test('dropped rule', () => {});" }];

  setup(() => {
    repo = new FakeRepo();
  });

  /** The fake repo's workspace for a bead, reporting one removed test no tests_touched entry matches. */
  const withRemoval = (issue: Issue): VerifyWorkspace | undefined => {
    const ws = repo.workspaceFor(issue);
    return ws && { ...ws, changedFiles: async () => [{ path: F, status: 'modified' }], removedLines: unexplained };
  };

  test('MergeQueue: the judge is called for an unexplained removal, and its verdict lets the bead land', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const asked: string[] = [];
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: withRemoval,
      commands: PASS,
      judgeRemoval: () => async (r) => {
        asked.push(r.name);
        return { legitimate: true, reason: 'superseded', citation: 'criterion 1' };
      },
    });
    const [out] = await queue.process([...backend.all.values()]);
    assert.deepStrictEqual(asked, ['dropped rule']);
    assert.strictEqual(out.kind, 'merged', JSON.stringify(out));
  });

  test('MergeQueue: a refusing judge keeps the bead out, and its verdict is in the failure shown (a removal with no entry and no accepting verdict still fails)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: withRemoval,
      commands: PASS,
      judgeRemoval: () => async () => ({ legitimate: false, reason: 'the rule is still live', citation: 'src/foo.ts' }),
    });
    const [out] = await queue.process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'stuck', JSON.stringify(out));
    assert.match(String((backend.all.get('bw-a') as Issue).metadata?.[META_FAILURE_REASON]), /not accepted by the independent check: the rule is still live/);
  });

  test('MergeBatch: the per-bead cheap check calls the judge too', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const asked: string[] = [];
    const batch = new MergeBatch({
      backend,
      git: repo.batchGit,
      workspaceFor: withRemoval,
      commands: PASS,
      judgeRemoval: async (r) => {
        asked.push(r.name);
        return { legitimate: true, reason: 'superseded', citation: 'criterion 1' };
      },
    });
    await batch.process([...backend.all.values()], {});
    assert.deepStrictEqual(asked, ['dropped rule']);
  });
});

suite('MergeQueue takes the test slot itself (bw-unfy.8)', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  /** A slot the test controls: `acquireSlot` waits on `open()` once `block()` has been called, and counts grants and releases. */
  function fakeSlot() {
    const state = { acquired: 0, released: 0, asked: 0 };
    let gate: Promise<void> | undefined;
    let open = (): void => undefined;
    return {
      state,
      block: () => {
        gate = new Promise<void>((resolve) => (open = resolve));
      },
      open: () => open(),
      acquireSlot: async () => {
        state.asked += 1;
        await gate;
        state.acquired += 1;
        return { env: { BW_TEST_SLOT_HELD: 'tok' }, release: () => void (state.released += 1) };
      },
    };
  }

  const until = async (cond: () => boolean, what: string): Promise<void> => {
    for (let i = 0; i < 200 && !cond(); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(cond(), `timed out waiting for ${what}`);
  };

  /** A bead whose `verify` record names the tree its branch rebases to, so a whenChanged rerun is skipped. */
  const verifiedBead = (id: string): Issue => {
    const { dir, branch } = repo.makeBead(id, `${id}.txt`);
    const base = bead(id, dir);
    return { ...base, metadata: { ...base.metadata, verify: JSON.stringify({ passed: true, checks: [], verifiedTree: repo.rebasedTreeOf(branch) }) } };
  };
  const plainBead = (id: string): Issue => bead(id, repo.makeBead(id, `${id}.txt`).dir);

  function queueWith(backend: QueueBackend, slot: ReturnType<typeof fakeSlot>, size = 3) {
    const groups: string[][] = [];
    const inner = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands: PASS });
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      acquireSlot: slot.acquireSlot,
      batchSize: () => size,
      batch: {
        process: (issues, env) => {
          groups.push(issues.map((i) => i.id).sort());
          return inner.process(issues, env);
        },
      },
    });
    return { queue, groups };
  }

  test('AC1: slot free, one bead ready: a batch of one runs at once, holding the slot only while it runs', async () => {
    const slot = fakeSlot();
    const backend = memoryBackend([plainBead('bw-a')]);
    const { queue, groups } = queueWith(backend, slot);

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.deepStrictEqual(slot.state, { asked: 1, acquired: 1, released: 1 });
    assert.deepStrictEqual(groups, [], 'one bead needs no batch');
  });

  test('AC2: slot held while three beads become ready: one batch of three on release, run under that slot', async () => {
    const slot = fakeSlot();
    slot.block();
    const backend = memoryBackend([plainBead('bw-a'), plainBead('bw-b'), plainBead('bw-c')]);
    const all = [...backend.all.values()];
    const envs: Array<string | undefined> = [];
    const inner = repo.runner;
    repo.runner = (command, files, env) => {
      envs.push(env?.BW_TEST_SLOT_HELD);
      return inner(command, files, env);
    };
    const { queue, groups } = queueWith(backend, slot);

    const first = queue.process([all[0]]); // only bw-a was ready when the slot was asked for
    await until(() => slot.state.asked === 1, 'the queue to ask for the slot');
    void queue.process(all); // bw-b and bw-c became ready while it waited
    assert.deepStrictEqual(groups, [], 'nothing is chosen before the slot is granted');
    slot.open();
    const out = await first;

    assert.deepStrictEqual(groups, [['bw-a', 'bw-b', 'bw-c']], 'one batch of everything ready at grant');
    assert.deepStrictEqual(out.map((o) => o.kind).sort(), ['merged', 'merged', 'merged']);
    assert.deepStrictEqual(slot.state, { asked: 1, acquired: 1, released: 1 }, 'one slot for the whole batch');
    assert.deepStrictEqual(envs, ['tok'], 'the gate command ran once, with the slot passed down');
  });

  test('AC3: a bead whose rerun is skipped lands while another holder has the slot', async () => {
    const slot = fakeSlot();
    slot.block();
    const backend = memoryBackend([plainBead('bw-slow'), verifiedBead('bw-skip')]);
    const { queue } = queueWith(backend, slot);

    const run = queue.process([...backend.all.values()]);

    await until(() => (backend.all.get('bw-skip') as Issue).status === 'closed', 'the skipped bead to land without the slot');
    assert.strictEqual((backend.all.get('bw-slow') as Issue).status, 'in_progress', 'the bead that needs the gate still waits');
    assert.strictEqual(slot.state.acquired, 0);
    slot.open();
    const out = await run;
    assert.deepStrictEqual(out.map((o) => `${o.id}:${o.kind}`).sort(), ['bw-skip:merged', 'bw-slow:merged']);
    assert.strictEqual(slot.state.asked, 1, 'only the bead that runs the gate asked for a slot');
    assert.strictEqual(slot.state.released, 1);
  });

  test('a failed slot request leaves the beads queued and reports an error for each; no slot is released that was not taken', async () => {
    const backend = memoryBackend([plainBead('bw-a')]);
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, acquireSlot: () => Promise.reject(new Error('no slot dir')) });

    const out = await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['error']);
    assert.deepStrictEqual((backend.all.get('bw-a') as Issue).labels, ['dispatch-merging']);
  });

  test('the slot is released when a bead throws inside it', async () => {
    const slot = fakeSlot();
    const backend = memoryBackend([plainBead('bw-a')]);
    const queue = new MergeQueue({ backend, git: { ...repo.git, land: () => Promise.reject(new Error('boom')) }, workspaceFor: repo.workspaceFor, commands: PASS, acquireSlot: slot.acquireSlot });

    await queue.process([...backend.all.values()]);

    assert.deepStrictEqual(slot.state, { asked: 1, acquired: 1, released: 1 });
  });
});

suite("MergeQueue stops the merged branch's unfinished CI runs (bw-gevp)", () => {
  setup(() => {
    repo = new FakeRepo();
  });

  const run = (id: number, branch: string, state: CiRun['state']): CiRun => ({ id, name: 'CI', state, url: `https://github.test/runs/${id}`, branch, sha: `${id}`.padStart(7, 'a'), createdAt: '', jobs: [] });

  function host(runs: CiRun[], over: Partial<CiHost> = {}): CiHost & { cancelled: number[] } {
    const cancelled: number[] = [];
    return {
      cancelled,
      runs: async () => ({ ok: true, runs }),
      failedLog: async () => ({ ok: false, why: 'unreadable', message: 'unused' }),
      cancel: async (id) => {
        cancelled.push(id);
        return true;
      },
      ...over,
    };
  }

  function queueWith(backend: QueueBackend, ci: CiHost | undefined, commands: string[] = PASS) {
    const events: Array<[string, BeadEvent]> = [];
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands, ci, events: { record: async (id, e) => void events.push([id, e]) } });
    return { queue, events };
  }

  test("after a land, the branch's queued and running runs are cancelled and each is journaled as a superseded cancel; others are left", async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const ci = host([run(1, 'bead/bw-a', 'waiting'), run(2, 'bead/bw-a', 'running'), run(3, 'bead/bw-a', 'passed'), run(4, 'bead/bw-other', 'waiting'), run(5, 'main', 'running')]);
    const { queue, events } = queueWith(backend, ci);
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.deepStrictEqual(ci.cancelled, [1, 2]);
    const cancels = events.flatMap(([id, e]) => (e.kind === 'validation' && e.edge === 'cancel' ? [[id, e.run, e.by, e.why]] : []));
    assert.deepStrictEqual(cancels, [['bw-a', 1, 'beadweaver', 'superseded'], ['bw-a', 2, 'beadweaver', 'superseded']]);
  });

  test("the branch's runs are listed by branch when the host can", async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const asked: string[] = [];
    const ci = host([], { runsOfBranch: async (b) => (asked.push(b), { ok: true, runs: [run(9, b, 'waiting')] }) });
    await queueWith(backend, ci).queue.process([...backend.all.values()]);
    assert.deepStrictEqual(asked, ['bead/bw-a']);
    assert.deepStrictEqual(ci.cancelled, [9]);
  });

  test('the merge still succeeds when gh is missing, a cancel is refused or throws, or the list cannot be read', async () => {
    const cases: Array<[string, CiHost]> = [
      ['gh missing', host([], { runs: async () => ({ ok: false, why: 'gh-missing', message: 'no gh' }) })],
      ['list throws', host([], { runs: async () => Promise.reject(new Error('boom')) })],
      ['cancel refused', host([run(1, 'bead/bw-a', 'waiting')], { cancel: async () => false })],
      ['cancel throws', host([run(1, 'bead/bw-a', 'waiting')], { cancel: async () => Promise.reject(new Error('boom')) })],
    ];
    for (const [what, ci] of cases) {
      repo = new FakeRepo();
      const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
      const backend = memoryBackend([bead('bw-a', wt)]);
      const { queue, events } = queueWith(backend, ci);
      const out = await queue.process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged', what);
      assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'closed', what);
      assert.deepStrictEqual(events.filter(([, e]) => e.kind === 'validation'), [], `${what}: nothing journaled`);
    }
  });

  test('a merge that fails cancels nothing', async () => {
    const { dir: wt } = repo.makeBead('bw-f', 'f.txt');
    const backend = memoryBackend([bead('bw-f', wt)]);
    const ci = host([run(1, 'bead/bw-f', 'waiting')]);
    const { queue } = queueWith(backend, ci, ['fail']);
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'stuck');
    assert.deepStrictEqual(ci.cancelled, []);
  });
});

suite('CI workflow concurrency (bw-gevp)', () => {
  const workflow = yaml.load(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8')) as { concurrency?: { group?: string; 'cancel-in-progress'?: unknown } };

  test("a new push to a ref cancels that ref's older runs, keyed on github.ref", () => {
    assert.match(String(workflow.concurrency?.group), /\$\{\{ github\.ref \}\}/);
    assert.strictEqual(workflow.concurrency?.['cancel-in-progress'], "${{ github.ref != 'refs/heads/main' }}");
  });

  test('on main cancel-in-progress evaluates to false (a running run is kept, only the newest waiting one stays); elsewhere true', () => {
    const expr = String(workflow.concurrency?.['cancel-in-progress']);
    assert.strictEqual(expr, "${{ github.ref != 'refs/heads/main' }}");
    const evaluate = (ref: string): boolean => ref !== 'refs/heads/main';
    assert.strictEqual(evaluate('refs/heads/main'), false);
    assert.strictEqual(evaluate('refs/heads/bead/bw-x'), true);
  });
});
