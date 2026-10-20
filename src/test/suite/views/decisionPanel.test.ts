import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { AcceptAndDeferResult, MergeResult, RejectResult, SetAsideResult } from '../../../dispatch/actions';
import { RelaunchResult, ResumeResult, TakeoverResult } from '../../../dispatch/launcher';
import { DecisionActions, DecisionPanel, DECISION_PANEL_VIEW_TYPE } from '../../../views/decisionPanel';
import { settledAt } from '../waitFor';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], ...over };
}

const READY = {
  labels: ['dispatch-needs-merge'],
  acceptanceCriteria: '1. it works\n2. [review] looks right',
  metadata: {
    ac_evidence: JSON.stringify([
      { criterion: 1, met: true, evidence: 'src/thing.ts:3' },
      { criterion: 2, met: true, evidence: 'docs/demos/bw-m', review: 'see docs/demos/bw-m/screenshot.png' },
    ]),
  },
};

const FAILED = {
  labels: ['dispatch-failed'],
  metadata: {
    verify: JSON.stringify({
      passed: false,
      reason: 'rerun: npm test exit 1',
      checks: [
        { name: 'handoff', ok: true, detail: 'outcome done: x' },
        { name: 'rerun', ok: false, detail: 'npm test exit 1\nTypeError: boom at thing.ts:5' },
      ],
    }),
  },
};

function fakeActions(): DecisionActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async merge(id, opts): Promise<MergeResult> {
      calls.push(opts?.rating !== undefined ? `merge ${id} rating=${opts.rating} note=${JSON.stringify(opts.note)}` : `merge ${id}`);
      return { queued: true };
    },
    async reject(id, reason): Promise<RejectResult> {
      calls.push(`reject ${id} ${reason}`);
      return { resumed: true };
    },
    async acceptAndDefer(id, deferred, reason): Promise<AcceptAndDeferResult> {
      calls.push(`acceptAndDefer ${id} ${deferred.join(',')} ${reason}`);
      return { queued: true, followUpId: 'fx-0001' };
    },
    async relaunch(id): Promise<RelaunchResult> {
      calls.push(`retry ${id}`);
      return { launched: true };
    },
    async sendBack(id, text): Promise<ResumeResult> {
      calls.push(`sendBack ${id} ${text}`);
      return { resumed: true };
    },
    async attach(id): Promise<TakeoverResult> {
      calls.push(`takeOver ${id}`);
      return { tookOver: true };
    },
    async setAside(id): Promise<SetAsideResult> {
      calls.push(`setAside ${id}`);
      return { setAside: true, kind: 'later' };
    },
  };
}

const panels: DecisionPanel[] = [];
function open(i: Issue, actions: DecisionActions) {
  const reports: string[] = [];
  const ev = new vscode.EventEmitter<void>();
  const p = DecisionPanel.show(i.id, { backend: { show: async () => i }, actions, report: (m) => reports.push(m) }, ev.event);
  panels.push(p);
  return { panel: p, reports, fire: () => ev.fire() };
}

const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(DECISION_PANEL_VIEW_TYPE));

suite('decisionPanel (bw-jmqz.5): the decision screen at Merge and at Stuck', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  test('opens one tab per bead; showing the same bead again reuses it', async () => {
    const { panel: a1 } = open(issue('bw-1', READY), fakeActions());
    const { panel: a2 } = open(issue('bw-1', READY), fakeActions());
    open(issue('bw-2', FAILED), fakeActions());
    assert.strictEqual(a1, a2);
    assert.strictEqual(await settledAt(() => tabs().length, 2), 2);
  });

  test('a Ready-to-merge bead renders every section and offers Merge, Reject and Accept-and-defer', async () => {
    const { panel } = open(issue('bw-m', READY), fakeActions());
    await sleep(80);
    const html = panel.panel.webview.html;
    assert.ok(html.includes('bw-m'), 'header');
    assert.ok(html.includes('Customer value'), 'customer value section');
    assert.ok(html.includes('Bill'), 'bill section');
    assert.ok(html.includes('Acceptance criteria'), 'criteria section');
    assert.ok(html.includes('looks right'), 'review criterion text');
    assert.ok(html.includes('id="btn-merge"'), 'Merge offered');
    assert.ok(html.includes('id="btn-reject"'), 'Reject offered');
    assert.ok(html.includes('id="btn-defer"'), 'Accept and defer offered');
    assert.ok(!html.includes('id="btn-retry"'), 'no Failed-state actions');
    assert.ok(html.includes('name="dx-rating" value="1"'), 'rating control offered');
    assert.ok(html.includes('name="dx-rating" value="5"'), 'rating goes up to 5');
    assert.ok(html.includes('id="dx-note"'), 'note field offered');
  });

  test('a Failed bead renders the failed check with its detail, offers Retry, Send back, Take over and Set aside, and offers no Merge action', async () => {
    const { panel } = open(issue('bw-f', FAILED), fakeActions());
    await sleep(80);
    const html = panel.panel.webview.html;
    assert.ok(html.includes('rerun'), 'failed check named');
    assert.ok(html.includes('TypeError: boom at thing.ts:5'), 'full detail shown');
    assert.ok(html.includes('id="btn-retry"'), 'Retry offered');
    assert.ok(html.includes('id="btn-sendback"'), 'Send back offered');
    assert.ok(html.includes('id="btn-takeover"'), 'Take over offered');
    assert.ok(html.includes('id="btn-setaside"'), 'Set aside offered');
    assert.ok(!html.includes('id="btn-merge"'), 'Merge not offered');
    assert.ok(!html.includes('id="btn-defer"'), 'Accept and defer not offered');
  });

  test('a bead that is neither ready nor failed shows a message, with no actions', async () => {
    const { panel } = open(issue('bw-x', { labels: ['dispatch-running'] }), fakeActions());
    await sleep(80);
    const html = panel.panel.webview.html;
    assert.ok(html.includes('not awaiting a decision'));
    assert.ok(!html.includes('id="btn-merge"') && !html.includes('id="btn-retry"'));
  });

  test('Merge queues directly, with no modal confirm, and closes the decision panel on a successful queue', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    assert.strictEqual(await settledAt(() => tabs().length, 1), 1);
    await panel.handleMessage({ type: 'merge' });
    assert.deepStrictEqual(actions.calls, ['merge bw-m']);
    assert.ok(reports.some((r) => r.includes('queued')));
    assert.strictEqual(DecisionPanel.of('bw-m'), undefined, 'panel closed');
    assert.strictEqual(await settledAt(() => tabs().length, 0), 0);
  });

  test('A failed merge (queued: false) leaves the panel open and reports "Not merged: ..."', async () => {
    const actions = fakeActions();
    actions.merge = async (id) => {
      actions.calls.push(`merge ${id}`);
      return { queued: false, reason: 'not-ready', message: 'main moved' };
    };
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'merge' });
    assert.deepStrictEqual(actions.calls, ['merge bw-m']);
    assert.ok(reports.some((r) => r === 'Not merged: main moved'));
    assert.strictEqual(DecisionPanel.of('bw-m'), panel, 'panel stays open');
  });

  test('Reject, Accept and defer, Retry and Send back also close the panel on success', async () => {
    const cases: Array<{ id: string; fixture: Partial<Issue>; message: Record<string, unknown> }> = [
      { id: 'bw-r', fixture: READY, message: { type: 'reject', reason: 'nope' } },
      { id: 'bw-d', fixture: READY, message: { type: 'acceptAndDefer', deferred: [2], reason: 'later' } },
      { id: 'bw-t', fixture: FAILED, message: { type: 'retry' } },
      { id: 'bw-s', fixture: FAILED, message: { type: 'sendBack', reason: 'again' } },
    ];
    for (const { id, fixture, message } of cases) {
      const actions = fakeActions();
      const { panel } = open(issue(id, fixture), actions);
      await sleep(80);
      await panel.handleMessage(message);
      assert.strictEqual(DecisionPanel.of(id), undefined, `${message.type} closes the panel on success`);
    }
  });

  test('Merge with a rating and note writes them through to DispatchActions.merge; Merge without one sends neither', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'merge', rating: 5, note: 'smooth merge' });
    assert.deepStrictEqual(actions.calls, ['merge bw-m rating=5 note="smooth merge"']);
    assert.ok(reports.some((r) => r.includes('queued')));

    const actions2 = fakeActions();
    const { panel: p2, reports: r2 } = open(issue('bw-m2', READY), actions2);
    await sleep(80);
    await p2.handleMessage({ type: 'merge' });
    assert.deepStrictEqual(actions2.calls, ['merge bw-m2']);
    assert.ok(r2.some((r) => r.includes('queued')));
  });

  test('Reject posts the reason to DispatchActions.reject', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'reject', reason: 'The badge is wrong' });
    assert.deepStrictEqual(actions.calls, ['reject bw-m The badge is wrong']);
    assert.ok(reports.some((r) => r.includes('rejected')));
  });

  test('Accept and defer posts the marked criteria and reason to DispatchActions.acceptAndDefer', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'acceptAndDefer', deferred: [2], reason: 'needs a second pass' });
    assert.deepStrictEqual(actions.calls, ['acceptAndDefer bw-m 2 needs a second pass']);
    assert.ok(reports.some((r) => r.includes('fx-0001')));
  });

  test('Failed-state buttons call Retry, Send back, Take over and Set aside', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'retry' });
    await panel.handleMessage({ type: 'sendBack', reason: 'try again' });
    await panel.handleMessage({ type: 'takeOver' });
    await panel.handleMessage({ type: 'setAside' });
    assert.deepStrictEqual(actions.calls, ['retry bw-f', 'sendBack bw-f try again', 'takeOver bw-f', 'setAside bw-f']);
    assert.strictEqual(reports.length, 4);
  });
});
