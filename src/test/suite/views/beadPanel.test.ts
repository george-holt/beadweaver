import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BdBackend } from '../../../backend/bdBackend';
import { SnapshotFileReader } from '../../../backend/snapshotFile';
import { Issue, BackendError, IssueBackend } from '../../../backend/types';
import { SnapshotSource } from '../../../dispatch/snapshot';
import { WhyHost } from '../../../views/whyHost';
import { BeadPanel, BeadPanelActionsDeps, BEAD_PANEL_VIEW_TYPE } from '../../../views/beadPanel';
import { IssueActionsBackend } from '../../../views/issueActions';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { pageStateScriptOf, runPageState } from './pageStateHarness';
import { settledAt } from '../waitFor';
import { EXPLANATION, fakeWhy } from './costExplanationFixture';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backendOf = (show: (id: string) => Promise<Issue>): IssueBackend => ({
  list: async () => [], show, ready: async () => [], create: async () => { throw new Error('unused'); },
  addLabel: async () => {}, removeLabel: async () => {}, relabel: async () => {}, setMetadata: async () => {}, update: async () => {}, unsetMetadata: async () => {}, setStatus: async () => {}, defer: async () => {}, undefer: async () => {}, reopen: async () => {}, setPriority: async () => {}, setIssueType: async () => {}, setAssignee: async () => {}, setParent: async () => {}, addDependency: async () => {}, removeDependency: async () => {}, appendNotes: async () => {}, updateText: async () => {}, close: async () => {}, addComment: async () => {}, comments: async () => [], storeCommentsByBead: async () => new Map(), dependents: async () => [], delete: async () => {},
});
/** An `IssueActionsBackend` that records every call, for the save/delete/create message tests. */
function recordingActionsBackend(overrides: Partial<IssueActionsBackend> = {}): { backend: IssueActionsBackend; calls: [string, ...unknown[]][] } {
  const calls: [string, ...unknown[]][] = [];
  const rec = (name: string, fn?: (...args: unknown[]) => unknown) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    return fn ? fn(...args) : undefined;
  };
  const backend: IssueActionsBackend = {
    create: rec('create', overrides.create as never) as IssueActionsBackend['create'],
    setStatus: rec('setStatus') as IssueActionsBackend['setStatus'],
    setPriority: rec('setPriority') as IssueActionsBackend['setPriority'],
    setIssueType: rec('setIssueType') as IssueActionsBackend['setIssueType'],
    setAssignee: rec('setAssignee') as IssueActionsBackend['setAssignee'],
    close: rec('close') as IssueActionsBackend['close'],
    undefer: rec('undefer') as IssueActionsBackend['undefer'],
    reopen: rec('reopen') as IssueActionsBackend['reopen'],
    addComment: rec('addComment', overrides.addComment as never) as IssueActionsBackend['addComment'],
    addLabel: rec('addLabel') as IssueActionsBackend['addLabel'],
    removeLabel: rec('removeLabel') as IssueActionsBackend['removeLabel'],
    setParent: rec('setParent') as IssueActionsBackend['setParent'],
    addDependency: rec('addDependency') as IssueActionsBackend['addDependency'],
    removeDependency: rec('removeDependency') as IssueActionsBackend['removeDependency'],
    dependents: (overrides.dependents as IssueActionsBackend['dependents']) ?? (async () => []),
    delete: rec('delete') as IssueActionsBackend['delete'],
    updateText: rec('updateText') as IssueActionsBackend['updateText'],
    setMetadata: rec('setMetadata') as IssueActionsBackend['setMetadata'],
    unsetMetadata: rec('unsetMetadata') as IssueActionsBackend['unsetMetadata'],
  };
  return { backend, calls };
}
const noopActionsDeps: BeadPanelActionsDeps = { backend: recordingActionsBackend().backend, refresh: () => {} };
const tabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE));
const panels: BeadPanel[] = [];
const show = (id: string, b: IssueBackend | undefined, ev: vscode.Event<void>, actionsDeps: BeadPanelActionsDeps = noopActionsDeps) => {
  const p = BeadPanel.show(id, () => b, ev, actionsDeps);
  panels.push(p);
  return p;
};

suite('BeadPanel', () => {
  // Tabs from an earlier suite still closing would be counted by the tab test below.
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  test('opens one tab per bead; showing the same bead again reuses it', async () => {
    const ev = new vscode.EventEmitter<void>();
    const b = backendOf(async (id) => issue(id));
    const a1 = show('bw-1', b, ev.event);
    const a2 = show('bw-1', b, ev.event);
    show('bw-2', b, ev.event);
    assert.strictEqual(a1, a2);
    assert.strictEqual(await settledAt(() => tabs().length, 2), 2);
  });

  test('lookupBeads answers with id, title, state and type of every bead, and the page does not hold them (bw-vpta)', async () => {
    const ev = new vscode.EventEmitter<void>();
    const why = { ...fakeWhy().why, readings: () => [], listIssues: async () => [issue('bw-ep1', { issueType: 'epic', title: 'Only in the lookup' })] };
    const p = show('bw-lk', backendOf(async (id) => issue(id)), ev.event, { ...noopActionsDeps, why });
    assert.ok(await settledAt(() => p.panel.webview.html.includes('Title bw-lk'), true));
    const sent: unknown[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => Promise<boolean> }).postMessage = async (m) => (sent.push(m), true);
    await p.handleMessage({ type: 'lookupBeads' });
    assert.ok(await settledAt(() => sent.length, 1));
    assert.deepStrictEqual((sent[0] as { beads: unknown }).beads, [{ id: 'bw-ep1', title: 'Only in the lookup', status: 'open', issueType: 'epic' }]);
    assert.ok(!p.panel.webview.html.includes('Only in the lookup'));
  });

  test('Save of a chosen epic and dependency writes the parent and the dependency; an id bd does not know is shown as its error (bw-vpta)', async () => {
    const ev = new vscode.EventEmitter<void>();
    const { backend, calls } = recordingActionsBackend();
    const actions: IssueActionsBackend = {
      ...backend,
      addDependency: async (id, on, type) => {
        if (on === 'bw-none') {
          throw new BackendError('command-failed', `bd dep add failed: no issue found: ${on}`);
        }
        await backend.addDependency(id, on, type);
      },
    };
    const p = show('bw-sv', backendOf(async (id) => issue(id)), ev.event, { backend: actions, refresh: () => {} });
    assert.ok(await settledAt(() => p.panel.webview.html.includes('Title bw-sv'), true));
    const sent: { type?: string; failures?: { message: string }[] }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: never) => Promise<boolean> }).postMessage = async (m) => (sent.push(m), true);
    const fields = { title: 'Title bw-sv', issueType: 'task', priority: 2, status: 'open', assignee: '', description: '', acceptanceCriteria: '', design: '', notes: '', labels: [], parent: 'bw-ep1', dependencies: [{ dependsOnId: 'bw-dep1', type: 'blocks' }] };
    await p.handleMessage({ type: 'save', id: 'bw-sv', mode: 'edit', fields });
    assert.deepStrictEqual(calls, [['setParent', 'bw-sv', 'bw-ep1'], ['addDependency', 'bw-sv', 'bw-dep1', 'blocks']]);
    await p.handleMessage({ type: 'save', id: 'bw-sv', mode: 'edit', fields: { ...fields, parent: '', dependencies: [{ dependsOnId: 'bw-none', type: 'blocks' }] } });
    const result = () => sent.filter((m) => m.type === 'saveResult').at(-1);
    assert.ok(await settledAt(() => (result()?.failures ?? []).length, 1));
    assert.match(result()!.failures![0].message, /no issue found: bw-none/);
  });

  test('renders the bead and re-reads on a change event', async () => {
    const ev = new vscode.EventEmitter<void>();
    let n = 0;
    const p = show('bw-7', backendOf(async (id) => issue(id, { title: `Read ${++n}` })), ev.event);
    await sleep(80);
    assert.ok(p.panel.webview.html.includes('Read 1'));
    ev.fire();
    // A change-event re-render waits for the open form's renderAnswer (bw-eepf), a webview round-trip.
    assert.ok(await settledAt(() => p.panel.webview.html.includes('Read 2'), true));
  });

  test('Open Merge screen and Show Session act on this tab’s bead, whatever id the page posts (bw-sjkr)', async () => {
    const ev = new vscode.EventEmitter<void>();
    const opened: string[] = [];
    const sessions: string[] = [];
    const p = show('bw-9', backendOf(async (id) => issue(id, { labels: ['dispatch-needs-merge'], metadata: { outcome: 'done', summary: 's' } })), ev.event, {
      ...noopActionsDeps,
      result: {
        openDecision: (id) => void opened.push(id),
        showSession: async (id) => {
          sessions.push(id);
          return { shown: true, resumed: false };
        },
      },
    });
    await sleep(80);
    assert.ok(p.panel.webview.html.includes('id="btn-open-decision"'));
    await p.handleMessage({ type: 'openDecision', id: 'bw-other' });
    await p.handleMessage({ type: 'showSession', id: 'bw-other' });
    assert.deepStrictEqual([opened, sessions], [['bw-9'], ['bw-9']]);
  });

  test('a failing read or a missing backend renders a message', async () => {
    const ev = new vscode.EventEmitter<void>();
    const failing = show('bw-8', backendOf(async () => { throw new BackendError('no-workspace', 'x'); }), ev.event);
    const none = show('bw-9', undefined, ev.event);
    await sleep(80);
    assert.ok(failing.panel.webview.html.includes('No Beads workspace'));
    assert.ok(none.panel.webview.html.includes('No folder is open'));
  });

  test('a deleted bead (show rejects command-failed) renders "was deleted", not a throw', async () => {
    const ev = new vscode.EventEmitter<void>();
    const deleted = show('bw-x', backendOf(async (id) => { throw new BackendError('command-failed', `bd show ${id} failed: Issue ${id} not found`); }), ev.event);
    await sleep(80);
    assert.ok(deleted.panel.webview.html.includes('bw-x was deleted'));
  });

  test("the Timeline joins the bead's own test runs from deps.testRuns (bw-ajwn.9)", async () => {
    const ev = new vscode.EventEmitter<void>();
    const asked: string[] = [];
    const deps: BeadPanelActionsDeps = {
      ...noopActionsDeps,
      testRuns: (id) => (asked.push(id), [{ at: '2026-10-27T10:00:05.000Z', durationMs: 5000, tier: 'unit', passed: 8, failed: 1, skipped: 0 }]),
    };
    const p = show('bw-tr', backendOf(async (id) => issue(id)), ev.event, deps);
    assert.ok(await settledAt(() => p.panel.webview.html.includes('Test run'), true));
    assert.deepStrictEqual(asked, ['bw-tr']);
    assert.ok(p.panel.webview.html.includes('tl-outcome-failed'));
  });

  /** A plan-only bead's panel, counting every read of the full bead list it causes, whichever port serves it. */
  const planOnlyPanel = (every: Issue[], open: Issue[] = every) => {
    const reads: string[] = [];
    const plan = issue('bw-plan', { metadata: { billing_mode: 'plan', dispatch_usage: JSON.stringify({ total_cost_usd: 3, input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }) } });
    const backend: IssueBackend = { ...backendOf(async () => plan), list: async () => (reads.push('backend'), open) };
    const why = { ...fakeWhy().why, readings: () => [], listIssues: async () => (reads.push('every'), every) };
    const ev = new vscode.EventEmitter<void>();
    const p = show('bw-plan', backend, ev.event, { ...noopActionsDeps, why });
    return { p, ev, reads };
  };

  test('a plan-only bead reads the full bead list once per redraw (bw-hqqs)', async () => {
    const { p, ev, reads } = planOnlyPanel([]);
    assert.ok(await settledAt(() => p.panel.webview.html.includes('Share of the week'), true));
    assert.strictEqual(reads.length, 1, `on opening: ${reads.join()}`);
    ev.fire();
    assert.ok(await settledAt(() => reads.length >= 2, true));
    await sleep(100);
    assert.strictEqual(reads.length, 2, `after one redraw: ${reads.join()}`);
  });

  test('the comparison with similar beads counts merged ones the open-only list leaves out (bw-hqqs)', async () => {
    const usage = JSON.stringify({ total_cost_usd: 1, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
    const merged = Array.from({ length: 10 }, (_, i) => i).map((n) => issue(`bw-m${n}`, { status: 'closed', metadata: { merged_commit: `c${n}`, dispatch_usage: usage } }));
    const { p } = planOnlyPanel(merged, []);
    assert.ok(await settledAt(() => p.panel.webview.html.includes('3.0× the usual task (10 beads)'), true));
  });

  test('the capacity cost from the shared snapshot equals the one from bd list --all (bw-hqqs)', async () => {
    const at = (hour: number) => `2026-10-20T${hour}:00:00.000Z`;
    const usage = JSON.stringify({ total_cost_usd: 1, input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
    // Finished beads are closed; one running one is open. All four have a recorded run.
    const rows = [10, 11, 12, 13].map((hour) => ({
      id: `bw-r${hour}`, title: 't', status: hour === 13 ? 'open' : 'closed', priority: 2, issue_type: 'task',
      metadata: { dispatch_usage: usage, dispatch_started_at: at(hour), handoff_at: at(hour + 1) },
    }));
    const readings = [10, 11, 12, 13, 14].map((hour, i) => ({
      window: { utilization: 10 + 4 * i, resetsAt: at(23) },
      week: { utilization: 20 + i, resetsAt: '2026-10-25T00:00:00.000Z' },
      observedAt: at(hour),
      sessionId: 'probe',
    }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hqqs-'));
    const file = path.join(dir, 'issues.jsonl');
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
    fs.mkdirSync(path.join(dir, '.beads'));
    const bd = new BdBackend(dir, async () => ({ stdout: JSON.stringify(rows), stderr: '' }));
    const source = new SnapshotSource(() => new SnapshotFileReader(file, bd));
    try {
      const plan = issue('bw-plan', { metadata: { billing_mode: 'plan' } });
      const host = new WhyHost({ ...fakeWhy().why, readings: () => readings, listIssues: () => bd.list() });
      const before = await host.capacityCost(plan);
      const after = await host.capacityCost(plan, () => source.getAll());
      assert.strictEqual(before?.window.basisCount, 4);
      assert.deepStrictEqual(after, before);
      assert.strictEqual((await source.get()).length, 1, 'the open-only list alone would have lost three of the runs');
    } finally {
      source.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('disposing the tab stops listening', async () => {
    const ev = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = show('bw-5', backendOf(async (id) => (calls++, issue(id))), ev.event);
    await sleep(60);
    p.panel.dispose();
    const before = calls;
    ev.fire();
    await sleep(60);
    assert.strictEqual(calls, before);
  });

  test('a change event while the form has unsaved edits does not overwrite the open form', async () => {
    const ev = new vscode.EventEmitter<void>();
    let n = 0;
    const p = show('bw-edit', backendOf(async (id) => issue(id, { title: `Read ${++n}` })), ev.event);
    await sleep(60);
    assert.ok(p.panel.webview.html.includes('>Read 1</textarea>'));
    await p.handleMessage({ type: 'editing', editing: true });
    ev.fire();
    await sleep(60);
    assert.ok(p.panel.webview.html.includes('>Read 1</textarea>'), 'the form still shows what the user had open, not the newer read');
  });
});

/**
 * Counts every `webview.html` assignment and every message posted to the page; a `canRender` is
 * answered `ok` at once, as an idle form would, so a background re-render that asks always lands.
 */
function watchPage(p: BeadPanel): { htmlSets: () => number; posted: { type?: unknown }[] } {
  let html = p.panel.webview.html;
  let sets = 0;
  const posted: { type?: unknown; seq?: unknown }[] = [];
  Object.defineProperty(p.panel.webview, 'html', {
    configurable: true,
    get: () => html,
    set: (v: string) => {
      sets += 1;
      html = v;
    },
  });
  (p.panel.webview as unknown as { postMessage: (m: unknown) => Promise<boolean> }).postMessage = async (m: unknown) => {
    const msg = m as { type?: unknown; seq?: unknown };
    posted.push(msg);
    if (msg.type === 'canRender') {
      void p.handleMessage({ type: 'renderAnswer', seq: msg.seq, ok: true });
    }
    return true;
  };
  return { htmlSets: () => sets, posted };
}

suite('BeadPanel: a background change event redraws only when the bead changed (bw-zuwr)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  test('AC1: a change event whose fresh read is identical to what is shown does not replace the page', async () => {
    const ev = new vscode.EventEmitter<void>();
    const p = show('bw-same', backendOf(async (id) => issue(id, { description: 'unchanged' })), ev.event);
    await sleep(80);
    const w = watchPage(p);
    ev.fire();
    ev.fire();
    await sleep(80);
    assert.strictEqual(w.htmlSets(), 0, 'webview.html was not replaced');
    assert.ok(!w.posted.some((m) => m.type === 'canRender'), JSON.stringify(w.posted));
  });

  test('AC2: a change event where the bead did change still re-renders the panel', async () => {
    const ev = new vscode.EventEmitter<void>();
    let title = 'Before';
    const p = show('bw-diff', backendOf(async (id) => issue(id, { title })), ev.event);
    await sleep(80);
    const w = watchPage(p);
    title = 'After';
    ev.fire();
    await sleep(80);
    assert.strictEqual(w.htmlSets(), 1);
    assert.ok(p.panel.webview.html.includes('>After</textarea>'));
  });

  test('AC2: a change only in what the page shows beyond the fields (a new comment) still re-renders', async () => {
    const ev = new vscode.EventEmitter<void>();
    let comments: { id: string; text: string }[] = [];
    const b = { ...backendOf(async (id) => issue(id)), comments: async () => comments } as unknown as IssueBackend;
    const p = show('bw-cmt', b, ev.event);
    await sleep(80);
    const w = watchPage(p);
    comments = [{ id: '1', text: 'a new comment' }];
    ev.fire();
    await sleep(80);
    assert.strictEqual(w.htmlSets(), 1);
    assert.ok(p.panel.webview.html.includes('a new comment'));
  });

  test('AC4: with unsaved edits, an unchanged read shows no "changed elsewhere" banner; a changed one still does', async () => {
    const ev = new vscode.EventEmitter<void>();
    let title = 'Same';
    const p = show('bw-ed', backendOf(async (id) => issue(id, { title })), ev.event);
    await sleep(80);
    const w = watchPage(p);
    await p.handleMessage({ type: 'editing', editing: true });
    ev.fire();
    await sleep(60);
    assert.ok(!w.posted.some((m) => m.type === 'updated'), JSON.stringify(w.posted));
    title = 'Changed';
    ev.fire();
    await sleep(60);
    assert.ok(w.posted.some((m) => m.type === 'updated'), JSON.stringify(w.posted));
    assert.strictEqual(w.htmlSets(), 0, 'the edited form is never replaced');
  });
});

/** A minimal, valid `BeadFormFields`-shaped submission; tests override only what they care about. */
const FIELDS = {
  title: 'Title bw-s',
  issueType: 'task',
  priority: 2,
  status: 'open',
  assignee: '',
  description: '',
  acceptanceCriteria: '',
  design: '',
  notes: '',
  labels: [] as string[],
  parent: '',
  dependencies: [] as { dependsOnId: string; type: string }[],
};

suite('BeadPanel save/delete/create messages (bw-yzwf.11)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  test('save: a touched field becomes one write, applied through IssueActions', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id, { title: 'Old title' }));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, title: 'New title' } });
    assert.ok(calls.some((c) => c[0] === 'updateText' && c[2] === 'title' && c[3] === 'New title'), JSON.stringify(calls));
  });

  test('save: an untouched field is never written, even if it differs from the fixture default', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id, { title: 'Title bw-s', priority: 4 }));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, priority: 4 } });
    assert.deepStrictEqual(calls, []);
  });

  test('save: a judgment is written as bead metadata, and the re-judgment is stamped (bw-1wr.16)', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id, { title: 'Title bw-s' }));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, value: '4', size: '2' } });
    assert.deepStrictEqual(calls.filter((c) => c[0] === 'setMetadata' && c[2] !== 'judged_at').map((c) => c.slice(1)), [['bw-s', 'rank_value', '4'], ['bw-s', 'rank_size', '2']]);
    assert.ok(calls.some((c) => c[0] === 'setMetadata' && c[2] === 'judged_at'), 'judged_at stamped');
  });

  test('save: untouched inherited judgments write nothing, and an out-of-range one is refused (bw-1wr.16)', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const epic = issue('bw-ep', { issueType: 'epic', metadata: { rank_value: '5' } });
    const b = backendOf(async (id) => (id === 'bw-ep' ? epic : issue(id, { title: 'Title bw-s', parent: 'bw-ep' })));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    assert.ok(p.panel.webview.html.includes('inherited 5'), 'the epic\'s value is shown as inherited');
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, parent: 'bw-ep', value: '' } });
    assert.deepStrictEqual(calls, []);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, parent: 'bw-ep', value: '9' } });
    assert.deepStrictEqual(calls, []);
  });

  test('save: a field changed both in the form and in the store is a conflict, not a write; an unrelated field still saves', async () => {
    const ev = new vscode.EventEmitter<void>();
    let reads = 0;
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => {
      reads += 1;
      // First read (initial render) returns the baseline; every read after that (the save's fresh read) reflects an external change.
      return issue(id, { title: 'Title bw-s', notes: reads === 1 ? 'original' : 'changed elsewhere' });
    });
    const p = show('bw-s', b, ev.event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: unknown[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, notes: 'written in the form', title: 'New title' } });
    assert.ok(!calls.some((c) => c[0] === 'updateText' && c[2] === 'notes'), 'the conflicting field is not written');
    assert.deepStrictEqual(calls.find((c) => c[0] === 'updateText' && c[2] === 'title'), ['updateText', 'bw-s', 'title', 'New title'], 'the unrelated field still saves, with the form\'s value');
    const result = posted.find((m): m is { type: string; conflicts: { field: string }[] } => (m as { type?: unknown }).type === 'saveResult');
    assert.deepStrictEqual(result?.conflicts.map((c) => c.field), ['notes'], JSON.stringify(posted));
  });

  test('delete: the dependents/children confirm round-trips through the webview, then deletes', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({ dependents: async () => [{ id: 'bw-child', type: 'parent-child' }] });
    const b = backendOf(async (id) => issue(id));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: { type?: unknown; requestId?: unknown }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m as { type?: unknown });
    const pending = p.handleMessage({ type: 'delete', id: 'bw-s' });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    assert.ok(confirm, 'a confirm was posted for the dependents warning');
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: true });
    await pending;
    assert.deepStrictEqual(calls.filter((c) => c[0] === 'delete'), [['delete', 'bw-s']], JSON.stringify(calls));
  });

  test('delete: declining the confirm deletes nothing', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: { type?: unknown; requestId?: unknown }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m as { type?: unknown });
    const pending = p.handleMessage({ type: 'delete', id: 'bw-s' });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: false });
    await pending;
    assert.ok(!calls.some((c) => c[0] === 'delete'));
  });

  test('create: Save posts a create input built from the form, through IssueActions.create', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({
      create: async (input) => ({ id: 'bw-new', title: (input as { title: string }).title, status: 'open', priority: 2, issueType: 'task', dependencies: [] }),
    });
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: 'A brand new bead', labels: ['x'] } });
    const created = calls.find((c) => c[0] === 'create');
    assert.ok(created, JSON.stringify(calls));
    assert.deepStrictEqual(created![1], { title: 'A brand new bead', issueType: 'task', priority: 2, description: undefined, parent: undefined, labels: ['x'], acceptanceCriteria: undefined });
  });

  test('create: New Child Bead…\'s locked parent is used even though the field is disabled in the form', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({
      create: async (input) => ({ id: 'bw-new', title: (input as { title: string }).title, status: 'open', priority: 2, issueType: 'task', dependencies: [] }),
    });
    const p = BeadPanel.showCreate(
      () => backendOf(async (id) => issue(id)),
      new vscode.EventEmitter<void>().event,
      { backend: actionsBackend, refresh: () => {} },
      { parent: 'bw-epic', parentLocked: true },
    );
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: 'A child bead', parent: '' } });
    const created = calls.find((c) => c[0] === 'create');
    assert.strictEqual((created![1] as { parent?: string }).parent, 'bw-epic');
  });

  test('create: a blank title is refused without calling create', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: '   ' } });
    assert.ok(!calls.some((c) => c[0] === 'create'));
  });

  test('create: a failed save does not clear the editing guard, so an unrelated change event cannot wipe the form afterward', async () => {
    const { backend: actionsBackend } = recordingActionsBackend();
    const ev = new vscode.EventEmitter<void>();
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), ev.event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await sleep(60); // the first render reads the known labels (bw-mxvu), so it lands a tick after show
    await p.handleMessage({ type: 'editing', editing: true });
    const htmlBefore = p.panel.webview.html;
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: '   ' } }); // refused: blank title
    ev.fire();
    await sleep(60);
    assert.strictEqual(p.panel.webview.html, htmlBefore, 'the create form was not re-rendered out from under the user');
  });
});

suite('BeadPanel: add a comment from the panel (bw-yzwf.12)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  const capture = (p: BeadPanel) => {
    const posted: { type?: unknown; requestId?: unknown; message?: unknown; reloaded?: unknown }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m as { type?: unknown });
    return posted;
  };

  test('AC1/AC4: addComment writes the draft verbatim through IssueActions, re-renders, and reports it added', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    let reads = 0;
    const p = show('bw-c', backendOf(async (id) => (reads++, issue(id))), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted = capture(p);
    const readsBefore = reads;
    const text = `it's "quoted"; $(rm -rf /) & | > \`x\`\nsecond line`;
    await p.handleMessage({ type: 'addComment', id: 'bw-c', text, formDirty: false });
    assert.deepStrictEqual(calls, [['addComment', 'bw-c', text]]);
    assert.ok(reads >= readsBefore + 2, 'a fresh read before the write, and a re-render after it');
    assert.ok(posted.some((m) => m.type === 'commentAdded' && m.reloaded === true), JSON.stringify(posted));
  });

  test('AC1: a blank draft is refused with an in-form error, and nothing is written', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = show('bw-c', backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted = capture(p);
    await p.handleMessage({ type: 'addComment', id: 'bw-c', text: '   ', formDirty: false });
    assert.deepStrictEqual(calls, []);
    assert.ok(posted.some((m) => m.type === 'error' && m.message === 'Comment is required'), JSON.stringify(posted));
  });

  test('AC5: a bead a live Claude session owns asks the in-form confirm first; declining writes nothing', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = show('bw-c', backendOf(async (id) => issue(id, { metadata: { claude_session_id: 'sess-1' } })), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted = capture(p);
    const pending = p.handleMessage({ type: 'addComment', id: 'bw-c', text: 'hi', formDirty: false });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    assert.ok(confirm && String(confirm.message).includes('live Claude session (sess-1)'), JSON.stringify(posted));
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: false });
    await pending;
    assert.deepStrictEqual(calls, []);
    assert.ok(!posted.some((m) => m.type === 'commentAdded'));
  });

  test('AC5: confirming the live-session guard adds the comment', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = show('bw-c', backendOf(async (id) => issue(id, { metadata: { claude_session_id: 'sess-1' } })), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted = capture(p);
    const pending = p.handleMessage({ type: 'addComment', id: 'bw-c', text: 'hi', formDirty: false });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: true });
    await pending;
    assert.deepStrictEqual(calls, [['addComment', 'bw-c', 'hi']]);
  });

  test('unsaved field edits survive adding a comment: the page is not replaced, and says so', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = show('bw-c', backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const w = watchPage(p);
    await p.handleMessage({ type: 'editing', editing: true });
    await p.handleMessage({ type: 'addComment', id: 'bw-c', text: 'hi', formDirty: true });
    assert.deepStrictEqual(calls, [['addComment', 'bw-c', 'hi']]);
    assert.strictEqual(w.htmlSets(), 0, 'the edited form is never replaced');
    assert.ok(w.posted.some((m) => m.type === 'commentAdded' && (m as { reloaded?: unknown }).reloaded === false), JSON.stringify(w.posted));
  });

  test('a message for another bead id, or a failed write, adds nothing and reports the failure', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({ addComment: async () => { throw new BackendError('command-failed', 'bd comments add failed'); } } as Partial<IssueActionsBackend>);
    const p = show('bw-c', backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted = capture(p);
    await p.handleMessage({ type: 'addComment', id: 'bw-other', text: 'hi', formDirty: false });
    assert.deepStrictEqual(calls, []);
    await p.handleMessage({ type: 'addComment', id: 'bw-c', text: 'hi', formDirty: false });
    assert.ok(posted.some((m) => m.type === 'error'), JSON.stringify(posted));
    assert.ok(!posted.some((m) => m.type === 'commentAdded'));
  });
});

suite('BeadPanel: explain cost (bw-uzkw.4)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  test('explain cost AC2: the bead panel launches exactly one session and refreshes to the explanation when the metadata appears', async () => {
    const bead = issue('bw-e1', { metadata: { claude_session_id: 'sess-a' } });
    const { why, calls } = fakeWhy();
    const ev = new vscode.EventEmitter<void>();
    const p = show('bw-e1', backendOf(async () => bead), ev.event, { ...noopActionsDeps, why });
    assert.ok(await settledAt(() => p.panel.webview.html.includes('id="btn-explain-cost"'), true));
    await p.handleMessage({ type: 'explainCost' });
    assert.deepStrictEqual(calls, ['explainCost bw-e1']);
    bead.metadata = { cost_explanation: JSON.stringify(EXPLANATION) };
    ev.fire();
    assert.ok(await settledAt(() => p.panel.webview.html.includes('>opinion</span>'), true));
    await p.handleMessage({ type: 'openCause', index: 1 });
    assert.deepStrictEqual(calls, ['explainCost bw-e1', 'open bw-e1 sess-b 1']);
  });

  test('explain cost AC3: the bead panel shows a refused launch on its one "No explanation" line', async () => {
    const { why } = fakeWhy({ launched: false, reason: 'session-shown', message: "bw-e2's session is already open in a terminal or a VS Code Claude window" });
    const p = show('bw-e2', backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { ...noopActionsDeps, why });
    await sleep(80);
    await p.handleMessage({ type: 'explainCost' });
    assert.ok(await settledAt(() => p.panel.webview.html.includes('No explanation: bw-e2&#39;s session is already open'), true));
  });
});

suite('full-page views keep your place: Bead panel', () => {
  test('the page includes the page-state script and restores a saved scroll and open-details set, but never typed values', () => {
    const script = pageStateScriptOf(renderBeadPanel({ kind: 'bead', issue: issue('bw-p') }, 'n0nce'));
    assert.ok(script, 'page-state script present');
    assert.ok(script.includes('const INPUTS = false'), "form fields are the store's data, not restored");
    const r = runPageState(script, { fields: { title: 'stale' }, checked: [], open: [0], scroll: 55 }, [false]);
    assert.strictEqual(r.scrolledTo, 55);
    assert.deepStrictEqual(r.opened, [true]);
  });
});
