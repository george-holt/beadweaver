import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { canRevert, revertMergedBead, revertReasonPrefill, RevertGit } from '../../../dispatch/autoRevert';
import {
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  META_MERGED_COMMIT,
  META_REVERT_BEAD,
  META_REVERT_REASON,
  META_REVERTED_BY,
  META_REVERTS_COMMIT,
  META_REVIEW_REJECTION,
} from '../../../dispatch/conventions';
import { applyHumanRevertReturn, humanRevertReturns } from '../../../dispatch/reconcile';
import { checkBead, VerifyWorkspace } from '../../../dispatch/verify';
import { revertBeadHandler } from '../../../views/dispatchTrees';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { culpritRepo, revertBranches } from '../../fakes/culpritRepo';
import { FakeRepo } from '../../fakes/fakeRepo';

// bw-jktu: the Revert… verb. A human reverts a merged bead; it is the bw-zwmx.3 machinery with a human trigger.

const REASON = 'it broke the export on Windows';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title of ${id}`, status: 'open', priority: 2, issueType: 'task', labels: [], dependencies: [], ...over };
}

function merged(over: Partial<Issue> = {}): Issue {
  return bead('bw-done', {
    status: 'closed',
    labels: ['dispatch-cleanup-pending'],
    metadata: { [META_MERGED_COMMIT]: SHA, handoff_at: '2026-10-30T00:00:00Z', verify: '{}', outcome: 'done' },
    ...over,
  });
}

function seeded(original: Issue = merged()): FakeIssueBackend {
  const b = new FakeIssueBackend();
  b.seed(original);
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

suite('revert verb (bw-jktu)', () => {
  setup(async () => {
    const clean = await culpritRepo(false);
    SHA = clean.sha;
    cleanRepo = clean.repo;
    conflictingRepo = (await culpritRepo(true)).repo;
  });

  test('revert verb: a merged bead gets exactly one revert bead (dispatch-merging, branch, handoff naming the reason) and reopens blocked on it; a second invocation is a no-op', async () => {
    const backend = seeded();
    const { git, branches } = fakeGit(true);

    const first = await revertMergedBead(deps(backend, git), 'bw-done', REASON);
    const second = await revertMergedBead(deps(backend, git), 'bw-done', REASON);

    assert.ok(first.ok && second.ok);
    const reverts = (await backend.list()).filter((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA);
    assert.strictEqual(reverts.length, 1, 'one revert bead');
    const revert = reverts[0];
    assert.deepStrictEqual(revert.labels, [LABEL_MERGING]);
    assert.strictEqual(revert.metadata?.git_branch, `bead/${revert.id}`);
    assert.strictEqual(revert.metadata?.git_worktree_path, `/wt/${revert.id}`);
    assert.strictEqual(revert.metadata?.outcome, 'done');
    assert.ok(String(revert.metadata?.handoff).includes(REASON), 'the handoff names the human\'s reason');
    assert.deepStrictEqual(branches(), [`bead/${revert.id}`], 'one branch');
    assert.strictEqual(first.ok && first.revertId, revert.id);

    const original = await backend.show('bw-done');
    assert.strictEqual(original.status, 'open');
    assert.deepStrictEqual(original.dependencies.map((d) => [d.dependsOnId, d.type]), [[revert.id, 'blocks']]);
    assert.strictEqual(original.metadata?.[META_REVERT_BEAD], revert.id);
    assert.strictEqual(original.metadata?.[META_REVERT_REASON], REASON);
    assert.ok(String(original.notes).includes(REASON), 'the reason is in the notes');
    assert.deepStrictEqual(original.labels, [], 'no dispatch label: it is not dispatched before the revert lands');
    assert.strictEqual(original.metadata?.[META_MERGED_COMMIT], undefined);
  });

  test('revert verb: the system-written handoff passes the queue\'s checks', async () => {
    const backend = seeded();
    await revertMergedBead(deps(backend, fakeGit(true).git), 'bw-done', REASON);
    const revert = (await backend.list()).find((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA) as Issue;
    const ws: VerifyWorkspace = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) };

    const result = await checkBead(revert, ws, { commands: ['npm test'] });

    assert.ok(result.passed, JSON.stringify(result.checks));
  });

  test('revert verb: offered only for a closed bead with merged_commit', () => {
    assert.strictEqual(canRevert(merged()), true);
    assert.strictEqual(canRevert(merged({ metadata: {} })), false, 'closed without a merge');
    assert.strictEqual(canRevert(merged({ status: 'open' })), false, 'still open');
    assert.strictEqual(canRevert(bead('bw-x', { labels: [LABEL_NEEDS_MERGE] })), false, 'ready to merge, not merged');
  });

  test('revert verb: refuses a bead that is not merged, and an empty reason, before writing anything', async () => {
    const backend = seeded(merged({ metadata: {} }));
    const { git, branches } = fakeGit(true);

    const notMerged = await revertMergedBead(deps(backend, git), 'bw-done', REASON);
    const empty = await revertMergedBead(deps(seeded(), git), 'bw-done', '  ');

    assert.deepStrictEqual(notMerged.ok, false);
    assert.deepStrictEqual(empty.ok, false);
    assert.deepStrictEqual(branches(), []);
    assert.strictEqual((await backend.list()).length, 1, 'no bead created');
    assert.strictEqual((await backend.show('bw-done')).status, 'closed');
  });

  test('revert verb: a revert that does not apply cleanly creates no branch or bead, leaves the bead closed, and says why', async () => {
    const backend = seeded();
    const { git, branches } = fakeGit(false);

    const out = await revertMergedBead(deps(backend, git), 'bw-done', REASON);

    assert.ok(!out.ok);
    assert.match(out.ok ? '' : out.message, /does not apply cleanly.*c\.txt/);
    assert.deepStrictEqual(branches(), []);
    assert.strictEqual((await backend.list()).length, 1, 'no revert bead');
    const original = await backend.show('bw-done');
    assert.strictEqual(original.status, 'closed');
    assert.strictEqual(original.metadata?.[META_MERGED_COMMIT], SHA);
  });

  test('revert verb: a branch that fails after the check closes the revert bead and leaves the original closed', async () => {
    const backend = seeded();
    const git: RevertGit = { ...cleanRepo.revertGit, createBranch: async () => ({ ok: false, reason: 'race' }) };

    const out = await revertMergedBead(deps(backend, git), 'bw-done', REASON);

    assert.ok(!out.ok);
    assert.deepStrictEqual((await backend.list()).filter((i) => i.metadata?.[META_REVERTS_COMMIT]).map((i) => i.status), ['closed']);
    assert.strictEqual((await backend.show('bw-done')).status, 'closed');
    assert.strictEqual((await backend.show('bw-done')).metadata?.[META_REVERT_BEAD], undefined);
  });

  test('revert verb: the reason is prefilled from the last review_rejection', () => {
    const rejection = JSON.stringify({ criteria: [1], reason: 'the export drops accents', by: 'g', at: '2026-10-29T00:00:00Z' });
    assert.strictEqual(revertReasonPrefill(merged({ metadata: { [META_MERGED_COMMIT]: SHA, [META_REVIEW_REJECTION]: rejection } })), 'the export drops accents');
    assert.strictEqual(revertReasonPrefill(merged()), '');
    assert.strictEqual(revertReasonPrefill(merged({ metadata: { [META_REVIEW_REJECTION]: 'not json' } })), '');
  });

  test('revert verb: when the revert bead merges the reopened bead gets reverted_by and is ready; before that, nothing', async () => {
    const backend = seeded();
    await revertMergedBead(deps(backend, fakeGit(true).git), 'bw-done', REASON);
    const revert = (await backend.list()).find((i) => i.metadata?.[META_REVERTS_COMMIT] === SHA) as Issue;

    assert.deepStrictEqual(humanRevertReturns(await backend.list()), [], 'the revert has not merged');

    await backend.setMetadata(revert.id, META_MERGED_COMMIT, 'cafe1234');
    await backend.close(revert.id, 'merged');
    const owed = humanRevertReturns(await backend.list());
    assert.strictEqual(owed.length, 1);
    await applyHumanRevertReturn(backend, owed[0]);

    const original = await backend.show('bw-done');
    assert.strictEqual(original.metadata?.[META_REVERTED_BY], revert.id);
    assert.strictEqual(original.status, 'open');
    assert.deepStrictEqual(humanRevertReturns(await backend.list()), [], 'a second pass is a no-op');
  });

  test('revert verb: the handler prompts with the prefill, reverts, and reports the conflict to the human; a cancelled prompt does nothing', async () => {
    const rejection = JSON.stringify({ criteria: [], reason: 'wrong colour', by: 'g', at: '2026-10-29T00:00:00Z' });
    const backend = seeded(merged({ metadata: { [META_MERGED_COMMIT]: SHA, [META_REVIEW_REJECTION]: rejection } }));
    const say: string[] = [];
    let prefill = '';
    let answer: string | undefined;
    const handler = (clean: boolean) =>
      revertBeadHandler({
        show: (id) => backend.show(id),
        prompt: async (p) => ((prefill = p), answer),
        revert: (id, reason) => revertMergedBead(deps(backend, fakeGit(clean).git), id, reason),
        info: (m) => say.push(`info: ${m}`),
        warn: (m) => say.push(`warn: ${m}`),
        refresh: () => say.push('refresh'),
      });

    answer = undefined;
    await handler(true)('bw-done');
    assert.strictEqual(prefill, 'wrong colour');
    assert.strictEqual((await backend.list()).length, 1, 'cancelled: nothing made');

    answer = 'wrong colour, and slow';
    await handler(false)('bw-done');
    assert.ok(say.some((m) => /^warn: bw-done: not reverted\..*does not apply cleanly/.test(m)), say.join('\n'));
    assert.strictEqual((await backend.list()).length, 1, 'conflict: nothing made');

    await handler(true)('bw-done');
    assert.ok(say.some((m) => /^info: bw-done: reverting through the merge queue as /.test(m)), say.join('\n'));
    assert.strictEqual((await backend.show('bw-done')).metadata?.[META_REVERT_REASON], 'wrong colour, and slow');
  });
});
