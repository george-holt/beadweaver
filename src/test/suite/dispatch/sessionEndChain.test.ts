import * as assert from 'assert';
import { Issue, MessageResult } from '../../../backend/types';
import { SessionEndChain, SessionEndChainDeps } from '../../../dispatch/sessionEndChain';
import type { VerifyWorkspace } from '../../../dispatch/verify';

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
    message: boom('message'),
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
      message: () => {
        throw new Error('must not message a held bead');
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

/**
 * bw-xncg.3: a failed verify that goes back to the bead's own session never shows Needs you on the way. The chain
 * runs end to end over an in-memory bead store that records every label write; only the worktree is faked (its
 * `npm test` fails).
 */
suite('SessionEndChain.verifySession: no needs-you flash on a failure sent back to its session (bw-xncg.3)', () => {
  const SESSION = '11111111-2222-4333-8444-555555555555';

  function doneBead(meta: Record<string, unknown> = {}): Issue {
    return {
      id: 'bw-a',
      title: 'a',
      status: 'in_progress',
      priority: 1,
      issueType: 'task',
      acceptanceCriteria: 'It works',
      labels: ['dispatch-running'],
      dependencies: [],
      metadata: {
        outcome: 'done',
        summary: 'built it',
        handoff: 'nothing left',
        tests_touched: '[]',
        ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'a test' }]),
        dispatch_session: SESSION,
        git_worktree_path: 'C:/wt/bw-a',
        ...meta,
      },
    };
  }

  /** Every label write as `+added -removed...`, in order, with the store mutated as bd would. */
  function recordingBackend(issue: Issue) {
    const labelWrites: string[] = [];
    return {
      labelWrites,
      async show() {
        return JSON.parse(JSON.stringify(issue)) as Issue;
      },
      async relabel(_id: string, add: string, remove: readonly string[]) {
        labelWrites.push(add);
        issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add];
      },
      async setMetadata(_id: string, key: string, value: string) {
        issue.metadata = { ...issue.metadata, [key]: value };
      },
      async unsetMetadata(_id: string, key: string) {
        const rest = { ...issue.metadata };
        delete rest[key];
        issue.metadata = rest;
      },
    };
  }

  const failingWorkspace: VerifyWorkspace = {
    changedFiles: async () => [{ path: 'src/a.ts', status: 'modified' }],
    addedLines: async () => [],
    run: async () => ({ exitCode: 1, output: '2 failing' }),
  };

  function run(issue: Issue, opts: { retries?: number; live?: boolean; startThrows?: boolean } = {}) {
    const backend = recordingBackend(issue);
    const started: string[] = [];
    const warnings: string[] = [];
    const errors: string[] = [];
    const chain = new SessionEndChain({
      backend: () => backend as never,
      root: () => undefined,
      read: (key: string) => (key === 'lite.verifyRetries' ? (opts.retries ?? 1) : undefined),
      verifyCommands: () => ['npm test'],
      permissionFlags: () => '--PERMS',
      message: async (id: string): Promise<MessageResult> => {
        if (opts.live) {
          started.push('message');
          return { sent: true };
        }
        return { sent: false, reason: 'no-session', message: `${id} has no live session` };
      },
      openTerminal: () => {
        if (opts.startThrows) {
          throw new Error('no shell');
        }
        started.push('resume');
      },
      events: { record: async () => undefined },
      notify: { info: () => undefined, warning: (m: string) => void warnings.push(m), error: (m: string) => void errors.push(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
      workspaceFor: () => failingWorkspace,
    });
    return { chain, backend, started, warnings, errors };
  }

  for (const live of [true, false]) {
    test(`budget left and a ${live ? 'live' : 'resumable'} session: the label writes are dispatch-verifying then dispatch-running, never dispatch-waiting`, async () => {
      const issue = doneBead();
      const { chain, backend, started, errors } = run(issue, { live });
      await chain.verifySession('bw-a');
      assert.deepStrictEqual(errors, []);
      assert.deepStrictEqual(backend.labelWrites, ['dispatch-verifying', 'dispatch-running']);
      assert.deepStrictEqual(started, [live ? 'message' : 'resume']);
      assert.deepStrictEqual(issue.labels, ['dispatch-running']);
      assert.strictEqual(issue.metadata?.waiting_reason, undefined, 'never waiting, so no reason');
      // The failure is still recorded for the row to show.
      assert.match(String(issue.metadata?.failure_reason), /rerun/);
      assert.strictEqual(JSON.parse(String(issue.metadata?.verify)).passed, false);
      assert.strictEqual(String(issue.metadata?.dispatch_retry_count), '1');
    });
  }

  const WAITS: { name: string; meta?: Record<string, unknown>; retries?: number; startThrows?: boolean }[] = [
    { name: 'the budget spent', meta: { dispatch_retry_count: '1' } },
    { name: 'a budget of zero', retries: 0 },
    { name: 'no session id', meta: { dispatch_session: '' } },
    { name: 'the resume failing to start', startThrows: true },
  ];
  for (const w of WAITS) {
    test(`${w.name}: the label writes are dispatch-verifying then dispatch-waiting, with failure_reason and waiting_reason set`, async () => {
      const issue = doneBead(w.meta);
      const { chain, backend, started, errors } = run(issue, { retries: w.retries, startThrows: w.startThrows });
      await chain.verifySession('bw-a');
      assert.deepStrictEqual(errors, []);
      assert.deepStrictEqual(backend.labelWrites, ['dispatch-verifying', 'dispatch-waiting']);
      assert.deepStrictEqual(started, []);
      assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
      assert.match(String(issue.metadata?.failure_reason), /rerun/);
    });
  }

  test('the resume failing to start restores the retry count and the start stamp it replaced', async () => {
    const issue = doneBead({ dispatch_started_at: '2020-01-01T00:00:00.000Z', handoff_at: '2020-01-01T01:00:00.000Z' });
    const { chain } = run(issue, { startThrows: true });
    await chain.verifySession('bw-a');
    assert.strictEqual(String(issue.metadata?.dispatch_retry_count), '0');
    assert.strictEqual(issue.metadata?.dispatch_started_at, '2020-01-01T00:00:00.000Z');
  });
});
