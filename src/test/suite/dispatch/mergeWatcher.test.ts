import * as assert from 'assert';
import { watchMerges, MergeGit, MergeBackend } from '../../../dispatch/mergeWatcher';
import { Issue } from '../../../backend/types';

function held(id: string, label: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'in_progress', priority: 1, issueType: 'task', labels: [label], dependencies: [], ...over };
}

/** `merged` maps branch -> the commit on main that carries it; absent = not on main. */
function fakeGit(merged: Record<string, string>, asked: string[] = []): MergeGit {
  return {
    async mergeCommit(branch) {
      asked.push(branch);
      return merged[branch];
    },
  };
}

function fakeBackend(calls: string[] = [], failClose?: string): MergeBackend {
  return {
    async close(id, reason) {
      if (id === failClose) {
        throw new Error('bd refused');
      }
      calls.push(`close ${id}: ${reason}`);
    },
    async removeLabel(id, label) {
      calls.push(`unlabel ${id} ${label}`);
    },
  };
}

suite('watchMerges', () => {
  test('merged needs-merge bead: closed, reason names the commit, label removed after the close', async () => {
    const calls: string[] = [];
    const out = await watchMerges([held('bw-a', 'dispatch-needs-merge')], fakeBackend(calls), fakeGit({ 'bead/bw-a': 'abc1234' }));
    assert.deepStrictEqual(out, [{ kind: 'closed', id: 'bw-a', commit: 'abc1234' }]);
    assert.strictEqual(calls.length, 2);
    assert.match(calls[0], /^close bw-a: .*abc1234/);
    assert.strictEqual(calls[1], 'unlabel bw-a dispatch-needs-merge');
  });

  test('merged bead in any other dispatch state: flagged, never closed', async () => {
    for (const label of ['dispatch-running', 'dispatch-needs-input', 'dispatch-failed', 'dispatch-human']) {
      const calls: string[] = [];
      const out = await watchMerges([held('bw-b', label)], fakeBackend(calls), fakeGit({ 'bead/bw-b': 'def5678' }));
      assert.strictEqual(out.length, 1);
      assert.deepStrictEqual({ kind: out[0].kind, id: out[0].id }, { kind: 'flagged', id: 'bw-b' });
      assert.match((out[0] as { message: string }).message, /merged, acceptance criteria not confirmed.*def5678/);
      assert.deepStrictEqual(calls, [], label);
    }
  });

  test('unmerged bead: no outcome and no writes', async () => {
    const calls: string[] = [];
    const out = await watchMerges([held('bw-c', 'dispatch-needs-merge')], fakeBackend(calls), fakeGit({}));
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(calls, []);
  });

  test('branch comes from git_branch metadata, else bead/<id>', async () => {
    const asked: string[] = [];
    await watchMerges(
      [held('bw-d', 'dispatch-running', { metadata: { git_branch: 'custom/d' } }), held('bw-e', 'dispatch-running')],
      fakeBackend(),
      fakeGit({}, asked),
    );
    assert.deepStrictEqual(asked, ['custom/d', 'bead/bw-e']);
  });

  test('beads that are not in a held dispatch state are ignored', async () => {
    const asked: string[] = [];
    const plain = held('bw-f', 'area-ui');
    const unlabelled = held('bw-g', 'x', { labels: [] });
    const out = await watchMerges([plain, unlabelled], fakeBackend(), fakeGit({ 'bead/bw-f': 'a', 'bead/bw-g': 'b' }, asked));
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(asked, []);
  });

  test('a failure on one bead is reported and does not stop the others', async () => {
    const out = await watchMerges(
      [held('bw-h', 'dispatch-needs-merge'), held('bw-i', 'dispatch-needs-merge')],
      fakeBackend([], 'bw-h'),
      fakeGit({ 'bead/bw-h': 'c1', 'bead/bw-i': 'c2' }),
    );
    assert.deepStrictEqual(out.map((o) => [o.kind, o.id]), [['error', 'bw-h'], ['closed', 'bw-i']]);
    assert.match((out[0] as { message: string }).message, /bd refused/);
  });
});
