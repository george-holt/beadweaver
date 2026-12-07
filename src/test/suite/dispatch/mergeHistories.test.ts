import * as assert from 'assert';
import { FakeRepo } from '../../fakes/fakeRepo';
import { assertHistory, HistoryWorld, Observed, REGRESSIONS, runSequence } from '../../merge/historyHarness';
import { applied, BASE, fileFor, Fault, generate, Op, sharedFor, shrink } from '../../merge/mergeModel';

/**
 * Model-based test of merge-path HISTORIES (bw-jztx.10), run against the in-memory FakeRepo (bw-qcrz): the logic of the
 * histories, many seeds, cheap shrinking. The same operations, model and comparison run over real git in
 * integration/mergeSequences.test.ts (two fixed seeds and the named regressions: the thin wiring check). FakeRepo is held to
 * real git by the QueueGit contract (contracts/queueGit.contract.ts), so a history that passes here means the queue's logic
 * is right against what git does, not against what the fake pretends.
 *
 * BW_MERGE_SEQ_SEEDS='3,9' sets the fixed seeds (8 steps), BW_MERGE_SEQ_N the number of generated sequences (default 500,
 * 12 steps each), BW_MERGE_SEQ_REPLAY='commit,mainConflict,queue,merge' replays one history, and
 * BW_MERGE_SEQ_FAULT=conflictMerges|dirtyCleans|closeKeepsQueued makes the MODEL wrong on purpose, to see the failure report
 * (docs/testing.md "Model-based merge histories").
 */

const SEEDS = (process.env.BW_MERGE_SEQ_SEEDS ?? '1,2').split(',').filter(Boolean).map(Number);
const GENERATED = Number(process.env.BW_MERGE_SEQ_N ?? 500);
const FIXED_LENGTH = 8;
const GENERATED_LENGTH = 12;
const FAULT = process.env.BW_MERGE_SEQ_FAULT as Fault | undefined;

/** A FakeRepo with the model's BASE files and one bead branch (bw-a) in a worktree, not on origin, with no commit of its own. */
async function fakeWorld(): Promise<HistoryWorld> {
  const repo = new FakeRepo();
  for (const [name, content] of Object.entries(BASE)) if (repo.mainFile(name) !== content) repo.commitMain(name, content);
  const initialCommit = repo.mainSha();
  const { branch, dir } = repo.makeUnpushedBead('bw-a');
  return {
    initialCommit,
    git: repo.git,
    workspaceFor: repo.workspaceFor,
    commands: ['pass'],
    worktreePath: dir,
    async apply(op: Op, i: number) {
      switch (op) {
        case 'commit': {
          const f = fileFor('commit', i);
          repo.commitBranch(branch, f.name, f.content);
          break;
        }
        case 'commitShared':
          repo.commitBranch(branch, 'shared.txt', sharedFor('commitShared', i));
          break;
        case 'dirty':
          repo.makeUntracked(dir, 'scratch.txt');
          break;
        case 'clean':
          repo.removeUntracked(dir, 'scratch.txt');
          break;
        case 'push':
          repo.pushBranch(branch);
          break;
        case 'mainClean': {
          const f = fileFor('mainClean', i);
          repo.commitMain(f.name, f.content);
          break;
        }
        case 'mainConflict':
          repo.commitMain('shared.txt', sharedFor('mainConflict', i));
          break;
        default:
          throw new Error(`not a repository step: ${op}`);
      }
    },
    async observe(): Promise<Observed> {
      return {
        mainFiles: repo.mainFiles(),
        mainCommits: repo.commitsSince(initialCommit),
        refSha: repo.mainSha(),
        originMainSha: repo.originMainSha(),
        isAncestor: (ancestor, of) => repo.isAncestor(ancestor, of),
        branchFiles: repo.branchFiles(branch),
        worktree: repo.folderExists(dir),
        scratch: repo.hasUntracked(dir, 'scratch.txt'),
        originBranch: repo.remoteBranchExists(branch),
        extra: () => undefined, // the scratch checkouts and registered worktrees are real git's, checked in integration/mergeSequences.test.ts
      };
    },
    dispose: () => repo.dispose(),
  };
}

const REPLAY_TIER = "npm test (BW_TEST_GREP='replay')";

suite('Merge path histories (model-based, FakeRepo)', function () {
  // Named assert*: the assertion lint (scripts/check-test-assertions.js) trusts a helper by that prefix.
  const assertOnFake = (label: string, ops: readonly Op[]): Promise<void> => assertHistory(label, ops, fakeWorld, FAULT, REPLAY_TIER);

  for (const seed of SEEDS) test(`seed ${seed}`, () => assertOnFake(`seed ${seed}`, generate(seed, FIXED_LENGTH)));

  test(`${GENERATED} generated sequences of ${GENERATED_LENGTH} steps (seeds 1000..${1000 + GENERATED - 1})`, async () => {
    for (let k = 0; k < GENERATED; k++) {
      const seed = 1000 + k;
      await assertOnFake(`generated sequence, seed ${seed}`, generate(seed, GENERATED_LENGTH));
    }
  });

  for (const r of REGRESSIONS) test(`regression: ${r.name}`, () => assertOnFake(r.name, r.ops));

  if (process.env.BW_MERGE_SEQ_REPLAY) {
    test('replay', () => assertOnFake('replay', process.env.BW_MERGE_SEQ_REPLAY!.split(',') as Op[]));
  }

  test('the shrinker reduces a failing history to the shortest that still fails', async () => {
    // Pretend a bug: a history fails exactly when a conflicting main move precedes a pass.
    const fails = async (c: readonly Op[]) => {
      const a = c.indexOf('mainConflict');
      return a >= 0 && c.slice(a).includes('merge');
    };
    const long: Op[] = ['commit', 'push', 'dirty', 'mainConflict', 'mainClean', 'queue', 'clean', 'merge', 'commit', 'cleanup'];
    const short = await shrink(long, fails);
    assert.deepStrictEqual(short, ['mainConflict', 'merge']);
  });

  test('the model knows what the generator cannot do: every generated step is applicable', () => {
    for (let seed = 0; seed < 50; seed++) {
      const ops = generate(seed, FIXED_LENGTH);
      assert.deepStrictEqual(applied(ops), ops, `seed ${seed}`);
    }
  });

  // The harness bites (BW_MERGE_SEQ_FAULT, bw-jztx.10): a model that is wrong on purpose makes a history fail, and the failure is shrunk to the steps that matter.
  const FAULTS: { fault: Fault; history: Op[]; shortest: Op[] }[] = [
    { fault: 'conflictMerges', history: ['commit', 'commitShared', 'push', 'mainConflict', 'mainClean', 'queue', 'merge'], shortest: ['commitShared', 'mainConflict', 'queue', 'merge'] },
    { fault: 'dirtyCleans', history: ['commit', 'push', 'queue', 'dirty', 'merge', 'cleanup'], shortest: ['commit', 'queue', 'dirty', 'merge'] },
    { fault: 'closeKeepsQueued', history: ['commit', 'push', 'queue', 'merge', 'mainClean'], shortest: ['queue', 'merge'] },
  ];
  for (const f of FAULTS) {
    test(`a wrong model rule (${f.fault}) fails the run and shrinks to ${f.shortest.join(', ')}`, async () => {
      assert.strictEqual(await runSequence(fakeWorld, f.history), undefined, 'the right model passes this history');
      const why = await runSequence(fakeWorld, f.history, f.fault);
      assert.ok(why !== undefined, 'the wrong model must be caught');
      const shortest = await shrink(applied(f.history), async (c) => (await runSequence(fakeWorld, c, f.fault)) !== undefined);
      assert.deepStrictEqual(shortest, f.shortest);
      await assert.rejects(assertHistory(f.fault, f.history, fakeWorld, f.fault, REPLAY_TIER), /shortest failing history/);
    });
  }
});
