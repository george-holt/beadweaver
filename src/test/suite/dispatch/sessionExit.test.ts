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

  test('the push is leased on the recorded git_pushed_commit, and the tip it pushed is recorded before verify (bw-rkyk AC1)', async () => {
    const calls: string[] = [];
    const deps = {
      show: async () => issue({ git_branch: 'bead/bw-a', git_worktree_path: '/wt', git_pushed_commit: 'old' }),
      push: async (branch: string, cwd: string, lease?: string) => {
        calls.push(`push ${branch} ${cwd} lease=${lease}`);
        return 'new';
      },
      recordPushed: async (id: string, sha: string) => {
        calls.push(`recorded ${id} ${sha}`);
      },
      verify: async () => {
        calls.push('verify');
      },
    };
    assert.deepStrictEqual(await finishSession('bw-a', deps), {});
    assert.deepStrictEqual(calls, ['push bead/bw-a /wt lease=old', 'recorded bw-a new', 'verify']);
  });

  test('a first push has no lease; an unchanged tip or no origin records nothing (bw-rkyk)', async () => {
    const recorded: string[] = [];
    const leases: (string | undefined)[] = [];
    const run = (meta: Record<string, string>, pushed: string | undefined) =>
      finishSession('bw-a', {
        show: async () => issue({ git_branch: 'bead/bw-a', git_worktree_path: '/wt', ...meta }),
        push: async (_b: string, _c: string, lease?: string) => {
          leases.push(lease);
          return pushed;
        },
        recordPushed: async (_id: string, sha: string) => void recorded.push(sha),
        verify: async () => undefined,
      });
    await run({}, 'first');
    await run({ git_pushed_commit: 'same' }, 'same');
    await run({}, undefined);
    assert.deepStrictEqual(leases, [undefined, 'same', undefined]);
    assert.deepStrictEqual(recorded, ['first']);
  });

  test('a push that origin refuses (lease mismatch) is reported, nothing recorded, verify still runs (bw-rkyk AC1)', async () => {
    const recorded: string[] = [];
    const r = await finishSession('bw-a', {
      show: async () => issue({ git_branch: 'bead/bw-a', git_worktree_path: '/wt', git_pushed_commit: 'old' }),
      push: async () => {
        throw new Error('someone else pushed to it, so it was not overwritten');
      },
      recordPushed: async (_id: string, sha: string) => void recorded.push(sha),
      verify: async () => undefined,
    });
    assert.match(r.pushError ?? '', /not overwritten/);
    assert.deepStrictEqual(recorded, []);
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
