import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { DispatchStore } from '../dispatch/store';
import type { SlingProgressBroadcaster } from '../dispatch/slingProgress';
import { DispatchView, HostMessage, buildDispatchView } from './dispatchPanelModel';
import { esc } from './html';
import { messageFor } from './backendMessages';
import { PostGate } from './postGate';

export const PLANNER_VIEW_TYPE = 'beadweaver.planner';

export interface PlannerPanelDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/planner.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command; the panel reuses the commands' own confirmations and reporting. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
  /** Select `id` in whichever tree shows it. */
  reveal(id: string): Promise<boolean>;
  /** Pending sling (bw-xuhh): the command layer's own phase/outcome events, relayed to the page as `slingProgress`/`slingDone`. Optional so a fixture exercising none of this need not implement it. */
  slingProgress?: SlingProgressBroadcaster;
}

/**
 * The slot planner (dispatch-views.md §9) in its own editor tab. It shows the Dispatch view model
 * (`buildDispatchView`) from the same store, so it and the Dispatch panel never disagree. One per window.
 */
export class PlannerPanel {
  static current: PlannerPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('planner', this.panel));
  }
  /** What the page was last sent: messages from the page are checked against this, never trusted. */
  posted: HostMessage | undefined;
  private ready = false;
  private readonly gate = new PostGate<HostMessage>();
  private readonly subscription: { dispose(): void };
  private readonly slingSubscription: { dispose(): void } | undefined;

  static show(deps: PlannerPanelDeps): PlannerPanel {
    if (PlannerPanel.current) {
      PlannerPanel.current.panel.reveal();
      return PlannerPanel.current;
    }
    return (PlannerPanel.current = new PlannerPanel(deps));
  }

  private constructor(private readonly deps: PlannerPanelDeps) {
    const root = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    this.panel = vscode.window.createWebviewPanel(PLANNER_VIEW_TYPE, 'Beadweaver Slot Planner', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    this.paint.setHtml(() => this.html(root));
    this.subscription = deps.store.onDidChange(() => this.post());
    // Pending sling (bw-xuhh): the command layer's own phase text and the sling's terminal outcome, while the
    // page is open and listening -- sling only ever starts from a click in an already-rendered page, so there
    // is nothing to queue for a page that is not ready yet, unlike the Dispatch panel's graph nudges.
    this.slingSubscription = deps.slingProgress?.onEvent((e) => {
      if (this.ready) {
        void this.paint.post(e.kind === 'progress' ? { type: 'slingProgress', id: e.id, phase: e.phase } : { type: 'slingDone', id: e.id, ok: e.ok, queued: e.queued, message: e.message });
      }
    });
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('planner', m), void this.handleMessage(m)));
    this.panel.onDidDispose(() => {
      this.subscription.dispose();
      this.slingSubscription?.dispose();
      PlannerPanel.current = undefined;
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
<link rel="stylesheet" href="${asset('planner.css')}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${asset('planner.js')}"></script></body></html>`;
  }

  /** Send the page the current model (or why there is none). Quiet until the page has said it is ready. */
  private post(): void {
    if (!this.ready) {
      return;
    }
    const { model, error, selectedBeadId, focusEpicId } = this.deps.store;
    // Only a change is posted, and a failed read keeps the last good model on the page, marked stale (bw-mysd.2).
    const message = this.gate.next(
      model ? { type: 'model', view: buildDispatchView(model, selectedBeadId, focusEpicId) } : undefined,
      error,
      messageFor,
      (text) => ({ type: 'message', text }),
      (good, text) => (good.type === 'model' ? { ...good, stale: text } : good),
    );
    if (message) {
      this.posted = message;
      void this.paint.post(message);
    }
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; id?: unknown; ids?: unknown } | null | undefined;
    if (!m || typeof m !== 'object') {
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      this.gate.reset();
      this.post();
      return;
    }
    const view = this.posted?.type === 'model' ? this.posted.view : undefined;
    if (m.type === 'slingBatch') {
      return this.slingBatch(view, m.ids);
    }
    // A slot card, held card or table row: it names a bead, and only the model last posted says which exist.
    if (m.type === 'planSelect' && view && typeof m.id === 'string' && view.ids.includes(m.id)) {
      // Select the bead and move the cockpit's focus to its epic, when it has one.
      const epicId = view.beads.find((b) => b.id === m.id)?.epicId;
      if (epicId !== undefined) {
        this.deps.store.focusEpic(epicId);
      }
      this.deps.store.select(m.id);
      await this.deps.reveal(m.id);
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
    await this.deps.execute('beadweaver.startBatch', ids);
  }
}
