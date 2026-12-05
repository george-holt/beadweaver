import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { SessionEndChain } from '../../../dispatch/sessionEndChain';
import type { VerifyWorkspace } from '../../../dispatch/verify';
import { recheckBead, verifyFinishedSession } from '../../../dispatch/verifyWorkspace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { NOW } from './model/fixture';

/**
 * Verify now on a bead waiting on you or ready to merge (bw-eptd.7 AC6): it re-checks the current handoff and branch in
 * the bead's recorded worktree, starts no session, and the result lands as verify's own would.
 */

const DONE = { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' };

function bead(labels: string[], meta: Record<string, unknown> = {}): Issue {
  return {
    id: 'bw-r',
    title: 'r',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/w/bw-r', dispatch_session: '11111111-2222-3333-4444-555555555555', ...DONE, ...meta },
  };
}

const ws = (exitCode: number): VerifyWorkspace => ({
  changedFiles: async () => [],
  addedLines: async () => [],
  run: async () => ({ exitCode, output: exitCode === 0 ? '9 passing' : '2 failing' }),
});

/** A waiting bead whose last verify postdates its handoff: not owed a verify, so only Verify now re-checks it. */
const WAITING = bead(['dispatch-waiting'], { waiting_reason: 'checks-failed', handoff_at: '2026-10-24T20:00:00Z', verify: JSON.stringify({ ok: false, at: '2026-10-24T20:10:00Z' }) });
const READY = bead(['dispatch-needs-merge'], { handoff_at: '2026-10-24T20:00:00Z', verify: JSON.stringify({ ok: true, at: '2026-10-24T20:10:00Z' }) });

suite('recheckBead: Verify now on a waiting or ready-to-merge bead (bw-eptd.7 AC6)', () => {
  test('a dispatch-waiting bead is verified in its recorded worktree and, passing, lands dispatch-needs-merge', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(WAITING));
    const asked: string[] = [];
    const r = await recheckBead('bw-r', backend, (i) => (asked.push(String(i.metadata?.git_worktree_path)), ws(0)), ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(asked, ['/w/bw-r']);
    assert.deepStrictEqual((await backend.show('bw-r')).labels, ['dispatch-needs-merge']);
  });

  test('a dispatch-needs-merge bead whose checks now fail lands dispatch-waiting with checks-failed', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(READY));
    const r = await recheckBead('bw-r', backend, () => ws(1), ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    const after = await backend.show('bw-r');
    assert.deepStrictEqual([after.labels, after.metadata?.waiting_reason], [['dispatch-waiting'], 'checks-failed']);
  });

  test('a held, running or closed bead is not re-checked', async () => {
    for (const issue of [bead(['dispatch-waiting', 'hold']), bead(['dispatch-running']), { ...bead(['dispatch-needs-merge']), status: 'closed' }]) {
      const backend = new FakeIssueBackend();
      backend.seed(structuredClone(issue));
      assert.strictEqual(await recheckBead('bw-r', backend, () => ws(0), ['npm test']), undefined, (issue.labels ?? []).join());
      assert.deepStrictEqual((await backend.show('bw-r')).labels, issue.labels);
    }
  });
});

suite('verify entry points hand an unexplained removed test to the independent check (bw-ksjc AC2)', () => {
  const removing: VerifyWorkspace = {
    ...ws(0),
    changedFiles: async () => [{ path: 'src/a.test.ts', status: 'modified' }],
    removedLines: async () => [{ path: 'src/a.test.ts', text: "  test('dropped rule', () => {});" }],
  };
  const judge = (asked: string[]) => async (r: { name: string }) => {
    asked.push(r.name);
    return { legitimate: false, reason: 'still a live rule', citation: 'src/a.ts' };
  };

  test('recheckBead calls the judge and shows its verdict with the failure', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(READY));
    const asked: string[] = [];
    const r = await recheckBead('bw-r', backend, () => removing, ['npm test'], undefined, undefined, false, undefined, judge(asked));
    assert.deepStrictEqual(asked, ['dropped rule']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.match(String(r?.reason), /not accepted by the independent check: still a live rule/);
  });

  test('verifyFinishedSession calls the judge and shows its verdict with the failure', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(bead(['dispatch-running'])));
    const asked: string[] = [];
    const r = await verifyFinishedSession('bw-r', backend, () => removing, ['npm test'], undefined, undefined, undefined, undefined, false, undefined, judge(asked));
    assert.deepStrictEqual(asked, ['dropped rule']);
    assert.match(String(r?.reason), /not accepted by the independent check: still a live rule/);
  });
});

suite('SessionEndChain.recheck: no session is started, even when the re-check fails (bw-eptd.7 AC6)', () => {
  test('a failing re-check of a ready-to-merge bead neither types into a session nor opens one', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(READY));
    const sessions: string[] = [];
    const chain = new SessionEndChain({
      backend: () => backend,
      root: () => '/repo',
      read: () => undefined,
      verifyCommands: () => ['npm test'],
      permissionFlags: () => '',
      message: async (id) => (sessions.push(`message ${id}`), { sent: true }),
      openTerminal: (id) => void sessions.push(`open ${id}`),
      events: { record: async () => undefined },
      notify: { info: () => undefined, warning: () => undefined, error: (m) => assert.fail(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
      workspaceFor: () => ws(1),
    });
    await chain.recheck('bw-r');
    assert.deepStrictEqual(sessions, []);
    assert.deepStrictEqual((await backend.show('bw-r')).labels, ['dispatch-waiting']);
  });
});

suite('DispatchActions.verifyNow on a waiting or ready-to-merge bead (bw-eptd.7 AC6)', () => {
  function rig(issue: Issue) {
    const backend = new FakeIssueBackend();
    backend.seed(structuredClone(issue));
    const calls: string[] = [];
    const launcher = {
      launch: async (id: string): Promise<LaunchResult> => (calls.push(`launch ${id}`), { launched: true }),
      relaunch: async (id: string): Promise<RelaunchResult> => (calls.push(`relaunch ${id}`), { launched: true }),
      showSession: async (id: string): Promise<ShowSessionResult> => (calls.push(`show ${id}`), { shown: true, resumed: false }),
      outputTarget: async (): Promise<OutputTarget> => ({ ok: true, session: 's', cwd: '/w' }),
      stop: async (): Promise<StopBeadResult> => ({ stopped: true }),
    };
    const m = deriveDispatch({ issues: [issue], liveSessions: new Set(), now: NOW }, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 });
    const actions = new DispatchActions({
      launcher,
      backend,
      ui: { chooseSetAside: async () => ({ kind: 'later' }) },
      model: () => m,
      refresh: () => undefined,
      epicBaseline: () => new Map(),
      verify: async (id) => void calls.push(`verify ${id}`),
      recheck: async (id) => void calls.push(`recheck ${id}`),
    });
    return { actions, calls };
  }

  // bw-eptd.11: the re-check's result is then put in words, read back from the bead (`recheckOutcome`).
  for (const [name, issue, said] of [
    ['dispatch-waiting', WAITING, 'bw-r re-checked at 2026-10-24T20:10:00Z: still waiting on the user, rejected: no reason recorded'],
    ['dispatch-needs-merge', READY, 'bw-r re-checked at 2026-10-24T20:10:00Z: passed, ready to merge'],
  ] as const) {
    test(`${name}: re-checks the bead, and neither verifies through a session end nor touches a session`, async () => {
      const { actions, calls } = rig(issue);
      assert.deepStrictEqual(await actions.verifyNow('bw-r'), { verified: true, message: said });
      assert.deepStrictEqual(calls, ['recheck bw-r']);
    });
  }

  test('a held waiting bead is refused: Hold stops Beadweaver acting on it', async () => {
    const { actions, calls } = rig(bead(['dispatch-waiting', 'hold'], { waiting_reason: 'question' }));
    const r = await actions.verifyNow('bw-r');
    assert.strictEqual(r.verified, false);
    assert.deepStrictEqual(calls, []);
  });
});
