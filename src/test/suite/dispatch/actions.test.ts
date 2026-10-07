import * as assert from 'assert';
import { BackendError, Issue } from '../../../backend/types';
import { DispatchActions, ActionsBackend, ActionsUi } from '../../../dispatch/actions';
import { ConnectResult, LaunchResult, RelaunchResult, ResumeKind, ResumeResult, SlingContext, TakeoverResult } from '../../../dispatch/launcher';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from './model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

class FakeLauncher {
  calls: string[] = [];
  contexts: SlingContext[] = [];
  launchResult: LaunchResult = { launched: true };
  async launch(id: string, ctx: SlingContext = {}): Promise<LaunchResult> {
    this.calls.push(`launch ${id}`);
    this.contexts.push(ctx);
    return this.launchResult;
  }
  async relaunch(id: string): Promise<RelaunchResult> {
    this.calls.push(`relaunch ${id}`);
    return { launched: true };
  }
  resumeResult: ResumeResult = { resumed: true };
  async resume(id: string, kind: ResumeKind, text: string): Promise<ResumeResult> {
    this.calls.push(`resume ${id} ${kind} ${text}`);
    return this.resumeResult;
  }
  async connect(id: string): Promise<ConnectResult> {
    this.calls.push(`connect ${id}`);
    return { connected: true };
  }
  async takeover(id: string): Promise<TakeoverResult> {
    this.calls.push(`takeover ${id}`);
    return { tookOver: true };
  }
}

class FakeBackend implements ActionsBackend {
  writes: string[] = [];
  /** When set, a write of that kind is accepted but changes nothing (a silent no-op). */
  ignore: string | undefined;
  constructor(public issue: Issue) {}
  async show() {
    return JSON.parse(JSON.stringify(this.issue)) as Issue;
  }
  async removeLabel(_id: string, label: string) {
    this.writes.push(`remove ${label}`);
    if (this.ignore !== 'label') {
      this.issue.labels = (this.issue.labels ?? []).filter((l) => l !== label);
    }
  }
  async unsetMetadata(_id: string, key: string) {
    this.writes.push(`unset ${key}`);
    if (this.ignore !== 'metadata') {
      delete this.issue.metadata?.[key];
    }
  }
  async setPriority(_id: string, priority: number) {
    this.writes.push(`priority ${priority}`);
    if (this.ignore !== 'priority') {
      this.issue.priority = priority;
    }
  }
  async setStatus(_id: string, status: string) {
    this.writes.push(`status ${status}`);
    if (this.ignore !== 'status') {
      this.issue.status = status;
    }
  }
  async appendNotes(_id: string, text: string) {
    this.writes.push('note');
    if (this.ignore !== 'note') {
      this.issue.notes = `${this.issue.notes ?? ''}${text}`;
    }
  }
}

function make(issue: Issue = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { failure_reason: 'boom' } })) {
  const launcher = new FakeLauncher();
  const backend = new FakeBackend(issue);
  const asked: string[] = [];
  const ui: { confirmAnswer: boolean; note: string | undefined } = { confirmAnswer: true, note: '' };
  const port: ActionsUi = {
    confirm: async (m) => {
      asked.push(m);
      return ui.confirmAnswer;
    },
    askNote: async () => ui.note,
  };
  let refreshes = 0;
  const m = model();
  const actions = new DispatchActions({ launcher, backend, ui: port, model: () => m, refresh: () => void refreshes++, epicBaseline: () => new Map() });
  return { launcher, backend, ui, asked, actions, refreshes: () => refreshes, model: m };
}

class MultiFakeBackend implements ActionsBackend {
  writes: string[] = [];
  constructor(private readonly issues: Map<string, Issue>) {}
  async show(id: string) {
    const i = this.issues.get(id);
    if (!i) {
      throw new Error(`no such issue ${id}`);
    }
    return JSON.parse(JSON.stringify(i)) as Issue;
  }
  async setPriority(id: string, priority: number) {
    this.writes.push(`priority ${id} ${priority}`);
    this.issues.get(id)!.priority = priority;
  }
  removeLabel(): Promise<void> {
    throw new Error('not used by these tests');
  }
  setStatus(): Promise<void> {
    throw new Error('not used by these tests');
  }
  unsetMetadata(): Promise<void> {
    throw new Error('not used by these tests');
  }
  appendNotes(): Promise<void> {
    throw new Error('not used by these tests');
  }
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
  const ui: ActionsUi = { confirm: async () => true, askNote: async () => '' };
  let refreshes = 0;
  const baseline = new Map(issues.filter((i) => i.issueType === 'epic').map((i): [string, number] => [i.id, i.priority]));
  const actions = new DispatchActions({
    launcher,
    backend,
    ui,
    model: () => deriveDispatch({ issues: [...byId.values()], liveSessions: new Set(), now: NOW }, PREFS),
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

  test('sling of a bead that is not in the queue still launches (the launcher decides) with no rank', async () => {
    const { launcher, actions } = make();
    await actions.sling('bw-lost');
    assert.deepStrictEqual(launcher.contexts, [{}]);
  });

  test('slingNext launches the #1 bead with rank 1', async () => {
    const { launcher, actions, model: m } = make();
    await actions.slingNext();
    assert.deepStrictEqual(launcher.calls, [`launch ${m.queue[0]}`]);
    assert.deepStrictEqual(launcher.contexts, [{ rank: 1 }]);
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

  test('slingNext on an empty queue launches nothing and says so', async () => {
    const launcher = new FakeLauncher();
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    const actions = new DispatchActions({
      launcher,
      backend: new FakeBackend(bead('x')),
      ui: { confirm: async () => true, askNote: async () => '' },
      model: () => empty,
      refresh: () => {},
      epicBaseline: () => new Map(),
    });
    const r = await actions.slingNext();
    assert.strictEqual(r.launched, false);
    assert.deepStrictEqual(launcher.calls, []);
  });

  test('attach takes the bead over; relaunch relaunches it', async () => {
    const { launcher, actions } = make();
    await actions.attach('bw-run');
    await actions.relaunch('bw-lost');
    assert.deepStrictEqual(launcher.calls, ['takeover bw-run', 'relaunch bw-lost']);
  });

  test('hand back asks first; on yes it removes every dispatch-* label and failure_reason, then reads the bead back', async () => {
    const { backend, actions, asked, refreshes } = make();
    assert.deepStrictEqual(await actions.handBack('bw-f'), { handedBack: true });
    assert.strictEqual(asked.length, 1);
    assert.match(asked[0], /bw-f/);
    assert.deepStrictEqual(backend.writes, ['remove dispatch-failed', 'unset failure_reason', 'status open']);
    assert.deepStrictEqual(backend.issue.labels, []);
    assert.strictEqual(backend.issue.metadata?.failure_reason, undefined);
    assert.strictEqual(backend.issue.status, 'open');
    assert.strictEqual(refreshes(), 1);
  });

  test('hand back reopens the bead but leaves the worktree link alone, and clears a stale claude_session_id', async () => {
    const { backend, actions } = make(
      bead('bw-f', {
        status: 'in_progress',
        labels: ['dispatch-failed'],
        metadata: { failure_reason: 'boom', claude_session_id: 'sess-1', git_worktree_path: '/w/bw-f', git_branch: 'bead/bw-f' },
      }),
    );
    await actions.handBack('bw-f');
    assert.deepStrictEqual(backend.writes, ['remove dispatch-failed', 'unset failure_reason', 'unset claude_session_id', 'status open']);
    assert.strictEqual(backend.issue.status, 'open');
    assert.strictEqual(backend.issue.metadata?.claude_session_id, undefined);
    assert.strictEqual(backend.issue.metadata?.git_worktree_path, '/w/bw-f');
    assert.strictEqual(backend.issue.metadata?.git_branch, 'bead/bw-f');
  });

  test('a handed-back bead re-enters the Queue tree instead of showing as outside', async () => {
    const issue = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { failure_reason: 'boom' } });
    const launcher = new FakeLauncher();
    const backend = new FakeBackend(issue);
    const ui: ActionsUi = { confirm: async () => true, askNote: async () => '' };
    const actions = new DispatchActions({ launcher, backend, ui, model: () => model(), refresh: () => {}, epicBaseline: () => new Map() });
    await actions.handBack('bw-f');
    const after = deriveDispatch({ issues: [...syntheticIssues().filter((i) => i.id !== 'bw-f'), backend.issue], liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.strictEqual(after.items.find((i) => i.id === 'bw-f')?.state, 'ready');
    assert.ok(after.queue.includes('bw-f'), 'the reopened bead is in the queue');
  });

  test('declining the confirmation writes nothing', async () => {
    const { backend, ui, actions } = make();
    ui.confirmAnswer = false;
    const r = await actions.handBack('bw-f');
    assert.deepStrictEqual([r.handedBack, (r as { reason: string }).reason], [false, 'cancelled']);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('cancelling the note prompt (undefined) writes nothing; a blank note is no note', async () => {
    const a = make();
    a.ui.note = undefined;
    assert.strictEqual((await a.actions.handBack('bw-f')).handedBack, false);
    assert.deepStrictEqual(a.backend.writes, []);
    const b = make();
    b.ui.note = '   ';
    assert.strictEqual((await b.actions.handBack('bw-f')).handedBack, true);
    assert.ok(!b.backend.writes.includes('note'));
  });

  test('a note is appended to the bead and read back', async () => {
    const { backend, ui, actions } = make();
    ui.note = 'rewrite the AC first';
    await actions.handBack('bw-f');
    assert.match(backend.issue.notes ?? '', /rewrite the AC first/);
  });

  test('failure_reason and claude_session_id are only unset when the bead has them', async () => {
    const { backend, actions } = make(bead('bw-h', { status: 'in_progress', labels: ['dispatch-human'] }));
    await actions.handBack('bw-h');
    assert.deepStrictEqual(backend.writes, ['remove dispatch-human', 'status open']);
  });

  test('a bead with no dispatch-* label is refused with no prompt and no write', async () => {
    const { backend, actions, asked } = make(bead('bw-o', { status: 'in_progress' }));
    const r = await actions.handBack('bw-o');
    assert.deepStrictEqual([r.handedBack, (r as { reason: string }).reason], [false, 'not-held']);
    assert.deepStrictEqual([backend.writes, asked], [[], []]);
  });

  test('a write that does not show up on read-back is an error, not success', async () => {
    for (const ignore of ['label', 'metadata', 'status'] as const) {
      const { backend, actions } = make();
      backend.ignore = ignore;
      await assert.rejects(actions.handBack('bw-f'), /read back/);
    }
    const { backend, ui, actions } = make();
    ui.note = 'hello there';
    backend.ignore = 'note';
    await assert.rejects(actions.handBack('bw-f'), /read back/);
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

  test('reorderEpic rejects an order that is not a permutation of the model epics, writing nothing', async () => {
    const { backend, actions } = makeMulti();
    const r = await actions.reorderEpic('bw-e1', ['bw-e0a', 'bw-e0b', 'bw-e1']); // missing bw-e2
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('reorderEpic moving an epic across a band boundary writes its new priority through setEpicPriority, and refreshes', async () => {
    const { backend, actions, refreshes } = makeMulti();
    // bw-e1 (P1) moves up past bw-e0b (P0): crosses a boundary, joins P0.
    const r = await actions.reorderEpic('bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.writes, ['priority bw-e1 0']);
    assert.strictEqual(refreshes(), 1);
  });

  test('reorderEpic within the same band writes nothing (two same-band epics cannot be hand-ordered)', async () => {
    const { backend, actions } = makeMulti();
    const r = await actions.reorderEpic('bw-e0a', ['bw-e0b', 'bw-e0a', 'bw-e1', 'bw-e2']);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.writes, []);
  });

  test('reorderEpic from up/down and from a drag landing on the same order produce the identical stored write', async () => {
    const upDown = makeMulti();
    const drag = makeMulti();
    await upDown.actions.reorderEpic('bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    await drag.actions.reorderEpic('bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']);
    assert.deepStrictEqual(upDown.backend.writes, drag.backend.writes);
  });

  test('resetEpicOrder writes back only the epics whose priority differs from this session\'s baseline', async () => {
    const { backend, actions } = makeMulti();
    await actions.reorderEpic('bw-e1', ['bw-e0a', 'bw-e1', 'bw-e0b', 'bw-e2']); // bw-e1 -> P0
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

  test('bw-rdcs.8 answer: resumes the session with the text, then records it in the notes and reads it back; the views refresh', async () => {
    const { launcher, backend, actions, refreshes } = make(bead('bw-q', { status: 'in_progress', labels: ['dispatch-needs-input'] }));
    assert.deepStrictEqual(await actions.answer('bw-q', '  Use port 8080 '), { resumed: true });
    assert.deepStrictEqual(launcher.calls, ['resume bw-q answer Use port 8080']);
    assert.deepStrictEqual(backend.writes, ['note']);
    assert.ok(backend.issue.notes?.includes('Use port 8080') && /answer/i.test(backend.issue.notes));
    assert.ok(refreshes() > 0);
  });

  test('bw-rdcs.8 answer refused by the launcher (cap, wrong state, ...) writes no note and returns the refusal', async () => {
    const { launcher, backend, actions } = make(bead('bw-q', { labels: ['dispatch-needs-input'] }));
    launcher.resumeResult = { resumed: false, reason: 'cap', message: '2 of 2 sessions already running' };
    assert.deepStrictEqual(await actions.answer('bw-q', 'x'), launcher.resumeResult);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-rdcs.8 answer whose note does not read back is an error, not success', async () => {
    const { backend, actions } = make(bead('bw-q', { labels: ['dispatch-needs-input'] }));
    backend.ignore = 'note';
    await assert.rejects(actions.answer('bw-q', 'Use port 8080'), (e: BackendError) => e.kind === 'bad-output');
  });

  test('bw-rdcs.8 sendBack: resumes with the instructions and notes them as sent back', async () => {
    const { launcher, backend, actions } = make(bead('bw-m', { status: 'in_progress', labels: ['dispatch-needs-merge'] }));
    assert.deepStrictEqual(await actions.sendBack('bw-m', 'Handle the empty list'), { resumed: true });
    assert.deepStrictEqual(launcher.calls, ['resume bw-m sendBack Handle the empty list']);
    assert.ok(/sent back/i.test(backend.issue.notes ?? '') && backend.issue.notes!.includes('Handle the empty list'));
  });

  test('bw-rdcs.8 connect delegates to the launcher and writes nothing', async () => {
    const { launcher, backend, actions } = make();
    assert.deepStrictEqual(await actions.connect('bw-f'), { connected: true });
    assert.deepStrictEqual(launcher.calls, ['connect bw-f']);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-rdcs.8 question: the session question for needs-input, the verify failure for failed', async () => {
    const asked = make(bead('bw-q', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } }));
    assert.deepStrictEqual(await asked.actions.question('bw-q'), { kind: 'question', text: 'Which port?' });
    const failed = make(bead('bw-f', { labels: ['dispatch-failed'], metadata: { verify: JSON.stringify({ reason: 'rerun: npm test exit 1' }), failure_reason: 'old' } }));
    assert.deepStrictEqual(await failed.actions.question('bw-f'), { kind: 'verify', text: 'rerun: npm test exit 1' });
    const reasonOnly = make(bead('bw-f', { labels: ['dispatch-failed'], metadata: { failure_reason: 'boom' } }));
    assert.deepStrictEqual(await reasonOnly.actions.question('bw-f'), { kind: 'verify', text: 'boom' });
    const neither = make(bead('bw-x', { labels: ['dispatch-running'] }));
    assert.strictEqual(await neither.actions.question('bw-x'), undefined);
  });

});
