import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { SessionEndChain, SessionEndChainDeps } from '../../../dispatch/sessionEndChain';

/**
 * `SessionEndChain.endSession` with `reason: 'stopped'` (bw-vbvr): Stop already ended the session itself
 * (`SessionControl.stop`), so this must be a pure no-op -- no backend read, no push, no verify, and so none of the
 * retry chain that a lost session otherwise gets. Every dep but `requestRefresh` throws if touched, so a call that
 * reaches any of them fails the test loudly rather than silently doing the wrong thing.
 */
function untouchedDeps(requestRefresh: () => void): SessionEndChainDeps {
  const boom = (what: string) => (): never => {
    throw new Error(`${what} must not be called for a stopped session end`);
  };
  return {
    backend: boom('backend'),
    root: boom('root'),
    read: boom('read'),
    verifyCommands: boom('verifyCommands'),
    permissionFlags: boom('permissionFlags'),
    startProcess: boom('startProcess'),
    openTerminal: boom('openTerminal'),
    events: { record: boom('events.record') },
    notify: { info: boom('notify.info'), warning: boom('notify.warning'), error: boom('notify.error') },
    requestRefresh,
    log: boom('log'),
  };
}

suite('SessionEndChain.endSession stopped (bw-vbvr)', () => {
  test('a stopped end touches nothing but refreshes the cockpit once', async () => {
    let refreshes = 0;
    const chain = new SessionEndChain(untouchedDeps(() => refreshes++));
    await chain.endSession('bw-a', { reason: 'stopped' });
    assert.strictEqual(refreshes, 1);
    assert.strictEqual(chain.isInFlight('bw-a'), false);
  });

  test('an exit with no reason still runs the normal chain (reaches backend())', async () => {
    let refreshes = 0;
    const chain = new SessionEndChain(untouchedDeps(() => refreshes++));
    await assert.rejects(chain.endSession('bw-a', { exit: { code: 1 } }), /backend must not be called/);
  });
});

suite('SessionEndChain.verifySession: a held bead skips verify (bw-eptd.5)', () => {
  /** addLabel/removeLabel/setMetadata are exactly what verifying a bead writes (verifyWorkspace.ts); recording
   * them, never throwing, proves whether verifyFinishedSession ran without needing a real workspace or VerifyBackend. */
  function fakeBackend(labels: string[]) {
    const calls: string[] = [];
    return {
      show: async (id: string) => ({ id, title: 't', status: 'in_progress', priority: 1, issueType: 'task', labels, dependencies: [], metadata: {} }) as Issue,
      addLabel: async () => void calls.push('addLabel'),
      removeLabel: async () => void calls.push('removeLabel'),
      setMetadata: async () => void calls.push('setMetadata'),
      calls,
    };
  }

  function deps(backend: ReturnType<typeof fakeBackend>, opts: { refresh?: () => void; errors?: string[] } = {}): SessionEndChainDeps {
    return {
      backend: () => backend as never,
      root: () => undefined,
      read: () => undefined,
      verifyCommands: () => [],
      permissionFlags: () => '',
      startProcess: () => {
        throw new Error('must not start a process for a held bead');
      },
      openTerminal: () => {
        throw new Error('must not open a terminal for a held bead');
      },
      events: { record: async () => undefined },
      notify: { info: () => undefined, warning: () => undefined, error: (m: string) => void opts.errors?.push(m) },
      requestRefresh: () => opts.refresh?.(),
      log: () => undefined,
    };
  }

  test('a held dispatch-running bead: no label or metadata write, i.e. verifyFinishedSession never ran; the cockpit still refreshes', async () => {
    const backend = fakeBackend(['dispatch-running', 'hold']);
    let refreshes = 0;
    const chain = new SessionEndChain(deps(backend, { refresh: () => refreshes++ }));
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes, 1);
  });

  test('a held dispatch-retrying bead is skipped the same way', async () => {
    const backend = fakeBackend(['dispatch-retrying', 'hold']);
    const chain = new SessionEndChain(deps(backend));
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(backend.calls, []);
  });

  test('not held: verifyFinishedSession runs and reaches its own worktree check', async () => {
    const backend = fakeBackend(['dispatch-running']);
    const errors: string[] = [];
    const chain = new SessionEndChain(deps(backend, { errors }));
    await chain.verifySession('bw-a');
    assert.ok(errors.some((e) => /git_worktree_path/.test(e)), errors.join(' | '));
  });
});
