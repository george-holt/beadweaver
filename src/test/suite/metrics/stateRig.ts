/** The Sling/Hold rig of bw-pjwd.5 (stateLatency.test.ts), shared with the latency bench (bw-pjwd.7). */
import * as path from 'path';
import * as vscode from 'vscode';
import { BackendError, Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { SlingProgressBroadcaster } from '../../../dispatch/slingProgress';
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

export const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
export const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs a workbench command the VS Code window must answer, failing after `timeoutMs` instead of waiting forever (bw-gtwj:
 * on the hosted macOS runner the bench hung silently in these calls until the CI step was killed).
 */
export async function windowCommand(id: string, timeoutMs = 30000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the VS Code window did not answer ${id} within ${timeoutMs / 1000}s (window focused: ${vscode.window.state.focused})`)),
      timeoutMs,
    );
  });
  try {
    await Promise.race([vscode.commands.executeCommand(id), late]);
  } finally {
    clearTimeout(timer);
  }
}

let diagnose: () => unknown = () => undefined;
export async function until(what: string, read: () => boolean, timeoutMs = 20000): Promise<void> {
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

let probedWebview = false;

/**
 * bw-bygh: when the Dispatch page never reports ready, open a second page that logs what runs in a webview on this machine:
 * whether an inline script runs, whether dispatch.js loads, and every error or CSP violation, posted back as messages.
 * Once per run (the first failure), about 8 s. The answer goes into the failure message, which the CI log keeps.
 */
async function probeWebview(): Promise<string> {
  if (probedWebview) {
    return 'webview probe: done on an earlier failure';
  }
  probedWebview = true;
  const root = vscode.Uri.joinPath(vscode.Uri.file(ROOT), 'dist', 'webview');
  const panel = vscode.window.createWebviewPanel('bwProbe', 'probe', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, localResourceRoots: [root] });
  const seen: string[] = [];
  panel.webview.onDidReceiveMessage((m: { s?: unknown; type?: unknown }) => seen.push(typeof m?.s === 'string' ? m.s : `msg:${String(m?.type)}`));
  const src = panel.webview.asWebviewUri(vscode.Uri.joinPath(root, 'dispatch.js')).toString();
  const nonce = 'bwprobe0123456789';
  panel.webview.html = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; font-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}';"></head><body><div id="root"></div>
<script nonce="${nonce}">const v=acquireVsCodeApi();window.acquireVsCodeApi=()=>v;const send=(s)=>v.postMessage({s});send('inline script ran');
window.addEventListener('error',(e)=>send('error: '+e.message+' @ '+String(e.filename).slice(-40)+':'+e.lineno));
document.addEventListener('securitypolicyviolation',(e)=>send('csp: '+e.violatedDirective+' '+String(e.blockedURI).slice(-60)));
const s=document.createElement('script');s.nonce='${nonce}';s.src=${JSON.stringify(src)};s.onload=()=>send('dispatch.js loaded');s.onerror=()=>send('dispatch.js did not load');document.body.appendChild(s);
send('visibility '+document.visibilityState+' hasFocus '+document.hasFocus());</script></body></html>`;
  await sleep(8000);
  panel.dispose();
  return `webview probe: ${JSON.stringify(seen).slice(0, 700)}`;
}

/** The write that bd refuses: exit 1. */
export class FailingBackend extends FakeIssueBackend {
  async addLabel(): Promise<void> {
    throw new BackendError('command-failed', 'bd exited with code 1');
  }
}

export interface RigOptions {
  backend?: FakeIssueBackend;
  /** What the sling does: start a session (the default) or report success and change nothing. */
  launch?: 'session' | 'nothing';
  dispatch?: boolean;
  strip?: boolean;
  issues?: boolean | { exclude: string };
  /** How long the launch takes before it claims the bead (npm ci, the baseline): default 50 ms. */
  launchMs?: number;
  /** How long the launch goes on after the claim is read, standing for a session that is slow to start (bw-zytd). */
  startMs?: number;
  /** Wires the store's pending overlay and the panel's progress message, as `activate` does (bw-gyke.1). */
  asActivated?: boolean;
  /** A fixture delay on the Issues list's read of the store, so that one view is the slow one (the latency demo, bw-pjwd.9). */
  issuesDelayMs?: number;
  /** Put a text editor over the Dispatch panel's tab so it is a background tab. */
  hideDispatch?: boolean;
}

/**
 * bw-bygh: a rig that throws part-way (the Dispatch page never reports ready on the hosted macOS runner) never reaches
 * `dispose`, and the paint listener it set stays on: every later page then gets the paint-ack script injected, which broke
 * the "no inline script" and "tracing off injects nothing" tests that run after it. Undo those two on a failed setup.
 */
export async function rig(opts: RigOptions = {}) {
  try {
    return await rigUnchecked(opts);
  } catch (e) {
    setStateLatency(undefined);
    setPaintListener(undefined);
    throw e;
  }
}

async function rigUnchecked(opts: RigOptions = {}) {
  const backend = opts.backend ?? new FakeIssueBackend();
  backend.seed(bead('bw-a'));
  const live = new Set<string>();
  const listeners: Array<() => void> = [];
  // `stale.on`: the bd read the store gets began before the click and still shows the bead as it was (bw-gyke.3).
  const stale = { on: false, startedAt: 0, issues: [] as readonly Issue[] };
  const store = new DispatchStore(
    {
      get: async () => (stale.on ? stale.issues : backend.list()),
      readStartedAt: () => (stale.on ? stale.startedAt : Date.now()),
      onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }),
    },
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
    store.onDidChange(() => pending.resolveAgainst((id, action) => (opts.asActivated ? store.observedState(id, action) : store.model?.items.find((i) => i.id === id)?.state))),
    store.onDidChange(() => (store.model ? state.snapshot(modelReader(store.model.items), store.modelReadStartedAt) : undefined)),
  ];

  const slingProgress = new SlingProgressBroadcaster();
  if (opts.asActivated) {
    store.attachPending(pending);
  }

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
      slingProgress,
    };
    const panel = DispatchPanel.show(deps);
    let ready = 0;
    const handle = panel.handleMessage.bind(panel);
    panel.handleMessage = async (m: unknown) => {
      ready += (m as { type?: unknown } | null)?.type === 'ready' ? 1 : 0;
      return handle(m);
    };
    // bw-mzqx: on the hosted macOS runner this wait times out with nothing else in the logs. Say what the host knows about the
    // panel and what, if anything, the page posted, so the failure names where the page stopped.
    const seen: string[] = [];
    panel.panel.webview.onDidReceiveMessage((m: { type?: unknown } | null) => seen.push(String(m?.type)));
    try {
      await until("the Dispatch page's ready", () => ready > 0);
    } catch (err) {
      const p = panel.panel;
      const probe = { visible: p.visible, active: p.active, column: p.viewColumn, focused: vscode.window.state.focused, htmlLength: p.webview.html.length, posted: seen };
      throw new Error(`${(err as Error).message} (panel ${JSON.stringify(probe)}) ${await probeWebview()}`);
    }
    if (opts.hideDispatch) {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: 'over the Dispatch tab' }), { viewColumn: vscode.ViewColumn.Active, preview: false });
    } else {
      group++;
      await windowCommand('workbench.action.newGroupRight');
    }
  }
  if (opts.issues !== false && !opts.hideDispatch) {
    const exclude = typeof opts.issues === 'object' ? opts.issues.exclude : undefined;
    const delay = opts.issuesDelayMs ?? 0;
    const panel = IssuesListPanel.show(
      async () => {
        const rows = (await backend.list()).filter((i) => i.id !== exclude);
        if (delay > 0) {
          await sleep(delay);
        }
        return rows;
      },
      stateChanged.event,
      stateOf,
      undefined,
      flagsOf,
    );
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
      await sleep(opts.launchMs ?? 50); // a bd write takes a moment: long enough for the rows to show "Starting…" first
      if ((opts.launch ?? 'session') === 'session') {
        await backend.addLabel(id, 'dispatch-running');
        live.add(id);
      }
      if (opts.startMs) {
        await store.refresh();
        await sleep(opts.startMs);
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
    ...(opts.asActivated ? { reportSlingProgress: (id: string, phase: string) => slingProgress.progress(id, phase) } : {}),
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
    pending,
    /** From now on the store's bd read is the one that began just before this call, and shows the beads as they are now. */
    freezeRead: async () => {
      stale.issues = await backend.list();
      stale.startedAt = Date.now();
      stale.on = true;
    },
    thawRead: () => {
      stale.on = false;
    },
    activeBeads,
    recorder,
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

export const closeAll = async () => {
  DispatchPanel.current?.panel.dispose();
  IssuesListPanel.current?.panel.dispose();
  await windowCommand('workbench.action.closeAllEditors');
  await sleep(50);
};
