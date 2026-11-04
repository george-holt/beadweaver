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

  test('the exit status and log are recorded on the bead before verify reads them; a terminal end clears them (bw-rdcs.18)', async () => {
    const { calls, deps } = make({});
    const recorded: unknown[] = [];
    const withRecord = { ...deps, recordExit: async (id: string, exit: unknown) => { recorded.push([id, exit]); calls.push('record'); } };
    await finishSession('bw-a', withRecord, { code: 1, log: '/s/bw-a.log' });
    await finishSession('bw-a', withRecord, undefined);
    assert.deepStrictEqual(recorded, [['bw-a', { code: 1, log: '/s/bw-a.log' }], ['bw-a', undefined]]);
    assert.deepStrictEqual(calls, ['record', 'verify', 'record', 'verify']);
  });

  test('a recordExit that fails is reported and verify still runs', async () => {
    const { calls, deps } = make({});
    const r = await finishSession('bw-a', { ...deps, recordExit: async () => { throw new Error('bd down'); } }, { code: 1 });
    assert.match(r.recordError ?? '', /bd down/);
    assert.deepStrictEqual(calls, ['verify']);
  });

  test('append-only: the branch is pushed plainly, with no lease argument, and then verify runs (bw-mjzh.6 AC1)', async () => {
    const calls: string[] = [];
    const deps = {
      show: async () => issue({ git_branch: 'bead/bw-a', git_worktree_path: '/wt', git_pushed_commit: 'old' }),
      push: async (...args: unknown[]) => {
        calls.push(`push ${args.join(' ')}`);
        return 'new';
      },
      verify: async () => {
        calls.push('verify');
      },
    };
    assert.deepStrictEqual(await finishSession('bw-a', deps), {});
    assert.deepStrictEqual(calls, ['push bead/bw-a /wt', 'verify']);
  });

  test('a push that origin refuses is reported and verify still runs (bw-mjzh.6)', async () => {
    let verified = false;
    const r = await finishSession('bw-a', {
      show: async () => issue({ git_branch: 'bead/bw-a', git_worktree_path: '/wt' }),
      push: async () => {
        throw new Error('not an ancestor of the local branch, so it was not overwritten');
      },
      verify: async () => {
        verified = true;
      },
    });
    assert.match(r.pushError ?? '', /not overwritten/);
    assert.ok(verified);
  });

  test('a bead with no recorded branch is not pushed, but verify still runs', async () => {
    const { calls, deps } = make({});
    assert.deepStrictEqual(await finishSession('bw-a', deps), {});
    assert.deepStrictEqual(calls, ['verify']);
  });

  test('recordUsage runs before verify (bw-hjrn.1)', async () => {
    const { calls, deps } = make({});
    const recorded: string[] = [];
    await finishSession('bw-a', { ...deps, recordUsage: async (id: string) => { recorded.push(id); calls.push('usage'); } }, { code: 0 });
    assert.deepStrictEqual(recorded, ['bw-a']);
    assert.deepStrictEqual(calls, ['usage', 'verify']);
  });

  test('a recordUsage that fails is reported and verify still runs (bw-hjrn.1)', async () => {
    const { calls, deps } = make({});
    const r = await finishSession('bw-a', { ...deps, recordUsage: async () => { throw new Error('no transcript'); } }, { code: 0 });
    assert.match(r.usageError ?? '', /no transcript/);
    assert.deepStrictEqual(calls, ['verify']);
  });

  test('no recordUsage dependency: nothing is recorded, verify still runs (bw-hjrn.1)', async () => {
    const { calls, deps } = make({});
    assert.deepStrictEqual(await finishSession('bw-a', deps, { code: 0 }), {});
    assert.deepStrictEqual(calls, ['verify']);
  });
});
