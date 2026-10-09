import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { isEpicPermutation } from '../dispatch/model/epicReorder';
import { DispatchStore } from '../dispatch/store';
import { ActionKind, DispatchView, HostMessage, SpotlightRequest, buildDispatchView } from './dispatchPanelModel';
import { esc } from './html';
import { messageFor } from './issuesTree';

export const DISPATCH_VIEW_TYPE = 'beadweaver.dispatch';

export interface DispatchPanelDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/dispatch.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command; the panel reuses the commands' own confirmations and reporting. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
  /** Select `id` in whichever tree shows it. */
  reveal(id: string): Promise<boolean>;
  /** Writes through DispatchActions.reorderEpic (bw-1wr.8): band-boundary-only, same write path as Set Epic Priority. */
  reorderEpic(id: string, order: readonly string[]): Promise<{ ok: boolean; message?: string }>;
  resetEpicOrder(): Promise<{ ok: boolean; message?: string }>;
}

/** Each action's command. Sling, attach, relaunch, hand back to system and set aside take the bead id; the rest open an existing surface. */
const COMMAND: Record<Exclude<ActionKind, 'select'>, { command: string; withId: boolean }> = {
  sling: { command: 'beadweaver.launchBead', withId: true },
  attach: { command: 'beadweaver.takeOverBead', withId: true },
  relaunch: { command: 'beadweaver.relaunchBead', withId: true },
  handBackToSystem: { command: 'beadweaver.handBackToSystemBead', withId: true },
  setAside: { command: 'beadweaver.setAsideBead', withId: true },
  answer: { command: 'beadweaver.answerQuestion', withId: true },
  sendBack: { command: 'beadweaver.sendBackBead', withId: true },
  merge: { command: 'beadweaver.mergeBead', withId: true },
  mergeReview: { command: 'beadweaver.mergeReviewBead', withId: true },
  connect: { command: 'beadweaver.connectBead', withId: true },
  viewOutput: { command: 'beadweaver.viewOutputBead', withId: true },
  openDiff: { command: 'beadweaver.diffBead', withId: true },
  openDetails: { command: 'beadweaver.openBead', withId: true },
  openDrafts: { command: 'beadweaver.openDrafts', withId: false },
};

/** The Dispatch cockpit in an editor tab. One per window; showing again focuses it. */
export class DispatchPanel {
  static current: DispatchPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  /** What the page was last sent: messages from the page are checked against this, never trusted. */
  posted: HostMessage | undefined;
  private ready = false;
  /** Nudges asked for before the page was listening, sent in order once it is (after the model). */
  private pending: HostMessage[] = [];
  private readonly subscription: { dispose(): void };

  /** `graph`: switch the page to the bead graph once it is ready (the Planning panel's "open Dispatch on the graph"). */
  static show(deps: DispatchPanelDeps, opts?: { graph?: boolean }): DispatchPanel {
    const panel = DispatchPanel.current ?? (DispatchPanel.current = new DispatchPanel(deps));
    panel.panel.reveal();
    if (opts?.graph) {
      panel.requestGraph();
    }
    return panel;
  }

  /** Nudge the page to the bead graph: right away if it is ready, else once it says so. */
  requestGraph(): void {
    this.nudge({ type: 'showGraph' });
  }

  /** Open Peek on `id` in the graph (the context menu's Peek). The caller selects it first: Peek shows the selection. */
  peek(id: string): void {
    this.nudge({ type: 'peek', id });
  }

  /** Spotlight an epic or a state group in the graph (the context menu's Spotlight epic / state). */
  spotlight(request: SpotlightRequest): void {
    this.nudge({ type: 'spotlight', ...request });
  }

  private nudge(message: HostMessage): void {
    if (this.ready) {
      this.send(message);
    } else {
      this.pending.push(message);
    }
  }

  private constructor(private readonly deps: DispatchPanelDeps) {
    const root = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    this.panel = vscode.window.createWebviewPanel(DISPATCH_VIEW_TYPE, 'Beadweaver Dispatch', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    this.panel.webview.html = this.html(root);
    this.subscription = deps.store.onDidChange(() => this.post());
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      this.subscription.dispose();
      DispatchPanel.current = undefined;
    });
  }

  private html(root: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const web = this.panel.webview;
    const asset = (name: string) => esc(web.asWebviewUri(vscode.Uri.joinPath(root, name)).toString());
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; font-src ${web.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('codicon.css')}">
<link rel="stylesheet" href="${asset('dispatch.css')}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${asset('dispatch.js')}"></script></body></html>`;
  }

  /** Send the page the current model (or why there is none). Quiet until the page has said it is ready. */
  private post(): void {
    if (!this.ready) {
      return;
    }
    const { model, error, selectedBeadId, focusEpicId } = this.deps.store;
    this.send(
      model
        ? { type: 'model', view: buildDispatchView(model, selectedBeadId, focusEpicId) }
        : { type: 'message', text: error ? messageFor(error) : 'Reading beads…' },
    );
  }

  /** What the page was last sent, including a one-shot nudge like `showGraph`. */
  private send(message: HostMessage): void {
    this.posted = message;
    void this.panel.webview.postMessage(message);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; id?: unknown; kind?: unknown } | null | undefined;
    if (!m || typeof m !== 'object') {
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      this.post();
      for (const message of this.pending.splice(0)) {
        this.send(message);
      }
      return;
    }
    const view = this.posted?.type === 'model' ? this.posted.view : undefined;
    if (m.type === 'focusEpic') {
      // No id means every epic; an id must be an epic of the model last posted.
      if (view && (m.id === undefined || (typeof m.id === 'string' && view.epics.some((e) => e.id === m.id)))) {
        this.deps.store.focusEpic(m.id);
      }
      return;
    }
    if (m.type === 'slingBatch') {
      return this.slingBatch(view, (m as { ids?: unknown }).ids);
    }
    if (m.type === 'showBead') {
      await this.deps.execute('beadweaver.showBead');
      return;
    }
    if (m.type === 'reorderEpics') {
      return this.reorderEpics(view, (m as { id?: unknown; order?: unknown }).id, (m as { order?: unknown }).order);
    }
    if (m.type === 'resetEpicOrder') {
      return this.runEpicWrite(() => this.deps.resetEpicOrder());
    }
    // Every other message names a bead. The page never says which beads exist: only the model last posted does.
    if (!view || typeof m.id !== 'string' || !view.ids.includes(m.id)) {
      return;
    }
    if (m.type === 'select') {
      await this.select(m.id);
    } else if (m.type === 'planSelect') {
      // A planner slot or card: select the bead and move the cockpit's focus to its epic, when it has one.
      const epicId = view.beads.find((b) => b.id === m.id)?.epicId;
      if (epicId !== undefined) {
        this.deps.store.focusEpic(epicId);
      }
      await this.select(m.id);
    } else if (m.type === 'sling') {
      // S on a hovered card (bw-vczt.7), which need not be the selection: only a bead the page was shown as ready.
      if (view.beads.find((b) => b.id === m.id)?.state === 'ready') {
        await this.deps.execute('beadweaver.launchBead', { id: m.id, beadState: 'ready' });
      }
    } else if (m.type === 'openDetails') {
      await this.deps.execute(COMMAND.openDetails.command, m.id);
    } else if (m.type === 'action' && typeof m.kind === 'string') {
      await this.act(view, m.id, m.kind);
    }
  }

  /** Sling N: only ids the planner offered (its candidates), each once, and no more than there are free slots. Reporting is the command's. */
  private async slingBatch(view: DispatchView | undefined, ids: unknown): Promise<void> {
    if (!view || !Array.isArray(ids) || ids.length === 0 || ids.length > view.slots.free) {
      return;
    }
    const offered = new Set(view.planner.candidates.map((c) => c.id));
    if (!ids.every((id): id is string => typeof id === 'string' && offered.has(id)) || new Set(ids).size !== ids.length) {
      return;
    }
    await this.deps.execute('beadweaver.slingBatch', ids);
  }

  /** Up/down, drag and the command (bw-1wr.8) all reach here: the host accepts the move only if `order` is a
   * permutation of the epics it last posted and `id` is one of them, never trusting the page's own bookkeeping. */
  private async reorderEpics(view: DispatchView | undefined, id: unknown, order: unknown): Promise<void> {
    if (!view || typeof id !== 'string' || !Array.isArray(order) || !order.every((x): x is string => typeof x === 'string')) {
      return;
    }
    const known = view.epics.map((e) => e.id);
    if (!known.includes(id) || !isEpicPermutation(order, known)) {
      return;
    }
    await this.runEpicWrite(() => this.deps.reorderEpic(id, order));
  }

  private async runEpicWrite(act: () => Promise<{ ok: boolean; message?: string }>): Promise<void> {
    try {
      const r = await act();
      if (!r.ok) {
        void vscode.window.showWarningMessage(`Epic order: ${r.message ?? 'refused'}`);
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`Epic order failed: ${(err as Error).message}`);
    }
  }

  private async select(id: string): Promise<void> {
    this.deps.store.select(id);
    await this.deps.reveal(id);
  }

  /** Run one of the actions the selected bead's column offered, on that bead. */
  private async act(view: DispatchView, id: string, kind: string): Promise<void> {
    const action = view.selected?.id === id ? view.selected.actions.find((a) => a.kind === kind) : undefined;
    if (!action) {
      return;
    }
    if (action.kind === 'select') {
      // The target is a blocker named by the model; re-check it like any other id.
      if (action.target !== undefined && view.ids.includes(action.target)) {
        await this.select(action.target);
      }
      return;
    }
    const { command, withId } = COMMAND[action.kind];
    await (withId ? this.deps.execute(command, id) : this.deps.execute(command));
  }
}
