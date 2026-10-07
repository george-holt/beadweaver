import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { finishSession } from '../../../dispatch/sessionExit';

const issue = (metadata: Record<string, string>): Issue =>
  ({ id: 'bw-a', title: 'x', status: 'in_progress', priority: 1, issueType: 'task', labels: ['dispatch-running'], dependencies: [], metadata }) as Issue;

function make(meta: Record<string, string>, pushFails = false) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      show: async () => issue(meta),
      push: async (branch: string, cwd: string) => {
        calls.push(`push ${branch} ${cwd}`);
        if (pushFails) {
          throw new Error('no remote');
        }
      },
      verify: async () => {
        calls.push('verify');
      },
    },
  };
}

suite('finishSession (bw-rdcs.2)', () => {
  test('pushes the bead branch from its worktree, then runs verify (AC4)', async () => {
    const { calls, deps } = make({ git_branch: 'bead/bw-a', git_worktree_path: 'C:/repo/.beads/worktrees/bw-a' });
    assert.deepStrictEqual(await finishSession('bw-a', deps), {});
    assert.deepStrictEqual(calls, ['push bead/bw-a C:/repo/.beads/worktrees/bw-a', 'verify']);
  });

  test('a failed push is reported, and verify still runs', async () => {
    const { calls, deps } = make({ git_branch: 'bead/bw-a', git_worktree_path: '/wt' }, true);
    const r = await finishSession('bw-a', deps);
    assert.match(r.pushError ?? '', /no remote/);
    assert.deepStrictEqual(calls, ['push bead/bw-a /wt', 'verify']);
  });

  test('a bead with no recorded branch is not pushed, but verify still runs', async () => {
    const { calls, deps } = make({});
    assert.deepStrictEqual(await finishSession('bw-a', deps), {});
    assert.deepStrictEqual(calls, ['verify']);
  });
});
