import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue, MessageResult } from '../../../backend/types';
import { META_DISPATCH_USAGE, META_EXIT_CODE, META_PLAN_SHARE, META_SESSION_LOG } from '../../../dispatch/conventions';
import type { BeadEvent } from '../../../dispatch/events';
import { SessionEndChain, SessionEndChainDeps } from '../../../dispatch/sessionEndChain';
import type { VerifyWorkspace } from '../../../dispatch/verify';
import { transcriptPath } from '../../../views/sessionOutput';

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

const SESSION = '11111111-2222-4333-8444-555555555555';

function doneBead(meta: Record<string, unknown> = {}, labels: string[] = ['dispatch-running']): Issue {
  return {
    id: 'bw-a',
    title: 'a',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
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

const passingWorkspace: VerifyWorkspace = {
  changedFiles: async () => [{ path: 'src/a.ts', status: 'modified' }],
  addedLines: async () => [],
  run: async () => ({ exitCode: 0, output: '3 passing' }),
};

/**
 * bw-xncg.3: a failed verify that goes back to the bead's own session never shows Needs you on the way. The chain
 * runs end to end over an in-memory bead store that records every label write; only the worktree is faked (its
 * `npm test` fails).
 */
suite('SessionEndChain.verifySession: no needs-you flash on a failure sent back to its session (bw-xncg.3)', () => {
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
      // Live or not, the session is resumed with the failure as its argument: it is too long to type in (bw-dvgg).
      assert.deepStrictEqual(started, ['resume']);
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

interface RigOptions {
  retries?: number;
  live?: boolean;
  sessionCommand?: string;
  /** The verify workspace; 'default' leaves `workspaceFor` out so the chain's own (git) one is used. */
  workspace?: VerifyWorkspace | 'default' | 'none';
  noBackend?: boolean;
  root?: string;
  /** A metadata key whose write throws. */
  failWrite?: string;
  /** Held before the first `show` resolves. */
  gate?: Promise<void>;
  /** Whether the recorded session wrote a transcript (bw-zhwy); absent leaves the chain's default (assume it did). */
  transcript?: boolean;
  /** Why the OS boundary's launcher started nothing (bw-nxmg). */
  launchError?: string;
  /** An injected per-session usage reader (bw-zasd); absent leaves the chain's transcript read. */
  readUsage?: SessionEndChainDeps['readUsage'];
  /** An injected plan-share reader (bw-erbt). */
  planShare?: SessionEndChainDeps['planShare'];
}

/** The chain over an in-memory bead store, with every notification, event, start and refresh recorded. */
function rig(issue: Issue, opts: RigOptions = {}) {
  const store = recordingBackend(issue);
  let shows = 0;
  const backend = {
    ...store,
    async show() {
      shows++;
      if (opts.gate) {
        await opts.gate;
      }
      return store.show();
    },
    async setMetadata(id: string, key: string, value: string) {
      if (key === opts.failWrite) {
        throw new Error('store is read-only');
      }
      return store.setMetadata(id, key, value);
    },
  };
  const out = {
    infos: [] as string[],
    warnings: [] as string[],
    errors: [] as string[],
    events: [] as BeadEvent[],
    started: [] as string[],
    commands: [] as string[],
    refreshes: 0,
    get shows() {
      return shows;
    },
  };
  const settings: Record<string, unknown> = { 'lite.verifyRetries': opts.retries ?? 1, 'lite.sessionCommand': opts.sessionCommand };
  const ws = opts.workspace ?? passingWorkspace;
  const deps: SessionEndChainDeps = {
    backend: () => (opts.noBackend ? undefined : (backend as never)),
    root: () => opts.root,
    read: (key: string) => settings[key],
    verifyCommands: () => ['npm test'],
    permissionFlags: (id: string) => `--PERMS-${id}`,
    message: async (id: string): Promise<MessageResult> => {
      if (opts.live) {
        out.started.push('message');
        return { sent: true };
      }
      return { sent: false, reason: 'no-session', message: `${id} has no live session` };
    },
    openTerminal: (_id: string, command: string) => {
      out.started.push('resume');
      out.commands.push(command);
    },
    events: { record: async (_id: string, e: BeadEvent) => void out.events.push(e) },
    notify: { info: (m: string) => void out.infos.push(m), warning: (m: string) => void out.warnings.push(m), error: (m: string) => void out.errors.push(m) },
    requestRefresh: () => void out.refreshes++,
    log: () => undefined,
    ...(opts.transcript === undefined ? {} : { hasTranscript: () => opts.transcript as boolean }),
    launchError: () => opts.launchError,
    ...(opts.readUsage ? { readUsage: opts.readUsage } : {}),
    ...(opts.planShare ? { planShare: opts.planShare } : {}),
    ...(ws === 'default' ? {} : { workspaceFor: () => (ws === 'none' ? undefined : ws) }),
  };
  return { chain: new SessionEndChain(deps), store, out };
}

/** bw-zhwy: a dispatched session (it has a sling record) whose process ended without ever writing a transcript. */
suite('SessionEndChain.verifySession: a session with no transcript never started (bw-zhwy)', () => {
  const slung = { dispatch_sling: '2026-11-17T10:00:00.000Z', dispatch_exit_code: '1' };

  test('no transcript: verify does not run, the retry count is untouched, and nothing is started', async () => {
    const issue = doneBead({ ...slung, outcome: '' });
    let ran = 0;
    const { chain, out } = rig(issue, { transcript: false, workspace: { ...failingWorkspace, run: async () => (ran++, { exitCode: 1, output: 'x' }) } });
    await chain.verifySession('bw-a');
    assert.strictEqual(ran, 0, 'verify must not run the checks');
    assert.deepStrictEqual(out.started, [], 'no session is started on its own');
    assert.strictEqual(issue.metadata?.dispatch_retry_count, undefined);
    assert.strictEqual(issue.metadata?.verify, undefined, 'no verify record');
  });

  test('no transcript: Waiting on the user, checks-failed, a reason that says it did not start with the exit code, never the no-handoff wording', async () => {
    const issue = doneBead({ ...slung });
    const { chain, out } = rig(issue, { transcript: false });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
    const reason = String(issue.metadata?.failure_reason);
    assert.match(reason, /never started/);
    assert.match(reason, /exit(ed)?.*\b1\b/);
    assert.doesNotMatch(reason, /no handoff/i);
    assert.strictEqual(out.warnings.length, 1);
    assert.doesNotMatch(out.warnings[0], /no handoff/i);
  });

  test('no transcript and no exit code recorded: the reason still says it did not start, without an exit code', async () => {
    const issue = doneBead({ dispatch_sling: slung.dispatch_sling });
    const { chain } = rig(issue, { transcript: false });
    await chain.verifySession('bw-a');
    assert.match(String(issue.metadata?.failure_reason), /never started/);
    assert.doesNotMatch(String(issue.metadata?.failure_reason), /exit/);
  });

  test('no transcript: the event log records the session as never started', async () => {
    const { chain, out } = rig(doneBead({ ...slung }), { transcript: false });
    await chain.verifySession('bw-a');
    const failed = out.events.find((e) => e.kind === 'state' && e.to === 'failed');
    assert.ok(failed && failed.kind === 'state', JSON.stringify(out.events));
    assert.strictEqual(failed.cause, 'session-never-started');
    assert.match(String(failed.reason), /never started/);
  });

  test("bw-nxmg: the launcher refused to start it: the failed bead and its event carry the launcher's own error", async () => {
    const refused = 'cannot open C:\\repo\\.git\\objects to the session: the user\'s Windows account does not own it';
    const issue = doneBead({ ...slung, dispatch_exit_code: '250' });
    const { chain, out } = rig(issue, { transcript: false, launchError: refused });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.ok(String(issue.metadata?.failure_reason).includes(refused), String(issue.metadata?.failure_reason));
    assert.match(String(issue.metadata?.failure_reason), /never started/);
    const failed = out.events.find((e) => e.kind === 'state' && e.to === 'failed');
    assert.ok(failed && failed.kind === 'state' && String(failed.reason).includes(refused), JSON.stringify(out.events));
  });

  test('a transcript on disk and no handoff: verify runs as before', async () => {
    const issue = doneBead({ ...slung });
    let ran = 0;
    const { chain } = rig(issue, { transcript: true, retries: 0, workspace: { ...failingWorkspace, run: async () => (ran++, { exitCode: 1, output: '2 failing' }) } });
    await chain.verifySession('bw-a');
    assert.ok(ran > 0, 'verify ran the checks');
    assert.doesNotMatch(String(issue.metadata?.failure_reason), /never started/);
  });

  test('a custom session command writes no transcript of its own to find, so its absence says nothing', async () => {
    const issue = doneBead({ ...slung });
    const { chain } = rig(issue, { transcript: false, sessionCommand: 'my-agent', retries: 0, workspace: failingWorkspace });
    await chain.verifySession('bw-a');
    assert.doesNotMatch(String(issue.metadata?.failure_reason), /never started/);
  });
});

// Terminal states only: entering Verifying has its own tests (bw-aftb.2, systemEvents.test.ts).
const states = (events: BeadEvent[]) => events.filter((e) => e.kind === 'state' && e.to !== 'verifying');

/** What a user sees once a session's verify lands: info on a pass, warning on a failure, and a `failed` state only for a failure that stays with the human. */
suite('SessionEndChain.verifySession: notification and failed state per outcome', () => {
  test('a pass: one info naming the bead and dispatch-needs-merge, no warning or error, no failed state; one refresh', async () => {
    const { chain, out } = rig(doneBead());
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.infos, ['bw-a: dispatch-needs-merge']);
    assert.deepStrictEqual(out.warnings, []);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'needs-merge', source: 'observed', cause: 'verify-attempt-1' }]);
    assert.strictEqual(out.refreshes, 1);
  });

  test('a failure not sent back (budget zero): one warning with the waiting reason and the failure, and a failed state', async () => {
    const { chain, out } = rig(doneBead(), { retries: 0, workspace: failingWorkspace });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.infos, []);
    assert.strictEqual(out.warnings.length, 1, out.warnings.join(' | '));
    assert.match(out.warnings[0], /^bw-a: dispatch-waiting \(checks-failed\) — rerun: /);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'failed' }]);
    assert.deepStrictEqual(out.started, []);
  });

  test('a question: a warning saying what was asked, but no failed state (it is needs-input)', async () => {
    const { chain, out } = rig(doneBead({ outcome: 'needs-input', question: 'Which one?' }));
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.infos, []);
    assert.deepStrictEqual(out.warnings, ['bw-a: dispatch-waiting (question) — handoff: session asked: Which one?']);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'needs-input', source: 'observed', cause: 'verify-attempt-1' }]);
  });

  test('a failure sent back to its live session: a warning naming the retry attempt and the failure, no failed state', async () => {
    const { chain, out } = rig(doneBead(), { live: true, workspace: failingWorkspace });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.started, ['resume'], 'resumed with the failure, not typed in (bw-dvgg)');
    assert.deepStrictEqual(out.infos, []);
    assert.strictEqual(out.warnings.length, 1, out.warnings.join(' | '));
    assert.match(out.warnings[0], /^bw-a: verify failed, sent back to its session \(retry 1\) — rerun: /);
    assert.deepStrictEqual(states(out.events), []);
  });

  test('a resumed retry runs with the bead\'s own permission flags', async () => {
    const { chain, out } = rig(doneBead(), { workspace: failingWorkspace });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.strictEqual(out.commands.length, 1);
    assert.match(out.commands[0], new RegExp(`^claude --PERMS-bw-a --name "bead bw-a" --resume ${SESSION} `));
  });

  test('a custom session command cannot be resumed: no retry despite budget left, so the failure stays with the human', async () => {
    const { chain, out } = rig(doneBead(), { retries: 1, sessionCommand: 'my-claude --x', workspace: failingWorkspace });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.started, []);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'failed' }]);
    assert.match(out.warnings.join(' | '), /^bw-a: dispatch-waiting \(checks-failed\)/);
  });

  test('a verify that could not start (Verifying, no worktree): never offered a retry, so a warning and a failed state, not an error', async () => {
    const { chain, out } = rig(doneBead({}, ['dispatch-verifying']), { workspace: 'none' });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.started, []);
    assert.strictEqual(out.warnings.length, 1, out.warnings.join(' | '));
    assert.match(out.warnings[0], /^bw-a: dispatch-waiting \(checks-failed\) — verification could not start: /);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'failed' }]);
  });

  test('no backend (no folder open): nothing is read, notified or refreshed', async () => {
    const { chain, out } = rig(doneBead(), { noBackend: true });
    await chain.verifySession('bw-a');
    assert.deepStrictEqual([out.infos, out.warnings, out.errors], [[], [], []]);
    assert.strictEqual(out.refreshes, 0);
  });

  test('the default workspace: a bead recording no metadata at all is reported as having no worktree, labels untouched', async () => {
    const issue = doneBead();
    delete issue.metadata;
    const { chain, store, out } = rig(issue, { workspace: 'default' });
    await chain.verifySession('bw-a');
    assert.strictEqual(out.errors.length, 1, out.errors.join(' | '));
    assert.match(out.errors[0], /^Verify of bw-a failed: bw-a records no git_worktree_path/);
    assert.deepStrictEqual(store.labelWrites, []);
    assert.strictEqual(out.refreshes, 1);
  });

  test('the default workspace: a blank git_worktree_path counts as none', async () => {
    const issue = doneBead({ git_worktree_path: '   ', outcome: 'needs-input', question: 'q' });
    const { chain, store, out } = rig(issue, { workspace: 'default' });
    await chain.verifySession('bw-a');
    assert.match(out.errors.join(' | '), /records no git_worktree_path/);
    assert.deepStrictEqual(store.labelWrites, []);
  });
});

/** Verify now (bw-eptd.7): the same notification and failed-state rules as a session end, with no retry ever offered. */
suite('SessionEndChain.recheck', () => {
  test('a ready-to-merge bead that still passes: one info, no failed state, one refresh', async () => {
    const { chain, out } = rig(doneBead({}, ['dispatch-needs-merge']));
    await chain.recheck('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.infos, ['bw-a: dispatch-needs-merge']);
    assert.deepStrictEqual(out.warnings, []);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'needs-merge', source: 'observed', cause: 'verify-attempt-1' }]);
    assert.strictEqual(out.refreshes, 1);
  });

  test('a waiting bead that still fails: one warning with reason and failure, a failed state, and no session started', async () => {
    const { chain, out } = rig(doneBead({ waiting_reason: 'checks-failed' }, ['dispatch-waiting']), { workspace: failingWorkspace });
    await chain.recheck('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.infos, []);
    assert.strictEqual(out.warnings.length, 1, out.warnings.join(' | '));
    assert.match(out.warnings[0], /^bw-a: dispatch-waiting \(checks-failed\) — rerun: /);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'failed' }]);
    assert.deepStrictEqual(out.started, []);
    assert.strictEqual(out.refreshes, 1);
  });

  test('a waiting bead whose handoff asks a question: a warning, no failed state', async () => {
    const { chain, out } = rig(doneBead({ outcome: 'needs-input', question: 'Which one?', waiting_reason: 'question' }, ['dispatch-waiting']));
    await chain.recheck('bw-a');
    assert.deepStrictEqual(out.errors, []);
    assert.deepStrictEqual(out.warnings, ['bw-a: dispatch-waiting (question) — handoff: session asked: Which one?']);
    assert.deepStrictEqual(states(out.events), [{ kind: 'state', to: 'needs-input', source: 'observed', cause: 'verify-attempt-1' }]);
  });

  test('a running bead is not recheck\'s: nothing notified, still refreshed', async () => {
    const { chain, store, out } = rig(doneBead());
    await chain.recheck('bw-a');
    assert.deepStrictEqual([out.infos, out.warnings, out.errors, out.events], [[], [], [], []]);
    assert.deepStrictEqual(store.labelWrites, []);
    assert.strictEqual(out.refreshes, 1);
  });

  test('a recheck that throws: one error naming the bead and the cause, still refreshed', async () => {
    const { chain, out } = rig(doneBead({}, ['dispatch-waiting']), { workspace: 'none' });
    await chain.recheck('bw-a');
    assert.deepStrictEqual(out.errors, ['Verify of bw-a failed: bw-a records no git_worktree_path, so there is no worktree to verify in']);
    assert.strictEqual(out.refreshes, 1);
  });

  test('no backend: nothing notified or refreshed', async () => {
    const { chain, out } = rig(doneBead({}, ['dispatch-waiting']), { noBackend: true });
    await chain.recheck('bw-a');
    assert.deepStrictEqual([out.infos, out.warnings, out.errors], [[], [], []]);
    assert.strictEqual(out.refreshes, 0);
  });
});

/**
 * A session's end records its exit and spend before verify (bw-rdcs.18, bw-hjrn.1). The bead carries no dispatch label
 * and no git_branch, so verify leaves it alone and nothing is pushed (the push is real git: integration tier).
 */
suite('SessionEndChain.endSession: exit and usage records', () => {
  const ROOT = 'C:/no-such-root';
  let configDir: string;
  let saved: string | undefined;

  suiteSetup(() => {
    saved = process.env.CLAUDE_CONFIG_DIR;
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sec-unit-'));
    process.env.CLAUDE_CONFIG_DIR = configDir;
  });

  suiteTeardown(() => {
    if (saved === undefined) {
      delete process.env.CLAUDE_CONFIG_DIR;
    } else {
      process.env.CLAUDE_CONFIG_DIR = saved;
    }
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  function endedBead(meta: Record<string, unknown> = {}): Issue {
    return doneBead({ [META_EXIT_CODE]: '9', [META_SESSION_LOG]: 'C:/old.log', ...meta }, []);
  }

  function writeTranscript(worktree: string, session: string, lines: unknown[]): void {
    const file = transcriptPath(configDir, worktree, session);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }

  test('an exit with a code and a log: both recorded, nothing warned', async () => {
    const issue = endedBead();
    const { chain, out } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', { exit: { code: 1, log: 'C:/logs/s.log' } });
    assert.deepStrictEqual([out.warnings, out.errors], [[], []]);
    assert.strictEqual(issue.metadata?.[META_EXIT_CODE], '1');
    assert.strictEqual(issue.metadata?.[META_SESSION_LOG], 'C:/logs/s.log');
    assert.strictEqual(out.refreshes, 1, 'verify ran and refreshed');
  });

  test('exit code 0 is recorded as "0"; no log clears the old one', async () => {
    const issue = endedBead();
    const { chain } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', { exit: { code: 0 } });
    assert.strictEqual(issue.metadata?.[META_EXIT_CODE], '0');
    assert.ok(!(META_SESSION_LOG in (issue.metadata ?? {})));
  });

  test('a terminal end (no exit): the old exit code and log are cleared', async () => {
    const issue = endedBead();
    const { chain } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', {});
    assert.ok(!(META_EXIT_CODE in (issue.metadata ?? {})));
    assert.ok(!(META_SESSION_LOG in (issue.metadata ?? {})));
  });

  test('a manual verify (no `ended`): the exit record is left alone and verify still runs', async () => {
    const issue = endedBead();
    const { chain, out } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a');
    assert.strictEqual(issue.metadata?.[META_EXIT_CODE], '9');
    assert.strictEqual(issue.metadata?.[META_SESSION_LOG], 'C:/old.log');
    assert.strictEqual(out.refreshes, 1);
  });

  test('no root (no folder open): nothing is read, written or verified', async () => {
    const issue = endedBead();
    const { chain, out } = rig(issue);
    await chain.endSession('bw-a', { exit: { code: 1 } });
    assert.strictEqual(out.shows, 0);
    assert.strictEqual(issue.metadata?.[META_EXIT_CODE], '9');
    assert.strictEqual(out.refreshes, 0);
  });

  test('an exit that cannot be recorded: one warning saying so, and verify still runs', async () => {
    const issue = endedBead();
    const { chain, out } = rig(issue, { root: ROOT, failWrite: META_EXIT_CODE });
    await chain.endSession('bw-a', { exit: { code: 1 } });
    assert.deepStrictEqual(out.warnings, ['exit of bw-a not recorded: store is read-only']);
    assert.strictEqual(out.refreshes, 1);
  });

  test('a transcript with a cost-state line: its spend is recorded as dispatch_usage', async () => {
    const worktree = 'C:/wt/usage-a';
    writeTranscript(worktree, SESSION, [
      { type: 'user' },
      { type: 'cost-state', totalCostUSD: 0.5, modelUsage: { 'claude-x': { inputTokens: 10, outputTokens: 5, costUSD: 0.5 } } },
    ]);
    const issue = endedBead({ git_worktree_path: worktree });
    const { chain, out } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', {});
    assert.deepStrictEqual(out.warnings, []);
    const usage = JSON.parse(String(issue.metadata?.[META_DISPATCH_USAGE]));
    assert.strictEqual(usage.total_cost_usd, 0.5);
    assert.strictEqual(usage.input_tokens, 10);
  });

  suite('dispatch_usage is cumulative across sessions (bw-zasd)', () => {
    const SECOND = '99999999-2222-4333-8444-555555555555';
    const spend = (usd: number, model = 'claude-x') => ({
      total_cost_usd: usd,
      input_tokens: usd * 10,
      output_tokens: usd * 5,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      per_model: { [model]: { input_tokens: usd * 10, output_tokens: usd * 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cost_usd: usd } },
    });
    const recorded = (issue: Issue) => JSON.parse(String(issue.metadata?.[META_DISPATCH_USAGE]));

    test('two sessions on one bead: total and per_model are the sum of both', async () => {
      const bySession: Record<string, ReturnType<typeof spend> | undefined> = { [SESSION]: spend(1.5), [SECOND]: spend(2.25) };
      const issue = endedBead({ git_worktree_path: 'C:/wt/cum' });
      const { chain } = rig(issue, { root: ROOT, readUsage: (_w, s) => bySession[s] });
      await chain.endSession('bw-a', {});
      assert.strictEqual(recorded(issue).total_cost_usd, 1.5);
      (issue.metadata as Record<string, unknown>).dispatch_session = SECOND;
      await chain.endSession('bw-a', {});
      const usage = recorded(issue);
      assert.strictEqual(usage.total_cost_usd, 3.75);
      assert.strictEqual(usage.input_tokens, 37.5);
      assert.strictEqual(usage.per_model['claude-x'].cost_usd, 3.75);
    });

    test('a session with no usage adds nothing and leaves the record untouched', async () => {
      const bySession: Record<string, ReturnType<typeof spend> | undefined> = { [SESSION]: spend(1), [SECOND]: undefined };
      const issue = endedBead({ git_worktree_path: 'C:/wt/cum-none' });
      const { chain } = rig(issue, { root: ROOT, readUsage: (_w, s) => bySession[s] });
      await chain.endSession('bw-a', {});
      const before = issue.metadata?.[META_DISPATCH_USAGE];
      (issue.metadata as Record<string, unknown>).dispatch_session = SECOND;
      await chain.endSession('bw-a', {});
      assert.strictEqual(issue.metadata?.[META_DISPATCH_USAGE], before);
    });

    test('the same session recorded twice (its transcript grew) counts once', async () => {
      let usd = 1;
      const issue = endedBead({ git_worktree_path: 'C:/wt/cum-repeat' });
      const { chain } = rig(issue, { root: ROOT, readUsage: () => spend(usd) });
      await chain.endSession('bw-a', {});
      usd = 1.75;
      await chain.endSession('bw-a', {});
      assert.strictEqual(recorded(issue).total_cost_usd, 1.75);
    });

    test('a record from before the change is not rewritten: the first new session adds to it', async () => {
      const old = spend(10, 'claude-old');
      const issue = endedBead({ git_worktree_path: 'C:/wt/cum-old', [META_DISPATCH_USAGE]: JSON.stringify(old) });
      const { chain } = rig(issue, { root: ROOT, readUsage: () => spend(2, 'claude-new') });
      await chain.endSession('bw-a', {});
      const usage = recorded(issue);
      assert.strictEqual(usage.total_cost_usd, 12);
      assert.strictEqual(usage.per_model['claude-old'].cost_usd, 10);
      assert.strictEqual(usage.per_model['claude-new'].cost_usd, 2);
    });
  });

  suite('the plan share is stored beside dispatch_usage (bw-erbt)', () => {
    const usage = { total_cost_usd: 1, input_tokens: 1_000_000, output_tokens: 500_000, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 100_000, per_model: {} };
    const share = { week: { share: 4.2, basis: 5 }, window: { share: 1, basis: 5 } };
    const stored = (issue: Issue) => issue.metadata?.[META_PLAN_SHARE];

    for (const mode of ['plan', 'plan+extra']) {
      test(`a ${mode} bead's share, worked out from its total tokens, is written with its usage`, async () => {
        const seen: number[] = [];
        const issue = endedBead({ git_worktree_path: `C:/wt/share-${mode}`, billing_mode: mode });
        const { chain, out } = rig(issue, { root: ROOT, readUsage: () => usage, planShare: async (tokens) => (seen.push(tokens), share) });
        await chain.endSession('bw-a', {});
        assert.deepStrictEqual(out.warnings, []);
        assert.deepStrictEqual(seen, [2_000_000], 'all four token kinds of the cumulative usage');
        assert.deepStrictEqual(JSON.parse(String(stored(issue))), share);
      });
    }

    test('an api bead, or one with no mode, gets no stored share and the rate is not even asked for', async () => {
      for (const meta of [{ billing_mode: 'api' }, {}]) {
        let asked = 0;
        const issue = endedBead({ git_worktree_path: 'C:/wt/share-none', ...meta });
        const { chain } = rig(issue, { root: ROOT, readUsage: () => usage, planShare: async () => (asked++, share) });
        await chain.endSession('bw-a', {});
        assert.strictEqual(stored(issue), undefined);
        assert.strictEqual(asked, 0);
      }
    });

    test('no rate yet (nothing to store) leaves the bead without a stored share, so the Bill computes it later', async () => {
      const issue = endedBead({ git_worktree_path: 'C:/wt/share-cal', billing_mode: 'plan' });
      const { chain } = rig(issue, { root: ROOT, readUsage: () => usage, planShare: async () => undefined });
      await chain.endSession('bw-a', {});
      assert.strictEqual(stored(issue), undefined);
      assert.ok(issue.metadata?.[META_DISPATCH_USAGE], 'the usage is still recorded');
    });

    test('a failing rate read never costs the bead its usage record: one warning, usage written', async () => {
      const issue = endedBead({ git_worktree_path: 'C:/wt/share-fail', billing_mode: 'plan' });
      const { chain, out } = rig(issue, {
        root: ROOT,
        readUsage: () => usage,
        planShare: async () => {
          throw new Error('history unreadable');
        },
      });
      await chain.endSession('bw-a', {});
      assert.ok(issue.metadata?.[META_DISPATCH_USAGE]);
      assert.strictEqual(stored(issue), undefined);
      assert.strictEqual(out.warnings.length, 1);
    });
  });

  test('a transcript with no cost-state line yet: no dispatch_usage written', async () => {
    const worktree = 'C:/wt/usage-b';
    writeTranscript(worktree, SESSION, [{ type: 'user' }]);
    const issue = endedBead({ git_worktree_path: worktree });
    const { chain, out } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', {});
    assert.deepStrictEqual(out.warnings, []);
    assert.ok(!(META_DISPATCH_USAGE in (issue.metadata ?? {})));
  });

  test('no transcript on disk: no dispatch_usage and no warning', async () => {
    const issue = endedBead({ git_worktree_path: 'C:/wt/usage-none' });
    const { chain, out } = rig(issue, { root: ROOT });
    await chain.endSession('bw-a', {});
    assert.deepStrictEqual(out.warnings, []);
    assert.ok(!(META_DISPATCH_USAGE in (issue.metadata ?? {})));
  });

  for (const [name, meta] of [
    ['no worktree recorded', { git_worktree_path: undefined }],
    ['no session recorded', { dispatch_session: undefined }],
  ] as const) {
    test(`${name}: usage is silently skipped, no warning`, async () => {
      const issue = endedBead(meta);
      const { chain, out } = rig(issue, { root: ROOT });
      await chain.endSession('bw-a', {});
      assert.deepStrictEqual(out.warnings, []);
      assert.ok(!(META_DISPATCH_USAGE in (issue.metadata ?? {})));
    });
  }

  test('while a session end runs, its id is in flight (what DispatchStore reads); after, it is not', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const { chain } = rig(endedBead(), { root: ROOT, gate });
    const running = chain.endSession('bw-a', {});
    assert.deepStrictEqual([...chain.inFlightIds()], ['bw-a']);
    assert.strictEqual(chain.isInFlight('bw-a'), true);
    open();
    await running;
    assert.deepStrictEqual([...chain.inFlightIds()], []);
  });
});
