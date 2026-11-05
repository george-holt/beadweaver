import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { BackendError, Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { setPaintListener } from '../../../metrics/paintTrace';
import { modelReader, setStateLatency, StateLatency, StateViewRegistration, stateDigestFor } from '../../../metrics/stateLatency';
import { configureTrace, TraceEvent } from '../../../metrics/trace';
import { LatencyTreeProvider, TreeExpansion } from '../../../metrics/treeLatency';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { DispatchStripProvider } from '../../../views/dispatchStrip';
import { activeBeadsTree, epicsTree } from '../../../views/dispatchTrees';
import { IssuesListPanel } from '../../../views/issuesListPanel';
import { activeBeadsStateView, epicsStateView, panelStateViews, treeModelReader, treeRowDigest } from '../../../views/stateViews';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { bead } from '../dispatch/model/fixture';

/**
 * bw-pjwd.5: Sling, Hold and Release hold are timed until every visible view shows the new state. The suite wires its
 * own recorder exactly as `activate` does (the extension's bundle is another module copy), around the real Dispatch
 * panel, the real Issues list, the real strip provider (on a fake view that acks what it is sent, as a page does) and
 * the real Active Beads and Epics providers (a fake TreeView, and a loop that fetches rows the way VS Code does).
 */

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let diagnose: () => unknown = () => undefined;
async function until(what: string, read: () => boolean, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!read()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}: ${JSON.stringify(diagnose())}`);
    }
    await sleep(20);
  }
}

function captureCommands(): { handler(id: string): (...args: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...args: any[]) => unknown) => {
    handlers.set(id, fn);
    return { dispose: () => handlers.delete(id) };
  };
  return {
    handler: (id) => handlers.get(id)!,
    restore: () => {
      (vscode.commands as any).registerCommand = original;
    },
  };
}

/** The write that bd refuses: exit 1. */
class FailingBackend extends FakeIssueBackend {
  async addLabel(): Promise<void> {
    throw new BackendError('command-failed', 'bd exited with code 1');
  }
}

interface RigOptions {
  backend?: FakeIssueBackend;
  /** What the sling does: start a session (the default) or report success and change nothing. */
  launch?: 'session' | 'nothing';
  dispatch?: boolean;
  strip?: boolean;
  issues?: boolean | { exclude: string };
  /** Put a text editor over the Dispatch panel's tab so it is a background tab. */
  hideDispatch?: boolean;
}

async function rig(opts: RigOptions = {}) {
  const backend = opts.backend ?? new FakeIssueBackend();
  backend.seed(bead('bw-a'));
  const live = new Set<string>();
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...live], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const pending = new PendingActions();
  const samples: LatencySample[] = [];
  const recorder = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined } });
  let registrations: readonly StateViewRegistration[] = [];
  const state = new StateLatency(recorder, () => registrations);
  setStateLatency(state);
  diagnose = () => recorder.waiting();
  setPaintListener((e) => state.onPaint(e.panel, e.digest));
  const subs: vscode.Disposable[] = [
    store.onDidChange(() => pending.resolveAgainst((id) => store.model?.items.find((i) => i.id === id)?.state)),
    store.onDidChange(() => (store.model ? state.snapshot(modelReader(store.model.items)) : undefined)),
  ];

  // The views.
  const stateChanged = new vscode.EventEmitter<void>();
  subs.push(store.onDidChange(() => stateChanged.fire()), stateChanged);
  const stateOf = (id: string) => store.model?.items.find((i) => i.id === id)?.state;
  const flagsOf = (id: string) => {
    const item = store.model?.items.find((i) => i.id === id);
    return item ? { held: Boolean(item.onHold), session: item.session } : undefined;
  };
  let group = 1;
  if (opts.dispatch !== false) {
    const deps: DispatchPanelDeps = {
      store,
      extensionUri: vscode.Uri.file(ROOT),
      execute: async () => undefined,
      reveal: async () => true,
      reorder: async () => ({ ok: true }),
      lastLookAt: { get: () => undefined, set: () => undefined },
      output: { error: () => undefined, show: () => undefined },
      warn: async () => undefined,
    };
    const panel = DispatchPanel.show(deps);
    let ready = 0;
    const handle = panel.handleMessage.bind(panel);
    panel.handleMessage = async (m: unknown) => {
      ready += (m as { type?: unknown } | null)?.type === 'ready' ? 1 : 0;
      return handle(m);
    };
    await until("the Dispatch page's ready", () => ready > 0);
    if (opts.hideDispatch) {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: 'over the Dispatch tab' }), { viewColumn: vscode.ViewColumn.Active, preview: false });
    } else {
      group++;
      await vscode.commands.executeCommand('workbench.action.newGroupRight');
    }
  }
  if (opts.issues !== false && !opts.hideDispatch) {
    const exclude = typeof opts.issues === 'object' ? opts.issues.exclude : undefined;
    const panel = IssuesListPanel.show(async () => (await backend.list()).filter((i) => i.id !== exclude), stateChanged.event, stateOf, undefined, flagsOf);
    await until('the Issues list page', () => panel.panel.webview.html.includes('bwPaintAck'));
  }
  void group;

  // The strip, on a fake view that acks each message it is sent.
  const strip = new DispatchStripProvider({ store, extensionUri: vscode.Uri.file(ROOT) });
  const stripListeners: Array<(m: unknown) => unknown> = [];
  const stripView = {
    visible: true,
    webview: {
      options: {},
      html: '',
      cspSource: 'csp',
      asWebviewUri: (u: vscode.Uri) => u,
      onDidReceiveMessage: (l: (m: unknown) => unknown) => (stripListeners.push(l), { dispose: () => undefined }),
      postMessage: async (m: { bwPaintId?: string }) => {
        if (m.bwPaintId) {
          setTimeout(() => stripListeners.forEach((l) => l({ type: 'bwPaintAck', id: m.bwPaintId })), 5);
        }
        return true;
      },
    },
    onDidDispose: () => ({ dispose: () => undefined }),
  };
  if (opts.strip !== false) {
    strip.resolveWebviewView(stripView as unknown as vscode.WebviewView);
    // The page loads: it acks its html, as a real one does.
    const htmlId = /\}\)\(window,"([^"]+)"\)/.exec(stripView.webview.html)?.[1];
    stripListeners.forEach((l) => l({ type: 'bwPaintAck', id: htmlId }));
    await strip.handleMessage({ type: 'ready' });
  }

  // The sidebar trees, fetched the way VS Code fetches them after a change.
  const activeBeads = activeBeadsTree(store, undefined, pending);
  const epics = epicsTree(store, pending);
  const content = () => stateDigestFor(treeModelReader(() => store.model, pending));
  const activeObserved = new LatencyTreeProvider<any, vscode.TreeItem>(activeBeads, recorder, 'activeBeads', treeRowDigest(() => store.model, pending), content);
  const epicsObserved = new LatencyTreeProvider<any, vscode.TreeItem>(epics, recorder, 'epics', treeRowDigest(() => store.model, pending), content);
  const fakeView = () => {
    const expand = new vscode.EventEmitter<{ element: any }>();
    const collapse = new vscode.EventEmitter<{ element: any }>();
    return { visible: true, onDidChangeVisibility: new vscode.EventEmitter<unknown>().event, onDidExpandElement: expand.event, onDidCollapseElement: collapse.event, expand, collapse };
  };
  const activeView = fakeView();
  const epicsView = fakeView();
  const activeExpansion = new TreeExpansion<any>(activeView, (n) => n.id ?? '', (id) => id !== 'active.done');
  const epicsExpansion = new TreeExpansion<any>(epicsView, (n) => n.id ?? `band.${n.label ?? ''}`, (id) => id.startsWith('band.'));
  const expandedIds = new Set<string>();
  const fetch = (provider: LatencyTreeProvider<any, vscode.TreeItem>, expanded: (id: string) => boolean) => {
    const walk = (nodes: any[] | null | undefined | Thenable<any>) => {
      for (const n of (nodes as any[]) ?? []) {
        const item = provider.getTreeItem(n) as vscode.TreeItem;
        if (item.collapsibleState === vscode.TreeItemCollapsibleState.Expanded || (item.id !== undefined && expandedIds.has(item.id)) || expanded(item.id ?? '')) {
          walk(provider.getChildren(n));
        }
      }
    };
    walk(provider.getChildren());
  };
  subs.push(
    store.onDidChange(() =>
      setTimeout(() => {
        fetch(activeObserved, (id) => activeExpansion.expanded(id));
        fetch(epicsObserved, (id) => epicsExpansion.expanded(id));
      }, 5),
    ),
    pending.onDidChange(() => setTimeout(() => (fetch(activeObserved, (id) => activeExpansion.expanded(id)), fetch(epicsObserved, (id) => epicsExpansion.expanded(id))), 5)),
    activeBeads,
    epics,
    activeObserved,
    epicsObserved,
    activeExpansion,
    epicsExpansion,
  );
  registrations = [
    ...panelStateViews(() => strip),
    activeBeadsStateView(
      (id) => activeBeads.find(id),
      (id) => {
        const n = activeBeads.find(id);
        const p = n ? activeBeads.getParent(n) : undefined;
        return p && 'id' in p ? p.id : undefined;
      },
      activeExpansion,
    ),
    epicsStateView(() => store.model, epicsExpansion),
  ];

  // The commands.
  const launcher = {
    launch: async (id: string): Promise<LaunchResult> => {
      await sleep(50); // a bd write takes a moment: long enough for the rows to show "Starting…" first
      if ((opts.launch ?? 'session') === 'session') {
        await backend.addLabel(id, 'dispatch-running');
        live.add(id);
      }
      return { launched: true };
    },
  };
  const actions = new DispatchActions({
    launcher: launcher as never,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => store.model,
    verify: async () => undefined,
    refresh: () => void store.refresh(),
    epicBaseline: () => new Map(),
  });
  const deps = {
    store,
    actions,
    pending,
    stateLatency: state,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh: () => void store.refresh(),
    openDiff: async () => ({ ok: true }),
    showReview: async () => undefined,
    openDecision: () => undefined,
    openOutput: async () => undefined,
    copy: async () => undefined,
    readClipboard: async () => '',
    peek: () => undefined,
    spotlight: () => undefined,
    openSlingPreview: async () => undefined,
  } as unknown as CommandDeps;
  const capture = captureCommands();
  let commands: vscode.Disposable[];
  try {
    commands = registerDispatchCommands(deps);
  } finally {
    capture.restore();
  }
  const command = (name: string) => capture.handler(`beadweaver.${name}`);
  return {
    backend,
    store,
    samples,
    command,
    expandNoEpic: () => {
      expandedIds.add('noEpic');
      epicsView.expand.fire({ element: { id: 'noEpic' } });
    },
    dispose: () => {
      setStateLatency(undefined);
      setPaintListener(undefined);
      [...subs, ...commands].forEach((d) => d.dispose());
      strip.dispose();
    },
  };
}

const closeAll = async () => {
  DispatchPanel.current?.panel.dispose();
  IssuesListPanel.current?.panel.dispose();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await sleep(50);
};

const VIEWS = ['activeBeads', 'dispatch', 'dispatchStrip', 'epics', 'issuesList'];

suite('sling latency (bw-pjwd.5)', function () {
  this.timeout(120000);
  let r: Awaited<ReturnType<typeof rig>> | undefined;
  teardown(async () => {
    r?.dispose();
    r = undefined;
    configureTrace(undefined);
    await closeAll();
  });

  test('AC1: sling latency: one sample names every visible view with its own time; the overall time is the slowest; perceived <= actual; completed is recorded when the session is running', async () => {
    r = await rig();
    r.expandNoEpic();
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the sling sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.strictEqual(s.action, 'beadweaver.launchBead');
    assert.strictEqual(s.class, 'bd write');
    assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
    assert.strictEqual(s.beadId, 'bw-a');
    assert.deepStrictEqual(s.views.map((v) => v.view).sort(), VIEWS);
    for (const v of s.views) {
      assert.ok(v.actualMs !== undefined && v.perceivedMs !== undefined, `${v.view} has its own time: ${JSON.stringify(v)}`);
      assert.ok(v.perceivedMs! <= v.actualMs!, `${v.view} perceived <= actual`);
    }
    assert.strictEqual(s.marks.actual.shownMs, Math.max(...s.views.map((v) => v.actualMs!)), 'the overall time is the slowest view');
    assert.strictEqual(s.slowestView, s.views.find((v) => v.actualMs === s.marks.actual.shownMs)?.view);
    assert.ok(s.marks.perceived.shownMs! <= s.marks.actual.shownMs!, 'perceived <= actual overall');
    assert.ok(s.marks.actual.completedMs !== undefined, 'the completed mark: a session is running');
    assert.deepStrictEqual(
      s.views.filter((v) => v.view === 'activeBeads' || v.view === 'epics').map((v) => v.arrival),
      ['paint', 'paint'],
      'a visible tree row arrives by its fetch',
    );
    assert.ok(s.views.filter((v) => v.view === 'activeBeads' || v.view === 'epics').every((v) => (v as { proxy?: boolean }).proxy === true));
    assert.strictEqual(s.proxy, true);
  });

  test('AC2: sling latency: Hold and Release hold hold the same', async () => {
    r = await rig();
    r.expandNoEpic();
    for (const [name, n] of [
      ['holdBead', 1],
      ['releaseHoldBead', 2],
    ] as const) {
      await r.command(name)({ id: 'bw-a' });
      await until(`the ${name} sample`, () => r!.samples.length === n);
      const s: LatencySample = r!.samples[n - 1];
      assert.strictEqual(s.action, `beadweaver.${name}`);
      assert.strictEqual(s.class, 'bd write');
      assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
      // A ready bead is not listed by Active Beads: that tree is not a view of Hold.
      assert.deepStrictEqual(s.views.map((v) => v.view).sort(), VIEWS.filter((v) => v !== 'activeBeads'));
      for (const v of s.views) {
        assert.ok(v.actualMs !== undefined && v.perceivedMs !== undefined && v.perceivedMs <= v.actualMs, `${v.view}: ${JSON.stringify(v)}`);
      }
      assert.strictEqual(s.marks.actual.shownMs, Math.max(...s.views.map((v) => v.actualMs!)));
      assert.ok(s.marks.perceived.shownMs! <= s.marks.actual.shownMs!);
      assert.strictEqual(s.marks.actual.completedMs, undefined, 'only Sling gets a completed mark');
    }
  });

  /** Counts the pages built and the messages posted to each panel (the renders), by trace spans. */
  const renderCounts = (events: TraceEvent[]) => ({
    dispatchBuilds: events.filter((e) => e.cat === 'view' && e.name === 'build dispatch').length,
    issuesBuilds: events.filter((e) => e.cat === 'view' && e.name === 'build issuesList').length,
    dispatchPosts: events.filter((e) => e.cat === 'paint' && e.ph === 'b' && e.args?.panel === 'dispatch' && e.args?.kind === 'post').length,
  });

  test('AC3: sling latency: a Dispatch panel in a background tab arrives at its model; its render count is unchanged by latency', async () => {
    const run = async (latency: boolean) => {
      const events: TraceEvent[] = [];
      configureTrace({ write: (e) => events.push(e) });
      r = await rig({ hideDispatch: true });
      if (!latency) {
        setStateLatency(undefined);
      }
      assert.strictEqual(DispatchPanel.current?.panel.visible, false, 'the Dispatch tab is in the background');
      const before = renderCounts(events);
      await r.command('launchBead')({ id: 'bw-a' });
      if (latency) {
        await until('the sling sample', () => r!.samples.length === 1);
      } else {
        await sleep(1500);
      }
      await sleep(300);
      const counts = renderCounts(events);
      const sample = r.samples[0];
      r.dispose();
      r = undefined;
      configureTrace(undefined);
      await closeAll();
      return { counts: { dispatchBuilds: counts.dispatchBuilds - before.dispatchBuilds, dispatchPosts: counts.dispatchPosts - before.dispatchPosts }, sample };
    };
    const on = await run(true);
    assert.strictEqual(on.sample.views.find((v) => v.view === 'dispatch')?.arrival, 'model', JSON.stringify(on.sample.views));
    assert.ok(on.sample.views.find((v) => v.view === 'dispatch')?.actualMs !== undefined);
    const off = await run(false);
    assert.strictEqual(off.sample, undefined, 'with latency off nothing is recorded');
    assert.deepStrictEqual(on.counts, off.counts, 'the Dispatch panel renders exactly as often with latency on');
  });

  test('AC3: sling latency: a bead whose Issues list row is outside the rendered table arrives at its model; its render count is unchanged by latency', async () => {
    const run = async (latency: boolean) => {
      const events: TraceEvent[] = [];
      configureTrace({ write: (e) => events.push(e) });
      r = await rig({ issues: { exclude: 'bw-a' }, strip: false });
      if (!latency) {
        setStateLatency(undefined);
      }
      assert.strictEqual(IssuesListPanel.current?.hasRow('bw-a'), false);
      const before = renderCounts(events);
      await r.command('launchBead')({ id: 'bw-a' });
      if (latency) {
        await until('the sling sample', () => r!.samples.length === 1);
      } else {
        await sleep(1500);
      }
      await sleep(300);
      const counts = renderCounts(events);
      const sample = r.samples[0];
      r.dispose();
      r = undefined;
      configureTrace(undefined);
      await closeAll();
      return { issuesBuilds: counts.issuesBuilds - before.issuesBuilds, sample };
    };
    const on = await run(true);
    const issues = on.sample.views.find((v) => v.view === 'issuesList');
    assert.strictEqual(issues?.arrival, 'model', JSON.stringify(on.sample.views));
    assert.ok(issues.actualMs !== undefined);
    const off = await run(false);
    assert.strictEqual(on.issuesBuilds, off.issuesBuilds, 'the Issues list renders exactly as often with latency on');
  });

  test('AC4: sling latency: a bd failure writes outcome failed once the failure is shown', async () => {
    const shown: string[] = [];
    const original = vscode.window.showErrorMessage;
    (vscode.window as any).showErrorMessage = (m: string) => (shown.push(m), Promise.resolve(undefined));
    try {
      r = await rig({ backend: new FailingBackend() });
      await r.command('holdBead')({ id: 'bw-a' });
      await until('the failed sample', () => r!.samples.length === 1);
      const s = r.samples[0];
      assert.strictEqual(s.outcome, 'failed');
      assert.ok(s.reason?.includes('bd exited with code 1'), s.reason);
      assert.strictEqual(shown.length, 1, 'the failure was shown');
      assert.ok(s.marks.actual.failedMs !== undefined);
    } finally {
      (vscode.window as any).showErrorMessage = original;
    }
  });

  test('AC4: sling latency: an optimistic state contradicted by the next snapshot writes outcome reverted', async () => {
    r = await rig({ launch: 'nothing' });
    r.expandNoEpic();
    // The launch reports success and changes nothing: the row shows "Starting…" and the snapshot says it is still ready.
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the reverted sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.strictEqual(s.outcome, 'reverted', JSON.stringify(s));
    assert.ok(s.marks.perceived.shownMs !== undefined || s.views.some((v) => v.perceivedMs !== undefined), 'the optimistic content was shown');
    assert.ok(s.marks.actual.contradictedMs !== undefined);
  });
});
