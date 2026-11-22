import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { PaintChannel } from '../metrics/paintTrace';
import { stateDigestFor, stateModelUpdate, stateUnchanged } from '../metrics/stateLatency';
import { DispatchStore } from '../dispatch/store';
import type { SlingProgressBroadcaster } from '../dispatch/slingProgress';
import type { AskSource } from './dispatchTrees';
import { DispatchView, HostMessage, ProbeAct, SpotlightRequest, ViewProbe, buildDispatchView } from './dispatchPanelModel';
import { PostGate } from './postGate';
import { esc } from './html';
import { messageFor } from './backendMessages';
import { buildNowView, neighbourhoodIds, nowNeighbourhood } from './nowModel';
import { flattenCauses } from './rootCause';
import { ACTION_CATALOGUE, panelCommandFor } from './actionCatalogue';
import type { Centre } from './centreView';
import { formatWebviewError, parseWebviewError, webviewErrors } from './webviewErrors';
import { describeArg, logVerb, logWebviewMessage, VerbLog } from './verbLog';
import { DEFAULT_DISPATCH_STATE, DispatchPanelState, isDispatchTab, restoreDispatchState } from './panelState';

export const DISPATCH_VIEW_TYPE = 'beadweaver.dispatch';

/** The verbs a card or Peek button may ask for (bw-zwhb); 'viewVerifyLog' is the one that is no catalogue entry. */
const CARD_ACTIONS: readonly string[] = ['showSession', 'mergeReview', 'viewDecision', 'viewVerifyLog'];

/** The page's messages that name a verb or a bead (bw-estf): logged as received when `beadweaver.log.verbs` is on. */
const VERB_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'select', 'showInGraph', 'sling', 'cardAction', 'openDetails', 'action', 'traceVerb', 'reorder',
  'focusEpic', 'openPlanner', 'showBead', 'createIssue', 'sortByScore',
]);

export interface DispatchPanelDeps {
  store: DispatchStore;
  /** Opt-in verb log (bw-estf). Optional; absent is off. */
  verbLog?: VerbLog;
  /** The extension's root: the page's script and stylesheet are `dist/webview/dispatch.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command; the panel reuses the commands' own confirmations and reporting. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
  /** Select `id` in whichever tree shows it. */
  reveal(id: string): Promise<boolean>;
  /** Writes through DispatchActions.reorder (bw-kkqa.1): the moved item's stack rank only, never bd priority. */
  reorder(id: string, before?: string, after?: string): Promise<{ ok: boolean; message?: string }>;
  /** Pending sling (bw-xuhh): the command layer's own phase/outcome events, relayed to the page as `slingProgress`/`slingDone`. Optional so a fixture exercising none of this need not implement it. */
  slingProgress?: SlingProgressBroadcaster;
  /**
   * The Now tab's own "last looked" timestamp (bw-vkgh.2, workspace state, untracked): read once
   * when the panel is created, so every post while it stays open marks the same beads new; written
   * back when it is disposed (the editor tab closed), so the *next* open's "new" marks start from
   * this close, not from some mid-session refresh. Epoch ms; `get` returns undefined when none was
   * ever recorded (the panel's first-ever open).
   */
  lastLookAt: { get(): number | undefined; set(ms: number): void };
  /** bw-eekz: where the page's own errors (`webviewError`) are written -- the Beadweaver output channel. */
  output?: { error(line: string): void; show(): void };
  /** The once-per-panel-session warning that points to Output; `vscode.window.showWarningMessage` unless a test replaces it. */
  warn?: (message: string, ...items: string[]) => Thenable<string | undefined>;
  /** Where the selection, epic focus and tab are kept across a reload (bw-1wr.12): the extension passes workspaceState. */
  viewState?: { get(): unknown; set(state: DispatchPanelState): void };
  /** The live pending asks (bw-wcyn): the same `combinedAsks` the sidebar's Active Beads pane reads, folded into the Now tab's Needs you; a change re-posts. */
  asks?: AskSource;
}

/** The Dispatch cockpit in an editor tab. One per window; showing again focuses it. */
export class DispatchPanel {
  static current: DispatchPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('dispatch', this.panel));
  }
  /** What the page was last sent: messages from the page are checked against this, never trusted. */
  posted: HostMessage | undefined;
  private ready = false;
  private readonly gate = new PostGate<HostMessage>();
  /** The view of the last model (fresh or stale) sent: what a message from the page is checked against. */
  private postedView: DispatchView | undefined;
  private probeNonce = 0;
  private readonly probes = new Map<number, (probe: ViewProbe) => void>();
  /** Nudges asked for before the page was listening, sent in order once it is (after the model). */
  private pending: HostMessage[] = [];
  private readonly subscription: { dispose(): void };
  private readonly slingSubscription: { dispose(): void } | undefined;
  private readonly unsubscribeAsks: (() => void) | undefined;
  /** Read once at construction (bw-vkgh.2): fixed for this panel instance's whole lifetime, so a
   * bead landed before this open stays marked new throughout it, however many times it re-posts. */
  private readonly lastLookAt: number | undefined;
  /** The bead the Graph is scoped to with its one hop (the Now tab's Show in graph, bw-vkgh.3); unset shows every bead. */
  private graphScopeId: string | undefined;
  /** How many `webviewError`s this panel's page reported (bw-eekz). */
  webviewErrorCount = 0;
  private readonly root: vscode.Uri;
  /** The page's tab: the page owns them, the host keeps them so a reload can hand it back (bw-1wr.12). */
  private pageView: Pick<DispatchPanelState, 'tab'> = { ...DEFAULT_DISPATCH_STATE };
  /** Whether the saved state has been read back: once, against the first model there is. Nothing is saved before. */
  private restored = false;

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

  /** Scroll the graph to `id`'s card, which is already selected (Show Bead…, bw-twjg); Peek stays closed. */
  reveal(id: string): void {
    this.nudge({ type: 'reveal', id });
  }

  /** Open the queue list on the Now tab (bw-szyr.5): `epicId` narrows it to that epic's group; none shows every group. Starts scrolled to the bottom. */
  showQueue(epicId?: string): void {
    this.nudge({ type: 'showQueue', ...(epicId !== undefined ? { epicId } : {}) });
  }

  /** Switch the page's centre view (and to the Dispatch tab); `showGraph` is the graph's own older case. */
  showCentre(centre: Centre): void {
    this.nudge({ type: 'showCentre', centre });
  }

  private nudge(message: HostMessage): void {
    if (this.ready) {
      this.send(message);
    } else {
      this.pending.push(message);
    }
  }

  private constructor(private readonly deps: DispatchPanelDeps) {
    this.lastLookAt = deps.lastLookAt.get();
    const root = (this.root = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview'));
    this.panel = vscode.window.createWebviewPanel(DISPATCH_VIEW_TYPE, 'Beadweaver Dispatch', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    this.panel.iconPath = {
      light: vscode.Uri.joinPath(deps.extensionUri, 'resources', 'logo', 'beadweaver-16-color-light.svg'),
      dark: vscode.Uri.joinPath(deps.extensionUri, 'resources', 'logo', 'beadweaver-16-color-dark.svg'),
    };
    this.paint.setHtml(() => this.html(root));
    this.subscription = deps.store.onDidChange(() => this.post());
    this.unsubscribeAsks = deps.asks?.onDidChange(() => this.post());
    // Pending sling (bw-xuhh): the launcher's own phase text and the sling's terminal outcome, relayed as a
    // nudge -- same shape as showGraph/peek/reveal above -- for whichever surface happens to be open.
    this.slingSubscription = deps.slingProgress?.onEvent((e) =>
      this.nudge(e.kind === 'progress' ? { type: 'slingProgress', id: e.id, phase: e.phase } : { type: 'slingDone', id: e.id, ok: e.ok, queued: e.queued, message: e.message }),
    );
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('dispatch', m), void this.handleMessage(m)));
    this.panel.onDidDispose(() => {
      this.subscription.dispose();
      this.slingSubscription?.dispose();
      this.unsubscribeAsks?.();
      this.deps.lastLookAt.set(Date.now());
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
    if (this.deps.store.model && !this.restored) {
      this.restore(this.deps.store.model);
    }
    const { model, error, selectedBeadId, focusEpicId } = this.deps.store;
    let fresh: HostMessage | undefined;
    if (model) {
      // Show in graph (bw-vkgh.3): the scope is re-read from each model, so it follows the bead's one hop as
      // it changes; once the bead is no longer open there is nothing to scope to, and the Graph shows every bead.
      const hop = this.graphScopeId !== undefined ? nowNeighbourhood(model, this.graphScopeId) : undefined;
      if (!hop) {
        this.graphScopeId = undefined;
      }
      const graphScope = hop ? { id: hop.id, ids: neighbourhoodIds(hop) } : undefined;
      fresh = { type: 'model', view: buildDispatchView(model, selectedBeadId, focusEpicId, Date.now(), buildNowView(model, this.lastLookAt, selectedBeadId, this.deps.asks?.pending()), graphScope) };
    }
    // Only a change is posted (bw-mysd.2); a failed read keeps the last good model on the page, marked stale.
    const message = this.gate.next(
      fresh,
      error,
      messageFor,
      (text) => ({ type: 'message', text }),
      (good, text) => (good.type === 'model' ? { ...good, stale: text } : good),
    );
    if (message) {
      this.send(message);
    } else if (this.deps.store.model) {
      // Nothing changed on the page: it already shows a model that holds any state action's result (bw-pjwd.5).
      const beads = this.postedView?.beads;
      this.paint.whenSettled(() =>
        stateUnchanged('dispatch', (id) => {
          const b = beads?.find((x) => x.id === id);
          return b && { state: b.state, held: b.held };
        }),
      );
    }
    if (model) {
      this.save();
    }
  }

  /**
   * Ask the page where its viewport is (bw-mysd.2): the test seam the graph views' place-keeping is measured
   * through, since the extension-host suite cannot read a webview's DOM. Resolves with the page's answer.
   */
  probeView(act?: ProbeAct): Promise<ViewProbe> {
    const nonce = ++this.probeNonce;
    return new Promise((resolve) => {
      this.probes.set(nonce, resolve);
      void this.paint.post({ type: 'probeView', nonce, act } satisfies HostMessage);
    });
  }

  /**
   * Read the saved state back (bw-1wr.12): the page's tab and filter go to the page before its first model;
   * a bead or epic that is gone is dropped, and one the trees have already chosen this session is kept.
   */
  private restore(model: NonNullable<DispatchStore['model']>): void {
    this.restored = true;
    if (!this.deps.viewState) {
      return;
    }
    const known = buildDispatchView(model, undefined, undefined);
    const saved = restoreDispatchState(this.deps.viewState.get(), { beadIds: known.ids, epicIds: known.epics.map((e) => e.id) });
    this.pageView = { tab: saved.tab };
    void this.paint.post({ type: 'restoreView', ...this.pageView } satisfies HostMessage);
    // Each fires the store, which re-posts: `restored` is already set, so that post sends the model.
    if (this.deps.store.focusEpicId === undefined && saved.focusEpicId !== undefined) {
      this.deps.store.focusEpic(saved.focusEpicId);
    }
    if (this.deps.store.selectedBeadId === undefined && saved.selectedBeadId !== undefined) {
      this.deps.store.select(saved.selectedBeadId);
    }
  }

  private save(): void {
    if (!this.restored) {
      return;
    }
    const { selectedBeadId, focusEpicId } = this.deps.store;
    this.deps.viewState?.set({
      ...(selectedBeadId !== undefined && { selectedBeadId }),
      ...(focusEpicId !== undefined && { focusEpicId }),
      ...this.pageView,
    });
  }

  /** What the page was last sent, including a one-shot nudge like `showGraph`. */
  private send(message: HostMessage): void {
    this.posted = message;
    // A nudge (`showGraph`, `peek`...) follows the model without replacing it, and an unchanged model is no
    // longer re-posted behind it (bw-mysd.2): the ids the page may name are those of the last model it was sent.
    if (message.type === 'model') {
      this.postedView = message.view;
    } else if (message.type === 'message') {
      this.postedView = undefined;
    }
    // What this message shows of the beads a state action is timing (bw-pjwd.5): nothing is computed with none open.
    let digest: unknown;
    if (message.type === 'model') {
      const beads = message.view.beads;
      const read = (id: string) => {
        const b = beads.find((x) => x.id === id);
        return b && { state: b.state, held: b.held };
      };
      stateModelUpdate('dispatch', read);
      digest = stateDigestFor(read);
    } else if (message.type === 'slingProgress') {
      digest = stateDigestFor((id) => (id === message.id ? { pending: 'sling' } : undefined));
    }
    void this.paint.post(message, digest);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; id?: unknown; kind?: unknown } | null | undefined;
    if (!m || typeof m !== 'object') {
      return;
    }
    // Opt-in verb log (bw-estf): a verb message as received, before any check that could drop it or lose its id.
    if (typeof m.type === 'string' && VERB_MESSAGE_TYPES.has(m.type)) {
      logVerb(this.deps.verbLog, () => {
        const known = this.postedView && typeof m.id === 'string' ? (this.postedView.ids.includes(m.id) ? 'in-posted-model' : 'NOT-in-posted-model') : 'no-id-or-no-model';
        return `webview message ${describeArg(message)} id=${known}`;
      });
    }
    if (m.type === 'viewProbe') {
      const probe = message as ViewProbe;
      this.probes.get(probe.nonce)?.(probe);
      this.probes.delete(probe.nonce);
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      // A page that says ready holds nothing yet (a first load, or Reload view): send it the model even if unchanged.
      this.gate.reset();
      this.post();
      for (const message of this.pending.splice(0)) {
        this.send(message);
      }
      return;
    }
    if (m.type === 'webviewError') {
      this.webviewError(m);
      return;
    }
    if (m.type === 'reloadView') {
      // The error fallback's Reload view: a fresh page, which says ready and is sent the model again.
      this.ready = false;
      this.paint.setHtml(() => this.html(this.root));
      return;
    }
    if (m.type === 'viewState') {
      // The page's tab changed (bw-1wr.12): kept, part by part, only if it is one the page offers.
      const { tab } = m as { tab?: unknown };
      this.pageView = { tab: isDispatchTab(tab) ? tab : this.pageView.tab };
      this.save();
      return;
    }
    const view = this.postedView;
    if (m.type === 'focusEpic') {
      // No id means every epic; an id must be an epic of the model last posted. Either ends a Show in graph scope.
      if (view && (m.id === undefined || (typeof m.id === 'string' && view.epics.some((e) => e.id === m.id)))) {
        this.graphScopeId = undefined;
        this.deps.store.focusEpic(m.id);
        this.post();
      }
      return;
    }
    if (m.type === 'clearGraphScope') {
      this.graphScopeId = undefined;
      this.post();
      return;
    }
    if (m.type === 'openPlanner') {
      // The ledger's Sling…: the batch is built and slung in the slot planner's own view.
      await this.deps.execute('beadweaver.openPlanner');
      return;
    }
    if (m.type === 'showBead') {
      await this.deps.execute('beadweaver.showBead');
      return;
    }
    // Create Issue… (a header control), bw-eazq.3: the sidebar's own `view/title` toolbar command, which takes no bead id.
    if (m.type === 'createIssue') {
      await this.deps.execute('beadweaver.createIssue');
      return;
    }
    // Sort by score… (bw-kkqa.2): the same command as the sidebar's view/title button; no argument, so it asks which list.
    if (m.type === 'sortByScore') {
      await this.deps.execute('beadweaver.sortByScore');
      return;
    }
    if (m.type === 'reorder') {
      return this.reorder(view, (m as { id?: unknown }).id, (m as { before?: unknown }).before, (m as { after?: unknown }).after);
    }
    // Every other message names a bead. The page never says which beads exist: only the model last posted does.
    if (!view || typeof m.id !== 'string' || !view.ids.includes(m.id)) {
      return;
    }
    if (m.type === 'select') {
      await this.select(m.id);
    } else if (m.type === 'showInGraph') {
      // The Now tab's Show in graph (bw-vkgh.3): select the bead, scope the Graph to it and its one hop, open the Graph.
      this.graphScopeId = m.id;
      await this.select(m.id);
      this.post();
      this.requestGraph();
    } else if (m.type === 'sling') {
      // S on a hovered card (bw-vczt.7), which need not be the selection: only a bead the page was shown as ready
      // or waiting (bw-vddu: queued behind its blockers), passing the state it was drawn in.
      const state = view.beads.find((b) => b.id === m.id)?.state;
      if (state === 'ready' || state === 'waiting') {
        await this.deps.execute('beadweaver.launchBead', { id: m.id, beadState: state });
      }
    } else if (m.type === 'cardAction' && typeof m.kind === 'string') {
      // Peek's buttons (bw-zwhb), on a bead that need not be the selection. The card face has none (bw-cfwm).
      await this.cardAction(view, m.id, m.kind);
    } else if (m.type === 'openDetails') {
      await this.deps.execute(panelCommandFor('openDetails').command, m.id);
    } else if (m.type === 'action' && typeof m.kind === 'string') {
      await this.act(view, m.id, m.kind);
    } else if (m.type === 'traceVerb') {
      await this.traceVerb(view, m.id);
    }
  }

  /** bw-eekz: the page's own error, to the output channel and the count; the first in this panel session also warns. */
  private webviewError(message: unknown): void {
    const error = parseWebviewError(message);
    if (!error) {
      return;
    }
    this.webviewErrorCount++;
    webviewErrors.record('Dispatch', error);
    this.deps.output?.error(formatWebviewError('Dispatch', error));
    if (this.webviewErrorCount === 1) {
      const warn = this.deps.warn ?? ((text: string, ...items: string[]) => vscode.window.showWarningMessage(text, ...items));
      void Promise.resolve(warn('The Dispatch view hit an error. Details are in Output › Beadweaver.', 'Show Output')).then((choice) => {
        if (choice === 'Show Output') {
          this.deps.output?.show();
        }
      });
    }
  }

  /** A root cause's button in the trace panel (bw-uczr.8): `id` need not be the selected bead, since a root
   * cause is usually upstream of it. Runs the exact command `rootCauses` found for that bead's own state --
   * the same `VERB_TABLE` row the context menu would offer it. */
  private async traceVerb(view: DispatchView, id: string): Promise<void> {
    const cause = flattenCauses(view.trace.causes).find((c) => c.id === id);
    if (cause?.verb) {
      await this.deps.execute(cause.verb, id);
    }
  }

  /** A drag drop or Alt+Up/Down on a handle (bw-kkqa.1) reaches here: the host accepts the move only if `id`
   * is an epic or a bead of an epic in the model it last posted, and each neighbour it names is in that
   * set too, of the same kind and (for a bead) the same epic -- never trusting the page's own bookkeeping. */
  private async reorder(view: DispatchView | undefined, id: unknown, before: unknown, after: unknown): Promise<void> {
    if (!view || typeof id !== 'string' || (before !== undefined && typeof before !== 'string') || (after !== undefined && typeof after !== 'string')) {
      return;
    }
    const group = (name: string): string | undefined => {
      if (view.epics.some((e) => e.id === name)) {
        return 'epics';
      }
      const bead = view.beads.find((b) => b.id === name);
      return bead?.epicId !== undefined ? `epic:${bead.epicId}` : undefined;
    };
    const mine = group(id);
    if (mine === undefined || [before, after].some((n) => n !== undefined && (n === id || group(n) !== mine))) {
      return;
    }
    await this.runEpicWrite(() => this.deps.reorder(id, before as string | undefined, after as string | undefined));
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
  /**
   * A Peek button on bead `id` (bw-zwhb). Only the catalogue verbs a card offers, and only in a state the
   * catalogue lists for them: the page's word that a bead is running is not enough to stop it.
   */
  private async cardAction(view: DispatchView, id: string, kind: string): Promise<void> {
    if (!CARD_ACTIONS.includes(kind)) {
      return;
    }
    const state = view.beads.find((b) => b.id === id)?.state;
    if (kind === 'viewVerifyLog') {
      await this.deps.execute('beadweaver.viewVerifyLog', { id });
      return;
    }
    const entry = ACTION_CATALOGUE.find((e) => e.kind === kind);
    if (!entry || state === undefined || (entry.states !== undefined && !entry.states.includes(state))) {
      return;
    }
    await (entry.withId ? this.deps.execute(entry.command, id) : this.deps.execute(entry.command));
  }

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
    const { command, withId } = panelCommandFor(action.kind);
    await (withId ? this.deps.execute(command, id) : this.deps.execute(command));
  }
}
