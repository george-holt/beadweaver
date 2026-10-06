import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { DispatchStore } from '../dispatch/store';
import { esc } from './html';
import { HostMessage, SortKey, buildGoalBackView, buildPlanningView } from './planningPanelModel';

export const PLANNING_VIEW_TYPE = 'beadweaver.planning';

const SORT_KEYS: readonly SortKey[] = ['priority', 'percentDone', 'lastActivity'];

export interface PlanningPanelDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/planning.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
}

/** The Planning panel in an editor tab. One per window; showing again focuses it. */
export class PlanningPanel {
  static current: PlanningPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  /** What the page was last sent: messages from the page are checked against this, never trusted. */
  posted: HostMessage | undefined;
  private ready = false;
  private includeClosed = false;
  private sort: SortKey = 'priority';
  private goalBackTarget: string | undefined;
  private readonly subscription: { dispose(): void };

  static show(deps: PlanningPanelDeps): PlanningPanel {
    if (PlanningPanel.current) {
      PlanningPanel.current.panel.reveal();
      return PlanningPanel.current;
    }
    return (PlanningPanel.current = new PlanningPanel(deps));
  }

  private constructor(private readonly deps: PlanningPanelDeps) {
    const root = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    this.panel = vscode.window.createWebviewPanel(PLANNING_VIEW_TYPE, 'Beadweaver Planning', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    this.panel.webview.html = this.html(root);
    this.subscription = deps.store.onDidChange(() => this.post());
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      this.subscription.dispose();
      PlanningPanel.current = undefined;
    });
  }

  private html(root: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const web = this.panel.webview;
    const asset = (name: string) => esc(web.asWebviewUri(vscode.Uri.joinPath(root, name)).toString());
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('planning.css')}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${asset('planning.js')}"></script></body></html>`;
  }

  /** Send the page the current view (or why there is none). Quiet until the page has said it is ready. */
  private post(): void {
    if (!this.ready) {
      return;
    }
    const { planning, model, error } = this.deps.store;
    const slots = model ? Math.max(1, model.ledger.cap) : 1;
    const goalBack = buildGoalBackView(model?.items ?? [], this.goalBackTarget, slots);
    this.posted = planning
      ? { type: 'model', view: buildPlanningView(planning, this.includeClosed, this.sort, goalBack) }
      : { type: 'message', text: error ? String(error) : 'Reading beads…' };
    void this.panel.webview.postMessage(this.posted);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown } | null | undefined;
    if (!m || typeof m !== 'object') {
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      return this.post();
    }
    if (m.type === 'setIncludeClosed') {
      const value = (m as { value?: unknown }).value;
      if (typeof value === 'boolean') {
        this.includeClosed = value;
        this.post();
      }
      return;
    }
    if (m.type === 'setSort') {
      const sort = (m as { sort?: unknown }).sort;
      if (typeof sort === 'string' && SORT_KEYS.includes(sort as SortKey)) {
        this.sort = sort as SortKey;
        this.post();
      }
      return;
    }
    if (m.type === 'setGoalBackTarget') {
      const id = (m as { id?: unknown }).id;
      if (id === undefined) {
        this.goalBackTarget = undefined;
        this.post();
      } else if (typeof id === 'string' && this.deps.store.model?.items.some((i) => i.id === id)) {
        this.goalBackTarget = id;
        this.post();
      }
      return;
    }
    if (m.type === 'openEpic') {
      const id = (m as { id?: unknown }).id;
      const view = this.posted?.type === 'model' ? this.posted.view : undefined;
      if (view && typeof id === 'string' && view.ids.includes(id)) {
        this.deps.store.focusEpic(id);
        await this.deps.execute('beadweaver.showDispatchGraph');
      }
    }
  }
}
