import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { DispatchStore } from '../dispatch/store';
import { esc } from './html';
import { HostMessage, SortKey, buildGoalBackView, buildPlanningView } from './planningPanelModel';
import { PlanningPanelState, PlanningTab, isPlanningTab, restorePlanningState } from './panelState';
import { ALL_BOARD, BoardFilter, buildBoard, buildLedger, buildOptions, buildSwimlanes } from './planningModel';
import { PostGate } from './postGate';

export const PLANNING_VIEW_TYPE = 'beadweaver.planning';

const SORT_KEYS: readonly SortKey[] = ['priority', 'percentDone', 'lastActivity'];

export interface PlanningPanelDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/planning.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
  /** Where the tab and filters are kept across a reload (bw-1wr.12): the extension passes workspaceState. */
  viewState?: { get(): unknown; set(state: PlanningPanelState): void };
  /** Reveals a bead in the trees, as the Dispatch panel's selection does (the extension passes its `reveal`). */
  reveal?(id: string): Promise<boolean>;
}

/** The Planning panel in an editor tab. One per window; showing again focuses it. */
export class PlanningPanel {
  static current: PlanningPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('planning', this.panel));
  }
  /** What the page was last sent: messages from the page are checked against this, never trusted. */
  posted: HostMessage | undefined;
  private ready = false;
  private readonly gate = new PostGate<HostMessage>();
  private includeClosed = false;
  private sort: SortKey = 'priority';
  private sortReversed = false;
  private goalBackTarget: string | undefined;
  private boardFilter: BoardFilter = ALL_BOARD;
  /** The page's tab: the page owns it, the host keeps it so a reload can hand it back. */
  private tab: PlanningTab = 'progress';
  /** Whether the saved state has been read back: once, against the first model there is. Nothing is saved before. */
  private restored = false;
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
    this.paint.setHtml(() => this.html(root));
    this.subscription = deps.store.onDidChange(() => this.post());
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('planning', m), void this.handleMessage(m)));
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; font-src ${web.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('codicon.css')}">
<link rel="stylesheet" href="${asset('planning.css')}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${asset('planning.js')}"></script></body></html>`;
  }

  /** Send the page the current view (or why there is none). Quiet until the page has said it is ready. */
  private post(): void {
    if (!this.ready) {
      return;
    }
    const { planning, model, error } = this.deps.store;
    if (planning && model && !this.restored) {
      this.restore(model.items.map((i) => i.id));
    }
    const slots = model ? Math.max(1, model.ledger.cap) : 1;
    const goalBack = buildGoalBackView(model?.items ?? [], this.goalBackTarget, slots);
    const lanes = buildSwimlanes(model?.epics ?? [], model?.items ?? [], this.deps.store.selectedBeadId);
    // Only a change is posted, and a failed read keeps the last good view on the page, marked stale (bw-mysd.2).
    const message = this.gate.next(
      planning ? { type: 'model', view: buildPlanningView(planning, this.includeClosed, this.sort, goalBack, buildBoard(planning, model?.items ?? [], this.boardFilter), lanes, buildLedger(planning, model?.items ?? [], model?.ledger.cap ?? 0), buildOptions(planning, model?.items ?? []), this.sortReversed) } : undefined,
      error,
      String,
      (text) => ({ type: 'message', text }),
      (good, text) => (good.type === 'model' ? { ...good, stale: text } : good),
    );
    if (message) {
      this.posted = message;
      void this.paint.post(message);
    }
    this.save();
  }

  /** Read the saved state back (bw-1wr.12), dropping a target that is gone, and hand the page its tab before its first model. */
  private restore(itemIds: readonly string[]): void {
    this.restored = true;
    if (!this.deps.viewState) {
      return;
    }
    const saved = restorePlanningState(this.deps.viewState.get(), { itemIds });
    this.tab = saved.tab;
    this.includeClosed = saved.includeClosed;
    this.sort = saved.sort;
    this.sortReversed = saved.sortReversed === true;
    this.goalBackTarget = saved.goalBackTarget;
    this.boardFilter = { epic: saved.boardEpic ?? 'all', type: saved.boardType ?? 'all' };
    void this.paint.post({ type: 'restoreView', tab: this.tab } satisfies HostMessage);
  }

  private save(): void {
    if (this.restored) {
      this.deps.viewState?.set({
        tab: this.tab,
        includeClosed: this.includeClosed,
        sort: this.sort,
        ...(this.sortReversed && { sortReversed: true as const }),
        ...(this.goalBackTarget !== undefined && { goalBackTarget: this.goalBackTarget }),
        ...(this.boardFilter.epic !== 'all' && { boardEpic: this.boardFilter.epic }),
        ...(this.boardFilter.type !== 'all' && { boardType: this.boardFilter.type }),
      });
    }
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown } | null | undefined;
    if (!m || typeof m !== 'object') {
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      this.gate.reset();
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
        // The host owns the direction: the active button again reverses, another starts in its default.
        this.sortReversed = sort === this.sort && !this.sortReversed;
        this.sort = sort as SortKey;
        this.post();
      }
      return;
    }
    if (m.type === 'setTab') {
      const tab = (m as { tab?: unknown }).tab;
      if (isPlanningTab(tab)) {
        this.tab = tab;
        this.save();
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
    if (m.type === 'setBoardFilter') {
      const f = (m as { filter?: unknown }).filter;
      const { epic, type } = f && typeof f === 'object' ? (f as { epic?: unknown; type?: unknown }) : { epic: undefined, type: undefined };
      const board = this.posted?.type === 'model' ? this.posted.view.board : undefined;
      const epicOk = epic === 'all' || (typeof epic === 'string' && board?.epicOptions.some((o) => o.id === epic));
      const typeOk = type === 'all' || (typeof type === 'string' && board?.typeOptions.includes(type));
      if (epicOk && typeOk) {
        this.boardFilter = { epic: epic as string, type: type as string };
        this.post();
      }
      return;
    }
    if (m.type === 'openBead') {
      const id = (m as { id?: unknown }).id;
      const view = this.posted?.type === 'model' ? this.posted.view : undefined;
      if (view && typeof id === 'string' && (view.board.ids.includes(id) || view.ledger.ids.includes(id) || view.options.ids.includes(id))) {
        await this.deps.execute('beadweaver.openBead', id);
      }
      return;
    }
    if (m.type === 'sling') {
      // Sling from an option card (bw-1wr.18): the Dispatch panel's own message and command, no new sling path. Only a
      // card the page was shown is slung, and it is always an eligible (ready) bead.
      const id = (m as { id?: unknown }).id;
      const options = this.posted?.type === 'model' ? this.posted.view.options : undefined;
      if (options && typeof id === 'string' && options.ids.includes(id)) {
        await this.deps.execute('beadweaver.launchBead', { id, beadState: 'ready' });
      }
      return;
    }
    if (m.type === 'select') {
      // The shared selection (bw-1wr.4): the store fires, so every view, this one included, redraws with it.
      const id = (m as { id?: unknown }).id;
      const lanes = this.posted?.type === 'model' ? this.posted.view.lanes : undefined;
      if (lanes && typeof id === 'string' && lanes.ids.includes(id)) {
        this.deps.store.select(id);
        await this.deps.reveal?.(id);
      }
      return;
    }
    if (m.type === 'openEpic') {
      const id = (m as { id?: unknown }).id;
      const view = this.posted?.type === 'model' ? this.posted.view : undefined;
      if (view && typeof id === 'string' && view.ids.includes(id)) {
        await this.deps.execute('beadweaver.showDispatchGraph');
      }
    }
  }
}
