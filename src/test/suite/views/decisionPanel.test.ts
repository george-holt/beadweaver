import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { AcceptAndDeferResult, MergeResult, RejectResult, SetAsideResult } from '../../../dispatch/actions';
import { RelaunchResult, ResumeResult } from '../../../dispatch/launcher';
import { DecisionActions, DecisionPanel, DECISION_PANEL_VIEW_TYPE } from '../../../views/decisionPanel';
import { WhyDeps } from '../../../views/whyHost';
import { EXPLANATION, fakeWhy } from './costExplanationFixture';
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

  test('a Failed bead renders the failed check with its detail, offers Retry, Send back and Set aside (no Take over, bw-eptd.6), and offers no Merge action', async () => {
    const { panel } = open(issue('bw-f', FAILED), fakeActions());
    await sleep(80);
    const html = panel.panel.webview.html;
    assert.ok(html.includes('rerun'), 'failed check named');
    assert.ok(html.includes('TypeError: boom at thing.ts:5'), 'full detail shown');
    assert.ok(html.includes('id="btn-retry"'), 'Retry offered');
    assert.ok(html.includes('id="btn-sendback"'), 'Send back offered');
    assert.ok(!html.includes('id="btn-takeover"'), 'Take over is gone');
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

  test('A merge that throws (bw-stnt) is reported and does not leave Merge pending, so a second click merges again', async () => {
    const actions = fakeActions();
    actions.merge = async (id) => {
      actions.calls.push(`merge ${id}`);
      throw new Error('bd update failed');
    };
    const { panel, reports } = open(issue('bw-m', READY), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'merge' });
    await panel.handleMessage({ type: 'merge' });
    assert.deepStrictEqual(actions.calls, ['merge bw-m', 'merge bw-m'], 'the second click is not dropped as a duplicate');
    assert.deepStrictEqual(reports, ['Not merged: bd update failed', 'Not merged: bd update failed']);
    assert.strictEqual(DecisionPanel.of('bw-m'), panel, 'panel stays open');
  });

  test('A Retry that throws (bw-stnt) is reported and does not leave Retry pending', async () => {
    const actions = fakeActions();
    actions.relaunch = async (id) => {
      actions.calls.push(`retry ${id}`);
      throw new Error('no worktree');
    };
    const { panel, reports } = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'retry' });
    await panel.handleMessage({ type: 'retry' });
    assert.deepStrictEqual(actions.calls, ['retry bw-f', 'retry bw-f']);
    assert.deepStrictEqual(reports, ['Not relaunched: no worktree', 'Not relaunched: no worktree']);
  });

  test('Any other action that throws (bw-stnt) is reported, not swallowed', async () => {
    const actions = fakeActions();
    actions.reject = async () => {
      throw new Error('bd down');
    };
    actions.setAside = async () => {
      throw new Error('bd down');
    };
    const ready = open(issue('bw-r', READY), actions);
    const failed = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await ready.panel.handleMessage({ type: 'reject', reason: 'nope' });
    await failed.panel.handleMessage({ type: 'setAside' });
    assert.deepStrictEqual(ready.reports, ['Not rejected: bd down']);
    assert.deepStrictEqual(failed.reports, ['Not set aside: bd down']);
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

  test('openFile (bw-tqme): resolves against the worktree before merge and the repo root after, at the given line; an out-of-root path is refused', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tqme-'));
    const worktree = path.join(tmp, 'wt');
    const repo = path.join(tmp, 'repo');
    for (const [root, body] of [[worktree, 'worktree'], [repo, 'repo']]) {
      fs.mkdirSync(path.join(root, 'src'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src', 'thing.ts'), `${body}\n`);
    }
    fs.writeFileSync(path.join(tmp, 'outside.txt'), 'outside\n');
    try {
      const opened: Array<{ file: string; line?: number }> = [];
      const openWith = (i: Issue) => {
        const reports: string[] = [];
        const p = DecisionPanel.show(
          i.id,
          {
            backend: { show: async () => i },
            actions: fakeActions(),
            report: (m) => reports.push(m),
            repoRoot: () => repo,
            openFile: async (uri, line) => {
              opened.push({ file: uri.fsPath, line });
            },
          },
          new vscode.EventEmitter<void>().event,
        );
        panels.push(p);
        return { p, reports };
      };

      const unmerged = openWith(issue('bw-u', { ...READY, metadata: { ...READY.metadata, git_worktree_path: worktree } }));
      await sleep(80);
      assert.ok(unmerged.p.panel.webview.html.includes('data-path="src/thing.ts" data-line="3"'), 'the evidence path is linked against the worktree');
      await unmerged.p.handleMessage({ type: 'openFile', path: 'src/thing.ts', line: 3 });
      const fsPath = (...p: string[]) => vscode.Uri.file(path.join(...p)).fsPath; // Uri lower-cases the drive letter
      assert.deepStrictEqual(opened, [{ file: fsPath(worktree, 'src', 'thing.ts'), line: 3 }], 'unmerged: opened in the worktree at line 3');

      for (const bad of ['../outside.txt', path.join(tmp, 'outside.txt'), 'src/missing.ts']) {
        await unmerged.p.handleMessage({ type: 'openFile', path: bad });
      }
      assert.strictEqual(opened.length, 1, 'out-of-root, absolute and missing paths are not opened');
      assert.strictEqual(unmerged.reports.filter((r) => r.startsWith('Not opened')).length, 3, 'each refusal is reported');

      const merged = openWith(issue('bw-g', { ...READY, metadata: { ...READY.metadata, git_worktree_path: worktree, merged_commit: 'abc123' } }));
      await sleep(80);
      await merged.p.handleMessage({ type: 'openFile', path: 'src/thing.ts' });
      assert.deepStrictEqual(opened[1], { file: fsPath(repo, 'src', 'thing.ts'), line: undefined }, 'merged: opened under the repo root, no line');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Failed-state buttons call Retry, Send back and Set aside; Take over is gone (bw-eptd.6)', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'retry' });
    await panel.handleMessage({ type: 'sendBack', reason: 'try again' });
    await panel.handleMessage({ type: 'takeOver' });
    await panel.handleMessage({ type: 'setAside' });
    assert.deepStrictEqual(actions.calls, ['retry bw-f', 'sendBack bw-f try again', 'setAside bw-f']);
    assert.strictEqual(reports.length, 3);
  });
});

suite('decisionPanel: explain cost (bw-uzkw.4)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  const openWith = (i: Issue, why: WhyDeps) => {
    const ev = new vscode.EventEmitter<void>();
    const p = DecisionPanel.show(i.id, { backend: { show: async () => i }, actions: fakeActions(), report: () => undefined, why }, ev.event);
    panels.push(p);
    return { panel: p, fire: () => ev.fire() };
  };

  test('explain cost AC2: Explain the cost launches exactly one session, and the screen refreshes to the explanation when the metadata appears', async () => {
    const bead = issue('bw-x1', READY);
    const { why, calls } = fakeWhy();
    const { panel, fire } = openWith(bead, why);
    assert.ok(await settledAt(() => panel.panel.webview.html.includes('id="btn-explain-cost"'), true));
    await panel.handleMessage({ type: 'explainCost' });
    assert.deepStrictEqual(calls, ['explainCost bw-x1']);
    bead.metadata = { ...bead.metadata, cost_explanation: JSON.stringify(EXPLANATION) };
    fire();
    assert.ok(await settledAt(() => panel.panel.webview.html.includes('>opinion</span>'), true), 'the change event re-renders with the explanation');
    assert.ok(!panel.panel.webview.html.includes('id="btn-explain-cost"'));
    assert.deepStrictEqual(calls, ['explainCost bw-x1'], 'still one launch');
  });

  test('explain cost AC2/AC3: a refused launch shows its reason on the one "No explanation" line', async () => {
    const message = 'bw-x2 has a live session: Explain the cost would start a second process on its transcript. Use View output to watch it';
    const { why, reports } = fakeWhy({ launched: false, reason: 'session-live', message });
    const { panel } = openWith(issue('bw-x2', FAILED), why);
    await sleep(80);
    await panel.handleMessage({ type: 'explainCost' });
    assert.ok(await settledAt(() => panel.panel.webview.html.includes(`No explanation: ${message}`), true));
    assert.deepStrictEqual(reports, [`Not launched: ${message}`]);
  });

  test('explain cost AC1: a cause link opens the cited transcript at its first turn, inside the file it falls in', async () => {
    const { why, calls } = fakeWhy();
    const { panel } = openWith(issue('bw-x3', { ...READY, metadata: { ...READY.metadata, cost_explanation: JSON.stringify(EXPLANATION) } }), why);
    await sleep(80);
    await panel.handleMessage({ type: 'openCause', index: 0 });
    await panel.handleMessage({ type: 'openCause', index: 1 });
    await panel.handleMessage({ type: 'openCause', index: 7 });
    assert.deepStrictEqual(calls, ['open bw-x3 sess-a 2', 'open bw-x3 sess-b 1'], 'turn 9 of 8 + 2 is turn 1 of the second file; an unknown index opens nothing');
  });
});
