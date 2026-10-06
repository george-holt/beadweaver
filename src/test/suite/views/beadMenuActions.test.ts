import * as assert from 'assert';
import { Issue, IssueBackend } from '../../../backend/types';
import { approveIfDraft, diffIfAwaitingMerge, gitBranchDiff, staleReason } from '../../../views/beadMenuActions';

const bead = (id: string, labels: string[], metadata?: Record<string, unknown>): Issue => ({
  id, title: `Title ${id}`, status: 'open', priority: 1, issueType: 'task', dependencies: [], labels, metadata,
});

/** A backend over `issues` that records writes and, like bd, reflects them in the next read. */
function backend(issues: Issue[]) {
  const removed: string[] = [];
  const b = {
    show: async (id: string) => {
      const i = issues.find((x) => x.id === id);
      if (!i) {
        throw new Error(`no ${id}`);
      }
      return i;
    },
    removeLabel: async (id: string, label: string) => {
      removed.push(`${id}:${label}`);
      const i = issues.find((x) => x.id === id)!;
      i.labels = (i.labels ?? []).filter((l) => l !== label);
    },
  } as unknown as IssueBackend;
  return { b, removed };
}

suite('staleReason: a menu is only as fresh as the page it was drawn on', () => {
  test('no state on the argument (palette, tree) never refuses', () => {
    assert.strictEqual(staleReason('bw-a', undefined, 'ready'), undefined);
    assert.strictEqual(staleReason('bw-a', '', 'ready'), undefined);
  });

  test('the state the page drew is still the state: nothing to say', () => {
    assert.strictEqual(staleReason('bw-a', 'ready', 'ready'), undefined);
  });

  test('a changed state is named on both sides', () => {
    assert.strictEqual(staleReason('bw-a', 'ready', 'in-session'), 'bw-a is now in-session, not ready as the menu was drawn; nothing was done');
  });

  test('a bead that has left the model (closed, deleted) is stale too', () => {
    assert.strictEqual(staleReason('bw-a', 'draft', undefined), 'bw-a is now not tracked, not draft as the menu was drawn; nothing was done');
  });
});

suite('approveIfDraft: Approve from a menu re-reads the bead first', () => {
  test('a draft loses the label, and the read-back confirms it', async () => {
    const { b, removed } = backend([bead('bw-a', ['draft', 'keep'])]);
    assert.deepStrictEqual(await approveIfDraft(b, 'bw-a'), { ok: true });
    assert.deepStrictEqual(removed, ['bw-a:draft']);
  });

  test('a bead that is no longer a draft is refused and nothing is written', async () => {
    const { b, removed } = backend([bead('bw-a', ['keep'])]);
    assert.deepStrictEqual(await approveIfDraft(b, 'bw-a'), { ok: false, message: 'bw-a is not a draft' });
    assert.deepStrictEqual(removed, []);
  });

  test('a bead that cannot be read is an error, not an approval', async () => {
    const { b } = backend([]);
    await assert.rejects(approveIfDraft(b, 'bw-x'), /no bw-x/);
  });
});

suite('diffIfAwaitingMerge: Open Diff from a menu re-reads the bead first', () => {
  const merge = (branch?: unknown) => bead('bw-m', ['dispatch-needs-merge'], branch === undefined ? {} : { git_branch: branch });

  test('a bead awaiting merge gives the diff of the branch it records now', async () => {
    const { b } = backend([merge('bead/bw-m')]);
    const asked: string[] = [];
    const r = await diffIfAwaitingMerge(b, 'bw-m', async (br) => (asked.push(br), 'DIFF'));
    assert.deepStrictEqual(r, { ok: true, branch: 'bead/bw-m', diff: 'DIFF' });
    assert.deepStrictEqual(asked, ['bead/bw-m']);
  });

  test('a bead that is not awaiting merge is refused and no diff is read', async () => {
    const { b } = backend([bead('bw-m', ['dispatch-running'], { git_branch: 'bead/bw-m' })]);
    const r = await diffIfAwaitingMerge(b, 'bw-m', async () => assert.fail('must not read a diff'));
    assert.deepStrictEqual(r, { ok: false, message: 'bw-m is not awaiting merge' });
  });

  test('awaiting merge with no recorded branch is refused', async () => {
    const { b } = backend([merge()]);
    assert.deepStrictEqual(await diffIfAwaitingMerge(b, 'bw-m', async () => 'x'), { ok: false, message: 'bw-m records no branch to diff' });
  });

  test('a diff that cannot be read is reported with the branch', async () => {
    const { b } = backend([merge('bead/bw-m')]);
    assert.deepStrictEqual(await diffIfAwaitingMerge(b, 'bw-m', async () => undefined), { ok: false, message: 'Could not read the diff of bead/bw-m against main' });
  });
});

suite('gitBranchDiff', () => {
  test('refuses branch names that could be read as options or contain odd characters', async () => {
    const read = gitBranchDiff('.');
    assert.strictEqual(await read('--output=x'), undefined);
    assert.strictEqual(await read('a b'), undefined);
    assert.strictEqual(await read(''), undefined);
  });
});
