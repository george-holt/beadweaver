import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { LABEL_PR_OPEN, META_FAILURE_REASON, META_MERGED_COMMIT, META_PR_URL, META_WAITING_REASON } from '../../../dispatch/conventions';
import { watchMerges } from '../../../dispatch/mergeWatcher';
import { type CommandRun, ghPrHost, parsePrState, type PrState } from '../../../dispatch/prLanding';
import { deriveDispatch, STATE_PRESENTATION } from '../../../dispatch/model/dispatch';
import { allBeadNodes } from '../../../views/dispatchTreeModel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { memoryBackend } from '../../fakes/memoryBackend';
import { bead, NOW } from './model/fixture';

/**
 * A Stealth bead follows its pull request (bw-dfsv.7): `gh pr view --json state,mergeCommit` (shimmed) decides whether a
 * PR-open bead closes with the PR's merge commit, goes to Waiting on you naming the PR, or stays.
 */
const URL = 'https://github.com/example/repo/pull/7';
const MERGE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

function prOpenBead(id = 'bw-a'): Issue {
  return {
    id,
    title: `Title of ${id}`,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: '1. it works',
    labels: [LABEL_PR_OPEN],
    dependencies: [],
    metadata: { git_branch: `bead/${id}`, git_worktree_path: `/tmp/${id}`, [META_PR_URL]: URL, pr_branch: 'title-of' },
  };
}

const noGit = { mergeCommit: async () => undefined, isOnMain: async () => false };
const follows = (state: PrState | Error) => ({
  asked: [] as string[],
  async state(url: string): Promise<PrState> {
    this.asked.push(url);
    if (state instanceof Error) {
      throw state;
    }
    return state;
  },
});

suite('PR lifecycle', () => {
  test('MERGED: the bead closes with merged_commit = the PR merge commit, and its cleanup is marked', async () => {
    const backend = memoryBackend([prOpenBead()]);
    const prs = follows({ state: 'MERGED', mergeCommit: MERGE_COMMIT });
    const out = await watchMerges([...backend.all.values()], backend, noGit, undefined, undefined, prs);

    assert.deepStrictEqual(prs.asked, [URL]);
    assert.deepStrictEqual(out, [{ kind: 'closed', id: 'bw-a', commit: MERGE_COMMIT }]);
    const after = backend.all.get('bw-a') as Issue;
    assert.strictEqual(after.status, 'closed');
    assert.strictEqual(after.metadata?.[META_MERGED_COMMIT], MERGE_COMMIT);
    assert.ok(!(after.labels ?? []).includes(LABEL_PR_OPEN), 'PR open label gone');
    assert.ok((after.labels ?? []).includes('dispatch-cleanup-pending'), 'worktree and branches are cleaned up as after a queue merge');
  });

  test('CLOSED unmerged: the bead is Waiting on you, and the reason names the PR', async () => {
    const backend = memoryBackend([prOpenBead()]);
    const out = await watchMerges([...backend.all.values()], backend, noGit, undefined, undefined, follows({ state: 'CLOSED' }));

    assert.strictEqual(out[0].kind, 'stuck');
    const after = backend.all.get('bw-a') as Issue;
    assert.strictEqual(after.status, 'in_progress', 'not closed');
    assert.deepStrictEqual((after.labels ?? []).filter((l) => l.startsWith('dispatch-')), ['dispatch-waiting']);
    assert.strictEqual(after.metadata?.[META_WAITING_REASON], 'checks-failed');
    assert.ok(String(after.metadata?.[META_FAILURE_REASON]).includes(URL), `failure reason names the PR: ${after.metadata?.[META_FAILURE_REASON]}`);
    assert.strictEqual(after.metadata?.[META_MERGED_COMMIT], undefined);
  });

  test('OPEN: the bead stays PR open, untouched', async () => {
    const backend = memoryBackend([prOpenBead()]);
    const out = await watchMerges([...backend.all.values()], backend, noGit, undefined, undefined, follows({ state: 'OPEN' }));

    assert.deepStrictEqual(out, []);
    const after = backend.all.get('bw-a') as Issue;
    assert.strictEqual(after.status, 'in_progress');
    assert.deepStrictEqual(after.labels, [LABEL_PR_OPEN]);
  });

  test('a gh failure, or MERGED with no merge commit, changes nothing; the next pass asks again', async () => {
    const backend = memoryBackend([prOpenBead()]);
    const failed = await watchMerges([...backend.all.values()], backend, noGit, undefined, undefined, follows(new Error('gh pr view failed: network')));
    assert.strictEqual(failed[0].kind, 'error');
    const noCommit = await watchMerges([...backend.all.values()], backend, noGit, undefined, undefined, follows({ state: 'MERGED' }));
    assert.deepStrictEqual(noCommit, []);
    assert.deepStrictEqual((backend.all.get('bw-a') as Issue).labels, [LABEL_PR_OPEN]);
  });

  test('without a PR host, a PR-open bead is left alone (its squash is under another name, so the branch never reaches main)', async () => {
    const backend = memoryBackend([prOpenBead()]);
    const out = await watchMerges([...backend.all.values()], backend, { mergeCommit: async () => MERGE_COMMIT }, undefined, undefined, undefined);
    assert.deepStrictEqual(out, []);
    assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'in_progress');
  });

  test('ghPrHost.state runs gh pr view --json state,mergeCommit and parses the merge commit oid', async () => {
    const calls: string[][] = [];
    const run: CommandRun = async (_c, args) => {
      calls.push(args);
      return { code: 0, stdout: JSON.stringify({ state: 'MERGED', mergeCommit: { oid: MERGE_COMMIT } }), stderr: '' };
    };
    const state = await ghPrHost(() => '.', run).state(URL);
    assert.deepStrictEqual(calls, [['pr', 'view', URL, '--json', 'state,mergeCommit']]);
    assert.deepStrictEqual(state, { state: 'MERGED', mergeCommit: MERGE_COMMIT });
    assert.deepStrictEqual(parsePrState('{"state":"OPEN","mergeCommit":null}'), { state: 'OPEN' });
    assert.throws(() => parsePrState('{"state":"DRAFT"}'));
    await assert.rejects(ghPrHost(() => '.', async () => ({ code: 1, stdout: '', stderr: 'no such PR' })).state(URL), /gh pr view failed: no such PR/);
  });
});

suite('PR open shown', () => {
  const issues = [bead('bw-a', { ...prOpenBead('bw-a'), createdAt: '2026-10-09T00:00:00Z', updatedAt: '2026-10-09T00:00:00Z' })];
  const model = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 });

  test('the model reads the label as the pr-open state, with the PR url', () => {
    const item = model.items.find((i) => i.id === 'bw-a')!;
    assert.strictEqual(item.state, 'pr-open');
    assert.strictEqual(item.prUrl, URL);
    assert.strictEqual(STATE_PRESENTATION['pr-open'].word, 'Merging');
  });

  test('the sidebar row shows the PR open word and the PR URL', () => {
    const node = allBeadNodes(model).find((n) => n.id === 'bw-a')!;
    assert.match(node.description, /Merging/);
    assert.ok(node.description.includes(URL), node.description);
    assert.ok(node.tooltip.includes(URL), node.tooltip);
  });

  test('the Dispatch panel row and bead column show the PR open word and the PR URL', () => {
    const view = buildDispatchView(model, 'bw-a');
    const row = view.beads.find((b) => b.id === 'bw-a')!;
    assert.strictEqual(row.stateLabel, 'Merging');
    assert.strictEqual(row.prUrl, URL);
    assert.strictEqual(view.selected?.stateLabel, 'Merging');
    assert.strictEqual(view.selected?.prUrl, URL);
    assert.ok(view.selected?.reason.includes(URL), 'the column says which pull request it waits on');
  });
});
