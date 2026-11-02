import * as assert from 'assert';
import { checkedOutInMainMessage, mainCheckoutHolding } from '../../../dispatch/branchCheckout';
import { openBeadWorktree } from '../../../dispatch/openWorktree';

suite('open bead worktree (bw-axzc.3)', () => {
  function deps(metadata: Record<string, unknown> | undefined, exists = true) {
    const calls: unknown[][] = [];
    return {
      calls,
      d: {
        show: async () => ({ metadata }),
        exists: () => exists,
        execute: async (command: string, ...args: unknown[]) => void calls.push([command, ...args]),
        toUri: (p: string) => ({ fsPath: p }),
      },
    };
  }

  test('open bead worktree: calls vscode.openFolder with the recorded worktree path and forceNewWindow (AC4)', async () => {
    const { calls, d } = deps({ git_worktree_path: 'Z:/repo/.beads/worktrees/bw-a' });
    assert.deepStrictEqual(await openBeadWorktree(d, 'bw-a'), { opened: true, path: 'Z:/repo/.beads/worktrees/bw-a' });
    assert.deepStrictEqual(calls, [['vscode.openFolder', { fsPath: 'Z:/repo/.beads/worktrees/bw-a' }, { forceNewWindow: true }]]);
  });

  test('open bead worktree: a bead with no recorded worktree, or one gone from disk, says so and opens nothing', async () => {
    const none = deps({});
    const r1 = await openBeadWorktree(none.d, 'bw-a');
    assert.strictEqual(r1.opened, false);
    assert.match((r1 as { message: string }).message, /bw-a records no worktree/);
    const gone = deps({ git_worktree_path: 'Z:/gone' }, false);
    const r2 = await openBeadWorktree(gone.d, 'bw-a');
    assert.match((r2 as { message: string }).message, /Z:\/gone no longer exists/);
    assert.deepStrictEqual([...none.calls, ...gone.calls], []);
  });

  test('bead branch checked out: mainCheckoutHolding finds the branch only in the main checkout, not in a bead worktree', () => {
    const listing = [
      'worktree Z:/repo\nHEAD abc\nbranch refs/heads/bead/bw-a',
      'worktree Z:/repo/.beads/worktrees/bw-b\nHEAD def\nbranch refs/heads/bead/bw-b',
    ].join('\n\n');
    assert.strictEqual(mainCheckoutHolding(listing, 'bead/bw-a', 'z:\\repo'), 'Z:/repo');
    assert.strictEqual(mainCheckoutHolding(listing, 'bead/bw-b', 'Z:/repo'), undefined);
    assert.strictEqual(checkedOutInMainMessage('bead/bw-a', 'Z:\\repo'), 'bead/bw-a is checked out in Z:/repo; switch it to another branch, or use Open bead worktree');
  });
});
