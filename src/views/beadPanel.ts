import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { validPriceMultiplier } from '../dispatch/apiBudget';
import { peerBaselineOf, readOutlierPrefs } from '../dispatch/estimate';
import { logWebviewMessage } from './verbLog';
import { BackendError, CreateIssueInput, Issue, IssueBackend } from '../backend/types';
import { BeadPanelState, renderBeadPanel, resultKindOf } from './beadPanelHtml';
import { evidenceSource } from './decisionPanel';
import { drawWithEvidence, EVIDENCE_PATH_MESSAGES, EvidencePathDeps, EvidenceSource, handleEvidencePathMessage } from './evidencePaths';
import type { DecisionDemoItem } from './decisionHtml';
import { planOpen } from '../dispatch/fileDiff';
import type { FilesChanged } from '../dispatch/filesChanged';
import type { MainFiles } from '../dispatch/mainFiles';
import type { ShowSessionResult } from '../dispatch/launcher';
import { gitUri, openDiffWithVscode } from './gitContent';
import { MentionResolver } from './beadMentions';
import { BeadFormMode } from './beadForm';
import { knownLabelNames } from './labelsModel';
import { JUDGMENT_KEYS, JudgmentKey } from '../dispatch/conventions';
import { BeadFormFields, fieldsOf, planBeadSave, PlannedWrite } from './beadFormModel';
import { IssueActions, IssueActionsBackend, IssueActionsUi, WriteResult } from './issueActions';
import type { StateOf } from './issuesListHtml';
import { messageFor } from './backendMessages';
import { WhyDeps, WhyHost } from './whyHost';
import type { TestRunRecord } from '../dispatch/model/timeline';
import type { BeadRunsRead } from './beadRunsSource';
import { openRunLog } from './runLogDocument';
import { ActionClock, BEAD_PANEL_LATENCY, timedMessage } from '../metrics/catalogueLatency';
import { formDigest } from '../metrics/formLatency';
import { PaintChannel } from '../metrics/paintTrace';
import { isHeld } from '../dispatch/conventions';
import { stateDigestFor, stateModelUpdate, stateUnchanged } from '../metrics/stateLatency';

export const BEAD_PANEL_VIEW_TYPE = 'beadweaver.bead';

/**
 * Every message the page posts that the panel acts on; any other is ignored. Each is timed or exempt with a reason
 * (`BEAD_PANEL_LATENCY`, `BEAD_PANEL_LATENCY_EXEMPT`; checked by test, bw-pupa).
 */
export const BEAD_PANEL_MESSAGES: readonly string[] = [
  'confirmResult', 'editing', 'renderAnswer', 'explainCost', 'openCause', 'openRunLog', 'editBeadGates', 'reload', 'save', 'delete', 'addComment',
  'copyId', 'openDecision', 'showSession', 'openFile', 'revealPath', 'copyPath', 'lookupBeads',
];

const MEDIA_KIND: Record<string, 'image' | 'video' | undefined> = { '.png': 'image', '.gif': 'image', '.svg': 'image', '.mp4': 'video' };

/** What the Result group reads and does (bw-sjkr). It only reads: deciding happens on the Merge screen. */
export interface BeadResultDeps {
  openDecision(id: string): void;
  showSession(id: string): Promise<ShowSessionResult>;
  repoRoot?: () => string | undefined;
  mainFiles?: () => MainFiles | undefined;
  branchTip?: (branch: string) => Promise<string | undefined>;
  filesChanged?: (input: { branch?: string; mergedCommit?: string }) => Promise<FilesChanged>;
  openDiff?: (left: vscode.Uri, right: vscode.Uri, title: string) => Thenable<unknown>;
  openFile?: EvidencePathDeps['openFile'];
}

const textMeta = (issue: Issue, key: string): string => {
  const v = issue.metadata?.[key];
  return typeof v === 'string' ? v : '';
};

/** The log a bead's recorded verify result names (written before verify kept run records): the Runs list opens it from that row. */
function verifyLogOf(issue: Issue): string[] {
  const raw = issue.metadata?.verify;
  try {
    const log = (typeof raw === 'string' ? (JSON.parse(raw) as { logPath?: unknown }) : (raw as { logPath?: unknown } | undefined))?.logPath;
    return typeof log === 'string' && log !== '' ? [log] : [];
  } catch {
    return [];
  }
}

/** What the panel needs to build its own `IssueActions` instance; `ui` is the panel's own webview-bridged confirm (bw-yzwf.11). */
export interface BeadPanelActionsDeps {
  backend: IssueActionsBackend;
  refresh(): void;
  /** The Why section's reads and verbs (bw-uzkw.4); absent, it shows the bead's own fields only. */
  why?: WhyDeps;
  /** The bead's own runs from the shared test-run log (bw-ajwn.4's `testRunsFor`), for the Timeline; absent, it shows phases and steps only. */
  testRuns?(id: string): TestRunRecord[] | Promise<TestRunRecord[]>;
  /** "Gates for this bead..." (bw-uvke.6): asks what to change and writes `gate_override`; resolves with a refusal to show, or undefined. */
  editBeadGates?(id: string): Promise<string | undefined>;
  /** The Runs list's reads (bw-vezu): the run records that name the bead and the main commits that covered it; absent, the list shows only the verify result and AI review the bead carries. */
  runs?(issue: Issue): Promise<BeadRunsRead>;
  /** The Result group (bw-sjkr); absent, it shows the bead's own fields only and its buttons do nothing. */
  result?: BeadResultDeps;
}

type Mode = { kind: 'edit'; id: string } | (BeadFormMode & { kind: 'create' });

/** How long a background re-render waits for the form's `renderAnswer` before replacing the page anyway (a page whose script never answers). */
const RENDER_ANSWER_TIMEOUT_MS = 3000;

/**
 * One bead in an editor tab (bw-yzwf.9), now a single editable form (bw-yzwf.11): every field is
 * edited in place and Save posts one message, applied through `IssueActions` against a fresh
 * read (see `beadFormModel.ts`'s `planBeadSave` and docs/decisions.md "The bead panel is a single
 * editable form and posts messages" for the trust boundary). One tab per bead id; showing again
 * focuses it. Re-reads on every change event and redraws only when the read would draw a different
 * page (bw-zuwr), and never while the form has unsaved edits (`editing`), in
 * which case the re-render is deferred so it never silently overwrites what the user is typing;
 * the next Save re-reads fresh anyway, so nothing stale is ever written. `editing` reaches the host
 * a postMessage round-trip after the edit, so a change-event re-render over a shown form first asks
 * the page (`canRender`), which answers from its own synchronous dirty flag (bw-eepf).
 */
export class BeadPanel {
  private static readonly open = new Map<string, BeadPanel>();
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('bead', this.panel));
  }
  private readonly listener: vscode.Disposable;
  private readonly actions: IssueActions;
  private readonly why: WhyHost;
  /** The one full read of a render: every bead, closed ones included where the host can tell (a create form has no Why section). */
  private readonly everyBead: () => Promise<readonly Issue[]>;
  private readonly testRunsOf: (id: string) => TestRunRecord[] | Promise<TestRunRecord[]>;
  private readonly beadGates: ((id: string) => Promise<string | undefined>) | undefined;
  private readonly runsOf: ((issue: Issue) => Promise<BeadRunsRead>) | undefined;
  /** The logs the page now shown may open: a row's `openRunLog` message is honoured only for one of these (the page is not trusted with a path). */
  private openableLogs = new Set<string>();
  private readonly result: BeadResultDeps | undefined;
  /** The files the bead changes, from git, for the branch and commit `filesKey` names. */
  private files: FilesChanged | { kind: 'loading' } | undefined;
  private filesKey = '';
  /** Where the page now shown resolves evidence paths; its file messages are re-checked against it. */
  private source: EvidenceSource | undefined;
  /** The next page drawn opens scrolled to the Runs list (Show All Runs for This Bead). */
  private wantRuns = false;
  private renderSeq = 0;
  private hasRenderedOnce = false;
  private editing = false;
  private lastRenderedFields: BeadFormFields | undefined;
  /** `contentOf` the page now shown, so a background read that would draw the same page is skipped (bw-zuwr). */
  private shownContent: string | undefined;
  /** Whether the page now shown carries the form, whose script answers `canRender`. */
  private showingForm = false;
  /** A background re-render read and waiting on the form's `renderAnswer`. */
  private pendingRender: { seq: number; state: BeadPanelState; fields: BeadFormFields | undefined; timer: NodeJS.Timeout } | undefined;
  private disposed = false;
  private mode: Mode;
  private confirmBatch = false;
  private confirmSeq = 0;
  /** The latency sample of the write now running (bw-pupa): a confirm restarts or discards it, a shown error fails it. */
  private clock: ActionClock | undefined;
  private readonly pendingConfirms = new Map<number, (confirmed: boolean) => void>();

  static show(id: string, getBackend: () => IssueBackend | undefined, onChange: vscode.Event<void>, actionsDeps: BeadPanelActionsDeps, stateOf?: StateOf, mentions?: MentionResolver): BeadPanel {
    const existing = BeadPanel.open.get(id);
    if (existing) {
      existing.panel.reveal();
      return existing;
    }
    return new BeadPanel({ kind: 'edit', id }, getBackend, onChange, actionsDeps, stateOf, mentions);
  }

  /** Create Issue / New Child Bead… (bw-yzwf.8/.11): a fresh panel in create mode; never deduped (there is no id yet). */
  static showCreate(
    getBackend: () => IssueBackend | undefined,
    onChange: vscode.Event<void>,
    actionsDeps: BeadPanelActionsDeps,
    options: { parent?: string; parentLocked?: boolean },
    stateOf?: StateOf,
  ): BeadPanel {
    return new BeadPanel({ kind: 'create', ...options }, getBackend, onChange, actionsDeps, stateOf);
  }

  private constructor(
    mode: Mode,
    private readonly getBackend: () => IssueBackend | undefined,
    onChange: vscode.Event<void>,
    actionsDeps: BeadPanelActionsDeps,
    private readonly stateOf?: StateOf,
    private readonly mentions?: MentionResolver,
  ) {
    this.mode = mode;
    this.result = actionsDeps.result;
    const main = this.result?.mainFiles?.();
    this.panel = vscode.window.createWebviewPanel(BEAD_PANEL_VIEW_TYPE, mode.kind === 'edit' ? mode.id : 'New Bead', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      // A merged bead's media is a temp copy of main's file (bw-axzc.2); the webview may serve it as well as the workspace.
      ...(main ? { localResourceRoots: [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri), vscode.Uri.file(main.tempRoot)] } : {}),
    });
    const ui: IssueActionsUi = {
      confirm: async (message, actionLabel = 'Continue') => {
        if (this.confirmBatch) {
          return true;
        }
        const requestId = ++this.confirmSeq;
        const result = await new Promise<boolean>((resolve) => {
          this.pendingConfirms.set(requestId, resolve);
          void this.paint.post({ type: 'confirm', requestId, message, actionLabel });
        });
        if (result) {
          this.confirmBatch = true;
          this.clock?.restart(); // the wait was the user's, not the write's
        } else {
          this.clock?.discard();
        }
        return result;
      },
    };
    this.actions = new IssueActions({ backend: actionsDeps.backend, ui, refresh: actionsDeps.refresh });
    this.why = new WhyHost(actionsDeps.why);
    const why = actionsDeps.why;
    this.everyBead = why?.listIssues?.bind(why) ?? (async () => (await this.getBackend()?.list()) ?? []);
    this.testRunsOf = actionsDeps.testRuns ?? (() => []);
    this.beadGates = actionsDeps.editBeadGates;
    this.runsOf = actionsDeps.runs;
    if (mode.kind === 'edit') {
      BeadPanel.open.set(mode.id, this);
    }
    this.listener = onChange(() => void this.render({ background: true }));
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('bead', m), void this.handleMessage(m)));
    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.dropPendingRender();
      this.listener.dispose();
      if (this.mode.kind === 'edit') {
        BeadPanel.open.delete(this.mode.id);
      }
    });
    void this.render();
  }

  /**
   * `background` is a change-event re-render (the bead store's watcher, a poller): over a shown form
   * it only replaces the page once the form agrees. Save, Reload and Create replace it directly.
   */
  private async render(opts: { background?: boolean } = {}): Promise<void> {
    const seq = ++this.renderSeq;
    this.dropPendingRender();
    let state: BeadPanelState;
    let fields: BeadFormFields | undefined;
    // Every user label in the store, offered under the Labels field; a failed read just offers none (bw-mxvu).
    // The same read is the source of the Bill's comparison with similar beads (bw-stxq.6) and of its capacity cost,
    // both of which need closed beads: the Why section's list has them, `backend.list()` may not (bw-hqqs).
    let listed: Promise<readonly Issue[]> | undefined;
    const readEveryBead = (): Promise<readonly Issue[]> => (listed ??= this.everyBead());
    let peerSource: readonly Issue[] = [];
    const knownLabels = async (): Promise<string[]> => {
      try {
        peerSource = await readEveryBead();
        return knownLabelNames(peerSource);
      } catch {
        return [];
      }
    };
    if (this.mode.kind === 'create') {
      state = { kind: 'create', mode: this.mode, knownLabels: await knownLabels() };
    } else {
      const id = this.mode.id;
      try {
        const backend = this.getBackend();
        if (!backend) {
          throw new Error('No folder is open');
        }
        // The test-run log is read in the background (bw-szyr.4); a failed read leaves the Timeline without test runs, as a missing log does.
        const [issue, comments, dependents, known, testRuns] = await Promise.all([
          backend.show(id),
          backend.comments(id).catch(() => []),
          backend.dependents(id).catch(() => []),
          knownLabels(),
          Promise.resolve(this.testRunsOf(id)).catch((): TestRunRecord[] => []),
        ]);
        // The parent's judgments, shown as inherited when this bead has none (bw-1wr.16); a failed read shows none.
        const epic = issue.parent ? await backend.show(issue.parent).catch(() => undefined) : undefined;
        // The runs that name this bead and the main commits that covered it (bw-vezu); a failed read leaves the list with what the bead itself carries.
        const read = await this.runsOf?.(issue).catch((): BeadRunsRead | undefined => undefined);
        this.openableLogs = new Set([...(read?.records ?? []).map((r) => r.log), ...verifyLogOf(issue)]);
        const cfg = vscode.workspace.getConfiguration('beadweaver');
        const prefs = readOutlierPrefs((key) => cfg.get(key));
        state = {
          kind: 'bead', issue, comments, dependents, testRuns, knownLabels: known, epic,
          ...(read ? { runs: read.records, coveredCommits: read.covered } : {}),
          ...(this.wantRuns ? { focusRuns: true } : {}),
          priceMultiplier: validPriceMultiplier(cfg.get('cost.priceMultiplier')),
          peers: { baseline: peerBaselineOf(peerSource, issue.issueType, prefs.percentile, issue.id), prefs },
          ...this.why.state(issue),
          capacityCost: await this.why.capacityCost(issue, readEveryBead),
          readings: this.why.readings(),
          lookup: (other: string) => peerSource.find((i) => i.id === other),
          ...(await this.resultState(issue)),
        };
        fields = fieldsOf(issue);
        // Draw once off screen, so the copies of main's files the media need are on disk before the page is shown (bw-qmry).
        const built = state;
        await drawWithEvidence(this.source, () => renderBeadPanel(built, undefined, this.stateOf, this.mentions));
      } catch (err) {
        // `show` only ever asks bd for this one id, so a command-failed here means bd could not find
        // it — deleted (bw-yzwf.7) or never existed — rather than some other command failure.
        state = { kind: 'message', text: err instanceof BackendError && err.kind === 'command-failed' ? `${id} was deleted.` : messageFor(err) };
      }
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq !== this.renderSeq || (this.mode.kind === 'edit' && BeadPanel.open.get(this.mode.id) !== this)) {
      return;
    }
    // Most change events are not about this bead (pollers notify unconditionally, bw-zuwr): a read that
    // would draw exactly the page already shown neither reloads it nor claims it "changed elsewhere".
    if (opts.background && this.hasRenderedOnce && this.contentOf(state) === this.shownContent) {
      // The page already draws this: it shows any state action's result if the cockpit's state holds it (bw-pjwd.5).
      if (state.kind === 'bead') {
        this.paint.whenSettled(() => stateUnchanged('bead', (id) => (id === state.issue.id ? { state: this.stateOf?.(id), held: isHeld(state.issue) } : undefined)));
      }
      return;
    }
    if (this.editing && this.hasRenderedOnce) {
      // Unsaved edits are in the open form; never overwrite them silently. Save always re-reads fresh anyway.
      void this.paint.post({ type: 'updated' });
      return;
    }
    if (opts.background && this.hasRenderedOnce && this.showingForm) {
      const timer = setTimeout(() => {
        if (this.pendingRender?.seq === seq && !this.editing && !this.disposed) {
          this.show(state, fields);
        }
      }, RENDER_ANSWER_TIMEOUT_MS);
      this.dropPendingRender();
      this.pendingRender = { seq, state, fields, timer };
      void this.paint.post({ type: 'canRender', seq });
      return;
    }
    this.show(state, fields);
  }

  /** What the Result group needs beyond the bead: where its paths resolve, the branch tip and the changed files. */
  private async resultState(issue: Issue): Promise<Partial<Extract<BeadPanelState, { kind: 'bead' }>>> {
    const source = evidenceSource(issue, this.result?.repoRoot?.() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, this.result?.mainFiles?.());
    this.source = source;
    const kind = resultKindOf(issue);
    if (!kind) {
      return {};
    }
    await source?.ready();
    const branch = textMeta(issue, 'git_branch');
    const branchTip = branch !== '' ? await this.result?.branchTip?.(branch).catch(() => undefined) : undefined;
    // Only these states say anything about the files.
    if (kind === 'merged' || kind === 'ready' || kind === 'stuck') {
      this.readFiles(branch, textMeta(issue, 'merged_commit'));
    }
    return {
      ...(branchTip ? { branchTip } : {}),
      ...(this.files ? { files: this.files } : {}),
      ...(source
        ? {
            fileExists: (rel: string) => source.kind(rel) === 'file',
            folderExists: (rel: string) => source.kind(rel) === 'folder',
            mediaFor: (rel: string) => this.evidenceMedia(source, rel),
          }
        : {}),
    };
  }

  /** A criterion's media path as a webview URI, only for an image or video file strictly inside `source`. */
  private evidenceMedia(source: EvidenceSource, rel: string): DecisionDemoItem | undefined {
    const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
    const file = kind && source.kind(rel) === 'file' ? source.resolve(rel)?.full : undefined;
    return kind && file ? { rel, uri: this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString(), kind } : undefined;
  }

  /** Read the changed files from git without holding up the page, then draw again (as `DecisionPanel.readFiles`). */
  private readFiles(branch: string, mergedCommit: string): void {
    const read = this.result?.filesChanged;
    const key = `${branch}\n${mergedCommit}`;
    if (!read || key === this.filesKey) {
      return;
    }
    this.filesKey = key;
    this.files = { kind: 'loading' };
    void (async () => {
      let result: FilesChanged;
      try {
        result = await read({ ...(branch !== '' ? { branch } : {}), ...(mergedCommit !== '' ? { mergedCommit } : {}) });
      } catch (err) {
        result = { kind: 'unavailable', reason: err instanceof Error ? err.message : String(err) };
      }
      if (key === this.filesKey && !this.disposed) {
        this.files = result;
        await this.render({ background: true });
      }
    })();
  }

  private show(state: BeadPanelState, fields: BeadFormFields | undefined): void {
    this.dropPendingRender();
    this.hasRenderedOnce = true;
    this.wantRuns = false;
    this.lastRenderedFields = fields;
    this.shownContent = this.contentOf(state);
    this.showingForm = state.kind !== 'message';
    this.panel.title = state.kind === 'bead' ? state.issue.id : this.mode.kind === 'edit' ? this.mode.id : 'New Bead';
    const beadId = this.mode.kind === 'edit' ? this.mode.id : '';
    // What the page shows of this bead's state (bw-pjwd.5): the cockpit's state and the hold overlay on the bead it read.
    const read = (id: string) => (state.kind === 'bead' && id === beadId ? { state: this.stateOf?.(id), held: isHeld(state.issue) } : undefined);
    if (state.kind === 'bead') {
      stateModelUpdate('bead', read);
    }
    this.paint.setHtml(
      () => renderBeadPanel(state, crypto.randomBytes(16).toString('hex'), this.stateOf, this.mentions),
      state.kind === 'message' ? formDigest(beadId, 'message', true, state.text) : formDigest(beadId, state.kind === 'bead' ? 'bead' : 'create', true, undefined, stateDigestFor(read)?.states),
    );
  }

  /** True when a tab for `id` is already open: showing it again only focuses it, so there is no render to time. */
  static isOpen(id: string): boolean {
    return BeadPanel.open.has(id);
  }

  /** The open tab for `id`, if any. */
  static of(id: string): BeadPanel | undefined {
    return BeadPanel.open.get(id);
  }

  /** The page `state` draws, minus its per-render nonce: equal content means an identical page, whatever part of the read changed. */
  private contentOf(state: BeadPanelState): string {
    // Where the page opens scrolled is not content: drawing it once with the Runs focus must not make the next read look changed.
    return renderBeadPanel(state.kind === 'bead' && state.focusRuns ? { ...state, focusRuns: false } : state, undefined, this.stateOf);
  }

  /**
   * Show All Runs for This Bead (bw-vezu): opens the page scrolled to the Runs list with its first row focused. A page
   * already shown is told to scroll; one still being read opens there when it draws.
   */
  showRuns(): void {
    this.wantRuns = true;
    if (this.hasRenderedOnce) {
      this.post({ type: 'showRuns' });
    }
  }

  private dropPendingRender(): void {
    if (this.pendingRender) {
      clearTimeout(this.pendingRender.timer);
      this.pendingRender = undefined;
    }
  }

  /** The form's reply to `canRender`: replace the page only if it agreed, and only with the newest read. */
  private handleRenderAnswer(m: { seq?: unknown; ok?: unknown }): void {
    const pending = this.pendingRender;
    if (!pending || m.seq !== pending.seq || pending.seq !== this.renderSeq || this.disposed) {
      // A stale answer. If the form went inert agreeing to it, let it go again, unless a newer question is
      // already on its way: a thaw arriving after that one would reopen the form just before it is replaced.
      if (m.ok === true && !pending && !this.disposed) {
        this.post({ type: 'thaw' });
      }
      return;
    }
    if (m.ok === true) {
      this.show(pending.state, pending.fields);
    } else {
      // The form refused: it holds edits the 'editing' message may not have announced yet. It shows the banner itself.
      this.dropPendingRender();
      this.editing = true;
    }
  }

  private post(message: unknown): void {
    void this.paint.post(message);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown } | null | undefined;
    if (!m || typeof m !== 'object' || !BEAD_PANEL_MESSAGES.includes(m.type as string)) {
      return;
    }
    if (m.type === 'confirmResult') {
      const requestId = (m as { requestId?: unknown }).requestId;
      const resolve = typeof requestId === 'number' ? this.pendingConfirms.get(requestId) : undefined;
      if (resolve) {
        this.pendingConfirms.delete(requestId as number);
        resolve((m as { confirmed?: unknown }).confirmed === true);
      }
      return;
    }
    if (m.type === 'editing') {
      this.editing = (m as { editing?: unknown }).editing === true;
      return;
    }
    if (m.type === 'renderAnswer') {
      this.handleRenderAnswer(m as { seq?: unknown; ok?: unknown });
      return;
    }
    if (m.type === 'lookupBeads') {
      // What the Epic field and the add-dependency row match what is typed against (bw-vpta); a failed read offers none.
      const all = await this.everyBead().catch((): readonly Issue[] => []);
      this.post({ type: 'beads', beads: all.map(({ id, title, status, issueType }) => ({ id, title, status, issueType })) });
      return;
    }
    if (this.mode.kind === 'edit' && (m.type === 'explainCost' || m.type === 'openCause')) {
      const id = this.mode.id;
      const backend = this.getBackend();
      if (backend && (await this.why.handle(id, m as { type?: unknown; index?: unknown }, () => backend.show(id))) && m.type === 'explainCost') {
        await this.render();
      }
      return;
    }
    if (this.mode.kind === 'edit' && (m.type === 'copyId' || m.type === 'openDecision' || m.type === 'showSession')) {
      // Always this tab's own bead, whatever the page posts.
      const id = this.mode.id;
      if (m.type === 'copyId') {
        await vscode.env.clipboard.writeText(id);
      } else if (m.type === 'openDecision') {
        this.result?.openDecision(id);
      } else {
        const r = await this.result?.showSession(id).catch((err: unknown): ShowSessionResult => ({ shown: false, reason: 'no-session', message: err instanceof Error ? err.message : String(err) }));
        if (r && !r.shown) {
          this.post({ type: 'error', message: `Session not shown: ${r.message}` });
        }
      }
      return;
    }
    if (EVIDENCE_PATH_MESSAGES.has(m.type)) {
      const msg = m as { type?: unknown; path?: unknown; line?: unknown };
      // A path the Files changed list names opens what Merge changes in it; the list, not the page, says which.
      const plan = msg.type === 'openFile' && typeof msg.path === 'string' ? planOpen(this.files, msg.path) : undefined;
      if (plan?.kind === 'diff') {
        await (this.result?.openDiff ?? openDiffWithVscode)(gitUri(plan.left), gitUri(plan.right), plan.title);
      } else if (plan?.kind === 'readonly') {
        await (this.result?.openFile ?? ((u: vscode.Uri) => vscode.commands.executeCommand('vscode.open', u, { preview: true })))(gitUri(plan.file));
      } else {
        await handleEvidencePathMessage(msg, this.source, { report: (message) => this.post({ type: 'error', message }), ...(this.result?.openFile ? { openFile: this.result.openFile } : {}) });
      }
      return;
    }
    if (m.type === 'openRunLog') {
      const { logPath, line } = m as { logPath?: unknown; line?: unknown };
      if (typeof logPath === 'string' && this.openableLogs.has(logPath)) {
        await openRunLog(logPath, typeof line === 'number' ? line : undefined);
      }
      return;
    }
    if (this.mode.kind === 'edit' && m.type === 'editBeadGates') {
      const refusal = await this.beadGates?.(this.mode.id).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
      if (refusal) { this.post({ type: 'error', message: refusal }); }
      await this.render();
      return;
    }
    if (m.type === 'reload') {
      this.editing = false;
      await this.render();
      return;
    }
    if (m.type === 'save') {
      await this.timed('save', () => this.handleSave(m as { id?: unknown; mode?: unknown; fields?: unknown }));
      return;
    }
    if (m.type === 'delete') {
      await this.timed('delete', () => this.handleDelete(m as { id?: unknown }));
      return;
    }
    if (m.type === 'addComment') {
      await this.timed('addComment', () => this.handleAddComment(m as { id?: unknown; text?: unknown; formDirty?: unknown }));
    }
  }

  private timed(type: 'save' | 'delete' | 'addComment', act: () => Promise<void>): Promise<void> {
    return timedMessage(BEAD_PANEL_LATENCY[type], this.mode.kind === 'edit' ? this.mode.id : undefined, async (clock) => {
      this.clock = clock;
      try {
        await act();
      } finally {
        this.clock = undefined;
      }
    });
  }

  /** Shows `message` on the page as the write's error. */
  private refuse(message: string): void {
    this.clock?.fail(message);
    this.post({ type: 'error', message });
  }

  /**
   * Add comment (bw-yzwf.12): through `IssueActions.addComment` against a fresh read, so the
   * live-session confirm is the same guard every other write has; the text reaches bd on stdin
   * (`bdBackend.addComment`), never a shell. Append-only, so there is no stale value to conflict
   * with. When the form's fields hold unsaved edits (`formDirty`) the page is kept, not re-rendered.
   */
  private async handleAddComment(m: { id?: unknown; text?: unknown; formDirty?: unknown }): Promise<void> {
    if (this.mode.kind !== 'edit' || m.id !== this.mode.id || typeof m.text !== 'string') {
      return;
    }
    const backend = this.getBackend();
    if (!backend) {
      this.refuse('No folder is open.');
      return;
    }
    this.confirmBatch = false;
    let issue: Issue;
    try {
      issue = await backend.show(this.mode.id);
    } catch (err) {
      this.refuse(messageFor(err));
      return;
    }
    const r = await this.actions.addComment(issue, m.text);
    if (!r.ok) {
      if (r.reason === 'error') {
        this.refuse(r.message);
      }
      return;
    }
    if (m.formDirty === true) {
      this.post({ type: 'commentAdded', reloaded: false });
      return;
    }
    this.editing = false;
    await this.render();
    this.post({ type: 'commentAdded', reloaded: true });
  }

  private async handleSave(m: { id?: unknown; mode?: unknown; fields?: unknown }): Promise<void> {
    const fields = isFields(m.fields) ? m.fields : undefined;
    if (!fields) {
      return;
    }
    const backend = this.getBackend();
    if (!backend) {
      this.refuse('No folder is open.');
      return;
    }
    this.confirmBatch = false;
    if (this.mode.kind === 'create') {
      if (m.mode !== 'create') {
        return;
      }
      await this.handleCreate(fields);
      return;
    }
    if (m.id !== this.mode.id || !this.lastRenderedFields) {
      return;
    }
    const id = this.mode.id;
    let fresh: Issue;
    try {
      fresh = await backend.show(id);
    } catch (err) {
      this.refuse(messageFor(err));
      return;
    }
    const plan = planBeadSave(this.lastRenderedFields, fieldsOf(fresh), { ...judgmentOf(this.lastRenderedFields), ...fields });
    const failures: { field: string; message: string }[] = [];
    let judged = false;
    for (const write of plan.writes) {
      const result = await this.applyWrite(fresh, write);
      if (!result.ok) {
        if (result.reason === 'cancelled') {
          break;
        }
        failures.push({ field: write.field, message: result.message });
      } else if (isJudgmentKey(write.field)) {
        judged = true;
      }
    }
    if (judged) {
      // A re-judgment is stamped once per save, with the children it was made against (conventions "Judgment keys").
      const children = (await backend.dependents(id).catch(() => [])).filter((d) => d.type === 'parent-child').map((d) => d.id);
      const stamped = await this.actions.stampJudged(fresh, children);
      if (!stamped.ok && stamped.reason === 'error') {
        failures.push({ field: 'judged_at', message: stamped.message });
      }
    }
    this.editing = false;
    await this.render();
    if (failures.length > 0) {
      this.clock?.fail(failures.map((f) => `${f.field}: ${f.message}`).join('; '));
    }
    this.post({ type: 'saveResult', conflicts: [...plan.conflicts, ...plan.refused], failures });
  }

  private async handleCreate(fields: BeadFormFields): Promise<void> {
    const title = fields.title.trim();
    if (title === '') {
      this.clock?.discard(); // nothing was written
      this.post({ type: 'error', message: 'Title is required.' });
      return;
    }
    const mode = this.mode as BeadFormMode & { kind: 'create' };
    const input: CreateIssueInput = {
      title,
      issueType: fields.issueType,
      priority: fields.priority,
      description: fields.description.trim() === '' ? undefined : fields.description,
      parent: mode.parentLocked ? mode.parent : fields.parent.trim() === '' ? undefined : fields.parent,
      labels: fields.labels.length > 0 ? fields.labels : undefined,
      acceptanceCriteria: fields.acceptanceCriteria.trim() === '' ? undefined : fields.acceptanceCriteria,
    };
    const r = await this.actions.create(input);
    if (!r.ok) {
      this.refuse(r.message);
      return;
    }
    this.mode = { kind: 'edit', id: r.issue.id };
    BeadPanel.open.set(r.issue.id, this);
    this.editing = false;
    await this.render();
    this.post({ type: 'saveResult', conflicts: [], failures: [] });
  }

  private applyWrite(issue: Issue, write: PlannedWrite): Promise<WriteResult> {
    switch (write.field) {
      case 'title':
        return this.actions.rename(issue, write.value);
      case 'issueType':
        return this.actions.setType(issue, write.value);
      case 'priority':
        return this.actions.setPriority(issue, write.value);
      case 'status':
        return this.actions.setStatus(issue, write.value);
      case 'assignee':
        return this.actions.setAssignee(issue, write.value);
      case 'parent':
        return this.actions.setParent(issue, write.value);
      case 'description':
      case 'acceptanceCriteria':
      case 'design':
      case 'notes':
        return this.actions.updateText(issue, write.field, write.value);
      case 'value':
      case 'flywheel':
      case 'size':
        return this.actions.setJudgment(issue, write.field, write.value);
      case 'labels':
        return this.actions.setLabels(issue, write.value);
      case 'dependencies':
        return this.applyDependencies(issue, write.add, write.remove);
    }
  }

  private async applyDependencies(issue: Issue, add: { dependsOnId: string; type: string }[], remove: { dependsOnId: string }[]): Promise<WriteResult> {
    for (const r of remove) {
      const result = await this.actions.removeDependency(issue, r.dependsOnId);
      if (!result.ok) {
        return result;
      }
    }
    for (const a of add) {
      const result = await this.actions.addDependency(issue, a.dependsOnId, a.type);
      if (!result.ok) {
        return result;
      }
    }
    return { ok: true };
  }

  private async handleDelete(m: { id?: unknown }): Promise<void> {
    if (this.mode.kind !== 'edit' || m.id !== this.mode.id) {
      return;
    }
    const backend = this.getBackend();
    if (!backend) {
      this.refuse('No folder is open.');
      return;
    }
    this.confirmBatch = false;
    let issue: Issue;
    try {
      issue = await backend.show(this.mode.id);
    } catch (err) {
      this.refuse(messageFor(err));
      return;
    }
    const r = await this.actions.delete(issue);
    if (!r.ok) {
      if (r.reason === 'error') {
        this.refuse(r.message);
      }
      return;
    }
    this.post({ type: 'deleted' });
    this.panel.dispose();
  }
}

const isJudgmentKey = (field: string): field is JudgmentKey => (JUDGMENT_KEYS as readonly string[]).includes(field);

/** The judgment part of `fields`: what a submission that omits those keys is taken to say (no change). */
const judgmentOf = (f: BeadFormFields): Pick<BeadFormFields, JudgmentKey> => ({ value: f.value, flywheel: f.flywheel, size: f.size });

/** The judgment fields are optional on the wire (a submission without them leaves them as rendered); the rest are required. */
function isFields(v: unknown): v is BeadFormFields {
  const f = v as Partial<BeadFormFields> | null;
  return (
    !!f &&
    typeof f === 'object' &&
    (f.value === undefined || typeof f.value === 'string') &&
    (f.flywheel === undefined || typeof f.flywheel === 'string') &&
    (f.size === undefined || typeof f.size === 'string') &&
    typeof f.title === 'string' &&
    typeof f.issueType === 'string' &&
    typeof f.priority === 'number' &&
    typeof f.status === 'string' &&
    typeof f.assignee === 'string' &&
    typeof f.description === 'string' &&
    typeof f.acceptanceCriteria === 'string' &&
    typeof f.design === 'string' &&
    typeof f.notes === 'string' &&
    Array.isArray(f.labels) &&
    typeof f.parent === 'string' &&
    Array.isArray(f.dependencies)
  );
}
