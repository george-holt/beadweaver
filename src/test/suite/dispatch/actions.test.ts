import * as assert from 'assert';
import { BackendError, Issue } from '../../../backend/types';
import { InFlightGuard } from '../../../dispatch/reconciler';
import { DEFER_UNTIL, DispatchActions, ActionsBackend, ActionsUi, SetAsideChoice } from '../../../dispatch/actions';
import { ExplainCostResult, LaunchOptions, LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, SlingContext, StopBeadResult } from '../../../dispatch/launcher';
import { BeadEvent, formatEvent, parseEvent } from '../../../dispatch/events';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from './model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

class FakeLauncher {
  calls: string[] = [];
  contexts: SlingContext[] = [];
  launchResult: LaunchResult = { launched: true };
  /** Every phase reported to `launch`'s own `onProgress`, in order (bw-xuhh). */
  progress: string[] = [];
  readonly options: LaunchOptions[] = [];
  async launch(id: string, ctx: SlingContext = {}, onProgress?: (phase: string) => void, opts: LaunchOptions = {}): Promise<LaunchResult> {
    this.calls.push(`launch ${id}`);
    this.options.push(opts);
    this.contexts.push(ctx);
    onProgress?.(`phase for ${id}`);
    this.progress.push(`phase for ${id}`);
    return this.launchResult;
  }
  async relaunch(id: string, opts?: { stopped?: boolean }): Promise<RelaunchResult> {
    this.calls.push(`relaunch ${id}${opts?.stopped ? ' stopped' : ''}`);
    return { launched: true };
  }
  showResult: ShowSessionResult = { shown: true, resumed: false };
  /** Every prompt Show Session was asked to deliver (bw-eptd.11: Verify now on a session with nothing to re-check; bw-beyk: a decision). */
  readonly prompts: string[] = [];
  async showSession(id: string, opts: { prompt?: string } = {}): Promise<ShowSessionResult> {
    this.calls.push(`show ${id}`);
    if (opts.prompt !== undefined) {
      this.prompts.push(opts.prompt);
    }
    return this.showResult;
  }
  async outputTarget(id: string): Promise<OutputTarget> {
    this.calls.push(`outputTarget ${id}`);
    return { ok: true, session: 's', cwd: '/wt' };
  }
  async explainCost(id: string): Promise<ExplainCostResult> {
    this.calls.push(`explainCost ${id}`);
    return { launched: true };
  }
  stopResult: StopBeadResult = { stopped: true };
  async stop(id: string): Promise<StopBeadResult> {
    this.calls.push(`stop ${id}`);
    return this.stopResult;
  }
}

/**
 * `FakeIssueBackend` (bw-auda.2) plus only what these tests need that the shared fake has no reason to model: the
 * `writes` call log, and an `ignore`-flag that accepts a write but silently drops its effect, for exercising
 * write-confirmation failure paths (bw-auda.6).
 */
class FakeBackend extends FakeIssueBackend implements ActionsBackend {
  writes: string[] = [];
  /** When set, a write of that kind is accepted but changes nothing (a silent no-op). */
  ignore: string | undefined;

  constructor(issue: Issue) {
    super();
    this.seed(issue);
  }

  /** The single seeded issue's current state, matching every test's `backend.issue` access. */
  get issue(): Issue {
    return this.snapshot()[0];
  }

  /** Metadata keys whose `setMetadata` is accepted but not stored (bw-dnqf). */
  dropSet = new Set<string>();
  /** Labels whose `addLabel` is accepted but not stored (bw-dnqf). */
  dropAdd = new Set<string>();

  async addLabel(id: string, label: string) {
    this.writes.push(`add ${label}`);
    if (!this.dropAdd.has(label)) {
      await super.addLabel(id, label);
    }
  }
  async defer(id: string, until?: string) {
    this.writes.push(until === undefined ? 'defer' : `defer ${until}`);
    if (this.ignore !== 'status') {
      await super.defer(id, until);
    }
  }
  async close(id: string, reason: string) {
    this.writes.push(`close ${reason}`);
    if (this.ignore !== 'status') {
      await super.close(id, reason);
    }
  }
  async removeLabel(id: string, label: string) {
    this.writes.push(`remove ${label}`);
    if (this.ignore !== 'label') {
      await super.removeLabel(id, label);
    }
  }
  async setMetadata(id: string, key: string, value: string) {
    this.writes.push(`meta ${key}`);
    if (!this.dropSet.has(key)) {
      await super.setMetadata(id, key, value);
    }
  }
  async unsetMetadata(id: string, key: string) {
    this.writes.push(`unset ${key}`);
    if (this.ignore !== 'metadata') {
      await super.unsetMetadata(id, key);
    }
  }
  async setPriority(id: string, priority: number) {
    this.writes.push(`priority ${priority}`);
    if (this.ignore !== 'priority') {
      await super.setPriority(id, priority);
    }
  }
  async setStatus(id: string, status: string) {
    this.writes.push(`status ${status}`);
    if (this.ignore !== 'status') {
      await super.setStatus(id, status);
    }
  }
  async appendNotes(id: string, text: string) {
    this.writes.push('note');
    if (this.ignore !== 'note') {
      await super.appendNotes(id, text);
    }
  }
}

function make(
  issue: Issue = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { failure_reason: 'boom' } }),
  opts: {
    mergeRecoveryGit?: { findCommitsByMessage(subject: string): Promise<string[]> };
    confirmAlreadyMerged?: (beadId: string, commits: readonly string[]) => Promise<string | undefined>;
    confirmMergedUnverified?: (beadId: string, commit: string) => Promise<boolean>;
    reviewer?: () => string;
    closeSession?: (id: string) => Promise<unknown>;
    mergeCiGate?: (bead: Issue) => Promise<{ offered: true } | { offered: false; message: string }>;
    events?: { record(id: string, event: BeadEvent): Promise<void> };  } = {},
) {
  const launcher = new FakeLauncher();
  const backend = new FakeBackend(issue);
  const asked: string[] = [];
  const ui: { choice: SetAsideChoice | undefined; keep?: string | undefined } = { choice: { kind: 'later' } };
  const port: ActionsUi = {
    chooseSetAside: async (id) => {
      asked.push(id);
      return ui.choice;
    },
    pickLabelToKeep: async () => ui.keep,
    confirmAlreadyMerged: opts.confirmAlreadyMerged,
    confirmMergedUnverified: opts.confirmMergedUnverified,
  };
  let refreshes = 0;
  const verified: string[][] = [];
  const m = model();
  const actions = new DispatchActions({
    launcher,
    backend,
    ui: port,
    model: () => m,
    refresh: () => void refreshes++,
    epicBaseline: () => new Map(),
    verify: async (id) => void verified.push([id, ...(backend.issue.labels ?? [])]),
    mergeRecoveryGit: opts.mergeRecoveryGit,
    reviewer: opts.reviewer,
    closeSession: opts.closeSession,
    mergeCiGate: opts.mergeCiGate,
    events: opts.events,  });
  return { launcher, backend, ui, asked, verified, actions, refreshes: () => refreshes, model: m };
}

/** `FakeIssueBackend` seeded with several issues, plus the `writes` log `setPriority` tests assert against (bw-auda.6). */
class MultiFakeBackend extends FakeIssueBackend implements ActionsBackend {
  writes: string[] = [];
  constructor(issues: Map<string, Issue>) {
    super();
    for (const i of issues.values()) {
      this.seed(i);
    }
  }
  /** Live snapshot of every seeded issue, so a `model()` taken after a write sees it (bw-auda.6: `seed` clones
   * onto this fake's own state, unlike the old hand-rolled fake, which aliased the `Map` passed to its
   * constructor -- `makeMulti`'s `model()` reads this instead of that map now). */
  get issues(): Issue[] {
    return this.snapshot();
  }
  async setPriority(id: string, priority: number) {
    this.writes.push(`priority ${id} ${priority}`);
    await super.setPriority(id, priority);
  }
  async setMetadata(id: string, key: string, value: string) {
    this.writes.push(`meta ${id}`);
    await super.setMetadata(id, key, value);
  }
}

/** The four epics of `epicIssues`, with stack ranks in the order e0a, e0b, e1, e2 -- except e2 listed ranked last (bw-kkqa.1). */
function rankedEpics(): Issue[] {
  const ranks: Record<string, string> = { 'bw-e0a': 'd', 'bw-e0b': 'n', 'bw-e1': 'p', 'bw-e2': 't' };
  return epicIssues().map((i) => ({ ...i, metadata: { ...i.metadata, stack_rank: ranks[i.id] } }));
}

/** Four epics: two tied at P0, one P1, one P2 (docs/design/dispatch-views.md Q11: order is priority, created_at, id). */
function epicIssues(): Issue[] {
  return [
    bead('bw-e0a', { issueType: 'epic', priority: 0, createdAt: '2026-10-01T00:00:00Z' }),
    bead('bw-e0b', { issueType: 'epic', priority: 0, createdAt: '2026-10-02T00:00:00Z' }),
    bead('bw-e1', { issueType: 'epic', priority: 1, createdAt: '2026-10-03T00:00:00Z' }),
    bead('bw-e2', { issueType: 'epic', priority: 2, createdAt: '2026-10-04T00:00:00Z' }),
  ];
}

function makeMulti(issues: Issue[] = epicIssues()) {
  const byId = new Map(issues.map((i): [string, Issue] => [i.id, i]));
  const launcher = new FakeLauncher();
  const backend = new MultiFakeBackend(byId);
  const ui: ActionsUi = { chooseSetAside: async () => undefined };
  let refreshes = 0;
  const baseline = new Map(issues.filter((i) => i.issueType === 'epic').map((i): [string, number] => [i.id, i.priority]));
  const actions = new DispatchActions({
    launcher,
    backend,
    ui,
    verify: async () => {},
    model: () => deriveDispatch({ issues: backend.issues, liveSessions: new Set(), now: NOW }, PREFS),
    refresh: () => void refreshes++,
    epicBaseline: () => baseline,
  });
  return { backend, actions, refreshes: () => refreshes, baseline };
}

suite('DispatchActions', () => {
  test('sling launches the bead, passing its position in the queue as the rank', async () => {
    const { launcher, actions, model: m } = make();
    const id = m.queue[2];
    assert.deepStrictEqual(await actions.sling(id), { launched: true });
    assert.deepStrictEqual(launcher.calls, [`launch ${id}`]);
    assert.deepStrictEqual(launcher.contexts, [{ rank: 3 }]);
  });

  test('Start session (bw-eptd.6) is a sling asking the launcher to show the session; a plain sling does not', async () => {
    const { launcher, actions, model: m } = make();
    const id = m.queue[0];
    assert.deepStrictEqual(await actions.startSession(id), { launched: true });
    await actions.sling(id);
    assert.deepStrictEqual(launcher.calls, [`launch ${id}`, `launch ${id}`]);
    assert.deepStrictEqual(launcher.options, [{ show: true }, {}]);
  });

  test('sling of a bead that is not in the queue still launches (the launcher decides) with no rank', async () => {
    const { launcher, actions } = make();
    await actions.sling('bw-lost');
    assert.deepStrictEqual(launcher.contexts, [{}]);
  });

  test('sling passes its onProgress straight through to the launcher (bw-xuhh)', async () => {
    const { launcher, actions, model: m } = make();
    const phases: string[] = [];
    const id = m.queue[0];
    await actions.sling(id, (p) => phases.push(p));
    assert.deepStrictEqual(phases, [`phase for ${id}`]);
    assert.deepStrictEqual(launcher.progress, [`phase for ${id}`]);
  });

  test('sling with no onProgress given still launches (the callback is optional)', async () => {
    const { launcher, actions, model: m } = make();
    await actions.sling(m.queue[0]);
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
  });

  /** A fresh DispatchActions wired for the dispatch-policy disclosure (bw-cgns), not provided by `make()`. */
  function makePolicyGated(opts: { acknowledged?: boolean; confirm?: (message: string) => Promise<boolean> } = {}) {
    const launcher = new FakeLauncher();
    const m = model();
    const confirmCalls: string[] = [];
    let acknowledged = opts.acknowledged ?? false;
    let acknowledgeCalls = 0;
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: {
        chooseSetAside: async () => undefined,
        confirmDispatchPolicy: async (message: string) => {
          confirmCalls.push(message);
          return (opts.confirm ?? (async () => true))(message);
        },
      },
      model: () => m,
      verify: async () => {},
      refresh: () => {},
      epicBaseline: () => new Map(),
      policyAcknowledged: () => acknowledged,
      acknowledgePolicy: () => {
        acknowledgeCalls++;
        acknowledged = true;
      },
    });
    return { launcher, actions, model: m, confirmCalls, acknowledgeCalls: () => acknowledgeCalls, acknowledged: () => acknowledged };
  }

  test('sling shows the dispatch policy disclosure before an unacknowledged installation\'s first launch (bw-cgns)', async () => {
    const { launcher, actions, model: m, confirmCalls } = makePolicyGated();
    await actions.sling(m.queue[0]);
    assert.strictEqual(confirmCalls.length, 1);
    assert.match(confirmCalls[0], /git push/);
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
  });

  test('sling records the agreement so a later launch does not show the disclosure again (bw-cgns)', async () => {
    const { launcher, actions, model: m, confirmCalls, acknowledgeCalls, acknowledged } = makePolicyGated();
    await actions.sling(m.queue[0]);
    assert.strictEqual(acknowledgeCalls(), 1);
    assert.strictEqual(acknowledged(), true);
    await actions.sling(m.queue[1]);
    assert.strictEqual(confirmCalls.length, 1, 'the second launch did not ask again');
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`, `launch ${m.queue[1]}`]);
  });

  test('sling declines the launch outright when the human does not agree to the policy, and never shows it (bw-cgns)', async () => {
    const { launcher, actions, model: m, acknowledgeCalls } = makePolicyGated({ confirm: async () => false });
    const result = await actions.sling(m.queue[0]);
    assert.deepStrictEqual(result, { launched: false, reason: 'declined', message: 'Dispatch was not started: the permission policy was not confirmed.' });
    assert.deepStrictEqual(launcher.calls, [], 'declining never reaches the launcher');
    assert.strictEqual(acknowledgeCalls(), 0);
  });

  test('sling reports "Waiting for the user’s confirmation" while the dispatch-policy disclosure is up (bw-xuhh)', async () => {
    const { actions, model: m } = makePolicyGated();
    const phases: string[] = [];
    await actions.sling(m.queue[0], (p) => phases.push(p));
    assert.deepStrictEqual(phases, ['Waiting for the user’s confirmation', `phase for ${m.queue[0]}`]);
  });

  test('sling never shows the disclosure once the installation already acknowledged it', async () => {
    const { launcher, actions, model: m, confirmCalls } = makePolicyGated({ acknowledged: true });
    await actions.sling(m.queue[0]);
    assert.strictEqual(confirmCalls.length, 0);
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
  });

  test('sling without `policyAcknowledged` on deps never gates (a fixture exercising none of this feature): same as make()\'s default', async () => {
    // make() supplies neither policyAcknowledged nor confirmDispatchPolicy; existing sling tests above already
    // launch straight through, which is the behaviour this test names explicitly.
    const { launcher, actions, model: m } = make();
    await actions.sling(m.queue[0]);
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
  });

  test('slingBatch carries a decline through for its bead and goes on to the next (bw-cgns)', async () => {
    const { launcher, actions, model: m } = makePolicyGated({ confirm: async () => false });
    const [a, b] = m.queue;
    const results = await actions.slingBatch([a, b]);
    assert.deepStrictEqual(results, [
      { id: a, launched: false, reason: 'declined', message: 'Dispatch was not started: the permission policy was not confirmed.' },
      { id: b, launched: false, reason: 'declined', message: 'Dispatch was not started: the permission policy was not confirmed.' },
    ]);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('slingNext launches the #1 bead with rank 1', async () => {
    const { launcher, actions, model: m } = make();
    await actions.slingNext();
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
    assert.deepStrictEqual(launcher.contexts, [{ rank: 1 }]);
  });

  test('slingNext hands its onProgress the id it resolved, so the caller never has to guess it (bw-xuhh)', async () => {
    const { actions, model: m } = make();
    const progress: Array<[string, string]> = [];
    await actions.slingNext((id, phase) => progress.push([id, phase]));
    assert.deepStrictEqual(progress, [[m.queue[0], `phase for ${m.queue[0]}`]]);
  });

  test('slingBatch launches the beads one at a time, in the order given, each with its queue rank', async () => {
    const { launcher, actions, model: m } = make();
    let inFlight = 0;
    let overlapped = false;
    launcher.launch = async (id: string, ctx: SlingContext = {}) => {
      overlapped ||= inFlight > 0;
      inFlight++;
      launcher.calls.push(`launch ${id}`);
      launcher.contexts.push(ctx);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return { launched: true };
    };
    const ids = [m.queue[1], m.queue[0]];
    const results = await actions.slingBatch(ids);
    assert.deepStrictEqual(launcher.calls, ids.map((id) => `launch ${id}`));
    assert.deepStrictEqual(launcher.contexts, [{ rank: 2 }, { rank: 1 }]);
    assert.deepStrictEqual(results, ids.map((id) => ({ id, launched: true })));
    assert.strictEqual(overlapped, false, 'the next launch waited for the previous one');
  });

  test('slingBatch reports a refusal with its reason and goes on to the next bead', async () => {
    const { launcher, actions, model: m } = make();
    const [a, b] = m.queue;
    launcher.launch = async (id: string) =>
      id === a ? { launched: false, reason: 'ineligible', message: `${id} changed` } : { launched: true, recordError: 'sling record lost' };
    const results = await actions.slingBatch([a, b]);
    assert.deepStrictEqual(results, [
      { id: a, launched: false, reason: 'ineligible', message: `${a} changed` },
      { id: b, launched: true, recordError: 'sling record lost' },
    ]);
  });

  test('slingBatch reports a launcher that throws as a refusal for that bead only', async () => {
    const { launcher, actions, model: m } = make();
    const [a, b] = m.queue;
    launcher.launch = async (id: string) => {
      if (id === a) {
        throw new BackendError('command-failed', 'bd exploded');
      }
      return { launched: true };
    };
    const results = await actions.slingBatch([a, b]);
    assert.strictEqual(results[0].launched, false);
    assert.match((results[0] as { message: string }).message, /bd exploded/);
    assert.deepStrictEqual(results[1], { id: b, launched: true });
  });

  test('slingBatch of nothing launches nothing', async () => {
    const { launcher, actions } = make();
    assert.deepStrictEqual(await actions.slingBatch([]), []);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('slingBatch forwards each bead\'s own phase text, tagged with its id, and reports each result as it resolves (bw-xuhh)', async () => {
    const { actions, model: m } = make();
    const [a, b] = m.queue;
    const progress: Array<[string, string]> = [];
    const items: string[] = [];
    const results = await actions.slingBatch(
      [a, b],
      (id, phase) => progress.push([id, phase]),
      (r) => items.push(r.id),
    );
    assert.deepStrictEqual(progress, [[a, `phase for ${a}`], [b, `phase for ${b}`]]);
    assert.deepStrictEqual(items, [a, b]);
    assert.deepStrictEqual(results.map((r) => r.id), [a, b]);
  });

  test('slingEpic slings the epic\'s open children from a fresh list, blockers first (bw-fuzw)', async () => {
    const launcher = new FakeLauncher();
    const children = [
      bead('bw-e.2', { parent: 'bw-e', status: 'open', dependencies: [{ dependsOnId: 'bw-e.1', type: 'blocks' }] }),
      bead('bw-e.1', { parent: 'bw-e', status: 'open' }),
      bead('bw-e.3', { parent: 'bw-e', status: 'closed' }),
    ];
    let listed = 0;
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: { chooseSetAside: async () => undefined },
      model: () => undefined,
      verify: async () => {},
      refresh: () => {},
      epicBaseline: () => new Map(),
      listIssues: async () => {
        listed++;
        return children;
      },
    });
    const results = await actions.slingEpic('bw-e');
    assert.strictEqual(listed, 1);
    assert.deepStrictEqual(launcher.calls, ['launch bw-e.1', 'launch bw-e.2']);
    assert.deepStrictEqual(results, [{ id: 'bw-e.1', launched: true }, { id: 'bw-e.2', launched: true }]);
  });

  test('human-only (bw-jbnb.9): slingEpic never launches a human-only child and reports it as skipped', async () => {
    const launcher = new FakeLauncher();
    const children = [bead('bw-e.1', { parent: 'bw-e', status: 'open' }), bead('bw-e.2', { parent: 'bw-e', status: 'open', labels: ['human-only'] })];
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: { chooseSetAside: async () => undefined },
      model: () => undefined,
      verify: async () => {},
      refresh: () => {},
      epicBaseline: () => new Map(),
      listIssues: async () => children,
    });
    const items: string[] = [];
    const results = await actions.slingEpic('bw-e', undefined, (r) => items.push(r.id));
    assert.deepStrictEqual(launcher.calls, ['launch bw-e.1']);
    assert.deepStrictEqual(results, [
      { id: 'bw-e.1', launched: true },
      { id: 'bw-e.2', launched: false, reason: 'human-only', message: 'human-only: work it with /bead' },
    ]);
    assert.deepStrictEqual(items, ['bw-e.1']);
  });

  test('slingEpic forwards its onProgress/onItem through to slingBatch, per child (bw-xuhh)', async () => {
    const launcher = new FakeLauncher();
    const children = [bead('bw-e.1', { parent: 'bw-e', status: 'open' })];
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: { chooseSetAside: async () => undefined },
      model: () => undefined,
      verify: async () => {},
      refresh: () => {},
      epicBaseline: () => new Map(),
      listIssues: async () => children,
    });
    const progress: Array<[string, string]> = [];
    const items: string[] = [];
    await actions.slingEpic(
      'bw-e',
      (id, phase) => progress.push([id, phase]),
      (r) => items.push(r.id),
    );
    assert.deepStrictEqual(progress, [['bw-e.1', 'phase for bw-e.1']]);
    assert.deepStrictEqual(items, ['bw-e.1']);
  });

  test('slingEpic without a way to list beads slings nothing (bw-fuzw)', async () => {
    const { launcher, actions } = make();
    assert.deepStrictEqual(await actions.slingEpic('bw-e'), []);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('slingNext on an empty queue launches nothing and says so', async () => {
    const launcher = new FakeLauncher();
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: { chooseSetAside: async () => undefined },
      model: () => empty,
      verify: async () => {},
      refresh: () => {},
      epicBaseline: () => new Map(),
    });
    const r = await actions.slingNext();
    assert.strictEqual(r.launched, false);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('relaunch relaunches it; there is no Take over or Hand back to system any more (bw-eptd.6)', async () => {
    const { launcher, actions } = make();
    await actions.relaunch('bw-lost');
    assert.deepStrictEqual(launcher.calls, ['relaunch bw-lost']);
    for (const gone of ['attach', 'handBackToSystem']) {
      assert.strictEqual((actions as unknown as Record<string, unknown>)[gone], undefined, gone);
    }
  });

  test('stop (bw-vbvr) delegates to the launcher and refreshes once it stops', async () => {
    const { launcher, actions, refreshes } = make();
    assert.deepStrictEqual(await actions.stop('bw-run'), { stopped: true });
    assert.deepStrictEqual(launcher.calls, ['stop bw-run']);
    assert.strictEqual(refreshes(), 1);
  });

  test('stop reports a refusal and does not refresh', async () => {
    const { launcher, actions, refreshes } = make();
    launcher.stopResult = { stopped: false, reason: 'not-in-session', message: 'bw-run is not in session' };
    assert.deepStrictEqual(await actions.stop('bw-run'), launcher.stopResult);
    assert.strictEqual(refreshes(), 0);
  });

  const HELD = {
    status: 'in_progress',
    labels: ['dispatch-failed'],
    metadata: { failure_reason: 'boom', claude_session_id: 'sess-1', git_worktree_path: '/w/bw-f', git_branch: 'bead/bw-f', dispatch_session: 'd-1' },
  };
  const reasonOf = (r: unknown) => (r as { reason: string }).reason;

  test('Set aside, later: defers the bead (status deferred), drops its dispatch label, reads back; the branch and worktree are kept (bw-rdcs.9)', async () => {
    const { backend, actions, asked, refreshes } = make(bead('bw-f', HELD));
    assert.deepStrictEqual(await actions.setAside('bw-f'), { setAside: true, kind: 'later' });
    assert.deepStrictEqual(asked, ['bw-f']);
    assert.deepStrictEqual(backend.writes.slice(0, 4), ['defer', 'remove dispatch-failed', 'unset failure_reason', 'unset claude_session_id']);
    assert.strictEqual(backend.issue.status, 'deferred');
    assert.deepStrictEqual(backend.issue.labels, []);
    assert.strictEqual(backend.issue.metadata?.git_worktree_path, '/w/bw-f');
    assert.strictEqual(backend.issue.metadata?.dispatch_session, 'd-1', 'resume needs the session id');
    assert.match(backend.issue.notes ?? '', /branch bead\/bw-f and worktree \/w\/bw-f are kept/);
    assert.ok(refreshes() >= 1);
  });

  test('AC2 (bw-eptd.2): Set aside closes the bead\'s session (kept alive after its handoff), after its own writes; a cancelled one does not', async () => {
    const closed: Array<[string, string | undefined]> = [];
    const later = make(bead('bw-f', HELD), { closeSession: async (id) => void closed.push([id, later.backend.issue.status]) });
    await later.actions.setAside('bw-f');
    assert.deepStrictEqual(closed, [['bw-f', 'deferred']]);
    const cancelled = make(bead('bw-f', HELD), { closeSession: async (id) => void closed.push([id, 'cancelled']) });
    cancelled.ui.choice = undefined;
    await cancelled.actions.setAside('bw-f');
    assert.deepStrictEqual(closed, [['bw-f', 'deferred']]);
    const failing = make(bead('bw-f', HELD), { closeSession: async () => Promise.reject(new Error('no terminal')) });
    assert.deepStrictEqual(await failing.actions.setAside('bw-f'), { setAside: true, kind: 'later' }, 'a session that cannot be closed never fails Set aside');
  });

  test('Set aside, later with a date: the date goes to bd defer and into the note', async () => {
    const { backend, ui, actions } = make(bead('bw-f', HELD));
    ui.choice = { kind: 'later', until: '2026-11-01' };
    await actions.setAside('bw-f');
    assert.strictEqual(backend.writes[0], 'defer 2026-11-01');
    assert.match(backend.issue.notes ?? '', /2026-11-01/);
  });

  test("Set aside, never wanted: closes the bead as won't do with the human's reason, drops the label, keeps the unmerged branch and says so", async () => {
    const { backend, ui, actions } = make(bead('bw-f', HELD));
    ui.choice = { kind: 'never', reason: 'superseded by bw-x' };
    assert.deepStrictEqual(await actions.setAside('bw-f'), { setAside: true, kind: 'never' });
    assert.strictEqual(backend.writes[0], "close Won't do: superseded by bw-x");
    assert.strictEqual(backend.issue.status, 'closed');
    assert.deepStrictEqual(backend.issue.labels, []);
    assert.match(backend.issue.notes ?? '', /branch bead\/bw-f and worktree \/w\/bw-f are kept, unmerged/);
  });

  test('never wanted without a reason is refused before any write; a cancelled choice writes nothing', async () => {
    const a = make(bead('bw-f', HELD));
    a.ui.choice = { kind: 'never', reason: '   ' };
    const r = await a.actions.setAside('bw-f');
    assert.deepStrictEqual([r.setAside, reasonOf(r)], [false, 'reason-required']);
    assert.deepStrictEqual(a.backend.writes, []);
    const b = make(bead('bw-f', HELD));
    b.ui.choice = undefined;
    const c = await b.actions.setAside('bw-f');
    assert.deepStrictEqual([c.setAside, reasonOf(c)], [false, 'cancelled']);
    assert.deepStrictEqual(b.backend.writes, []);
  });

  test('nothing can drop back into the queue: set aside never reopens the bead', async () => {
    for (const choice of [{ kind: 'later' }, { kind: 'never', reason: 'no' }] as SetAsideChoice[]) {
      const { backend, ui, actions } = make(bead('bw-f', HELD));
      ui.choice = choice;
      await actions.setAside('bw-f');
      assert.notStrictEqual(backend.issue.status, 'open');
      assert.ok(!backend.writes.includes('status open'));
    }
  });

  test('Set aside refuses a bead with no dispatch label, one the system still has, and one with a live session; no prompt, no write', async () => {
    const cases: [Issue, string][] = [
      [bead('bw-o', { status: 'in_progress' }), 'not-held'],
      [bead('bw-q', { status: 'in_progress', labels: ['dispatch-merging'] }), 'system-owned'],
      [bead('bw-q', { status: 'in_progress', labels: ['dispatch-retrying'] }), 'system-owned'],
      [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }), 'session-live'],
    ];
    for (const [issue, reason] of cases) {
      const { backend, actions, asked } = make(issue);
      const r = await actions.setAside(issue.id);
      assert.deepStrictEqual([r.setAside, reasonOf(r)], [false, reason], issue.id);
      assert.deepStrictEqual([backend.writes, asked], [[], []], issue.id);
    }
  });

  test('bw-cymg: a running bead whose session stopped is set aside, and relaunched as stopped', async () => {
    const running = bead('bw-halt', { status: 'in_progress', labels: ['dispatch-running'] });
    const { actions, launcher, model: m } = make(running);
    m.items.push({ ...m.items[0], id: 'bw-halt', state: 'in-session', sessionStopped: true });
    await actions.relaunch('bw-halt');
    assert.deepStrictEqual(launcher.calls, ['relaunch bw-halt stopped']);
    assert.strictEqual((await actions.setAside('bw-halt')).setAside, true);
  });

  test('a set-aside write that does not show up on read-back is an error, not success', async () => {
    for (const ignore of ['label', 'status'] as const) {
      const { backend, actions } = make(bead('bw-f', HELD));
      backend.ignore = ignore;
      await assert.rejects(actions.setAside('bw-f'), /read back/);
    }
  });

  const READY = { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: { git_branch: 'bead/bw-m' } };

  test('Merge queues a Ready-to-merge bead: dispatch-merging is added before dispatch-needs-merge is removed (bw-rdcs.10)', async () => {
    const { backend, actions, refreshes } = make(bead('bw-m', READY));
    assert.deepStrictEqual(await actions.merge('bw-m'), { queued: true });
    assert.deepStrictEqual(backend.writes, ['add dispatch-merging', 'remove dispatch-needs-merge']);
    assert.ok(refreshes() >= 1);
  });

  test('Merge with the CI gate refusing (red or running CI) queues nothing and writes nothing; green queues (bw-skty)', async () => {
    const refused = make(bead('bw-m', READY), { mergeCiGate: async () => ({ offered: false, message: 'GitHub CI is still running on the bead branch' }) });
    const r = await refused.actions.merge('bw-m');
    assert.deepStrictEqual(r, { queued: false, reason: 'ci-not-green', message: 'bw-m was not queued: GitHub CI is still running on the bead branch' });
    assert.deepStrictEqual(refused.backend.writes, []);
    const green = make(bead('bw-m', READY), { mergeCiGate: async () => ({ offered: true }) });
    assert.deepStrictEqual(await green.actions.merge('bw-m'), { queued: true });
    assert.deepStrictEqual(green.backend.writes, ['add dispatch-merging', 'remove dispatch-needs-merge']);
  });

  test('Merge on a bead with [review] criteria records review_approval {criteria, by, at} before dispatch-merging and reads it back (bw-puwb.1)', async () => {
    const { backend, actions } = make(bead('bw-m', { ...READY, acceptanceCriteria: '1. it works\n2. [review] looks right\n3. [review] reads well' }));
    assert.deepStrictEqual(await actions.merge('bw-m', { approved: [2, 3] }), { queued: true });
    assert.deepStrictEqual(backend.writes, ['meta review_approval', 'add dispatch-merging', 'remove dispatch-needs-merge']);
    const rec = JSON.parse(String(backend.issue.metadata?.review_approval));
    assert.deepStrictEqual(rec.criteria, [2, 3]);
    assert.ok(typeof rec.by === 'string' && rec.by !== '');
    assert.ok(!Number.isNaN(Date.parse(rec.at)));
  });

  test('Merge on a bead without [review] criteria writes no review_approval (bw-puwb.1)', async () => {
    const { backend, actions } = make(bead('bw-m', { ...READY, acceptanceCriteria: '1. it works' }));
    await actions.merge('bw-m');
    assert.ok(!backend.writes.includes('meta review_approval'));
    assert.strictEqual(backend.issue.metadata?.review_approval, undefined);
  });

  test('a review_approval write that does not show on read-back stops Merge before dispatch-merging (bw-puwb.1)', async () => {
    const { backend, actions } = make(bead('bw-m', { ...READY, acceptanceCriteria: '1. [review] x' }));
    backend.setMetadata = async () => void backend.writes.push('meta review_approval');
    await assert.rejects(actions.merge('bw-m', { approved: [1] }), /review_approval/);
    assert.ok(!backend.writes.includes('add dispatch-merging'));
  });

  test('Merge with a rating and note writes dx_rating and dx_note, read back (bw-gmcr)', async () => {
    const { backend, actions } = make(bead('bw-m', READY));
    assert.deepStrictEqual(await actions.merge('bw-m', { rating: 4, note: 'went smoothly' }), { queued: true });
    assert.deepStrictEqual(backend.writes, ['meta dx_rating', 'meta dx_note', 'add dispatch-merging', 'remove dispatch-needs-merge']);
    assert.strictEqual(backend.issue.metadata?.dx_rating, '4');
    assert.strictEqual(backend.issue.metadata?.dx_note, 'went smoothly');
  });

  test('Merge without a rating writes neither dx_rating nor dx_note, and merges exactly as before (bw-gmcr)', async () => {
    const { backend, actions } = make(bead('bw-m', READY));
    assert.deepStrictEqual(await actions.merge('bw-m'), { queued: true });
    assert.deepStrictEqual(backend.writes, ['add dispatch-merging', 'remove dispatch-needs-merge']);
    assert.strictEqual(backend.issue.metadata?.dx_rating, undefined);
    assert.strictEqual(backend.issue.metadata?.dx_note, undefined);
  });

  test('Merge refuses a bead that is not Ready to merge (re-read at the click), an already queued one included; no write', async () => {
    for (const labels of [['dispatch-failed'], ['dispatch-merging'], ['dispatch-human'], []]) {
      const { backend, actions } = make(bead('bw-m', { ...READY, labels }));
      const r = await actions.merge('bw-m');
      assert.deepStrictEqual([r.queued, reasonOf(r)], [false, 'not-ready'], labels.join());
      assert.deepStrictEqual(backend.writes, []);
    }
  });

  test('bw-hyuf AC3: Merge queues a failed bead whose recorded verify passed (label dispatch-needs-merge), dispatch-waiting replaced by dispatch-merging', async () => {
    const passed = JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [{ name: 'handoff', ok: true, detail: 'outcome done' }] });
    const { backend, actions } = make(bead('bw-m', { ...READY, labels: ['dispatch-waiting'], metadata: { ...READY.metadata, waiting_reason: 'checks-failed', failure_reason: 'fetch failed', verify: passed } }));
    assert.deepStrictEqual(await actions.merge('bw-m'), { queued: true });
    assert.deepStrictEqual(backend.writes, ['add dispatch-merging', 'remove dispatch-waiting']);
  });

  test('bw-hyuf AC3: Merge still refuses a failed bead whose verify failed or is missing; no write', async () => {
    const failed = JSON.stringify({ passed: false, label: 'dispatch-waiting', checks: [{ name: 'rerun', ok: false, detail: 'x' }] });
    for (const verify of [failed, undefined, 'not json']) {
      const { backend, actions } = make(bead('bw-m', { ...READY, labels: ['dispatch-waiting'], metadata: { ...READY.metadata, waiting_reason: 'checks-failed', ...(verify === undefined ? {} : { verify }) } }));
      const r = await actions.merge('bw-m');
      assert.deepStrictEqual([r.queued, reasonOf(r)], [false, 'not-ready'], String(verify));
      assert.deepStrictEqual(backend.writes, []);
    }
  });

  /** Waiting on you, checks-failed, with a verify record naming its failed checks (bw-eptd.4 AC4). */
  const CHECKS_FAILED = {
    status: 'in_progress',
    labels: ['dispatch-waiting'],
    metadata: {
      git_branch: 'bead/bw-m',
      waiting_reason: 'checks-failed',
      verify: JSON.stringify({
        passed: false,
        label: 'dispatch-waiting',
        waitingReason: 'checks-failed',
        checks: [
          { name: 'handoff', ok: true, detail: 'outcome done' },
          { name: 'acceptance', ok: true, detail: '1 criterion' },
          { name: 'rerun', ok: false, detail: '`npm test` exit 1' },
          { name: 'test-integrity', ok: false, detail: 'a test was deleted' },
        ],
      }),
    },
  };

  test('Merge with override on a checks-failed bead lists the failed checks it can override (bw-eptd.4 AC4)', async () => {
    const { actions } = make(bead('bw-m', CHECKS_FAILED));
    assert.deepStrictEqual(await actions.overridableChecks('bw-m'), ['rerun', 'test-integrity']);
    const ready = make(bead('bw-m', READY));
    assert.deepStrictEqual(await ready.actions.overridableChecks('bw-m'), []);
  });

  test('Merge with override refuses with no checks named or an empty reason, writing nothing (bw-eptd.4 AC4)', async () => {
    for (const [opts, reason] of [
      [{ checks: [], reason: 'flaky' }, 'checks-required'],
      [{ checks: ['rerun'], reason: '   ' }, 'reason-required'],
      [{ checks: ['rerun'], reason: '' }, 'reason-required'],
      [{ checks: ['handoff'], reason: 'flaky' }, 'not-failed-check'],
      [{ checks: ['rerun', 'acceptance'], reason: 'flaky' }, 'not-failed-check'],
    ] as const) {
      const { backend, actions } = make(bead('bw-m', CHECKS_FAILED));
      const r = await actions.mergeOverride('bw-m', { checks: [...opts.checks], reason: opts.reason });
      assert.deepStrictEqual([r.queued, reasonOf(r)], [false, reason], JSON.stringify(opts));
      assert.deepStrictEqual(backend.writes, []);
    }
  });

  test('Merge with override refuses a bead that is not waiting on failed checks, writing nothing (bw-eptd.4 AC4)', async () => {
    for (const over of [READY, { ...CHECKS_FAILED, metadata: { ...CHECKS_FAILED.metadata, waiting_reason: 'conflict' } }, { ...CHECKS_FAILED, metadata: { ...CHECKS_FAILED.metadata, waiting_reason: 'question' } }]) {
      const { backend, actions } = make(bead('bw-m', over));
      const r = await actions.mergeOverride('bw-m', { checks: ['rerun'], reason: 'flaky' });
      assert.deepStrictEqual([r.queued, reasonOf(r)], [false, 'not-checks-failed']);
      assert.deepStrictEqual(backend.writes, []);
    }
  });

  test('Merge with override records verify_override {checks, reason, by, at} and an event, then relabels to dispatch-merging, read back (bw-eptd.4 AC4)', async () => {
    const recorded: Array<[string, unknown]> = [];
    const { backend, actions } = make(bead('bw-m', CHECKS_FAILED), { reviewer: () => 'george', events: { record: async (id, e) => void recorded.push([id, e]) } });
    const r = await actions.mergeOverride('bw-m', { checks: ['rerun', 'test-integrity'], reason: '  the suite is red on main too  ' });
    assert.deepStrictEqual(r, { queued: true });
    assert.deepStrictEqual(backend.writes, ['meta verify_override', 'add dispatch-merging', 'remove dispatch-waiting']);
    const rec = JSON.parse(String(backend.issue.metadata?.verify_override));
    assert.deepStrictEqual([rec.checks, rec.reason, rec.by], [['rerun', 'test-integrity'], 'the suite is red on main too', 'george']);
    assert.ok(!Number.isNaN(Date.parse(rec.at)));
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-merging']);
    assert.deepStrictEqual(recorded, [['bw-m', { kind: 'verb', name: 'merge-override', prompted: false }]]);
  });

  test('a verify_override that does not show on read-back stops Merge before dispatch-merging (bw-eptd.4 AC4)', async () => {
    const { backend, actions } = make(bead('bw-m', CHECKS_FAILED));
    backend.setMetadata = async () => void backend.writes.push('meta verify_override');
    await assert.rejects(actions.mergeOverride('bw-m', { checks: ['rerun'], reason: 'flaky' }), /verify_override/);
    assert.ok(!backend.writes.includes('add dispatch-merging'));
  });

  test('a Merge whose label write does not show on read-back is an error, not success', async () => {
    const { backend, actions } = make(bead('bw-m', READY));
    backend.ignore = 'label';
    await assert.rejects(actions.merge('bw-m'), /read back/);
  });

  test('a Merge whose dx_rating write is accepted but not stored is an error naming the bead and the field, before dispatch-merging (bw-dnqf)', async () => {
    const { backend, actions } = make(bead('bw-m', READY));
    backend.dropSet.add('dx_rating');
    await assert.rejects(actions.merge('bw-m', { rating: 4, note: 'fine' }), /bw-m's dx_rating did not read back/);
    assert.ok(!backend.writes.includes('add dispatch-merging'));
  });

  test('Reject with an empty reason is refused and writes nothing (bw-jmqz.5)', async () => {
    const { backend, launcher, actions } = make(bead('bw-m', READY));
    const r = await actions.reject('bw-m', '   ');
    assert.deepStrictEqual(r, { rejected: false, reason: 'empty-text', message: 'Reject needs a reason' });
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('Reject with a reason records review_rejection {criteria, reason, by, at} and the note, read back, then behaves as Show Session: the bead stays ready to merge and its session comes forward (bw-jmqz.5, bw-eptd.7)', async () => {
    const { launcher, backend, actions } = make(bead('bw-m', { ...READY, acceptanceCriteria: '1. it works\n2. [review] looks right' }));
    const r = await actions.reject('bw-m', '  The badge is wrong  ');
    assert.deepStrictEqual(r, { rejected: true, shown: true });
    assert.deepStrictEqual(launcher.calls, ['show bw-m']);
    const rec = JSON.parse(String(backend.issue.metadata?.review_rejection));
    assert.deepStrictEqual(rec.criteria, [2]);
    assert.strictEqual(rec.reason, 'The badge is wrong');
    assert.ok(typeof rec.by === 'string' && rec.by !== '');
    assert.ok(!Number.isNaN(Date.parse(rec.at)));
    assert.ok(/sent back/i.test(backend.issue.notes ?? '') && backend.issue.notes!.includes('The badge is wrong'));
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-needs-merge'], 'no label moves: its next handoff is verified as a fresh one');
  });

  test('Reject sends the reason to the session as its next message, framed as a send-back (bw-ybwa)', async () => {
    const { launcher, actions } = make(bead('bw-m', READY));
    await actions.reject('bw-m', '  Suggest better warning text  ');
    assert.strictEqual(launcher.prompts.length, 1);
    const [prompt] = launcher.prompts;
    assert.match(prompt, /sent it back for rework/);
    assert.match(prompt, /bd show bw-m/, 'the exact wording stays readable when the line is cut or cleaned');
    assert.ok(prompt.endsWith('Reason: Suggest better warning text'), prompt);
  });

  test('Reject is recorded even when the session cannot be brought forward, and says why', async () => {
    const { launcher, backend, actions } = make(bead('bw-m', READY));
    launcher.showResult = { shown: false, reason: 'no-session', message: 'bw-m has no session' };
    assert.deepStrictEqual(await actions.reject('bw-m', 'nope'), { rejected: true, shown: false, message: 'bw-m has no session' });
    assert.ok(typeof backend.issue.metadata?.review_rejection === 'string');
  });

  test('decision screen refusals name the state, never a dispatch-* label (bw-expb)', async () => {
    const { actions } = make(bead('bw-m', { status: 'in_progress', labels: ['dispatch-waiting'] }));
    const results = [await actions.merge('bw-m'), await actions.reject('bw-m', 'x'), await actions.acceptAndDefer('bw-m', [1], 'x')];
    for (const r of results) {
      const message = (r as { message?: string }).message ?? '';
      assert.ok(message.length > 0, 'a refusal carries a message');
      assert.ok(!/dispatch-/.test(message), message);
    }
  });

  test('Reject refuses a bead that is not ready to merge, writing nothing', async () => {
    const { backend, launcher, actions } = make(bead('bw-m', { status: 'in_progress', labels: ['dispatch-waiting'] }));
    const r = await actions.reject('bw-m', 'x');
    assert.strictEqual(r.rejected, false);
    assert.deepStrictEqual([backend.writes, launcher.calls], [[], []]);
  });

  test('a Reject whose review_rejection does not read back is an error, not a Show Session', async () => {
    const { backend, launcher, actions } = make(bead('bw-m', READY));
    backend.setMetadata = async () => void backend.writes.push('meta review_rejection');
    await assert.rejects(actions.reject('bw-m', 'x'), /review_rejection/);
    assert.deepStrictEqual(launcher.calls, []);
  });

  const REVIEW_READY = { ...READY, parent: 'bw-epic', acceptanceCriteria: '1. it works\n2. [review] looks right\n3. [review] reads well' };

  test('Accept-and-defer with an empty reason is refused and writes nothing (bw-jmqz.5)', async () => {
    const { backend, actions } = make(bead('bw-m', REVIEW_READY));
    const r = await actions.acceptAndDefer('bw-m', [2], '   ');
    assert.deepStrictEqual(r, { queued: false, reason: 'reason-required', message: 'Accept and defer needs a reason' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('Accept-and-defer with no criteria marked Not right is refused, writing nothing', async () => {
    const { backend, actions } = make(bead('bw-m', REVIEW_READY));
    const r = await actions.acceptAndDefer('bw-m', [], 'skip it');
    assert.deepStrictEqual(r, { queued: false, reason: 'no-criteria', message: 'bw-m has no criteria marked Not right to defer' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('Accept-and-defer refuses a bead that is not Ready to merge, writing nothing', async () => {
    const { backend, actions } = make(bead('bw-m', { ...REVIEW_READY, labels: ['dispatch-failed'] }));
    const r = await actions.acceptAndDefer('bw-m', [2], 'skip it');
    assert.deepStrictEqual(r, { queued: false, reason: 'not-ready', message: 'bw-m is not ready to merge, so nothing was deferred' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test(
    'Accept-and-defer creates a follow-up under the same epic, carrying the customer value and "Deferred from <id> at Merge: <reason>"; ' +
      'review_approval lists the criteria marked Looks right with the deferred map; the bead is queued (bw-jmqz.5, bw-rabb)',
    async () => {
      const { backend, actions } = make(bead('bw-m', REVIEW_READY));
      backend.seed(bead('bw-epic', { issueType: 'epic', description: 'Customer value: Faster merges.\n\nSome epic body.' }));
      const r = await actions.acceptAndDefer('bw-m', [2], 'needs a second pass', { approved: [3] });
      assert.ok(r.queued, JSON.stringify(r));
      const followUpId = (r as { followUpId: string }).followUpId;
      const follow = await backend.show(followUpId);
      assert.strictEqual(follow.parent, 'bw-epic');
      assert.ok(follow.description?.includes('Customer value: Faster merges.'));
      assert.ok(follow.description?.includes('Deferred from bw-m at Merge: needs a second pass'));
      const rec = JSON.parse(String(backend.issue.metadata?.review_approval));
      assert.deepStrictEqual(rec.criteria, [3]);
      assert.deepStrictEqual(rec.deferred, { '2': followUpId });
      assert.ok(typeof rec.by === 'string' && rec.by !== '');
      assert.deepStrictEqual(backend.writes, ['meta review_approval', 'add dispatch-merging', 'remove dispatch-needs-merge']);
      assert.deepStrictEqual(backend.issue.labels, ['dispatch-merging']);
    },
  );

  test('a Accept-and-defer whose review_approval does not read back is an error before dispatch-merging', async () => {
    const { backend, actions } = make(bead('bw-m', REVIEW_READY));
    backend.seed(bead('bw-epic', { issueType: 'epic' }));
    backend.setMetadata = async () => void backend.writes.push('meta review_approval');
    await assert.rejects(actions.acceptAndDefer('bw-m', [2], 'x', { approved: [3] }), /review_approval/);
    assert.ok(!backend.writes.includes('add dispatch-merging'));
  });

  test('an Accept-and-defer whose relabel is accepted but not stored is an error naming the bead and "not queued for merge" (bw-dnqf)', async () => {
    const { backend, actions } = make(bead('bw-m', REVIEW_READY));
    backend.seed(bead('bw-epic', { issueType: 'epic' }));
    backend.ignore = 'label';
    await assert.rejects(actions.acceptAndDefer('bw-m', [2], 'x', { approved: [3] }), /bw-m is not queued for merge when read back after Accept and defer/);
  });

  test('the defer date the prompt accepts is empty, an ISO date or +N<d|h|w>, nothing a shell could misread', () => {
    for (const ok of ['', '2026-11-01', '+7d', '+12h', '+2w']) {
      assert.ok(DEFER_UNTIL.test(ok), ok);
    }
    for (const bad of ['tomorrow', 'next monday', '2026-11-01; calc', '-1d', '+d', '11/01/2026']) {
      assert.ok(!DEFER_UNTIL.test(bad), bad);
    }
  });

  test('the old Hand Back verb is gone', () => {
    const { actions } = make();
    assert.strictEqual((actions as unknown as { handBack?: unknown }).handBack, undefined);
  });

  test('setEpicPriority writes the priority of the epic, refreshes, and reads it back', async () => {
    const { backend, actions, refreshes } = make(bead('bw-e', { issueType: 'epic', priority: 2 }));
    assert.deepStrictEqual(await actions.setEpicPriority('bw-e', 0), { ok: true });
    assert.deepStrictEqual(backend.writes, ['priority 0']);
    assert.strictEqual(backend.issue.priority, 0);
    assert.strictEqual(refreshes(), 1);
  });

  test('setEpicPriority refuses a bead that is not an epic, writing nothing', async () => {
    const { backend, actions } = make(bead('bw-t', { issueType: 'task', priority: 2 }));
    const r = await actions.setEpicPriority('bw-t', 0);
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('setEpicPriority throws when the read-back still shows the old priority (a silent no-op)', async () => {
    const { backend, actions } = make(bead('bw-e', { issueType: 'epic', priority: 2 }));
    backend.ignore = 'priority';
    await assert.rejects(actions.setEpicPriority('bw-e', 0), (e: BackendError) => e.kind === 'bad-output');
  });

  test('reorder rejects an id that is not an epic or a bead of an epic, writing nothing', async () => {
    const { backend, actions } = makeMulti();
    const r = await actions.reorder('bw-ghost', 'bw-e1');
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('reorder of an epic among ranked epics writes only that epic\'s stack rank, never priority, and refreshes', async () => {
    const { backend, actions, refreshes } = makeMulti(rankedEpics());
    const r = await actions.reorder('bw-e2', 'bw-e0a', 'bw-e0b'); // e2 (rank t) now sits between e0a (d) and e0b (n)
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.writes, ['meta bw-e2']);
    const rank = (id: string) => backend.issues.find((i) => i.id === id)?.metadata?.stack_rank;
    assert.ok(typeof rank('bw-e2') === 'string' && rank('bw-e2')! > 'd' && rank('bw-e2')! < 'n', String(rank('bw-e2')));
    assert.strictEqual(rank('bw-e0a'), 'd');
    assert.strictEqual(rank('bw-e0b'), 'n');
    assert.deepStrictEqual(backend.issues.map((i) => i.priority), [0, 0, 1, 2]);
    assert.strictEqual(refreshes(), 1);
  });

  test('reorder of a bead within its epic writes only that bead\'s stack rank; a sibling of another epic is refused', async () => {
    const { backend, actions } = makeMulti([
      bead('bw-ea', { issueType: 'epic', priority: 1 }),
      bead('bw-eb', { issueType: 'epic', priority: 1 }),
      bead('bw-a1', { parent: 'bw-ea', priority: 2, metadata: { stack_rank: 'd' } }),
      bead('bw-a2', { parent: 'bw-ea', priority: 2, metadata: { stack_rank: 'n' } }),
      bead('bw-a3', { parent: 'bw-ea', priority: 2, metadata: { stack_rank: 't' } }),
      bead('bw-b1', { parent: 'bw-eb', priority: 2, metadata: { stack_rank: 'h' } }),
    ]);
    assert.strictEqual((await actions.reorder('bw-a3', undefined, 'bw-a1')).ok, true);
    assert.deepStrictEqual(backend.writes, ['meta bw-a3']);
    const ranks = Object.fromEntries(backend.issues.map((i) => [i.id, i.metadata?.stack_rank]));
    assert.ok(ranks['bw-a3']! < 'd');
    assert.deepStrictEqual([ranks['bw-a1'], ranks['bw-a2'], ranks['bw-b1']], ['d', 'n', 'h']);
    backend.writes = [];
    assert.strictEqual((await actions.reorder('bw-a2', 'bw-b1')).ok, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('reorder leaving the order as it is writes nothing and does not refresh', async () => {
    const { backend, actions, refreshes } = makeMulti(rankedEpics());
    assert.deepStrictEqual(await actions.reorder('bw-e0b', 'bw-e0a', 'bw-e2'), { ok: true });
    assert.deepStrictEqual(backend.writes, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('seed: moving a bead stores the places its unranked siblings were shown at, then the moved bead\'s own rank (bw-kkqa.2)', async () => {
    const { backend, actions } = makeMulti([
      bead('bw-ea', { issueType: 'epic', priority: 1 }),
      bead('bw-a1', { parent: 'bw-ea', priority: 1, metadata: { stack_rank: 'n' } }),
      bead('bw-a2', { parent: 'bw-ea', priority: 0 }), // unranked, P0: shown above the ranked a1
      bead('bw-a3', { parent: 'bw-ea', priority: 3 }), // unranked, P3: shown below it
    ]);
    // Shown order a2, a1, a3. Move a3 to the top: above a2.
    assert.deepStrictEqual(await actions.reorder('bw-a3', undefined, 'bw-a2'), { ok: true });
    const rank = (id: string) => backend.issues.find((i) => i.id === id)?.metadata?.stack_rank as string;
    assert.strictEqual(rank('bw-a1'), 'n', 'a ranked sibling is never rewritten');
    assert.ok(rank('bw-a3') < rank('bw-a2') && rank('bw-a2') < rank('bw-a1'), `${rank('bw-a3')} < ${rank('bw-a2')} < ${rank('bw-a1')}`);
  });

  test('seed: Sort by score on the epics rewrites exactly the epics, in priority-then-score order, and reads them back (bw-kkqa.2)', async () => {
    const { backend, actions, refreshes } = makeMulti([
      bead('bw-ea', { issueType: 'epic', priority: 1, metadata: { stack_rank: 'b', rank_value: 1 } }),
      bead('bw-eb', { issueType: 'epic', priority: 1, metadata: { stack_rank: 'c', rank_value: 5 } }),
      bead('bw-ec', { issueType: 'epic', priority: 0, metadata: { stack_rank: 'd' } }),
      bead('bw-a1', { parent: 'bw-ea', priority: 2, metadata: { stack_rank: 'x' } }),
    ]);
    assert.deepStrictEqual(await actions.sortByScore(), { ok: true, sorted: ['bw-ec', 'bw-eb', 'bw-ea'] });
    assert.deepStrictEqual([...backend.writes].sort(), ['meta bw-ea', 'meta bw-eb', 'meta bw-ec']);
    const rank = (id: string) => backend.issues.find((i) => i.id === id)?.metadata?.stack_rank as string;
    assert.ok(rank('bw-ec') < rank('bw-eb') && rank('bw-eb') < rank('bw-ea'));
    assert.strictEqual(rank('bw-a1'), 'x', 'a bead of an epic is outside the epics scope');
    assert.strictEqual(refreshes(), 1);
  });

  test('seed: Sort by score on one epic rewrites only that epic\'s beads, never another epic\'s or the epics\' (bw-kkqa.2)', async () => {
    const { backend, actions } = makeMulti([
      bead('bw-ea', { issueType: 'epic', priority: 1, metadata: { stack_rank: 'b' } }),
      bead('bw-eb', { issueType: 'epic', priority: 1, metadata: { stack_rank: 'c' } }),
      bead('bw-a1', { parent: 'bw-ea', priority: 3, metadata: { stack_rank: 'b' } }),
      bead('bw-a2', { parent: 'bw-ea', priority: 1 }),
      bead('bw-b1', { parent: 'bw-eb', priority: 1, metadata: { stack_rank: 'q' } }),
    ]);
    assert.deepStrictEqual(await actions.sortByScore('bw-ea'), { ok: true, sorted: ['bw-a2', 'bw-a1'] });
    assert.deepStrictEqual([...backend.writes].sort(), ['meta bw-a1', 'meta bw-a2']);
    const rank = (id: string) => backend.issues.find((i) => i.id === id)?.metadata?.stack_rank as string;
    assert.ok(rank('bw-a2') < rank('bw-a1'));
    assert.strictEqual(rank('bw-b1'), 'q');
    assert.strictEqual(rank('bw-ea'), 'b');
    assert.strictEqual((await actions.sortByScore('bw-a1')).ok, false, 'a bead is not a scope');
  });

  test('resetEpicOrder writes back only the epics whose priority differs from this session\'s baseline', async () => {
    const { backend, actions } = makeMulti();
    await actions.setEpicPriority('bw-e1', 0); // bw-e1 -> P0
    backend.writes = [];
    const r = await actions.resetEpicOrder();
    assert.deepStrictEqual(r, { ok: true, changed: ['bw-e1'] });
    assert.deepStrictEqual(backend.writes, ['priority bw-e1 1']);
  });

  test('resetEpicOrder is a no-op once nothing differs from the baseline', async () => {
    const { backend, actions } = makeMulti();
    const r = await actions.resetEpicOrder();
    assert.deepStrictEqual(r, { ok: true, changed: [] });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-eptd.7 showSession: brings the session forward through the launcher, writes nothing, and stamps a show-session verb', async () => {
    const recorded: BeadEvent[] = [];
    const { launcher, backend, actions } = make(bead('bw-q', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } }), {
      events: { record: async (_id, e) => void recorded.push(e) },
    });
    assert.deepStrictEqual(await actions.showSession('bw-q'), { shown: true, resumed: false });
    assert.deepStrictEqual(launcher.calls, ['show bw-q']);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(recorded.map((e) => (e.kind === 'verb' ? e.name : e.kind)), ['show-session']);
  });

  test('bw-eptd.7 showSession refused by the launcher returns the refusal and stamps nothing', async () => {
    const recorded: BeadEvent[] = [];
    const { launcher, actions } = make(bead('bw-q', { status: 'in_progress', labels: ['dispatch-waiting'] }), { events: { record: async (_id, e) => void recorded.push(e) } });
    launcher.showResult = { shown: false, reason: 'no-session', message: 'bw-q has no session' };
    assert.deepStrictEqual(await actions.showSession('bw-q'), launcher.showResult);
    assert.deepStrictEqual(recorded, []);
  });

  test('explain cost (bw-uzkw.4 AC2): goes through the launcher once and writes nothing; a session already shown elsewhere is refused', async () => {
    const { launcher, backend, actions, model: m } = make();
    assert.deepStrictEqual(await actions.explainCost('bw-fail'), { launched: true });
    assert.deepStrictEqual(launcher.calls, ['explainCost bw-fail']);
    m.items.find((i) => i.id === 'bw-fail')!.sessionShown = true;
    const refused = await actions.explainCost('bw-fail');
    assert.ok(!refused.launched && refused.reason === 'session-shown', JSON.stringify(refused));
    assert.match(refused.message, /already open/);
    assert.deepStrictEqual(launcher.calls, ['explainCost bw-fail']);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-eptd.7: Input needed…, Send back… and Connect… are gone from the actions', () => {
    const { actions } = make();
    for (const name of ['answer', 'sendBack', 'connect', 'question']) {
      assert.strictEqual((actions as unknown as Record<string, unknown>)[name], undefined, name);
    }
  });

  test('bw-bmtp.2 decision: delegates to decisionOf on a fresh read, changing nothing', async () => {
    const { backend, actions } = make(bead('bw-q', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } }));
    const d = await actions.decision('bw-q');
    assert.strictEqual(d?.ask, 'Which port?');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-bmtp.2 decision: undefined for a bead that is not a your-move bead', async () => {
    const { actions } = make(bead('bw-x', { labels: ['dispatch-running'] }));
    assert.strictEqual(await actions.decision('bw-x'), undefined);
  });

  const DECISION = JSON.stringify({
    ask: 'Folding gets the widest row to about 2,400px, short of the 2,000px target.',
    options: [
      { label: 'Lower AC2 to 2,500px', consequence: 'Ships today.' },
      { label: 'Tighten ELK spacing', consequence: 'Every graph gets denser.' },
    ],
    recommendation: { option: 'Lower AC2 to 2,500px', why: 'It reads clearly.' },
  });
  const blockedOn = () => bead('bw-b', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { waiting_reason: 'blocked', decision: DECISION } });

  /** A `make` on a bead blocked on DECISION, whose events are kept. What reaches the session is `launcher.prompts`. */
  function makeDecision() {
    const recorded: BeadEvent[] = [];
    const made = make(blockedOn(), { events: { record: async (_id, e) => void recorded.push(e) } });
    return { ...made, recorded };
  }

  test('bw-beyk AC2: an option click brings the session forward with the label plus "wait for my reply before acting" as its next message', async () => {
    const { launcher, backend, actions } = makeDecision();
    assert.deepStrictEqual(await actions.pickDecision('bw-b', 'Tighten ELK spacing'), { sent: true });
    assert.deepStrictEqual(launcher.calls, ['show bw-b']);
    assert.strictEqual(launcher.prompts.length, 1);
    const text = launcher.prompts[0];
    assert.ok(text.includes('Tighten ELK spacing'), text);
    assert.ok(text.includes("waits for the user's reply before acting"), text);
    assert.ok(!/\b(my|me|you|your)\b/i.test(text), `names the parties, never I/you (bw-eaey): ${text}`);
    assert.ok(!text.includes('Continue in this worktree'), text);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-beyk AC2: Discuss sends a restate-in-at-most-5-lines-and-wait prompt, without "Continue in this worktree"', async () => {
    const { launcher, actions } = makeDecision();
    assert.deepStrictEqual(await actions.discussDecision('bw-b'), { sent: true });
    const text = launcher.prompts[0] ?? '';
    assert.ok(/at most 5 lines/.test(text), text);
    assert.ok(/waits for the user's reply/.test(text), text);
    assert.ok(!/\b(my|me|you|your)\b/i.test(text), `names the parties, never I/you (bw-eaey): ${text}`);
    assert.ok(!text.includes('Continue in this worktree'), text);
  });

  test('bw-beyk AC2: an option the decision does not offer, or no decision at all, is refused and sends nothing', async () => {
    const { launcher, actions, recorded } = makeDecision();
    const r = await actions.pickDecision('bw-b', 'Delete everything');
    assert.ok(!r.sent && /not one of/.test(r.message), JSON.stringify(r));
    const none = make(bead('bw-x', { labels: ['dispatch-running'] }));
    const r2 = await none.actions.pickDecision('bw-x', 'Anything');
    assert.ok(!r2.sent, JSON.stringify(r2));
    assert.deepStrictEqual(launcher.calls, []);
    assert.deepStrictEqual(launcher.prompts, []);
    assert.deepStrictEqual(recorded, []);
  });

  test('bw-beyk AC2: a session that cannot be shown is reported, and no decision event is recorded', async () => {
    const { launcher, actions, recorded } = makeDecision();
    launcher.showResult = { shown: false, reason: 'no-session', message: 'bw-b has no session' };
    assert.deepStrictEqual(await actions.pickDecision('bw-b', 'Tighten ELK spacing'), { sent: false, message: 'bw-b has no session' });
    assert.deepStrictEqual(await actions.discussDecision('bw-b'), { sent: false, message: 'bw-b has no session' });
    assert.deepStrictEqual(recorded, []);
  });

  test('bw-beyk AC3: decision-pick {option, recommended}, decision-discuss and decision-detail are written to the event log', async () => {
    const { actions, recorded } = makeDecision();
    await actions.pickDecision('bw-b', 'Lower AC2 to 2,500px');
    await actions.pickDecision('bw-b', 'Tighten ELK spacing');
    await actions.discussDecision('bw-b');
    await actions.decisionDetail('bw-b');
    assert.deepStrictEqual(
      recorded.filter((e) => e.kind.startsWith('decision-')),
      [
        { kind: 'decision-pick', option: 'Lower AC2 to 2,500px', recommended: true },
        { kind: 'decision-pick', option: 'Tighten ELK spacing', recommended: false },
        { kind: 'decision-discuss' },
        { kind: 'decision-detail' },
      ],
    );
  });

  test('bw-beyk AC3: the decision events survive the event log round trip', () => {
    for (const e of [{ kind: 'decision-pick', option: 'A', recommended: true }, { kind: 'decision-discuss' }, { kind: 'decision-detail' }] as BeadEvent[]) {
      assert.deepStrictEqual(parseEvent(formatEvent(e, '2026-10-27T00:00:00.000Z')), { v: 1, at: '2026-10-27T00:00:00.000Z', ...e });
    }
  });
});

suite('DispatchActions: resolve label conflict (bw-yzwf.5)', () => {
  test('keeping dispatch-failed over dispatch-submitted removes only dispatch-submitted, and the read-back has exactly one dispatch-* label', async () => {
    const { backend, ui, actions } = make(bead('bw-both', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-submitted'] }));
    ui.keep = 'dispatch-failed';
    assert.deepStrictEqual(await actions.resolveLabelConflict('bw-both'), { resolved: true });
    assert.deepStrictEqual(backend.writes, ['remove dispatch-submitted']);
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-failed']);
  });

  test('a re-read showing at most one dispatch-* label writes nothing and says the conflict is already resolved', async () => {
    const { backend, actions } = make(bead('bw-one', { status: 'in_progress', labels: ['dispatch-failed'] }));
    const r = await actions.resolveLabelConflict('bw-one');
    assert.deepStrictEqual(r, {
      resolved: false,
      reason: 'already-resolved',
      message: 'bw-one carries 1 dispatch-* label; the conflict is already resolved',
    });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('cancelling the pick writes nothing', async () => {
    const { backend, ui, actions } = make(bead('bw-both', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-submitted'] }));
    ui.keep = undefined;
    const r = await actions.resolveLabelConflict('bw-both');
    assert.deepStrictEqual(r, { resolved: false, reason: 'cancelled', message: 'Resolve label conflict cancelled' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('a resolve whose removals do not leave exactly the kept label on read-back is an error, not success', async () => {
    const { backend, ui, actions } = make(bead('bw-both', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-submitted'] }));
    ui.keep = 'dispatch-failed';
    backend.ignore = 'label';
    await assert.rejects(actions.resolveLabelConflict('bw-both'), /read back/);
  });
});

suite('DispatchActions.confirmAlreadyMerged (bw-buqh)', () => {
  test('not waiting on a failure: refused as not-eligible, nothing searched or written', async () => {
    const { backend, actions } = make(bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async () => ['sha1'] },
    });
    const r = await actions.confirmAlreadyMerged('bw-r');
    assert.deepStrictEqual(r, { confirmed: false, reason: 'not-eligible', message: 'bw-r is not waiting on a failure' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('no commit on main matches the squash message: not-found, the human is never asked', async () => {
    let asked = false;
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', title: 'Title of bw-f', labels: ['dispatch-failed'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async () => [] },
      confirmAlreadyMerged: async () => {
        asked = true;
        return 'sha1';
      },
    });
    const r = await actions.confirmAlreadyMerged('bw-f');
    assert.deepStrictEqual(r, { confirmed: false, reason: 'not-found', message: 'No commit on main matches "Title of bw-f (bw-f)"; bw-f may not actually be merged' });
    assert.strictEqual(asked, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('one matching commit, confirmed: merged_commit is stamped, the bead closed and its dispatch-failed label removed', async () => {
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', title: 'Title of bw-f', labels: ['dispatch-failed'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async (subject) => (subject === 'Title of bw-f (bw-f)' ? ['sha1'] : []) },
      confirmAlreadyMerged: async (_id, commits) => {
        assert.deepStrictEqual(commits, ['sha1']);
        return 'sha1';
      },
    });
    const r = await actions.confirmAlreadyMerged('bw-f');
    assert.deepStrictEqual(r, { confirmed: true, commit: 'sha1' });
    assert.deepStrictEqual(backend.writes, ['meta merged_commit', 'close Merged to main in sha1; confirmed already merged by the user.', 'remove dispatch-failed', 'add dispatch-cleanup-pending']);
    assert.strictEqual(backend.issue.status, 'closed');
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-cleanup-pending']);
  });

  test('a legacy dispatch-human bead is not waiting on a failure: refused as not-eligible (bw-eptd.6)', async () => {
    const { backend, actions } = make(bead('bw-h', { status: 'in_progress', title: 'Title of bw-h', labels: ['dispatch-human'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async () => ['sha1'] },
      confirmAlreadyMerged: async () => 'sha1',
    });
    const r = await actions.confirmAlreadyMerged('bw-h');
    assert.strictEqual(!r.confirmed && r.reason, 'not-eligible');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('several commits match (ambiguous): all are offered to the human, and the one picked is stamped', async () => {
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', title: 'Title of bw-f', labels: ['dispatch-failed'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async () => ['sha2', 'sha1'] },
      confirmAlreadyMerged: async (_id, commits) => {
        assert.deepStrictEqual(commits, ['sha2', 'sha1']);
        return 'sha1';
      },
    });
    assert.deepStrictEqual(await actions.confirmAlreadyMerged('bw-f'), { confirmed: true, commit: 'sha1' });
    assert.strictEqual(backend.issue.metadata?.merged_commit, 'sha1');
  });

  test('cancelling the confirm (or pick) writes nothing', async () => {
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', title: 'Title of bw-f', labels: ['dispatch-failed'] }), {
      mergeRecoveryGit: { findCommitsByMessage: async () => ['sha1'] },
      confirmAlreadyMerged: async () => undefined,
    });
    const r = await actions.confirmAlreadyMerged('bw-f');
    assert.deepStrictEqual(r, { confirmed: false, reason: 'cancelled', message: 'Confirm already merged cancelled' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('no mergeRecoveryGit configured: not-found, same as no match', async () => {
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', title: 'Title of bw-f', labels: ['dispatch-failed'] }));
    const r = await actions.confirmAlreadyMerged('bw-f');
    assert.strictEqual(r.confirmed, false);
    assert.strictEqual((r as { reason: string }).reason, 'not-found');
    assert.deepStrictEqual(backend.writes, []);
  });
});

suite('DispatchActions.confirmMergedUnverified (bw-jvwf)', () => {
  test('no merged_unverified metadata: refused as not-eligible, the human is never asked, nothing written', async () => {
    let asked = false;
    const { backend, actions } = make(bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] }), {
      confirmMergedUnverified: async () => {
        asked = true;
        return true;
      },
    });
    const r = await actions.confirmMergedUnverified('bw-r');
    assert.deepStrictEqual(r, { confirmed: false, reason: 'not-eligible', message: 'bw-r carries no merged_unverified metadata' });
    assert.strictEqual(asked, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('cancelling (or no confirmMergedUnverified port implemented) writes nothing', async () => {
    const { backend, actions } = make(bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { failure_reason: 'boom', merged_unverified: 'sha1' } }));
    const r = await actions.confirmMergedUnverified('bw-f');
    assert.deepStrictEqual(r, { confirmed: false, reason: 'cancelled', message: 'Confirm merged cancelled' });
    assert.deepStrictEqual(backend.writes, []);

    const declined = make(bead('bw-f2', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { merged_unverified: 'sha1' } }), {
      confirmMergedUnverified: async () => false,
    });
    assert.deepStrictEqual(await declined.actions.confirmMergedUnverified('bw-f2'), { confirmed: false, reason: 'cancelled', message: 'Confirm merged cancelled' });
    assert.deepStrictEqual(declined.backend.writes, []);
  });

  test('confirmed: closes citing the known commit and who confirmed, and clears the stale failure_reason/verify metadata and every dispatch-* label', async () => {
    const { backend, actions } = make(
      bead('bw-f', {
        status: 'in_progress',
        labels: ['dispatch-failed', 'dispatch-submitted'],
        metadata: { failure_reason: 'boom', verify: JSON.stringify({ passed: false }), merged_unverified: 'sha1' },
      }),
      { confirmMergedUnverified: async (id, commit) => id === 'bw-f' && commit === 'sha1', reviewer: () => 'george' },
    );
    const r = await actions.confirmMergedUnverified('bw-f');
    assert.deepStrictEqual(r, { confirmed: true, commit: 'sha1' });
    assert.deepStrictEqual(backend.writes, [
      'close Merged to main in sha1; accepted unverified by george.',
      'remove dispatch-failed',
      'remove dispatch-submitted',
      'unset failure_reason',
      'unset verify',
      'meta merged_commit',
      'add dispatch-cleanup-pending',
    ]);
    assert.strictEqual(backend.issue.status, 'closed');
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-cleanup-pending']);
    assert.strictEqual(backend.issue.metadata?.failure_reason, undefined);
    assert.strictEqual(backend.issue.metadata?.verify, undefined);
    assert.strictEqual(backend.issue.metadata?.merged_commit, 'sha1');
    assert.strictEqual(backend.issue.notes, 'Merged to main in sha1; accepted unverified by george.');
  });

  test('confirmed with no stale metadata to clear: merged_commit is stamped (this close never had it) and dispatch-cleanup-pending marks it for the reconciler (bw-ftbk)', async () => {
    const { backend, actions } = make(bead('bw-h', { status: 'in_progress', labels: ['dispatch-human'], metadata: { merged_unverified: 'sha2' } }), {
      confirmMergedUnverified: async () => true,
      reviewer: () => 'george',
    });
    assert.deepStrictEqual(await actions.confirmMergedUnverified('bw-h'), { confirmed: true, commit: 'sha2' });
    assert.deepStrictEqual(backend.writes, ['close Merged to main in sha2; accepted unverified by george.', 'remove dispatch-human', 'meta merged_commit', 'add dispatch-cleanup-pending']);
    assert.strictEqual(backend.issue.metadata?.merged_commit, 'sha2');
    assert.deepStrictEqual(backend.issue.labels, ['dispatch-cleanup-pending']);
  });
});

suite('DispatchActions.verifyNow (bw-rzuv.3)', () => {
  const ENDED = { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/w/bw-e', dispatch_started_at: '2026-10-07T00:00:00Z' } };

  function rig(
    issue: Issue,
    offered = true,
    verify?: (id: string) => Promise<void>,
    over: { liveSessions?: ReadonlySet<string>; stalledIds?: ReadonlySet<string>; waitingSessions?: ReadonlySet<string>; recheck?: (id: string) => Promise<void> } = {},
  ) {
    const backend = new FakeBackend(issue);
    const verified: string[] = [];
    let refreshes = 0;
    const m = deriveDispatch(
      {
        issues: [issue],
        liveSessions: over.liveSessions ?? new Set(),
        stalledIds: over.stalledIds,
        waitingSessions: over.waitingSessions,
        reconcileOffers: offered ? new Set([issue.id]) : new Set(),
        now: NOW,
      },
      PREFS,
    );
    const launcher = new FakeLauncher();
    const actions = new DispatchActions({
      launcher,
      backend,
      ui: { chooseSetAside: async () => ({ kind: 'later' }) },
      model: () => m,
      refresh: () => void refreshes++,
      epicBaseline: () => new Map(),
      verify: verify ?? (async (id) => void verified.push(id)),
      ...(over.recheck ? { recheck: over.recheck } : {}),
    });
    return { actions, backend, launcher, verified, refreshes: () => refreshes };
  }

  test('runs the session-end path (deps.verify) for a bead the model offers, then refreshes; writes nothing itself', async () => {
    const { actions, backend, verified, refreshes } = rig(bead('bw-e', ENDED));
    assert.deepStrictEqual(await actions.verifyNow('bw-e'), { verified: true });
    assert.deepStrictEqual([verified, backend.writes], [['bw-e'], []]);
    assert.ok(refreshes() >= 1);
  });

  test('a dead dispatch-retrying bead is verified the same way', async () => {
    const { actions, verified } = rig(bead('bw-e', { ...ENDED, labels: ['dispatch-retrying'] }));
    assert.deepStrictEqual(await actions.verifyNow('bw-e'), { verified: true });
    assert.deepStrictEqual(verified, ['bw-e']);
  });

  test('a stalled in-session bead with no live session is verified the same way; still live, it refuses (bw-zsxw)', async () => {
    const fresh = new Date(NOW - 5_000).toISOString();
    const STALLED_IN_SESSION = { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/w/bw-e', dispatch_started_at: fresh } };
    const dead = rig(bead('bw-e', STALLED_IN_SESSION), true, undefined, { stalledIds: new Set(['bw-e']) });
    assert.deepStrictEqual(await dead.actions.verifyNow('bw-e'), { verified: true });
    assert.deepStrictEqual(dead.verified, ['bw-e']);
    const live = rig(bead('bw-e', STALLED_IN_SESSION), true, undefined, { liveSessions: new Set(['bw-e']), stalledIds: new Set(['bw-e']) });
    const r = await live.actions.verifyNow('bw-e');
    assert.deepStrictEqual([r.verified, 'reason' in r ? r.reason : ''], [false, 'session-working']);
    assert.deepStrictEqual(live.verified, []);
  });

  test('a bead the reconciler has not found ended is not verified on a guess: with no recorded session it says why (bw-eptd.11)', async () => {
    const notOffered = rig(bead('bw-e', ENDED), false);
    const r1 = await notOffered.actions.verifyNow('bw-e');
    assert.deepStrictEqual([r1.verified, 'reason' in r1 ? r1.reason : ''], [false, 'nothing-to-verify'], 'no recorded session to bring forward');
    assert.deepStrictEqual(notOffered.verified, []);
  });

  test('a bead that moved on to ready to merge is re-checked as it stands, and the result is put in words (bw-eptd.7 AC6, bw-eptd.11)', async () => {
    const moved = rig(bead('bw-e', { ...ENDED, labels: ['dispatch-needs-merge'] }));
    const r = await moved.actions.verifyNow('bw-e');
    assert.deepStrictEqual(r, { verified: true, message: 'bw-e re-checked: passed, ready to merge' });
    assert.deepStrictEqual([moved.verified, moved.launcher.calls], [['bw-e'], []], 'no re-check wired in this rig, so verify runs; no session is touched');
  });

  const SESSION = '57f04559-06eb-4a8e-b5c6-780b9b201d7d';

  test('AC3: a live working session gets a notification naming the reason, and no session write, focus or restart (bw-eptd.11)', async () => {
    const running = bead('bw-e', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/w/bw-e', dispatch_session: SESSION } });
    const { actions, launcher, backend, verified } = rig(running, false, undefined, { liveSessions: new Set(['bw-e']) });
    const r = await actions.verifyNow('bw-e');
    assert.deepStrictEqual(r, { verified: false, reason: 'session-working', message: "bw-e's session is still working; verify runs on its own when it hands off" });
    assert.deepStrictEqual([launcher.calls, launcher.prompts, backend.writes, verified], [[], [], [], []], 'nothing typed, shown, restarted, written or verified');
  });

  // bw-apqe on 2026-10-25: dispatch-waiting / checks-failed, its handoff rejected by a verify that postdates it.
  const APQE = {
    status: 'in_progress',
    labels: ['dispatch-waiting'],
    metadata: {
      git_worktree_path: '/w/bw-e',
      dispatch_session: SESSION,
      waiting_reason: 'checks-failed',
      handoff_at: '2026-10-24T22:11:25Z',
      verify: JSON.stringify({ passed: false, reason: 'handoff_at is from an earlier attempt', checks: [], at: '2026-10-25T06:36:59Z' }),
    },
  };

  test('AC4: bw-apqe is re-checked with no session, and the re-check that fails again says why: verify.reason (re-check, then explain)', async () => {
    const recheck: string[] = [];
    const { actions, launcher, backend } = rig(bead('bw-e', APQE), false, undefined, { recheck: async (id) => void recheck.push(id) });
    const r = await actions.verifyNow('bw-e');
    assert.deepStrictEqual(r, { verified: true, message: 'bw-e re-checked at 2026-10-25T06:36:59Z: still waiting on the user, rejected: handoff_at is from an earlier attempt' });
    assert.deepStrictEqual([recheck, launcher.calls, launcher.prompts, backend.writes], [['bw-e'], [], [], []], 'a re-check, no session typed into or shown, no write of its own');
  });

  test('AC4: a session with nothing to re-check (session-lost, its handoff already verified) is brought forward with a prompt naming verify.reason and both timestamps; no label written', async () => {
    const lost = bead('bw-e', { ...ENDED, metadata: { ...ENDED.metadata, dispatch_session: SESSION, handoff_at: APQE.metadata.handoff_at, verify: APQE.metadata.verify } });
    const { actions, launcher, backend, verified } = rig(lost, false);
    const r = await actions.verifyNow('bw-e');
    assert.deepStrictEqual([r.verified, 'reason' in r ? r.reason : ''], [false, 'session-resumed']);
    assert.deepStrictEqual(launcher.calls, ['show bw-e']);
    assert.deepStrictEqual(launcher.prompts, [
      "Verify now was requested, but the agent's last handoff (2026-10-24T22:11:25Z) was already verified at 2026-10-25T06:36:59Z and rejected: handoff_at is from an earlier attempt. If the work is complete and committed, the agent re-submits its handoff; otherwise it says what is missing.",
    ]);
    assert.match(r.verified ? '' : r.message, /2026-10-25T06:36:59Z and rejected: handoff_at is from an earlier attempt/);
    assert.deepStrictEqual([backend.writes, verified], [[], []]);
  });

  test('AC5: a never-dispatched or worktree-less bead gets the specific reason; nothing is launched', async () => {
    const cases: [Issue, RegExp][] = [
      [bead('bw-e', { status: 'open', labels: [], metadata: {} }), /never dispatched/],
      [bead('bw-e', { ...APQE, metadata: { ...APQE.metadata, git_worktree_path: undefined } }), /records no git_worktree_path/],
      [bead('bw-e', { ...APQE, labels: ['dispatch-waiting', 'hold'] }), /on hold/],
      [bead('bw-e', { ...APQE, labels: ['dispatch-merging'] }), /merge queue/],
    ];
    for (const [issue, want] of cases) {
      const { actions, launcher, backend, verified } = rig(issue, false);
      const r = await actions.verifyNow('bw-e');
      assert.deepStrictEqual([r.verified, 'reason' in r ? r.reason : ''], [false, 'nothing-to-verify'], String(want));
      assert.match(r.verified ? '' : r.message, want);
      assert.deepStrictEqual([launcher.calls, backend.writes, verified], [[], [], []], String(want));
    }
  });

  test('Set aside… is allowed for a dead retrying bead the reconciler offers, and still refused for a retrying one it does not', async () => {
    const dead = rig(bead('bw-e', { ...ENDED, labels: ['dispatch-retrying'] }));
    assert.deepStrictEqual(await dead.actions.setAside('bw-e'), { setAside: true, kind: 'later' });
    assert.ok(dead.backend.writes.includes('remove dispatch-retrying'), dead.backend.writes.join());
    const live = rig(bead('bw-e', { ...ENDED, labels: ['dispatch-retrying'] }), false);
    const r = await live.actions.setAside('bw-e');
    assert.deepStrictEqual([r.setAside, 'reason' in r ? r.reason : ''], [false, 'system-owned']);
    assert.deepStrictEqual(live.backend.writes, []);
  });

  // bw-bzdf: a fresh handoff after the last verify is owed a verify (`verifyOwed`) whatever the label, so Verify now
  // forces the one the reconciler would run once its grace is out.
  const OWED = {
    status: 'in_progress',
    labels: ['dispatch-waiting'],
    metadata: {
      git_worktree_path: '/w/bw-e',
      waiting_reason: 'conflict',
      handoff_at: '2026-10-24T20:27:49Z',
      verify: JSON.stringify({ ok: false, at: '2026-10-24T20:18:35Z' }),
    },
  };

  test('a dispatch-waiting bead is checked whether or not its handoff postdates its verify record (bw-bzdf; re-checked as it stands since bw-eptd.7)', async () => {
    const owed = rig(bead('bw-e', OWED), false);
    const r1 = await owed.actions.verifyNow('bw-e');
    assert.strictEqual(r1.verified, true);
    assert.deepStrictEqual([owed.verified, owed.backend.writes], [['bw-e'], []]);
    const stale = rig(bead('bw-e', { ...OWED, metadata: { ...OWED.metadata, handoff_at: '2026-10-24T20:00:00Z' } }), false);
    const r2 = await stale.actions.verifyNow('bw-e');
    assert.strictEqual(r2.verified, true);
    assert.match(r2.verified ? r2.message ?? '' : '', /^bw-e re-checked at 2026-10-24T20:18:35Z: still waiting on the user/);
    assert.deepStrictEqual(stale.verified, ['bw-e']);
  });

  test('goes through the shared in-flight guard: two clicks at once verify once', async () => {
    const guard = new InFlightGuard(() => {});
    let release!: () => void;
    const started: string[] = [];
    const slow = (id: string) => guard.run(id, () => new Promise<void>((r) => { started.push(id); release = r; })).then(() => undefined);
    const { actions } = rig(bead('bw-e', ENDED), true, slow);
    const first = actions.verifyNow('bw-e');
    const second = actions.verifyNow('bw-e');
    await new Promise((r) => setImmediate(r));
    release();
    await Promise.all([first, second]);
    assert.deepStrictEqual(started, ['bw-e']);
  });
});

suite('DispatchActions.hold / releaseHold (bw-eptd.5)', () => {
  function rig(issue: Issue, verify?: (id: string) => Promise<void>) {
    const backend = new FakeBackend(issue);
    const verified: string[] = [];
    let refreshes = 0;
    const m = deriveDispatch({ issues: [issue], liveSessions: issue.labels?.includes('dispatch-running') ? new Set([issue.id]) : new Set(), now: NOW }, PREFS);
    const actions = new DispatchActions({
      launcher: new FakeLauncher(),
      backend,
      ui: { chooseSetAside: async () => ({ kind: 'later' }) },
      model: () => m,
      refresh: () => void refreshes++,
      epicBaseline: () => new Map(),
      verify: verify ?? (async (id) => void verified.push(id)),
    });
    return { actions, backend, verified, refreshes: () => refreshes };
  }

  test('Hold adds the label and hold_at, read back', async () => {
    const { actions, backend } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-failed'] }));
    assert.deepStrictEqual(await actions.hold('bw-e'), { held: true });
    assert.ok(backend.writes.includes('add hold'), backend.writes.join());
    assert.strictEqual(backend.issue.labels?.includes('hold'), true);
    assert.strictEqual(typeof backend.issue.metadata?.hold_at, 'string');
  });

  test('a Hold whose label write is accepted but not stored is an error naming the bead and hold/hold_at (bw-dnqf)', async () => {
    const { actions, backend } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-failed'] }));
    backend.dropAdd.add('hold');
    await assert.rejects(actions.hold('bw-e'), /bw-e does not carry hold\/hold_at when read back after Hold/);
  });

  test('a Hold whose hold_at write is accepted but not stored is the same error (bw-dnqf)', async () => {
    const { actions, backend } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-failed'] }));
    backend.dropSet.add('hold_at');
    await assert.rejects(actions.hold('bw-e'), /bw-e does not carry hold\/hold_at when read back after Hold/);
  });

  test('a Release hold whose label removal is accepted but not stored is an error naming the bead and hold (bw-dnqf)', async () => {
    const { actions, backend, verified } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-needs-input', 'hold'], metadata: { hold_at: '2026-10-19T10:00:00.000Z' } }));
    backend.ignore = 'label';
    await assert.rejects(actions.releaseHold('bw-e'), /bw-e still carries hold when read back after Release hold/);
    assert.deepStrictEqual(verified, []);
  });

  test('Hold refuses an already-held bead, and a closed one; neither writes anything', async () => {
    const already = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-failed', 'hold'], metadata: { hold_at: '2026-10-19T10:00:00.000Z' } }));
    const r1 = await already.actions.hold('bw-e');
    assert.deepStrictEqual(r1, { held: false, reason: 'already-held', message: "bw-e is already held" });
    assert.deepStrictEqual(already.backend.writes, []);
    const closed = rig(bead('bw-e', { status: 'closed', labels: [] }));
    const r2 = await closed.actions.hold('bw-e');
    assert.strictEqual(r2.held, false);
    assert.strictEqual('reason' in r2 ? r2.reason : '', 'closed');
    assert.deepStrictEqual(closed.backend.writes, []);
  });

  test('Release hold refuses a bead that carries no hold label, writing nothing', async () => {
    const { actions, backend } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-failed'] }));
    assert.deepStrictEqual(await actions.releaseHold('bw-e'), { released: false, reason: 'not-held', message: 'bw-e is not held' });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('Release hold with a fresh handoff since hold_at runs verify, then removes the overlay', async () => {
    const { actions, backend, verified } = rig(
      bead('bw-e', {
        status: 'in_progress',
        labels: ['dispatch-running', 'hold'],
        metadata: { hold_at: '2026-10-19T10:00:00.000Z', handoff_at: '2026-10-19T11:00:00.000Z' },
      }),
    );
    assert.deepStrictEqual(await actions.releaseHold('bw-e'), { released: true, verifying: true });
    assert.deepStrictEqual(verified, ['bw-e']);
    assert.ok(backend.writes.includes('remove hold'), backend.writes.join());
    assert.strictEqual(backend.issue.labels?.includes('hold'), false);
    assert.strictEqual(backend.issue.metadata?.hold_at, undefined);
  });

  test('Release hold with a live session and no fresh handoff leaves it running: no verify', async () => {
    const { actions, verified } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-running', 'hold'], metadata: { hold_at: '2026-10-19T10:00:00.000Z', dispatch_started_at: '2026-10-19T09:00:00.000Z' } }));
    assert.deepStrictEqual(await actions.releaseHold('bw-e'), { released: true, verifying: false });
    assert.deepStrictEqual(verified, []);
  });

  test('Release hold with neither a live session nor a fresh handoff restores the state it was held in: no verify', async () => {
    const { actions, verified } = rig(bead('bw-e', { status: 'in_progress', labels: ['dispatch-needs-input', 'hold'], metadata: { hold_at: '2026-10-19T10:00:00.000Z' } }));
    assert.deepStrictEqual(await actions.releaseHold('bw-e'), { released: true, verifying: false });
    assert.deepStrictEqual(verified, []);
  });

  test('a stale handoff (before hold_at) does not trigger verify', async () => {
    const { actions, verified } = rig(
      bead('bw-e', { status: 'in_progress', labels: ['dispatch-needs-input', 'hold'], metadata: { hold_at: '2026-10-19T10:00:00.000Z', handoff_at: '2026-10-19T09:00:00.000Z' } }),
    );
    assert.deepStrictEqual(await actions.releaseHold('bw-e'), { released: true, verifying: false });
    assert.deepStrictEqual(verified, []);
  });
});

suite('DispatchActions: stack rank launch order (bw-aggm)', () => {
  test('stack rank: slingNext launches the ready bead first in epic rank, then child rank', async () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic', priority: 0, metadata: { stack_rank: 'n' } }),
      bead('bw-e2', { issueType: 'epic', priority: 4, metadata: { stack_rank: 'd' } }),
      bead('bw-a1', { parent: 'bw-e1', priority: 0 }),
      bead('bw-b1', { parent: 'bw-e2', priority: 4, metadata: { stack_rank: 'x' } }),
      bead('bw-b2', { parent: 'bw-e2', priority: 4, metadata: { stack_rank: 'c' } }),
    ];
    const launcher = new FakeLauncher();
    const backend = new MultiFakeBackend(new Map(issues.map((i): [string, Issue] => [i.id, i])));
    const actions = new DispatchActions({
      launcher,
      backend,
      ui: { chooseSetAside: async () => undefined },
      verify: async () => {},
      model: () => deriveDispatch({ issues: backend.issues, liveSessions: new Set(), now: NOW }, PREFS),
      refresh: () => {},
      epicBaseline: () => new Map(),
    });
    await actions.slingNext();
    assert.deepStrictEqual(launcher.calls, ['launch bw-b2']);
    assert.deepStrictEqual(launcher.contexts, [{ rank: 1 }]);
  });
});
