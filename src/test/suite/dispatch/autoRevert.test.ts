import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { REVERT_CONFLICT_REASON, respondToRedMain, RevertGit } from '../../../dispatch/autoRevert';
import {
  LABEL_MERGING,
  LABEL_WAITING,
  META_CULPRIT_BEAD,
  META_CULPRIT_COMMIT,
  META_REVERT_BEAD,
  META_REVERTS_COMMIT,
  META_WAITING_REASON,
} from '../../../dispatch/conventions';
import { checkBead, VerifyWorkspace } from '../../../dispatch/verify';
import { META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from '../../../dispatch/intervalChecks';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { culpritRepo, revertBranches } from '../../fakes/culpritRepo';
import { FakeRepo } from '../../fakes/fakeRepo';

// bw-zwmx.3: a red-main bead with a culprit_bead gets one revert bead the merge queue takes like any bead.

const TITLE = 'suite > it fails';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title of ${id}`, status: 'open', priority: 2, issueType: 'bug', labels: [], dependencies: [], ...over };
}

function seeded(): FakeIssueBackend {
  const b = new FakeIssueBackend();
  b.seed(bead('bw-culprit', { status: 'closed', issueType: 'task' }));
  b.seed(
    bead('bw-red', {
      metadata: { [META_RED_TEST]: TITLE, [META_RED_SINCE]: 'green1', [META_RED_COMMIT]: 'red1', [META_CULPRIT_COMMIT]: SHA, [META_CULPRIT_BEAD]: 'bw-culprit' },
    }),
  );
  return b;
}

// A FakeRepo per case: the culprit landed cleanly, or with a later land on the same file so the revert conflicts.
let SHA = '';
let cleanRepo: FakeRepo;
let conflictingRepo: FakeRepo;
function fakeGit(clean: boolean): { git: RevertGit; branches: () => string[] } {
  const repo = clean ? cleanRepo : conflictingRepo;
  return { git: repo.revertGit, branches: () => revertBranches(repo) };
}

const deps = (backend: FakeIssueBackend, git: RevertGit) => ({ backend, git, worktreeDir: (id: string) => `/wt/${id}`, now: () => new Date('2026-10-31T00:00:00Z') });

suite('autoRevert (bw-zwmx.3)', () => {
  setup(async () => {
    const clean = await culpritRepo(false);
    SHA = clean.sha;
    cleanRepo = clean.repo;
    conflictingRepo = (await culpritRepo(true)).repo;
  });

  test('autoRevert: a culprit yields exactly one revert bead labelled dispatch-merging with a handoff and its branch; a second call is a no-op', async () => {
    const backend = seeded();
    const { git, branches } = fakeGit(true);

    await respondToRedMain('revert', deps(backend, git), [TITLE]);
    await respondToRedMain('revert', deps(backend, git), [TITLE]);

    const reverts = (await backend.list()).filter((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA);
    assert.strictEqual(reverts.length, 1, 'one revert bead');
    const revert = reverts[0];
    assert.deepStrictEqual(revert.labels, [LABEL_MERGING]);
    assert.strictEqual(revert.metadata?.git_branch, `bead/${revert.id}`);
    assert.strictEqual(revert.metadata?.git_worktree_path, `/wt/${revert.id}`);
    assert.strictEqual(revert.metadata?.outcome, 'done');
    assert.match(String(revert.metadata?.handoff), new RegExp(`green1\\.\\.red1 found commit ${SHA.slice(0, 10)}`));
    assert.match(String(revert.metadata?.handoff), /suite > it fails/);
    assert.deepStrictEqual(branches(), [`bead/${revert.id}`], 'one branch');
    assert.deepStrictEqual(revert.dependencies.map((d) => [d.dependsOnId, d.type]).sort(), [['bw-culprit', 'related'], ['bw-red', 'related']]);
    assert.strictEqual((await backend.show('bw-red')).metadata?.[META_REVERT_BEAD], revert.id);
  });

  test('autoRevert: the system-written handoff passes the queue\'s checks (handoff, evidence, integrity)', async () => {
    const backend = seeded();
    await respondToRedMain('revert', deps(backend, fakeGit(true).git), [TITLE]);
    const revert = (await backend.list()).find((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA) as Issue;
    const ws: VerifyWorkspace = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) };

    const result = await checkBead(revert, ws, { commands: ['npm test'] });

    assert.ok(result.passed, JSON.stringify(result.checks));
  });

  test('autoRevert: a revert removing a whole test file and a test from a surviving file passes test-integrity with no session editing it (bw-ksjc)', async () => {
    const backend = seeded();
    const git: RevertGit = { ...cleanRepo.revertGit, addedTests: async () => ['src/test/suite/metrics/freezeProfile.test.ts', 'writes a profile for a stall over 5 s'] };
    await respondToRedMain('revert', deps(backend, git), [TITLE]);
    const revert = (await backend.list()).find((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA) as Issue;
    const F = 'scripts/metrics/eventLoop.test.js';
    const ws: VerifyWorkspace = {
      changedFiles: async () => [
        { path: 'src/test/suite/metrics/freezeProfile.test.ts', status: 'deleted' },
        { path: F, status: 'modified' },
      ],
      addedLines: async () => [],
      removedLines: async () => [{ path: F, text: "  test('writes a profile for a stall over 5 s', () => {});" }],
      run: async () => ({ exitCode: 0, output: '' }),
    };

    const result = await checkBead(revert, ws, { commands: ['npm test'] });

    assert.ok(result.passed, JSON.stringify(result.checks));
    const touched = JSON.parse(String(revert.metadata?.tests_touched)) as { test: string; reason: string }[];
    assert.deepStrictEqual(touched.map((t) => t.test), ['src/test/suite/metrics/freezeProfile.test.ts', 'writes a profile for a stall over 5 s']);
    assert.ok(touched.every((t) => /reverted with bw-culprit/.test(t.reason)));
  });

  test('autoRevert: a conflicting revert creates no branch and puts the red-main bead in Needs-you with that reason', async () => {
    const backend = seeded();
    const { git, branches } = fakeGit(false);

    await respondToRedMain('revert', deps(backend, git), [TITLE]);
    await respondToRedMain('revert', deps(backend, git), [TITLE]);

    assert.deepStrictEqual(branches(), []);
    assert.strictEqual((await backend.list()).filter((i) => i.metadata?.[META_REVERTS_COMMIT]).length, 0, 'no revert bead');
    const red = await backend.show('bw-red');
    assert.ok((red.labels ?? []).includes(LABEL_WAITING));
    assert.strictEqual(red.metadata?.[META_WAITING_REASON], 'conflict');
    assert.match(String(red.metadata?.failure_reason), new RegExp(`^${REVERT_CONFLICT_REASON}`));
  });

  test('autoRevert: a branch that fails after the check closes the revert bead and sends the red-main bead to Needs-you', async () => {
    const backend = seeded();
    const git: RevertGit = { ...cleanRepo.revertGit, createBranch: async () => ({ ok: false, reason: 'race' }) };

    await respondToRedMain('revert', deps(backend, git), [TITLE]);

    const created = (await backend.list()).filter((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA);
    assert.deepStrictEqual(created.map((i) => i.status), ['closed']);
    assert.ok(!(created[0].labels ?? []).includes(LABEL_MERGING));
    const red = await backend.show('bw-red');
    assert.ok((red.labels ?? []).includes(LABEL_WAITING));
    assert.strictEqual(red.metadata?.[META_REVERT_BEAD], undefined);
  });

  test('autoRevert: under fixForward no revert bead is created', async () => {
    const backend = seeded();
    const { git, branches } = fakeGit(true);

    await respondToRedMain('fixForward', deps(backend, git), [TITLE]);

    assert.strictEqual((await backend.list()).length, 2, 'no bead created');
    assert.deepStrictEqual(branches(), []);
    assert.deepStrictEqual((await backend.show('bw-red')).dependencies, [{ dependsOnId: 'bw-culprit', type: 'caused-by' }]);
  });

  test('autoRevert: a red-main bead with no culprit_bead is left alone', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(bead('bw-red', { metadata: { [META_RED_TEST]: TITLE, [META_CULPRIT_COMMIT]: SHA } }));
    const { git, branches } = fakeGit(true);

    await respondToRedMain('revert', deps(backend, git), [TITLE]);

    assert.strictEqual((await backend.list()).length, 1);
    assert.deepStrictEqual(branches(), []);
  });
});
