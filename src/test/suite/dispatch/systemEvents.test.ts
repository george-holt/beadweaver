import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { BeadEvent, EVENT_PREFIX, parseEvent, formatEvent } from '../../../dispatch/events';
import { BeadWorkspace, BeadWorkspaces, Launcher, LauncherBackend, SessionTerminals } from '../../../dispatch/launcher';
import { MergeQueue, QueueBackend, QueueGit } from '../../../dispatch/mergeQueue';
import { MergeBackend, MergeGit, MergeWatch, watchMerges } from '../../../dispatch/mergeWatcher';
import { InFlightGuard, Reconciler, ReconcilerPorts, ReconcileQueue } from '../../../dispatch/reconciler';
import { VerifyBackend } from '../../../dispatch/verify';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';

// bw-vayz.3: the system writes events through the bw-vayz.1 writer: sling, reconciler repairs actually applied,
// one verify event per verify attempt (named failed checks), and a state event on reaching a dispatch state.

type Recorded = Array<[string, BeadEvent]>;
/** Every recorded event but verify's per-check `step` pairs (bw-ajwn.9), which their own test checks. */
const withoutSteps = (recorded: Recorded): Recorded => recorded.filter(([, e]) => e.kind !== 'step');
const recorder = () => {
  const recorded: Recorded = [];
  return { recorded, events: { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) } };
};

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'in_progress', priority: 1, issueType: 'task', acceptanceCriteria: 'It works', labels: [], dependencies: [], ...over };
}

suite('system events: the sling kind (bw-vayz.3)', () => {
  test('a sling event round-trips through the codec', () => {
    const text = formatEvent({ kind: 'sling' }, '2026-10-11T00:00:00.000Z');
    assert.deepStrictEqual(parseEvent(text), { v: 1, at: '2026-10-11T00:00:00.000Z', kind: 'sling' });
  });
});

suite('system events: phase and step kinds (bw-ajwn.1, docs/design/progress.md)', () => {
  const AT = '2026-10-18T00:00:00.000Z';

  test('a phase event round-trips through the codec, ac/behavior/name included', () => {
    const text = formatEvent({ kind: 'phase', phase: 'red', ac: 3, behavior: 2, name: 'parses negative durations' }, AT);
    assert.deepStrictEqual(parseEvent(text), { v: 1, at: AT, kind: 'phase', phase: 'red', ac: 3, behavior: 2, name: 'parses negative durations' });
  });

  test('a phase event with no ac/behavior/name also round-trips', () => {
    const text = formatEvent({ kind: 'phase', phase: 'scope' }, AT);
    assert.deepStrictEqual(parseEvent(text), { v: 1, at: AT, kind: 'phase', phase: 'scope' });
  });

  test('every documented phase name is accepted', () => {
    for (const phase of ['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'rebase', 'handoff'] as const) {
      const text = formatEvent({ kind: 'phase', phase }, AT);
      assert.strictEqual(parseEvent(text)?.kind, 'phase', phase);
    }
  });

  test('an unknown phase is rejected: parseEvent returns undefined', () => {
    const text = formatEvent({ kind: 'phase', phase: 'bogus' as never }, AT);
    assert.strictEqual(parseEvent(text), undefined);
  });

  test('a step event round-trips through the codec, both edges, outcome/detail included', () => {
    const started = formatEvent({ kind: 'step', step: 'verify', edge: 'started' }, AT);
    assert.deepStrictEqual(parseEvent(started), { v: 1, at: AT, kind: 'step', step: 'verify', edge: 'started' });
    const ended = formatEvent({ kind: 'step', step: 'verify', edge: 'ended', outcome: 'passed', detail: '9 passing' }, AT);
    assert.deepStrictEqual(parseEvent(ended), { v: 1, at: AT, kind: 'step', step: 'verify', edge: 'ended', outcome: 'passed', detail: '9 passing' });
  });

  test('a step event with an unknown edge is rejected', () => {
    const text = `${EVENT_PREFIX}${JSON.stringify({ v: 1, at: AT, kind: 'step', step: 'verify', edge: 'bogus' })}`;
    assert.strictEqual(parseEvent(text), undefined);
  });
});

suite('system events: sling (bw-vayz.3)', () => {
  function rig(
    events?: { record(id: string, e: BeadEvent): Promise<void> },
    problems: string[] = [],
    dependencyRepair?: (worktree: string) => Promise<{ repaired: boolean; ok: boolean; detail?: string }>,
    maxSessions = 2,
  ) {
    const beads = [issue('bw-a', { status: 'open' })];
    const backend: LauncherBackend = {
      ready: async () => beads,
      list: async () => JSON.parse(JSON.stringify(beads)),
      show: async (id) => JSON.parse(JSON.stringify(beads.find((b) => b.id === id))),
      addLabel: async (_id, l) => void (beads[0].labels = [...(beads[0].labels ?? []), l]),
      removeLabel: async (_id, l) => void (beads[0].labels = (beads[0].labels ?? []).filter((x) => x !== l)),
      relabel: async (_id, add, remove) => void (beads[0].labels = [...(beads[0].labels ?? []).filter((x) => x !== add && !remove.includes(x)), add]),
      setMetadata: async (_id, k, v) => void (beads[0].metadata = { ...beads[0].metadata, [k]: v }),
      update: async (_id, c) => {
        beads[0].metadata = { ...beads[0].metadata, ...c.metadata };
        beads[0].labels = [...(beads[0].labels ?? []).filter((x) => !(c.removeLabels ?? []).includes(x)), ...(c.addLabels ?? [])];
        beads[0].status = c.status ?? beads[0].status;
      },
      unsetMetadata: async () => undefined,
      setStatus: async (_id, s) => void (beads[0].status = s),
    };
    const terminals = { open() {}, show: () => false, isLive: () => false, focus: () => false } as unknown as SessionTerminals;
    const workspaces: BeadWorkspaces = {
      push: async () => undefined,
      discard: async () => undefined,
      ensure: async (id): Promise<BeadWorkspace> => ({ branch: `bead/${id}`, path: `C:/wt/${id}`, created: { branch: true, worktree: true } }),
    };
    const launcher = new Launcher(backend, terminals, () => maxSessions, () => problems, () => undefined, workspaces, () => 'sid', undefined, undefined, undefined, events, dependencyRepair);
    return { launcher, beads };
  }

  test('a launch stamps one sling event on the bead', async () => {
    const { recorded, events } = recorder();
    const { launcher } = rig(events);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    // step events (bw-ajwn.3: the sling phases) are covered by their own tests; filtered out here.
    assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [['bw-a', { kind: 'sling' }], ['bw-a', { kind: 'state', to: 'running', source: 'observed', cause: 'sling' }]]);
  });

  test('a refused launch stamps none', async () => {
    const { recorded, events } = recorder();
    const { launcher } = rig(events, ['the shipped command is shadowed']);
    const r = await launcher.launch('bw-a');
    assert.strictEqual((r as { launched: boolean }).launched, false);
    assert.deepStrictEqual(recorded, []);
  });

  test('bw-ayun: a launch that had to repair dependencies stamps a dependency-repair event, in the bead worktree, before the sling event', async () => {
    const { recorded, events } = recorder();
    const seen: string[] = [];
    const dependencyRepair = async (worktree: string) => {
      seen.push(worktree);
      return { repaired: true, ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' };
    };
    const { launcher } = rig(events, [], dependencyRepair);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(seen, ['C:/wt/bw-a']);
    // step events (bw-ajwn.3: the sling phases) are covered by their own tests; filtered out here.
    assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [
      ['bw-a', { kind: 'dependency-repair', context: 'session', ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' }],
      ['bw-a', { kind: 'sling' }],
      ['bw-a', { kind: 'state', to: 'running', source: 'observed', cause: 'sling' }],
    ]);
  });

  suite('state events (bw-aftb.2)', () => {
    const states = (recorded: Recorded) => recorded.filter(([, e]) => e.kind === 'state');

    test('sling-to-start writes one state event, to running, source observed, caused by the sling', async () => {
      const { recorded, events } = recorder();
      const { launcher } = rig(events);
      await launcher.launch('bw-a');
      assert.deepStrictEqual(states(recorded), [['bw-a', { kind: 'state', to: 'running', source: 'observed', cause: 'sling' }]]);
    });

    test('sling-to-queue writes one state event, to queued, source observed, caused by the sling', async () => {
      const { recorded, events } = recorder();
      const { launcher } = rig(events, [], undefined, 0);
      const r = await launcher.launch('bw-a');
      assert.strictEqual((r as { queued?: boolean }).queued, true);
      assert.deepStrictEqual(states(recorded), [['bw-a', { kind: 'state', to: 'queued', source: 'observed', cause: 'sling' }]]);
    });

    test('a queued bead the wait queue starts writes a state event to running, caused by the queue start', async () => {
      const { recorded, events } = recorder();
      const { launcher } = rig(events, [], undefined, 0);
      await launcher.launch('bw-a');
      const again = rig(events, [], undefined, 2);
      again.beads[0].labels = ['dispatch-queued'];
      assert.deepStrictEqual(await again.launcher.startQueued('bw-a'), { started: true });
      assert.deepStrictEqual(states(recorded).map(([, e]) => e), [
        { kind: 'state', to: 'queued', source: 'observed', cause: 'sling' },
        { kind: 'state', to: 'running', source: 'observed', cause: 'queue-start' },
      ]);
    });
  });

  test('bw-ayun: nothing stale stamps no dependency-repair event', async () => {
    const { recorded, events } = recorder();
    const { launcher } = rig(events, [], async () => ({ repaired: false, ok: true }));
    await launcher.launch('bw-a');
    assert.ok(!recorded.some(([, e]) => e.kind === 'dependency-repair'), JSON.stringify(recorded));
  });

  test('bw-ayun: a dependency preflight that throws does not block the launch', async () => {
    const { recorded, events } = recorder();
    const { launcher } = rig(events, [], async () => {
      throw new Error('boom');
    });
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    // step events (bw-ajwn.3: the sling phases) are covered by their own tests; filtered out here.
    assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [['bw-a', { kind: 'sling' }], ['bw-a', { kind: 'state', to: 'running', source: 'observed', cause: 'sling' }]]);
  });
});

suite('state events: entering Verifying (bw-aftb.2)', () => {
  const SESSION = '11111111-2222-4333-8444-555555555555';
  const passingWs = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '9 passing' }) };
  const backendOf = (i: Issue): VerifyBackend => ({
    show: async () => JSON.parse(JSON.stringify(i)),
    relabel: async (_id, add, remove) => void (i.labels = [...(i.labels ?? []).filter((x) => x !== add && !remove.includes(x)), add]),
    setMetadata: async (_id, k, v) => void (i.metadata = { ...i.metadata, [k]: v }),
    unsetMetadata: async () => undefined,
  });
  const bead = (labels: string[]) =>
    issue('bw-x', { labels, metadata: { git_worktree_path: '/wt', outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', dispatch_session: SESSION } });

  test('a bead the handoff script already moved to Verifying writes a state event to verifying, reported, caused by the handoff', async () => {
    const { recorded, events } = recorder();
    await verifyFinishedSession('bw-x', backendOf(bead(['dispatch-verifying'])), () => passingWs, ['npm test'], events);
    const verifying = recorded.filter(([, e]) => e.kind === 'state' && e.to === 'verifying');
    assert.deepStrictEqual(verifying, [['bw-x', { kind: 'state', to: 'verifying', source: 'reported', cause: 'handoff' }]]);
  });
});

suite('events parse: state sources (bw-aftb.2)', () => {
  const AT = '2026-10-31T00:00:00.000Z';

  test('a legacy state event without a source parses as source unknown, never observed', () => {
    const text = `${EVENT_PREFIX}${JSON.stringify({ v: 1, at: AT, kind: 'state', to: 'needs-merge' })}`;
    assert.deepStrictEqual(parseEvent(text), { v: 1, at: AT, kind: 'state', to: 'needs-merge', source: 'unknown' });
  });

  test('a source outside the vocabulary also reads as unknown', () => {
    const text = `${EVENT_PREFIX}${JSON.stringify({ v: 1, at: AT, kind: 'state', to: 'merged', source: 'guess' })}`;
    assert.strictEqual((parseEvent(text) as { source?: string }).source, 'unknown');
  });

  test('a state event with a source and cause round-trips', () => {
    const text = formatEvent({ kind: 'state', to: 'queued', source: 'observed', cause: 'sling' }, AT);
    assert.deepStrictEqual(parseEvent(text), { v: 1, at: AT, kind: 'state', to: 'queued', source: 'observed', cause: 'sling' });
  });
});

suite('system events: verify attempts and the state they reach (bw-vayz.3)', () => {
  const SESSION = '11111111-2222-4333-8444-555555555555';
  const ws = { changedFiles: async () => [], addedLines: async () => [] };
  const failingWs = { ...ws, run: async () => ({ exitCode: 1, output: '2 failing' }) };
  const passingWs = { ...ws, run: async () => ({ exitCode: 0, output: '9 passing' }) };
  const doneBead = (labels: string[], meta: Record<string, unknown> = {}) =>
    issue('bw-x', {
      labels,
      metadata: { git_worktree_path: '/wt', outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', dispatch_session: SESSION, ...meta },
    });
  function backendOf(i: Issue): VerifyBackend {
    return {
      show: async () => JSON.parse(JSON.stringify(i)),
      relabel: async (_id, add, remove) => void (i.labels = [...(i.labels ?? []).filter((x) => x !== add && !remove.includes(x)), add]),
      setMetadata: async (_id, k, v) => void (i.metadata = { ...i.metadata, [k]: v }),
      unsetMetadata: async (_id, k) => {
        const rest = { ...i.metadata };
        delete rest[k];
        i.metadata = rest;
      },
    };
  }

  test('fails twice then passes: three verify events with the failed check names, then one state event to needs-merge', async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-running']);
    await verifyFinishedSession('bw-x', backendOf(i), () => failingWs, ['npm test'], events);
    // a failed verify goes back to its session: the retry budget is spent and the label returns to retrying
    i.labels = ['dispatch-retrying'];
    i.metadata = { ...i.metadata, dispatch_retry_count: '1' };
    await verifyFinishedSession('bw-x', backendOf(i), () => failingWs, ['npm test'], events);
    i.labels = ['dispatch-retrying'];
    i.metadata = { ...i.metadata, dispatch_retry_count: '2' };
    const r = await verifyFinishedSession('bw-x', backendOf(i), () => passingWs, ['npm test'], events);
    assert.strictEqual(r?.passed, true);
    const rerunReason = 'rerun: `npm test` exit 1 (2 failing)\n2 failing; ran `npm test` (runs for every change)';
    assert.deepStrictEqual(withoutSteps(recorded), [
      ['bw-x', { kind: 'state', to: 'verifying', source: 'observed', cause: 'session-end' }],
      ['bw-x', { kind: 'verify', attempt: 1, passed: false, failed: ['rerun'], reason: rerunReason }],
      ['bw-x', { kind: 'state', to: 'verifying', source: 'observed', cause: 'session-end' }],
      ['bw-x', { kind: 'verify', attempt: 2, passed: false, failed: ['rerun'], reason: rerunReason }],
      ['bw-x', { kind: 'state', to: 'verifying', source: 'observed', cause: 'session-end' }],
      ['bw-x', { kind: 'verify', attempt: 3, passed: true, failed: [] }],
      ['bw-x', { kind: 'state', to: 'needs-merge', source: 'observed', cause: 'verify-attempt-3' }],
    ]);
  });

  test('a session asking a question stamps a verify event and a needs-input state', async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-running'], { outcome: 'needs-input', question: 'which port?' });
    await verifyFinishedSession('bw-x', backendOf(i), () => passingWs, ['npm test'], events);
    assert.deepStrictEqual(withoutSteps(recorded), [
      ['bw-x', { kind: 'state', to: 'verifying', source: 'observed', cause: 'session-end' }],
      ['bw-x', { kind: 'verify', attempt: 1, passed: false, failed: ['handoff'], reason: 'handoff: session asked: which port?' }],
      ['bw-x', { kind: 'state', to: 'needs-input', source: 'observed', cause: 'verify-attempt-1' }],
    ]);
  });

  test('a bead that is not verified (not running) stamps nothing', async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-human']);
    assert.strictEqual(await verifyFinishedSession('bw-x', backendOf(i), () => passingWs, ['npm test'], events), undefined);
    assert.deepStrictEqual(recorded, []);
  });

  test('bw-ayun: a dependency repair during prepare stamps its own event, before the verify event', async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-running']);
    const repairedWs = { ...passingWs, dependencyRepair: async () => ({ ok: true, detail: 'ran npm ci' }) };
    await verifyFinishedSession('bw-x', backendOf(i), () => repairedWs, ['npm test'], events);
    assert.deepStrictEqual(withoutSteps(recorded), [
      ['bw-x', { kind: 'state', to: 'verifying', source: 'observed', cause: 'session-end' }],
      ['bw-x', { kind: 'dependency-repair', context: 'verify', ok: true, detail: 'ran npm ci' }],
      ['bw-x', { kind: 'verify', attempt: 1, passed: true, failed: [] }],
      ['bw-x', { kind: 'state', to: 'needs-merge', source: 'observed', cause: 'verify-attempt-1' }],
    ]);
  });

  test("bw-ajwn.9: a session end's verify records one step pair per check it runs, so the Timeline shows them", async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-running']);
    await verifyFinishedSession('bw-x', backendOf(i), () => passingWs, ['npm test'], events);
    const steps = recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);
    assert.deepStrictEqual(steps, ['handoff started', 'handoff ended', 'acceptance started', 'acceptance ended', 'rerun started', 'rerun ended', 'test-integrity started', 'test-integrity ended', 'media started', 'media ended']);
  });

  test('bw-ayun: no repair (nothing stale) stamps no dependency-repair event', async () => {
    const { recorded, events } = recorder();
    const i = doneBead(['dispatch-running']);
    await verifyFinishedSession('bw-x', backendOf(i), () => passingWs, ['npm test'], events);
    assert.ok(!recorded.some(([, e]) => e.kind === 'dependency-repair'), JSON.stringify(recorded));
  });
});

suite('system events: reconciler repairs (bw-vayz.3)', () => {
  const GRACE = 120_000;
  function rig(beads: Issue[], opts: { onEnd?: (beads: Issue[]) => void; queue?: Partial<ReconcileQueue> } = {}) {
    const t = { now: 1_000_000_000 };
    const { recorded, events } = recorder();
    const guard = new InFlightGuard(() => undefined);
    const ports: ReconcilerPorts = {
      list: async () => beads.map((b) => ({ ...b })),
      show: async (id) => ({ ...(beads.find((x) => x.id === id) as Issue) }),
      live: () => new Set(),
      isInFlight: (id) => guard.has(id),
      endSession: async () => opts.onEnd?.(beads),
      setStatus: async (id, status) => void ((beads.find((x) => x.id === id) as Issue).status = status),
      appendNotes: async () => undefined,
      log: () => undefined,
      now: () => t.now,
      graceMs: () => GRACE,
      events,
      queue: {
        busy: () => false,
        process: async () => [],
        cleanupFacts: async () => ({ mergedOnMain: true, worktreeDirty: false }),
        retryCleanup: async (id) => {
          const b = beads.find((x) => x.id === id) as Issue;
          b.labels = (b.labels ?? []).filter((l) => l !== 'dispatch-cleanup-pending');
        },
        unlabeledCleanupFacts: async () => ({ hasLeftover: false, worktreeDirty: false }),
        markUnlabeledCleanupPending: async () => undefined,
        ...opts.queue,
      },
    };
    return { rec: new Reconciler(ports), t, recorded };
  }
  const running = (over: Partial<Issue> = {}) =>
    issue('bw-a', { labels: ['dispatch-running'], metadata: { outcome: 'done', git_worktree_path: 'C:/wt/bw-a', handoff_at: '2026-10-01T00:00:00.000Z' }, ...over });
  /** A passing verify: its label, and a verify record newer than the handoff (bw-eptd.6: R1 then owes nothing). */
  const verified = (b: Issue[]) => {
    b[0].labels = ['dispatch-needs-merge'];
    b[0].metadata = { ...b[0].metadata, verify: JSON.stringify({ passed: true, at: '2026-10-02T00:00:00.000Z' }) };
  };

  test('verify-handoff is applied once: one reconcile event, none while it only waits out the grace', async () => {
    const { rec, t, recorded } = rig([running()], { onEnd: verified });
    await rec.check();
    t.now += GRACE - 1;
    await rec.check();
    assert.deepStrictEqual(recorded, [], 'evaluated, not applied');
    t.now += 1;
    await rec.check();
    assert.deepStrictEqual(recorded, [['bw-a', { kind: 'reconcile', rule: 'verify-handoff' }]]);
  });

  test('a cut-off verify (dispatch-verifying) is verified again once: one reconcile event', async () => {
    const { rec, t, recorded } = rig([running({ labels: ['dispatch-verifying'] })], { onEnd: verified });
    await rec.check();
    t.now += GRACE;
    await rec.check();
    assert.deepStrictEqual(recorded, [['bw-a', { kind: 'reconcile', rule: 'verify-handoff' }]]);
  });

  test('status-matches-label is applied: one reconcile event', async () => {
    const { rec, recorded } = rig([running({ status: 'open', labels: ['dispatch-needs-merge'] })]);
    await rec.check();
    assert.deepStrictEqual(recorded, [['bw-a', { kind: 'reconcile', rule: 'status-matches-label' }]]);
  });

  test('retry-cleanup is applied: one reconcile event', async () => {
    const pending = issue('bw-c', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc', git_worktree_path: 'C:/wt/bw-c' } });
    const { rec, recorded } = rig([pending]);
    await rec.check();
    assert.deepStrictEqual(recorded, [['bw-c', { kind: 'reconcile', rule: 'retry-cleanup' }]]);
  });

  test('an apply that fails stamps none', async () => {
    const { rec, t, recorded } = rig([running({ labels: ['dispatch-verifying'] })]); // the session end leaves it verifying: a failure
    await rec.check();
    t.now += GRACE;
    await rec.check();
    assert.deepStrictEqual(recorded, []);
  });

  test('a pass that applies nothing stamps none', async () => {
    const { rec, recorded } = rig([issue('bw-q', { status: 'open', labels: [] })]);
    await rec.check();
    await rec.check();
    assert.deepStrictEqual(recorded, []);
  });
});

suite('system events: merged (bw-vayz.3)', () => {
  test('the merge queue stamps a merged state when it lands a bead', async () => {
    const { recorded, events } = recorder();
    const i = issue('bw-a', {
      labels: ['dispatch-merging'],
      metadata: { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', git_branch: 'bead/bw-a', git_worktree_path: '/wt/bw-a' },
    });
    const all = new Map([[i.id, i]]);
    const backend: QueueBackend = {
      show: async (id) => structuredClone(all.get(id) as Issue),
      addLabel: async () => undefined,
      removeLabel: async () => undefined,
      relabel: async () => undefined,
      setMetadata: async (id, k, v) => void ((all.get(id) as Issue).metadata = { ...(all.get(id) as Issue).metadata, [k]: v }),
      close: async (id) => void ((all.get(id) as Issue).status = 'closed'),
    };
    const git: QueueGit = {
      land: async () => ({ ok: true, commit: 'sq1' }),
      isOnMain: async (c) => c === 'sq1',
      worktreeDirty: async () => false,
      worktreeExists: async () => false,
      branchExists: async () => false,
      branchMergedTip: async () => undefined,
      removeWorktree: async () => undefined,
      removeBranch: async () => undefined,
      originBranch: async () => ({ kind: 'absent' as const }),
      removeVerifyLogs: async () => undefined,
      mergeRefInto: async () => ({ ok: true }),
      mergeInProgress: async () => false,
      abortMerge: async () => undefined,
      findCommitsByMessage: async () => [],
      branchStats: async () => undefined,
      mainSha: async () => 'main-sha',
    };
    const queue = new MergeQueue({
      backend,
      git,
      workspaceFor: () => ({ changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) }),
      commands: ['npm test'],
      events,
    });
    const out = await queue.process([i]);
    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    // step events (bw-ajwn.3: re-verify, squash, push, close) are covered by their own tests; filtered out here.
    assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [['bw-a', { kind: 'state', to: 'merged' }]]);
  });

  test('the merge queue stamps a failed state when a bead is stuck, and no merged event', async () => {
    const { recorded, events } = recorder();
    const i = issue('bw-a', { labels: ['dispatch-merging'], metadata: { outcome: 'done' } }); // no worktree recorded: stuck
    const backend = { show: async () => structuredClone(i), addLabel: async () => undefined, removeLabel: async () => undefined, relabel: async () => undefined, setMetadata: async () => undefined, close: async () => undefined };
    const queue = new MergeQueue({ backend, git: {} as QueueGit, workspaceFor: () => undefined, commands: [], events });
    const out = await queue.process([i]);
    assert.deepStrictEqual(out.map((o) => o.kind), ['stuck']);
    // bw-vwgq.2: the state event carries the same reason the bead's own failure_reason metadata got.
    assert.deepStrictEqual(recorded, [['bw-a', { kind: 'state', to: 'failed', reason: 'bw-a records no git_worktree_path, so there is no checkout to verify' }]]);
  });

  const backend = (): MergeBackend => ({ close: async () => undefined, removeLabel: async () => undefined, addLabel: async () => undefined, relabel: async () => undefined, setMetadata: async () => undefined });
  const git = (merged: Record<string, string>, onMain: string[] = []): MergeGit => ({ mergeCommit: async (b) => merged[b], isOnMain: async (c) => onMain.includes(c) });
  const held = (id: string, label: string, over: Partial<Issue> = {}) => issue(id, { labels: [label], ...over });

  test('the merge watcher stamps a merged state when it closes a needs-merge bead whose branch reached main', async () => {
    const { recorded, events } = recorder();
    await watchMerges([held('bw-n', 'dispatch-needs-merge')], backend(), git({ 'bead/bw-n': 'ff1' }), events);
    assert.deepStrictEqual(recorded, [['bw-n', { kind: 'state', to: 'merged' }]]);
  });

  test('the merge watcher stamps a merged state when it finishes the close of a bead the queue landed', async () => {
    const { recorded, events } = recorder();
    await watchMerges([held('bw-q', 'dispatch-merging', { metadata: { merged_commit: 'sq1' } })], backend(), git({}, ['sq1']), events);
    assert.deepStrictEqual(recorded, [['bw-q', { kind: 'state', to: 'merged' }]]);
  });

  /**
   * bw-qyfp: the extension feeds every snapshot change to the merge watcher while the queue is mid-pass
   * (extension.ts). The queue's own `merged_commit` write is such a change, so the watcher saw the bead
   * still open, `dispatch-merging`, with a `merged_commit` on main, and closed it too: two merged events.
   */
  function queueWithWatcher() {
    const { recorded, events } = recorder();
    const all = new Map<string, Issue>();
    const snapshot = (): Issue[] => [...all.values()].map((i) => structuredClone(i));
    const watcherPasses: Promise<void>[] = [];
    const backend: QueueBackend & MergeBackend = {
      show: async (id) => structuredClone(all.get(id) as Issue),
      addLabel: async (id, l) => void ((all.get(id) as Issue).labels = [...((all.get(id) as Issue).labels ?? []), l]),
      removeLabel: async (id, l) => void ((all.get(id) as Issue).labels = ((all.get(id) as Issue).labels ?? []).filter((x) => x !== l)),
      relabel: async (id, add, remove) => void ((all.get(id) as Issue).labels = [...((all.get(id) as Issue).labels ?? []).filter((x) => x !== add && !remove.includes(x)), add]),
      setMetadata: async (id, k, v) => {
        (all.get(id) as Issue).metadata = { ...(all.get(id) as Issue).metadata, [k]: v };
        watcherPasses.push(watch.check(snapshot())); // the .beads watcher firing on this write
      },
      close: async (id) => void ((all.get(id) as Issue).status = 'closed'),
    };
    const queueGit: QueueGit = {
      land: async () => ({ ok: true, commit: 'sq1' }),
      isOnMain: async (c) => c === 'sq1',
      worktreeDirty: async () => false,
      worktreeExists: async () => false,
      branchExists: async () => false,
      branchMergedTip: async () => undefined,
      removeWorktree: async () => undefined,
      removeBranch: async () => undefined,
      originBranch: async () => ({ kind: 'absent' as const }),
      removeVerifyLogs: async () => undefined,
      mergeRefInto: async () => ({ ok: true }),
      mergeInProgress: async () => false,
      abortMerge: async () => undefined,
      findCommitsByMessage: async () => [],
      branchStats: async () => undefined,
      mainSha: async () => 'main-sha',
    };
    const queue = new MergeQueue({
      backend,
      git: queueGit,
      workspaceFor: () => ({ changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) }),
      commands: ['npm test'],
      events,
    });
    const watch = new MergeWatch(() => backend, git({}, ['sq1']), () => undefined, undefined, events, queue);
    const add = (i: Issue) => all.set(i.id, i);
    const mergedEvents = () => recorded.filter(([, e]) => e.kind === 'state' && e.to === 'merged');
    return { queue, watch, add, snapshot, watcherPasses, mergedEvents, all };
  }
  const queuedForLanding = (id: string) =>
    issue(id, {
      labels: ['dispatch-merging'],
      metadata: { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', git_branch: `bead/${id}`, git_worktree_path: `/wt/${id}` },
    });

  test('bw-qyfp: a queue-landed bead that reaches the watcher mid-landing gets exactly one merged event', async () => {
    const rig = queueWithWatcher();
    rig.add(queuedForLanding('bw-a'));
    const out = await rig.queue.process(rig.snapshot());
    await Promise.all(rig.watcherPasses);
    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.ok(rig.watcherPasses.length > 0, 'the watcher was reached while the queue was landing');
    assert.deepStrictEqual(rig.mergedEvents(), [['bw-a', { kind: 'state', to: 'merged' }]]);
  });

  test('bw-qyfp: a stale snapshot (read before the queue closed the bead) reaching the watcher afterwards adds no second merged event', async () => {
    const rig = queueWithWatcher();
    rig.add(queuedForLanding('bw-a'));
    rig.all.get('bw-a')!.metadata = { ...rig.all.get('bw-a')!.metadata, merged_commit: 'sq1' }; // landed by an earlier pass
    const stale = rig.snapshot();
    await rig.queue.process(rig.snapshot());
    await Promise.all(rig.watcherPasses);
    await rig.watch.check(stale);
    assert.strictEqual(rig.all.get('bw-a')!.status, 'closed');
    assert.deepStrictEqual(rig.mergedEvents(), [['bw-a', { kind: 'state', to: 'merged' }]]);
  });

  test('a bead merged without verification (flagged) stamps nothing; MergeWatch passes its events through', async () => {
    const { recorded, events } = recorder();
    await watchMerges([held('bw-o', 'dispatch-merging')], backend(), git({ 'bead/bw-o': 'ff9' }), events);
    assert.deepStrictEqual(recorded, []);
    const watch = new MergeWatch(() => backend(), git({ 'bead/bw-n': 'ff1' }), () => undefined, undefined, events);
    await watch.check([held('bw-n', 'dispatch-needs-merge')]);
    assert.deepStrictEqual(recorded, [['bw-n', { kind: 'state', to: 'merged' }]]);
  });
});
