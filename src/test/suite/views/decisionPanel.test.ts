import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { AcceptAndDeferResult, DecisionSendResult, MergeResult, RejectResult, SetAsideResult } from '../../../dispatch/actions';
import { ShowSessionResult } from '../../../dispatch/launcher';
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
      return { rejected: true, shown: true };
    },
    async acceptAndDefer(id, deferred, reason): Promise<AcceptAndDeferResult> {
      calls.push(`acceptAndDefer ${id} ${deferred.join(',')} ${reason}`);
      return { queued: true, followUpId: 'fx-0001' };
    },
    async showSession(id): Promise<ShowSessionResult> {
      calls.push(`showSession ${id}`);
      return { shown: true, resumed: false };
    },
    async setAside(id): Promise<SetAsideResult> {
      calls.push(`setAside ${id}`);
      return { setAside: true, kind: 'later' };
    },
    async pickDecision(id, option): Promise<DecisionSendResult> {
      calls.push(`pick ${id} ${option}`);
      return { sent: true };
    },
    async discussDecision(id): Promise<DecisionSendResult> {
      calls.push(`discuss ${id}`);
      return { sent: true };
    },
    async decisionDetail(id): Promise<void> {
      calls.push(`detail ${id}`);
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
    assert.ok(html.includes('Costs'), 'Costs section');
    assert.ok(html.includes('Acceptance criteria'), 'criteria section');
    assert.ok(html.includes('looks right'), 'review criterion text');
    assert.ok(html.includes('id="btn-merge"'), 'Merge offered');
    assert.ok(html.includes('id="btn-reject"'), 'Reject offered');
    assert.ok(html.includes('id="btn-defer"'), 'Accept and defer offered');
    assert.ok(!html.includes('id="btn-show-session"'), 'no Failed-state actions');
    assert.ok(html.includes('name="dx-rating" value="1"'), 'rating control offered');
    assert.ok(html.includes('name="dx-rating" value="5"'), 'rating goes up to 5');
    assert.ok(html.includes('id="dx-note"'), 'note field offered');
  });

  test('a Failed bead renders the failed check with its detail, offers Show Session and Set aside (no Retry or Send back, bw-eptd.7; no Take over, bw-eptd.6), and offers no Merge action', async () => {
    const { panel } = open(issue('bw-f', FAILED), fakeActions());
    await sleep(80);
    const html = panel.panel.webview.html;
    assert.ok(html.includes('rerun'), 'failed check named');
    assert.ok(html.includes('TypeError: boom at thing.ts:5'), 'full detail shown');
    assert.ok(html.includes('id="btn-show-session"'), 'Show Session offered');
    assert.ok(!html.includes('id="btn-retry"') && !html.includes('id="btn-sendback"'), 'Retry and Send back are gone');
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
    assert.ok(!html.includes('id="btn-merge"') && !html.includes('id="btn-show-session"'));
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

  test('Show Session (bw-eptd.7) brings the session forward and keeps the panel open; a refusal is reported', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'showSession' });
    assert.deepStrictEqual(actions.calls, ['showSession bw-f']);
    assert.deepStrictEqual(reports, []);
    assert.strictEqual(DecisionPanel.of('bw-f'), panel, 'panel stays open beside the session');
    actions.showSession = async () => ({ shown: false, reason: 'no-session', message: 'bw-f has no session' });
    await panel.handleMessage({ type: 'showSession' });
    assert.deepStrictEqual(reports, ['Session not shown: bw-f has no session']);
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

  test('Reject and Accept and defer also close the panel on success', async () => {
    const cases: Array<{ id: string; fixture: Partial<Issue>; message: Record<string, unknown> }> = [
      { id: 'bw-r', fixture: READY, message: { type: 'reject', reason: 'nope' } },
      { id: 'bw-d', fixture: READY, message: { type: 'acceptAndDefer', deferred: [2], reason: 'later' } },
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

  test('evidence paths (bw-fwnf): files, folders and media offer Reveal and Copy path, served against the worktree; a missing one is reported', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fwnf-'));
    const worktree = path.join(tmp, 'wt');
    fs.mkdirSync(path.join(worktree, 'src'), { recursive: true });
    fs.mkdirSync(path.join(worktree, 'docs', 'demos', 'bw-m'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'src', 'thing.ts'), 'x\n');
    fs.writeFileSync(path.join(worktree, 'docs', 'demos', 'bw-m', 'screenshot.png'), 'png');
    try {
      const reports: string[] = [];
      const revealed: string[] = [];
      const copied: string[] = [];
      const i = issue('bw-m', {
        ...READY,
        metadata: {
          git_worktree_path: worktree,
          ac_evidence: JSON.stringify([
            { criterion: 1, met: true, evidence: 'src/thing.ts:3 and the folder docs/demos/bw-m', media: ['docs/demos/bw-m/gone.png'] },
            { criterion: 2, met: true, evidence: 'see below', review: 'see docs/demos/bw-m/screenshot.png' },
          ]),
        },
      });
      const p = DecisionPanel.show(
        i.id,
        {
          backend: { show: async () => i },
          actions: fakeActions(),
          report: (m) => reports.push(m),
          revealInOS: async (uri) => {
            revealed.push(uri.fsPath);
          },
          copyText: async (text) => {
            copied.push(text);
          },
        },
        new vscode.EventEmitter<void>().event,
      );
      panels.push(p);
      await sleep(80);
      const html = p.panel.webview.html;
      // bw-xjhp.5: paths in the agent's text are quiet links; the media lines keep both buttons.
      for (const rel of ['docs/demos/bw-m/screenshot.png']) {
        assert.ok(html.includes(`data-act="reveal" data-path="${rel}"`), `Reveal offered for ${rel}`);
        assert.ok(html.includes(`data-act="copy" data-path="${rel}"`), `Copy full path offered for ${rel}`);
      }
      // bw-vbsy.2: a media file that is gone says so instead of offering buttons for it.
      assert.ok(html.includes('docs/demos/bw-m/gone.png (media no longer kept)') && !html.includes('data-act="reveal" data-path="docs/demos/bw-m/gone.png"'), 'a missing media file shows "media no longer kept", no buttons');
      assert.ok(html.includes('class="file-link" data-path="src/thing.ts"'), 'a text path is a link');
      assert.ok(html.includes('class="folder-link" data-path="docs/demos/bw-m"'), 'a folder in the text is a reveal link');
      assert.ok(!html.includes('data-act="copy" data-path="src/thing.ts"'), 'no buttons after a text path');
      assert.ok(/postMessage\(\{ type: b\.getAttribute\('data-act'\) === 'reveal' \? 'revealPath' : 'copyPath'/.test(html), 'the page posts revealPath / copyPath');

      await p.handleMessage({ type: 'revealPath', path: 'docs/demos/bw-m' });
      await p.handleMessage({ type: 'copyPath', path: 'src/thing.ts' });
      await p.handleMessage({ type: 'revealPath', path: 'docs/demos/bw-m/gone.png' });
      assert.deepStrictEqual(revealed, [vscode.Uri.file(path.join(worktree, 'docs', 'demos', 'bw-m')).fsPath], 'the folder is revealed');
      assert.deepStrictEqual(copied, [path.join(worktree, 'src', 'thing.ts')], 'the absolute worktree path is copied');
      assert.ok(reports.includes(`Copied ${path.join(worktree, 'src', 'thing.ts')}`), reports.join('\n'));
      assert.ok(reports.some((r) => r.startsWith('Not revealed: docs/demos/bw-m/gone.png')), reports.join('\n'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Failed-state buttons call Show Session and Set aside; Retry, Send back (bw-eptd.7) and Take over (bw-eptd.6) are gone', async () => {
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-f', FAILED), actions);
    await sleep(80);
    await panel.handleMessage({ type: 'retry' });
    await panel.handleMessage({ type: 'sendBack', reason: 'try again' });
    await panel.handleMessage({ type: 'takeOver' });
    await panel.handleMessage({ type: 'talk' }); // bw-wbkk: the old message name does nothing
    await panel.handleMessage({ type: 'showSession' });
    await panel.handleMessage({ type: 'setAside' });
    assert.deepStrictEqual(actions.calls, ['showSession bw-f', 'setAside bw-f']);
    assert.deepStrictEqual(reports, ['bw-f set aside.']);
  });

  test('bw-beyk: a Stuck bead shows its decision first; an option click sends that option\'s label, Discuss and opening the detail reach their actions, and a bad index sends nothing', async () => {
    const decision = JSON.stringify({
      ask: 'Lower the target or keep tuning?',
      options: [
        { label: 'Lower the target', consequence: 'Ships today.' },
        { label: 'Keep tuning', consequence: 'Denser graphs.' },
      ],
      recommendation: { option: 'Lower the target', why: 'Reads clearly.' },
    });
    const actions = fakeActions();
    const { panel, reports } = open(issue('bw-k', { labels: ['dispatch-waiting'], metadata: { waiting_reason: 'blocked', decision } }), actions);
    assert.ok(await settledAt(() => panel.panel.webview.html.includes('decision-ask'), true));
    const html = panel.panel.webview.html;
    assert.ok(html.includes('Lower the target or keep tuning?') && html.includes('data-option="1"') && html.includes('Recommended'));
    await panel.handleMessage({ type: 'decisionPick', index: 1 });
    await panel.handleMessage({ type: 'decisionDiscuss' });
    await panel.handleMessage({ type: 'decisionDetail' });
    await panel.handleMessage({ type: 'decisionPick', index: 7 });
    assert.deepStrictEqual(actions.calls, ['pick bw-k Keep tuning', 'discuss bw-k', 'detail bw-k']);
    assert.deepStrictEqual(reports, [
      'bw-k: "Keep tuning" sent to its session; it will reply before acting.',
      'bw-k: its session will restate the decision and wait for the user.',
      'Not sent: bw-k has no such option.',
    ]);
    assert.strictEqual(DecisionPanel.of('bw-k'), panel, 'the panel stays open beside the session');
  });
});

suite('decision screen evidence cards (bw-msxj.14): one card per criterion, bullets, check line, inline media', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  const AC = '1. it builds\n2. it types\n3. [review] it looks right\n4. it is documented';
  const VERIFY = JSON.stringify({
    passed: true,
    checks: [
      { name: 'handoff', ok: true, detail: 'outcome done' },
      { name: 'rerun', ok: true, detail: 'ok', runs: [{ command: 'npm test', exitCode: 0, passing: 12, failing: 0, durationMs: 61000 }, { command: 'npm run compile', exitCode: 0, durationMs: 9000 }] },
    ],
  });

  /** The worktree a bead's evidence resolves against, with demo media and one file outside it. */
  function worktreeFixture(id: string): { tmp: string; worktree: string } {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-msxj14-'));
    const worktree = path.join(tmp, 'wt');
    const demos = path.join(worktree, 'docs', 'demos', id);
    fs.mkdirSync(demos, { recursive: true });
    fs.mkdirSync(path.join(worktree, 'src'));
    fs.writeFileSync(path.join(worktree, 'src', 'thing.ts'), 'x\n');
    for (const f of ['shot.png', 'other.png', 'review.png', 'diagram.svg']) {
      fs.writeFileSync(path.join(demos, f), 'img');
    }
    fs.writeFileSync(path.join(tmp, 'outside.png'), 'img');
    return { tmp, worktree };
  }

  function cardsOf(html: string): string[] {
    return html.split('<details class="ac-card').slice(1).map((c) => c.slice(0, c.indexOf('<!-- /ac-card -->')));
  }

  /** The panel's html once its first bead render (the cards) has landed. */
  async function renderedHtml(p: DecisionPanel): Promise<string> {
    await settledAt(() => p.panel.webview.html.includes('ac-card'), true);
    return p.panel.webview.html;
  }

  const demoOf = (html: string): string => {
    const at = html.indexOf('<h2>Demo</h2>');
    return html.slice(at, html.indexOf('<h2>', at + 1));
  };

  test('the decision screen: each criterion is its own card with text, status word and evidence; points render as bullets, plain evidence as today', async () => {
    const id = 'bw-c1';
    const { tmp, worktree } = worktreeFixture(id);
    try {
      const evidence = [
        { criterion: 1, met: true, evidence: 'see points', points: ['first point', 'second <b>point</b>'] },
        { criterion: 2, met: true, evidence: 'typechecks: src/thing.ts:3 <ok>' },
        { criterion: 3, met: true, evidence: 'shot taken', review: 'judge the shot' },
      ];
      const { panel } = open(issue(id, { labels: ['dispatch-needs-merge'], acceptanceCriteria: AC, metadata: { git_worktree_path: worktree, ac_evidence: JSON.stringify(evidence) } }), fakeActions());
      const html = await renderedHtml(panel);
      const cards = cardsOf(html);
      assert.strictEqual(cards.length, 4, 'one card per criterion; Checks is its own section, not a card (bw-xyyk)');
      const byN = (n: number) => cards.find((c) => c.includes(`>#${n}`)) ?? '';
      assert.ok(byN(3).includes('it looks right') && byN(3).includes('for the user’s review'), 'the [review] card: text and status word');
      assert.ok(byN(1).includes('it builds') && /class="status met">met</.test(byN(1)), 'a met card: text and status word');
      assert.ok(byN(4).includes('it is documented') && byN(4).includes('no evidence'), 'a criterion with no entry says so');
      assert.ok(byN(1).includes('<ul class="points"><li>first point</li><li>second &lt;b&gt;point&lt;/b&gt;</li></ul>'), `points as an escaped bulleted list: ${byN(1)}`);
      assert.ok(!byN(1).includes('see points'), 'points replace the evidence string');
      assert.ok(byN(2).includes('data-path="src/thing.ts" data-line="3"'), 'plain evidence still links paths');
      assert.ok(byN(2).includes('&lt;ok&gt;') && !byN(2).includes('<ul class="points">'), 'plain evidence still escaped, not a list');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('the decision screen: a met entry with check shows the command and exit on its own line, with verify\'s rerun of the same command beside it', async () => {
    const id = 'bw-c2';
    const evidence = [
      { criterion: 1, met: true, evidence: 'suite green', check: { command: 'npm test', exit: 0 } },
      { criterion: 2, met: true, evidence: 'compiles', check: { command: 'npm run lint', exit: 0 } },
      { criterion: 3, met: true, evidence: 'x', review: 'y' },
      { criterion: 4, met: true, evidence: 'docs' },
    ];
    const { panel } = open(issue(id, { labels: ['dispatch-needs-merge'], acceptanceCriteria: AC, metadata: { verify: VERIFY, ac_evidence: JSON.stringify(evidence) } }), fakeActions());
    const html = await renderedHtml(panel);
    const cards = cardsOf(html);
    const byN = (n: number) => cards.find((c) => c.includes(`>#${n}`)) ?? '';
    assert.ok(byN(1).includes('<p class="check"><code>npm test</code> exit 0'), `check line: ${byN(1)}`);
    assert.ok(byN(1).includes('verify reran: exit 0, 12 passing, 0 failing'), `verify's run beside it: ${byN(1)}`);
    assert.ok(byN(2).includes('<code>npm run lint</code> exit 0') && !byN(2).includes('verify reran'), 'a command verify did not rerun shows the check only');
    assert.ok(!byN(4).includes('class="check"'), 'no check, no check line');
    assert.ok(/<table class="runs">[\s\S]*<td><code>npm test<\/code><\/td><td>0<\/td><td>12<\/td><td>0<\/td><td>1m 1s<\/td>/.test(html), 'Checks shows verify\'s runs as a table');
  });

  test('the decision screen: media inside the evidence root render inline under the criterion; outside or missing paths are text; unclaimed demo media stay in Demo', async () => {
    const id = 'bw-c3';
    const { tmp, worktree } = worktreeFixture(id);
    try {
      const evidence = [
        { criterion: 1, met: true, evidence: 'shots', media: [`docs/demos/${id}/shot.png`, `docs/demos/${id}/diagram.svg`, '../outside.png', `docs/demos/${id}/gone.png`] },
        { criterion: 2, met: true, evidence: 'ok' },
        { criterion: 3, met: true, evidence: 'x', review: `judge docs/demos/${id}/review.png` },
        { criterion: 4, met: true, evidence: 'docs' },
      ];
      const { panel } = open(issue(id, { labels: ['dispatch-needs-merge'], acceptanceCriteria: AC, metadata: { git_worktree_path: worktree, ac_evidence: JSON.stringify(evidence) } }), fakeActions());
      const html = await renderedHtml(panel);
      const cards = cardsOf(html);
      const byN = (n: number) => cards.find((c) => c.includes(`>#${n}`)) ?? '';
      assert.ok(/<img src="[^"]*shot\.png"/.test(byN(1)), `inline image under its criterion: ${byN(1)}`);
      assert.ok(/<img src="[^"]*diagram\.svg"/.test(byN(1)), 'svg renders inline too');
      assert.ok(!/src="[^"]*outside\.png"/.test(html) && byN(1).includes('../outside.png'), 'an out-of-root path is text, not loaded');
      assert.ok(!/src="[^"]*gone\.png"/.test(html) && byN(1).includes('gone.png'), 'a missing path is text, not loaded');
      assert.ok(/<img src="[^"]*review\.png"/.test(byN(3)), 'a [review] pointer naming a media file renders the file');
      const demo = demoOf(html);
      assert.ok(/<img src="[^"]*other\.png"/.test(demo), `unclaimed demo media stay in Demo: ${demo}`);
      assert.ok(!demo.includes('shot.png') && !demo.includes('review.png') && !demo.includes('diagram.svg'), 'claimed media are not repeated in Demo');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('bw-sava: a screenshot in the shared .beads/bw-media/<id>/ folder shows beside its criterion, unmerged and merged; a file outside the worktree and that folder is still text', async () => {
    const id = 'bw-sv1';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sava-'));
    try {
      const worktree = path.join(tmp, '.beads', 'worktrees', id);
      fs.mkdirSync(worktree, { recursive: true });
      const shared = path.join(tmp, '.beads', 'bw-media', id);
      fs.mkdirSync(shared, { recursive: true });
      fs.writeFileSync(path.join(shared, 'kept.png'), 'img');
      fs.mkdirSync(path.join(tmp, '.beads', 'bw-media', 'bw-other'), { recursive: true });
      fs.writeFileSync(path.join(tmp, '.beads', 'bw-media', 'bw-other', 'theirs.png'), 'img');
      fs.writeFileSync(path.join(tmp, '..', 'outside-sava.png'), 'img');
      const mine = `.beads/bw-media/${id}/kept.png`;
      const evidence = [
        { criterion: 1, met: true, evidence: 'shot', media: [mine, '.beads/bw-media/bw-other/theirs.png', '../outside-sava.png', `.beads/bw-media/${id}/../bw-other/theirs.png`] },
        { criterion: 2, met: true, evidence: 'ok' },
        { criterion: 3, met: true, evidence: 'x', review: `judge ${mine}` },
        { criterion: 4, met: true, evidence: 'docs' },
      ];
      for (const merged of [false, true]) {
        const metadata: Record<string, string> = { git_worktree_path: worktree, ac_evidence: JSON.stringify(evidence) };
        if (merged) {
          metadata.merged_commit = 'abc123';
        }
        const i = issue(id, { labels: ['dispatch-needs-merge'], acceptanceCriteria: AC, metadata });
        const ev = new vscode.EventEmitter<void>();
        const panel = DecisionPanel.show(id, { backend: { show: async () => i }, actions: fakeActions(), report: () => undefined, repoRoot: () => tmp }, ev.event);
        panels.push(panel);
        const html = await renderedHtml(panel);
        const byN = (n: number) => cardsOf(html).find((c) => c.includes(`>#${n}`)) ?? '';
        const state = merged ? 'merged' : 'unmerged';
        assert.ok(/<img src="[^"]*kept\.png"/.test(byN(1)), `${state}: the shared screenshot renders under its criterion: ${byN(1)}`);
        assert.ok(/<img src="[^"]*kept\.png"/.test(byN(3)), `${state}: a [review] pointer to it renders too`);
        // Merged, the evidence root is the main checkout (no main ref here), which holds another bead's folder legitimately.
        assert.ok(!/src="[^"]*(theirs|outside)\.png"/.test(html.replace(merged ? /theirs\.png/g : /$^/, '')), `${state}: another bead's folder and a file outside both roots are text, not loaded: ${(html.match(/src="[^"]*"/g) ?? []).join(' ')}`);
        assert.ok(!demoOf(html).includes('kept.png'), `${state}: a claimed shared image is not repeated in Demo`);
        panel.panel.dispose();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(path.join(tmp, '..', 'outside-sava.png'), { force: true });
    }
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
    assert.ok(!panel.panel.webview.html.includes('<h2>Why</h2>'), 'cost explanation: no Why section before it is asked for');
    await panel.handleMessage({ type: 'explainCost' });
    assert.ok(await settledAt(() => panel.panel.webview.html.includes('<h2>Why</h2>'), true), 'cost explanation: pressing it shows the Why section');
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

suite('decision screen keeps your place (bw-mysd.1)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  /** A panel whose fresh backend and snapshot each count their reads; `current` is what both return. */
  function openCounting(first: Issue) {
    const ev = new vscode.EventEmitter<void>();
    const reads = { fresh: 0, snapshot: 0 };
    const state = { current: first };
    const actions = fakeActions();
    const panel = DecisionPanel.show(
      first.id,
      {
        backend: { show: async () => (reads.fresh++, state.current) },
        snapshot: { show: async () => (reads.snapshot++, state.current) },
        actions: { ...actions, merge: async () => ({ queued: false, reason: 'not-ready', message: 'main moved' }) },
        report: () => undefined,
      },
      ev.event,
    );
    panels.push(panel);
    return { panel, reads, state, fire: () => ev.fire() };
  }

  const typed = { fields: { 'dx-note': 'looks good', reason: 'because' }, checked: ['dx-rating:4', 'unsat:2'], open: [0], scroll: 120 };

  test('a change event whose read draws the same page leaves webview.html unassigned', async () => {
    const { panel, fire } = openCounting(issue('bw-k1', READY));
    await sleep(80);
    const before = panel.panel.webview.html;
    fire();
    await sleep(80);
    assert.strictEqual(panel.panel.webview.html, before, 'same string, so no new nonce, so no assignment');
  });

  test('a cancelled Merge leaves webview.html unassigned, so a recording started meanwhile keeps playing (bw-czcn.9)', async () => {
    const ev = new vscode.EventEmitter<void>();
    const bead = issue('bw-k0', READY);
    const panel = DecisionPanel.show(
      bead.id,
      {
        backend: { show: async () => bead },
        actions: { ...fakeActions(), merge: async () => ({ queued: false, reason: 'cancelled', message: '' }) },
        report: () => undefined,
      },
      ev.event,
    );
    panels.push(panel);
    await sleep(80);
    const before = panel.panel.webview.html;
    await panel.handleMessage({ type: 'merge', note: '' });
    assert.strictEqual(panel.panel.webview.html, before);
  });

  test('a change event while the page has reported touched input posts the banner and does not replace the page', async () => {
    const { panel, state, fire } = openCounting(issue('bw-k2', READY));
    await sleep(80);
    await panel.handleMessage({ type: 'pageState', state: typed });
    const before = panel.panel.webview.html;
    state.current = issue('bw-k2', { ...READY, title: 'Retitled' });
    fire();
    await sleep(80);
    assert.strictEqual(panel.panel.webview.html, before, 'the page stays');
    assert.ok(before.includes('id="bw-changed"') && before.includes('id="bw-reload"'), 'the page carries the banner for the panel to reveal');
  });

  test('an untouched page whose content changed is replaced, and Reload re-reads fresh', async () => {
    const { panel, state, reads, fire } = openCounting(issue('bw-k3', READY));
    await sleep(80);
    state.current = issue('bw-k3', { ...READY, title: 'Retitled' });
    fire();
    assert.ok(await settledAt(() => panel.panel.webview.html.includes('Retitled'), true));
    const freshBefore = reads.fresh;
    await panel.handleMessage({ type: 'reload' });
    assert.strictEqual(reads.fresh, freshBefore + 1, 'Reload reads fresh');
  });

  test('after a refused Merge, the re-render carries back the typed note, reason, rating and checkboxes', async () => {
    const { panel } = openCounting(issue('bw-k4', READY));
    await sleep(80);
    await panel.handleMessage({ type: 'pageState', state: typed });
    await panel.handleMessage({ type: 'merge', note: 'looks good' });
    const html = panel.panel.webview.html;
    const block = /<script type="application\/json" id="bw-page-state">(.*?)<\/script>/.exec(html);
    assert.ok(block, 'the redraw embeds the restore state');
    assert.deepStrictEqual(JSON.parse(block[1]), typed);
    assert.ok(html.includes('vscode.setState') && html.includes('vscode.getState'), 'the page script saves and restores through setState');
  });

  test('a change event makes no backend show call beyond the snapshot read', async () => {
    const { panel, reads, state, fire } = openCounting(issue('bw-k5', READY));
    await sleep(80);
    const fresh = reads.fresh;
    const snap = reads.snapshot;
    fire();
    state.current = issue('bw-k5', { ...READY, title: 'Retitled' });
    fire();
    await sleep(80);
    assert.strictEqual(reads.fresh, fresh, 'no fresh show on a change event');
    assert.ok(reads.snapshot > snap, 'the snapshot was read');
    assert.ok(panel.panel.webview.html.includes('Retitled'));
  });
});

suite('decision screen first paint (bw-jgxh): what the bead says at once, the slow reads filling in after', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  const held = <T>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  };
  const bead = issue('bw-fp', { ...READY, title: 'Fast title', parent: 'bw-ep', metadata: { ...READY.metadata, summary: 'Agent summary', billing_mode: 'plan' } });
  const epic = issue('bw-ep', { issueType: 'epic', description: 'Customer value: epic value text\n' });

  function openHeld() {
    const epicRead = held<Issue>();
    const runs = held<string | undefined>();
    const cost = held<readonly Issue[]>();
    const ev = new vscode.EventEmitter<void>();
    const reports: string[] = [];
    const p = DecisionPanel.show(
      bead.id,
      {
        backend: { show: (id) => (id === 'bw-ep' ? epicRead.promise : Promise.resolve(bead)) },
        actions: fakeActions(),
        report: (m) => reports.push(m),
        runsDir: () => runs.promise,
        why: { ...fakeWhy().why, readings: () => [], listIssues: () => cost.promise },
      },
      ev.event,
    );
    panels.push(p);
    return { panel: p, epicRead, runs, cost, html: () => p.panel.webview.html };
  }

  test('the first paint carries the bead\'s title, state and the agent\'s summary while every slow read is held, with a marker for each', async () => {
    const h = openHeld();
    assert.ok(await settledAt(() => h.html().includes('Agent summary'), true), 'summary drawn with nothing released');
    const html = h.html();
    assert.ok(html.includes('Fast title') && html.includes('Ready to merge'), 'title and state');
    assert.ok(html.includes('data-read="epic"') && html.includes('data-read="runs"') && html.includes('data-read="cost"'), 'a marker for each held read');
    assert.ok(html.includes('id="btn-merge"'), 'the form is usable');
  });

  test('releasing each read in turn replaces its marker with its content, and keeps what the user typed', async () => {
    const h = openHeld();
    assert.ok(await settledAt(() => h.html().includes('data-read="epic"'), true));
    // The real page also reports its own (empty) state when it loads, which would overwrite this one: say it again right before each release.
    const type = () => h.panel.handleMessage({ type: 'pageState', state: { scroll: 120, fields: { 'dx-note': 'my typed note' }, checked: [], open: [] } });
    await type();
    h.epicRead.resolve(epic);
    assert.ok(await settledAt(() => h.html().includes('epic value text'), true), 'epic value arrives');
    let html = h.html();
    assert.ok(!html.includes('data-read="epic"') && html.includes('data-read="runs"') && html.includes('data-read="cost"'), 'only the epic marker left');
    assert.ok(html.includes('my typed note'), 'the typed note is restored into the redraw');
    await type();
    h.runs.resolve(undefined);
    assert.ok(await settledAt(() => !h.html().includes('data-read="runs"'), true), 'runs marker replaced');
    assert.ok(h.html().includes('data-read="cost"'));
    await type();
    h.cost.resolve([]);
    assert.ok(await settledAt(() => !h.html().includes('data-read='), true), 'every marker gone');
    html = h.html();
    assert.ok(html.includes('epic value text'), 'epic value kept');
    assert.ok(html.includes('Fast title'), 'title kept');
    assert.ok(html.includes('my typed note'), 'typed note kept');
  });

  test('a read that fails says it could not be read in its own place, and the rest of the form still works', async () => {
    const h = openHeld();
    assert.ok(await settledAt(() => h.html().includes('data-read="runs"'), true));
    h.runs.reject(new Error('runs folder unreadable'));
    assert.ok(await settledAt(() => h.html().includes('Could not read the check runs: runs folder unreadable'), true));
    const html = h.html();
    assert.ok(html.includes('data-read="epic"'), 'the others are still reading');
    assert.ok(html.includes('Agent summary') && html.includes('id="btn-merge"'));
  });
});
