import * as assert from 'assert';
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
