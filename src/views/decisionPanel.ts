/**
 * The decision screen (bw-jmqz.5, bw-btfj, docs/design/dispatch-views.md): one panel shown both at Merge (a
 * Ready-to-merge bead) and at Stuck (a Failed one). Reached from `beadweaver.mergeReviewBead` (Merge…, everywhere
 * it is offered) and from `beadweaver.openDecisionBead` (the Failed/Stuck Needs-you row's click), both calling
 * `DecisionPanel.show` through `CommandDeps.openDecision` (dispatchCommands.ts, extension.ts) rather than the old
 * bead-panel-plus-modal combo (removed from mergeReview.ts). Rendering is pure (decisionHtml.ts); this class owns
 * the webview, the fresh read that decides which state to show, and the button messages the page posts back.
 */

import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { ActionClock, DECISION_LATENCY, timedMessage } from '../metrics/catalogueLatency';
import { formDigest } from '../metrics/formLatency';
import { PaintChannel } from '../metrics/paintTrace';
import { Issue, IssueBackend } from '../backend/types';
import { AcceptAndDeferResult, CriterionMarks, DecisionSendResult,MergeResult, RejectResult, SetAsideResult } from '../dispatch/actions';
import { customerValueFor, isFailureWait, LABEL_NEEDS_MERGE, META_MERGED_COMMIT } from '../dispatch/conventions';
import { demoDirOf, demoMediaOf, demoRelDir, mediaWasPruned, sharedDemoMediaOf } from '../dispatch/demoMedia';
import { readLocalEvents } from '../backend/localEvents';
import { planOpen } from '../dispatch/fileDiff';
import { FilesChanged } from '../dispatch/filesChanged';
import { gitUri, openDiffWithVscode } from './gitContent';
import { MainFiles } from '../dispatch/mainFiles';
import { recordedTarget } from '../dispatch/mainBranch';
import { ShowSessionResult } from '../dispatch/launcher';
import { Decision, decisionOf } from '../dispatch/verify';
import { PendingActions } from '../dispatch/pendingActions';
import { listRuns } from '../dispatch/runRecord';
import { openRunLog } from './runLogDocument';
import { DecisionDemoItem, DecisionPanelState, DecisionRead, ReadState, renderDecisionPanel } from './decisionHtml';
import { reviewRecordingOf, ReviewRecording } from './recordingReviewHtml';
import { RecordingWatch, UnwatchedSetting } from '../dispatch/recordingWatch';
import { CapacityCost } from '../dispatch/capacityCost';
import { RunRecord } from '../dispatch/runRecord';
import { checkoutSource, drawWithEvidence, EVIDENCE_PATH_MESSAGES, EvidencePathDeps, EvidenceSource, firstSource, folderSource, handleEvidencePathMessage, mainSource } from './evidencePaths';
import { hasInput, PageState, parsePageState } from './pageState';
import { WhyDeps, WhyHost } from './whyHost';

export { resolveEvidenceFile } from './evidencePaths';

export const DECISION_PANEL_VIEW_TYPE = 'beadweaver.decision';

/** What the decision screen's buttons call; a subset of `DispatchActions` kept narrow for testing. */
export interface DecisionActions {
  merge(id: string, opts?: { review?: boolean; rating?: number; note?: string } & CriterionMarks): Promise<MergeResult>;
  reject(id: string, reason: string): Promise<RejectResult>;
  acceptAndDefer(id: string, deferred: readonly number[], reason: string, marks?: CriterionMarks): Promise<AcceptAndDeferResult>;
  showSession(id: string): Promise<ShowSessionResult>;
  setAside(id: string, onConfirmed?: () => boolean): Promise<SetAsideResult>;
  /** The decision's option (bw-beyk): Talk, then the choice typed into the session with "waits for the human's reply before acting". */
  pickDecision(id: string, option: string): Promise<DecisionSendResult>;
  /** Discuss… (bw-beyk): Talk, then ask the session to restate the decision in at most 5 lines and wait. */
  discussDecision(id: string): Promise<DecisionSendResult>;
  /** The decision's technical detail was opened (bw-beyk): an event only. */
  decisionDetail(id: string): Promise<void>;
}

export interface DecisionPanelDeps extends Omit<EvidencePathDeps, 'report'> {
  backend: Pick<IssueBackend, 'show'>;
  /**
   * Where a change event reads the bead (bw-mysd.1): the cached snapshot, so a refresh costs no `bd show`. A button's
   * result and Reload still read `backend`, which is fresh. Absent, change events read `backend` too.
   */
  snapshot?: Pick<IssueBackend, 'show'>;
  actions: DecisionActions;
  /** Feedback after a button's action settles (success or refusal); the host decides how to show it. */
  report(message: string): void;
  /**
   * Pending actions (bw-tjvp): the shared host-side registry, so Merge… marks the bead pending the
   * instant its button fires, same as plain Merge and Verify now in `dispatchCommands.ts`. Optional,
   * defaulting to a private instance, so a fixture exercising none of this need not supply one.
   */
  pending?: PendingActions;
  /** The main checkout (bw-tqme): evidence paths resolve here once the bead is merged; before, in its worktree. */
  repoRoot?: () => string | undefined;
  /** The main ref's files (bw-axzc.2): a merged bead's evidence and demo media are read from here, not the checkout's branch. */
  mainFiles?: () => MainFiles | undefined;
  /** The Why section's reads and verbs (bw-uzkw.4); absent, it shows the bead's own fields only. */
  why?: WhyDeps;
  /** The Files changed section's git read (bw-xjhp.6): runs in the host, touches no branch, index or worktree. Absent, the section says it is not read here. */
  filesChanged?: (input: { branch?: string; mergedCommit?: string }) => Promise<FilesChanged>;
  /** Shows a file's diff (bw-xjhp.7): two git-object URIs (gitContent.ts); defaults to `vscode.diff`. */
  openDiff?: (left: vscode.Uri, right: vscode.Uri, title: string) => Thenable<unknown>;
  /** The directory of the run records and logs (`runsDir`, bw-tbws): the Checks table on the Merge screen lists this bead's runs from it (bw-uerb). Absent: no runs are listed. */
  runsDir?: () => Promise<string | undefined>;
  /** The tip of a local branch now (bw-xyyk): the Checks section marks a check stale when it tested another tip. Absent: staleness is not shown. */
  branchTip?: (branch: string) => Promise<string | undefined>;
  /** Opens a run's log in the read-only tab at a line (`openRunLog`); defaults to the real one. */
  openRunLog?: (logPath: string, line?: number) => Promise<void>;
  /** What the user has watched of a bead's recording (bw-czcn.7). Absent: nothing is kept, shown or held. */
  watch?: Pick<RecordingWatch, 'state' | 'seen' | 'mark'>;
}

const MEDIA_KIND: Record<string, 'image' | 'video' | undefined> = { '.png': 'image', '.gif': 'image', '.svg': 'image', '.mp4': 'video' };

const isMerged = (issue: Issue): boolean => typeof issue.metadata?.[META_MERGED_COMMIT] === 'string' && issue.metadata[META_MERGED_COMMIT] !== '';

/**
 * Where evidence paths resolve (bw-tqme, bw-axzc.2): the main ref once `merged_commit` is stamped (the main checkout's
 * working tree may have any branch out; the checkout is only the fallback when no main ref can be read), the bead's
 * worktree before.
 */
export function evidenceSource(issue: Issue, repoRoot: string | undefined, main: MainFiles | undefined): EvidenceSource | undefined {
  const worktree = issue.metadata?.git_worktree_path;
  const recorded = typeof worktree === 'string' && worktree.trim() !== '' ? worktree : undefined;
  const primary: EvidenceSource | undefined = isMerged(issue)
    ? main ? mainSource(main) : repoRoot === undefined ? undefined : checkoutSource(repoRoot)
    : recorded === undefined ? undefined : checkoutSource(recorded);
  // bw-sava: the bead's own shared demo folder (.beads/bw-media/<id>/, ignored, in neither the worktree nor main's tree).
  const base = repoRoot ?? recorded;
  const shared = base === undefined ? undefined : folderSource(demoDirOf(base, issue.id), demoRelDir(issue.id));
  return primary && shared ? firstSource(primary, shared) : primary ?? shared;
}

/**
 * Every message the page posts that the panel acts on; any other is ignored. Each is timed or exempt with a reason
 * (`DECISION_LATENCY`, `DECISION_LATENCY_EXEMPT`; checked by test), so a new button cannot go unmeasured (bw-pupa).
 */
export const DECISION_MESSAGES = [
  'pageState', 'reload', 'explainCost', 'openCause', 'openFile', 'openRunLog', 'revealPath', 'copyPath',
  'merge', 'reject', 'acceptAndDefer', 'showSession', 'setAside', 'decisionPick', 'decisionDiscuss', 'decisionDetail', 'watched',
] as const;

/** The refusal prefix each action reports, reused for a thrown error (bw-stnt). */
const NOT_DONE: Record<string, string> = {
  openFile: 'Not opened:',
  revealPath: 'Not revealed:',
  copyPath: 'Not copied:',
  merge: 'Not merged:',
  reject: 'Not rejected:',
  acceptAndDefer: 'Not queued:',
  showSession: 'Session not shown:',
  setAside: 'Not set aside:',
  decisionPick: 'Not sent:',
  decisionDiscuss: 'Not sent:',
};

/** One tab per bead id, like `BeadPanel`; re-reads on every change event and after every button press. */
export class DecisionPanel {
  private static readonly open = new Map<string, DecisionPanel>();
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('decision', this.panel));
  }
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  private drawSeq = 0;
  /** The run logs the last render listed (bw-uerb): the only paths an `openRunLog` message may open. */
  private runLogs: ReadonlySet<string> = new Set();
  private readonly pendingActions: PendingActions;
  /** The root the last render linked evidence paths against; `openFile` resolves against the same one. */
  private fileRoot: EvidenceSource | undefined;
  /** The decision the last render showed (bw-beyk): a posted option index is mapped to its label against it. */
  private decision: Decision | undefined;
  private readonly why: WhyHost;
  /** `renderDecisionPanel` of the page now shown, minus its nonce and restore block (bw-mysd.1). */
  private shownContent: string | undefined;
  /** What the page last reported it holds (pageState.ts): drives "touched" and is embedded in a redraw as the restore fallback. */
  private pageState: PageState | undefined;
  /** The bead and branch tip the page's recording was drawn for (bw-czcn.7): a "watched" message counts for these. */
  private watching: { issue: Issue; tip: string } | undefined;
  /** The Files changed read (bw-xjhp.6): `loading` until the first git read settles; kept across background redraws. */
  private files: FilesChanged | { kind: 'loading' } | undefined;
  private filesSeq = 0;

  static show(id: string, deps: DecisionPanelDeps, onChange: vscode.Event<void>): DecisionPanel {
    const existing = DecisionPanel.open.get(id);
    if (existing) {
      existing.panel.reveal();
      existing.readFiles(); // re-shown: the target may have moved since the page was drawn
      return existing;
    }
    return new DecisionPanel(id, deps, onChange);
  }

  static of(id: string): DecisionPanel | undefined {
    return DecisionPanel.open.get(id);
  }

  private constructor(
    private readonly id: string,
    private readonly deps: DecisionPanelDeps,
    onChange: vscode.Event<void>,
  ) {
    const main = deps.mainFiles?.();
    this.panel = vscode.window.createWebviewPanel(DECISION_PANEL_VIEW_TYPE, `${id} decision`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      // A merged bead's media is a temp copy of main's file (bw-axzc.2); the webview may serve it as well as the workspace.
      ...(main ? { localResourceRoots: [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri), vscode.Uri.file(main.tempRoot)] } : {}),
    });
    this.pendingActions = deps.pending ?? new PendingActions();
    this.why = new WhyHost(deps.why);
    DecisionPanel.open.set(id, this);
    this.listener = onChange(() => void this.render({ background: true }));
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('decision', m), void this.handleMessage(m)));
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      DecisionPanel.open.delete(id);
    });
    this.files = deps.filesChanged ? { kind: 'loading' } : undefined;
    void this.render().then(() => this.readFiles());
  }

  /**
   * Read the changed files from git without holding up the page (bw-xjhp.6): the page is already shown, `files` stays
   * what it was (or `loading`) until git answers, and then the page is drawn again as a background change, which keeps
   * anything the user typed. A newer read supersedes an older one still running.
   */
  private readFiles(): void {
    const read = this.deps.filesChanged;
    if (!read) {
      return;
    }
    const seq = ++this.filesSeq;
    void (async () => {
      let result: FilesChanged;
      try {
        const issue = await (this.deps.snapshot ?? this.deps.backend).show(this.id);
        const branch = issue.metadata?.git_branch;
        const merged = issue.metadata?.[META_MERGED_COMMIT];
        result = await read({
          ...(typeof branch === 'string' && branch !== '' ? { branch } : {}),
          ...(typeof merged === 'string' && merged !== '' ? { mergedCommit: merged } : {}),
        });
      } catch (err) {
        result = { kind: 'unavailable', reason: err instanceof Error ? err.message : String(err) };
      }
      if (seq === this.filesSeq && DecisionPanel.open.get(this.id) === this) {
        this.files = result;
        await this.render({ background: true });
      }
    })();
  }

  /**
   * Demo media under `docs/demos/<id>/` as webview-servable URIs: a merged bead's from the main ref (a temp copy of
   * each file, bw-axzc.2), an unmerged bead's from its own worktree; `[]` without either or without evidence.
   */
  private async demoMediaFor(issue: Issue): Promise<DecisionDemoItem[]> {
    // bw-vbsy.1: the demo lives in the main checkout's shared, ignored .beads/bw-media/<id>/, merged or not, worktree gone or not.
    const recorded = issue.metadata?.git_worktree_path;
    const base = this.deps.repoRoot?.() ?? (typeof recorded === 'string' && recorded.trim() !== '' ? recorded : undefined);
    if (base !== undefined) {
      const shared = sharedDemoMediaOf(base, issue.id);
      if (shared.length > 0) {
        const folder = demoDirOf(base, issue.id);
        return shared.flatMap((rel) => {
          const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
          return kind ? [{ rel, kind, dir: demoRelDir(issue.id), uri: this.panel.webview.asWebviewUri(vscode.Uri.file(path.join(folder, rel))).toString() }] : [];
        });
      }
    }
    // Nothing shared: a bead demoed before bw-vbsy.1 has its demo committed under docs/demos/<id>/.
    const main = isMerged(issue) ? this.deps.mainFiles?.() : undefined;
    if (main) {
      await main.ready(); // main's tree listing, one async git call (bw-qmry)
      const items: DecisionDemoItem[] = [];
      for (const rel of main.files(`docs/demos/${issue.id}`)) {
        const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
        const file = kind ? await main.materialize(`docs/demos/${issue.id}/${rel}`) : undefined;
        if (kind && file) {
          items.push({ rel, uri: this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString(), kind });
        }
      }
      return items;
    }
    const worktree = issue.metadata?.git_worktree_path;
    if (typeof worktree !== 'string' || worktree.trim() === '') {
      return [];
    }
    return demoMediaOf(worktree, issue.id).flatMap((rel) => {
      const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
      if (!kind) {
        return [];
      }
      const uri = this.panel.webview.asWebviewUri(vscode.Uri.file(path.join(worktree, 'docs', 'demos', issue.id, rel))).toString();
      return [{ rel, uri, kind }];
    });
  }

  /** The bead's before and after recording (bw-czcn.5), from its media folder only; undefined when there is none. */
  private recordingFor(issue: Issue): ReviewRecording | undefined {
    const recorded = issue.metadata?.git_worktree_path;
    const base = this.deps.repoRoot?.() ?? (typeof recorded === 'string' && recorded.trim() !== '' ? recorded : undefined);
    return base === undefined ? undefined : reviewRecordingOf(base, issue.id, issue.acceptanceCriteria, (file) => this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString());
  }

  /** A criterion's media path (bw-msxj.14) as a webview URI, only for an image or video file strictly inside `source`. */
  private evidenceMedia(source: EvidenceSource, rel: string): DecisionDemoItem | undefined {
    const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
    const file = kind && source.kind(rel) === 'file' ? source.resolve(rel)?.full : undefined;
    return kind && file ? { rel, uri: this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString(), kind } : undefined;
  }

  /**
   * `background` is a change event (a store refresh, an agent's transcript write): it reads through the snapshot, draws
   * nothing when the page would be the same, and over a page the human has typed on only offers Reload (bw-mysd.1).
   * A button's result and Reload read fresh and always replace the page, restoring what was typed.
   */
  private async render(opts: { background?: boolean } = {}): Promise<void> {
    const seq = ++this.renderSeq;
    const reader = opts.background ? (this.deps.snapshot ?? this.deps.backend) : this.deps.backend;
    let state: DecisionPanelState;
    let customerValue: string | undefined;
    /** Set once the first paint is out, for a draw that waits on slower reads (bw-jgxh). */
    let fill: (() => Promise<void>) | undefined;
    let compose: (() => DecisionPanelState) | undefined;
    try {
      const issue = await reader.show(this.id);
      const labels = issue.labels ?? [];
      const kind = labels.includes(LABEL_NEEDS_MERGE) ? 'ready' : isFailureWait(issue) ? 'failed' : undefined;
      const actionFailure = this.pendingActions.failedAction(this.id)?.text;
      if (kind === undefined) {
        state = {
          kind: 'message',
          text: `${this.id} is not awaiting a decision: it is neither ready to merge nor waiting on the user for a failure.${actionFailure ? ` ${actionFailure}.` : ''}`,
        };
      } else {
        const root = evidenceSource(issue, this.deps.repoRoot?.(), this.deps.mainFiles?.());
        this.fileRoot = root;
        const fileExists = root === undefined ? undefined : (rel: string) => root.kind(rel) === 'file';
        const folderExists = root === undefined ? undefined : (rel: string) => root.kind(rel) === 'folder';
        const mediaFor = root === undefined ? undefined : (rel: string) => this.evidenceMedia(root, rel);
        this.decision = kind === 'failed' ? decisionOf(issue, issue.metadata ?? {}) : undefined;
        const repoRoot = this.deps.repoRoot?.();
        const landsOn = repoRoot === undefined ? undefined : recordedTarget(repoRoot); // bw-rjqy: named only when it is not the default branch
        // The slower reads (bw-jgxh): everything the bead's own row already says is drawn at once, and each of these
        // fills its own place when it lands, or says why it could not be read. A change event (`background`) has the
        // page already shown and waits for them instead, so a redraw never flickers back to a marker.
        const data: { epic?: Issue; demoMedia: DecisionDemoItem[]; recording?: ReviewRecording; tip?: string; mode?: UnwatchedSetting; mediaPruned: boolean; runs: RunRecord[]; capacityCost?: CapacityCost } = { demoMedia: [], mediaPruned: false, runs: [] };
        const pending: Partial<Record<DecisionRead, ReadState>> = {};
        const reads: Promise<void>[] = [];
        const start = <T>(key: DecisionRead, read: () => Promise<T>, apply: (value: T) => void): void => {
          pending[key] = 'reading';
          reads.push(
            read().then(
              (value) => {
                apply(value);
                delete pending[key];
              },
              (err) => {
                pending[key] = { failed: err instanceof Error ? err.message : String(err) };
              },
            ).then(() => (fill ? fill() : undefined)),
          );
        };
        if (issue.parent) {
          const parent = issue.parent;
          start('epic', () => reader.show(parent), (epic) => (data.epic = epic));
        }
        const readDemo = async () => {
          const demoMedia = await this.demoMediaFor(issue);
          const recording = this.recordingFor(issue);
          return { demoMedia, recording, watch: recording ? await this.deps.watch?.state(issue) : undefined };
        };
        start('demo', readDemo, ({ demoMedia, recording, watch }) => {
          data.demoMedia = demoMedia;
          data.recording = recording;
          data.tip = watch?.tip;
          data.mode = watch?.mode;
          this.watching = watch ? { issue, tip: watch.tip } : undefined;
          data.mediaPruned = demoMedia.length === 0 && repoRoot !== undefined && mediaWasPruned(readLocalEvents(repoRoot, issue.id).map((c) => c.text));
        });
        const runsDir = this.deps.runsDir;
        // bw-xyyk: the branch's tip now, for the stale mark: one local rev-parse, read before the first paint.
        const gitBranch = issue.metadata?.git_branch;
        const branchTip = typeof gitBranch === 'string' && gitBranch !== '' ? await this.deps.branchTip?.(gitBranch).catch(() => undefined) : undefined;
        if (runsDir) {
          start('runs', async () => {
            const dir = await runsDir();
            return dir ? (await listRuns(dir)).filter((r) => r.beads.includes(issue.id)) : [];
          }, (runs) => {
            data.runs = runs;
            this.runLogs = new Set(runs.map((r) => r.log));
          });
        }
        start('cost', () => this.why.capacityCost(issue), (capacityCost) => (data.capacityCost = capacityCost));
        compose = (): DecisionPanelState => {
          customerValue = customerValueFor(issue, data.epic);
          return {
            kind, issue, epic: data.epic, demoMedia: data.demoMedia, ...(data.recording ? { recording: data.recording } : {}), ...(data.mode !== undefined && data.tip !== undefined && this.deps.watch ? { watch: { mode: data.mode, tip: data.tip, seen: this.deps.watch.seen(issue.id, data.tip) } } : {}), runs: data.runs,...(branchTip ? { branchTip } : {}), ...(data.mediaPruned ? { mediaPruned: true } : {}), ...(actionFailure ? { actionFailure } : {}), fileExists, folderExists, mediaFor, decision: this.decision, ...(this.files ? { files: this.files } : {}), ...(landsOn === undefined ? {} : { landsOn }), ...this.why.state(issue), ...(data.capacityCost ? { capacityCost: data.capacityCost } : {}), readings: this.why.readings(), pending: { ...pending },
          };
        };
        const composeNow = compose;
        if (opts.background) {
          await Promise.all(reads);
        } else if (reads.length > 0) {
          // Each landing read draws the page again over the one shown, keeping what the user typed and where they scrolled.
          fill = async () => {
            if (seq === this.renderSeq && DecisionPanel.open.get(this.id) === this) {
              await this.draw(seq, () => ({ state: composeNow(), customerValue }), {});
            }
          };
        }
        state = compose();
      }
    } catch (err) {
      state = { kind: 'message', text: err instanceof Error ? err.message : String(err) };
    }
    if (seq !== this.renderSeq || DecisionPanel.open.get(this.id) !== this) {
      return;
    }
    const first = state;
    const current = compose;
    await this.draw(seq, current ? () => ({ state: current(), customerValue }) : () => ({ state: first, customerValue }), opts);
  }

  /**
   * Draws the page for `getState()`, read at the moment the draw starts so that of two draws in flight the later one
   * always carries the newer reads (bw-jgxh). Pollers notify unconditionally: a read that draws the page already shown
   * changes nothing (as BeadPanel.contentOf, bw-zuwr).
   */
  private async draw(seq: number, getState: () => { state: DecisionPanelState; customerValue: string | undefined }, opts: { background?: boolean }): Promise<void> {
    const drawSeq = ++this.drawSeq;
    let { state, customerValue } = getState();
    // The draw may ask for temp copies of main's files that are not on disk yet: they are made off the host thread, then it draws again (bw-qmry).
    let content: string;
    // What was watched is left out of the comparison (bw-czcn.7): the page marks it in place, and a redraw would stop the
    // recording it is playing. The branch tip stays in, so a new commit does redraw the marks away.
    const compared = (): string => {
      const s = state.kind !== 'message' && state.watch ? { ...state, watch: { ...state.watch, seen: {} } } : state;
      return renderDecisionPanel(s, customerValue) + (s.kind !== 'message' && s.watch ? s.watch.tip : '');
    };
    try {
      content = await drawWithEvidence(this.fileRoot, compared);
    } catch (err) {
      state = { kind: 'message', text: err instanceof Error ? err.message : String(err) };
      content = compared();
    }
    if (seq !== this.renderSeq || drawSeq !== this.drawSeq || DecisionPanel.open.get(this.id) !== this) {
      return;
    }
    if (opts.background && this.shownContent !== undefined) {
      if (content === this.shownContent) {
        return;
      }
      if (hasInput(this.pageState)) {
        void this.paint.post({ type: 'changed' });
        return;
      }
    }
    this.shownContent = content;
    if (state.kind === 'message') {
      this.pageState = undefined;
    }
    this.panel.title = `${this.id} decision`;
    this.paint.setHtml(
      () => renderDecisionPanel(state, customerValue, crypto.randomBytes(16).toString('hex'), this.pageState),
      state.kind === 'message' ? formDigest(this.id, 'message', true, state.text) : formDigest(this.id, 'decision'),
    );
  }

  /** A button's action, timed by its `DECISION_LATENCY` entry; `refusal` says why a result counts as failed. */
  private timed<R>(type: (typeof DECISION_MESSAGES)[number], act: (clock: ActionClock) => Promise<R>, refusal: (result: R) => string | undefined): Promise<R> {
    return timedMessage(DECISION_LATENCY[type], this.id, async (clock) => {
      const result = await act(clock);
      const why = refusal(result);
      if (why !== undefined) {
        clock.fail(why);
      }
      return result;
    });
  }

  /** Public for tests: a webview page cannot be driven from the extension host (same as `AskFormPanel`). */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; reason?: unknown; deferred?: unknown; rating?: unknown; note?: unknown; path?: unknown; line?: unknown; index?: unknown } | undefined;
    if (!(DECISION_MESSAGES as readonly unknown[]).includes(m?.type)) {
      return;
    }
    if (m && (m as { type?: unknown }).type === 'pageState') {
      // The page's typed input and place (pageState.ts); remembered, never a reason to redraw.
      this.pageState = parsePageState((m as { state?: unknown }).state) ?? this.pageState;
      return;
    }
    if (m && m.type === 'reload') {
      this.readFiles();
      await this.render();
      return;
    }
    if (m && m.type === 'watched') {
      // A clip played to its end (bw-czcn.7): kept, and no redraw, since the page has marked it and is still playing.
      const { criterion, which } = m as { criterion?: unknown; which?: unknown };
      if (this.watching && typeof criterion === 'number' && Number.isInteger(criterion) && (which === 'before' || which === 'after')) {
        await this.deps.watch?.mark(this.watching.issue, this.watching.tip, criterion, which);
      }
      return;
    }
    const reason = typeof m?.reason === 'string' ? m.reason : '';
    const numbers = (raw: unknown): number[] => (Array.isArray(raw) ? raw.filter((n): n is number => Number.isInteger(n)) : []);
    const deferred = numbers(m?.deferred);
    // What the user marked on the page (bw-rabb); a message without marks is a Merge with nothing marked.
    const { approved, notRight } = (message ?? {}) as { approved?: unknown; notRight?: unknown };
    const marks: CriterionMarks = { ...(Array.isArray(approved) ? { approved: numbers(approved) } : {}), ...(Array.isArray(notRight) ? { notRight: numbers(notRight) } : {}) };
    if (m && (m.type === 'explainCost' || m.type === 'openCause')) {
      await this.why.handle(this.id, m as { type?: unknown; index?: unknown }, () => this.deps.backend.show(this.id));
      if (m.type === 'explainCost') {
        await this.render();
      }
      return;
    }
    let cancelled = false;
    try {
      if (m && m.type === 'openFile' && typeof m.path === 'string') {
        // A path the Files changed list names opens what Merge will change in it (bw-xjhp.7); the list, not the page, says which.
        const plan = planOpen(this.files, m.path);
        if (plan.kind === 'diff') {
          await (this.deps.openDiff ?? openDiffWithVscode)(gitUri(plan.left), gitUri(plan.right), plan.title);
          return;
        }
        if (plan.kind === 'readonly') {
          await (this.deps.openFile ?? ((u) => vscode.commands.executeCommand('vscode.open', u, { preview: true })))(gitUri(plan.file));
          return;
        }
      }
      if (m && m.type === 'openRunLog') {
        // Only a log the last render listed for this bead opens: the page's path is never trusted (bw-uerb).
        const logPath = (m as { logPath?: unknown }).logPath;
        if (typeof logPath === 'string' && this.runLogs.has(logPath)) {
          const line = typeof m.line === 'number' && Number.isInteger(m.line) && m.line > 0 ? m.line : undefined;
          await (this.deps.openRunLog ?? openRunLog)(logPath, line);
        }
        return;
      }
      if (m && EVIDENCE_PATH_MESSAGES.has(m.type)) {
        // A file link (bw-tqme) or a path's Reveal / Copy full path (bw-fwnf): re-checked against the root the last
        // render linked against, not trusted from the page, and no re-render after.
        await handleEvidencePathMessage(m, this.fileRoot, this.deps);
        return;
      }
      switch (m?.type) {
        case 'merge': {
          if (!this.pendingActions.start(this.id, 'merge')) {
            break;
          }
          // The rating is optional (bw-gmcr): a skipped radio leaves `m.rating` out of the posted message entirely.
          const rating = typeof m?.rating === 'number' && Number.isInteger(m.rating) && m.rating >= 1 && m.rating <= 5 ? m.rating : undefined;
          const note = typeof m?.note === 'string' ? m.note : '';
          const r = await this.timed('merge', () => this.deps.actions.merge(this.id, { review: true, rating, note, ...marks }),(x) => (x.queued ? undefined : x.message));
          if (r.queued) {
            this.deps.report(`${this.id} queued for merge.`);
            this.panel.dispose();
            return;
          }
          if (r.reason === 'cancelled') {
            this.pendingActions.cancel(this.id); // the user's own Cancel is not a failed action
            cancelled = true;
            break;
          }
          this.pendingActions.fail(this.id, r.message);
          this.deps.report(`Not merged: ${r.message}`);
          break;
        }
        case 'reject': {
          // bw-eptd.7, bw-ybwa: the rejection is recorded, then the session comes forward with the reason as its next message.
          const r = await this.timed('reject', () => this.deps.actions.reject(this.id, reason), (x) => (x.rejected ? undefined : x.message));
          if (r.rejected) {
            this.deps.report(r.shown ? `${this.id} rejected; the reason was sent to its session.` : `${this.id} rejected, but the reason was not sent to its session: ${r.message}`);
            this.panel.dispose();
            return;
          }
          this.deps.report(`Not rejected: ${r.message}`);
          break;
        }
        case 'acceptAndDefer': {
          const r = await this.timed('acceptAndDefer', () => this.deps.actions.acceptAndDefer(this.id, deferred, reason, marks),(x) => (x.queued ? undefined : x.message));
          if (r.queued) {
            this.deps.report(`${this.id} queued for merge; follow-up ${r.followUpId} created.`);
            this.panel.dispose();
            return;
          }
          if (r.reason !== 'cancelled') {
            this.deps.report(`Not queued: ${r.message}`);
          }
          cancelled = r.reason === 'cancelled';
          break;
        }
        case 'showSession': {
          const r = await this.timed('showSession', () => this.deps.actions.showSession(this.id), (x) => (x.shown ? undefined : x.message));
          if (!r.shown) {
            this.deps.report(`Session not shown: ${r.message}`);
          }
          break;
        }
        case 'setAside': {
          // Set aside asks the user first: the clock starts at the answer, and backing out records nothing.
          const r = await this.timed(
            'setAside',
            async (clock) => {
              const result = await this.deps.actions.setAside(this.id, () => (clock.restart(), true));
              if (!result.setAside && result.reason === 'cancelled') {
                clock.discard();
              }
              return result;
            },
            (x) => (x.setAside ? undefined : x.message),
          );
          this.deps.report(r.setAside ? `${this.id} set aside.` : `Not set aside: ${r.message}`);
          break;
        }
        case 'decisionPick': {
          // bw-beyk: the page posts an index; its label comes from the decision this panel rendered, and the action re-checks it.
          const option = typeof m.index === 'number' ? this.decision?.options[m.index]?.label : undefined;
          if (option === undefined) {
            this.deps.report(`Not sent: ${this.id} has no such option.`);
            return;
          }
          const r = await this.timed('decisionPick', () => this.deps.actions.pickDecision(this.id, option), (x) => (x.sent ? undefined : x.message));
          this.deps.report(r.sent ? `${this.id}: "${option}" sent to its session; it will reply before acting.` : `Not sent: ${r.message}`);
          break;
        }
        case 'decisionDiscuss': {
          const r = await this.timed('decisionDiscuss', () => this.deps.actions.discussDecision(this.id), (x) => (x.sent ? undefined : x.message));
          this.deps.report(r.sent ? `${this.id}: its session will restate the decision and wait for the user.` : `Not sent: ${r.message}`);
          break;
        }
        case 'decisionDetail':
          // An event only (bw-beyk): opening the detail changes nothing, so no re-render to collapse it again.
          await this.deps.actions.decisionDetail(this.id);
          return;
        default:
          return;
      }
    } catch (e) {
      // A throw (a bd failure, a read-back mismatch) is reported like a refusal (bw-stnt): unreported, it was
      // swallowed by the fire-and-forget listener and left Merge pending, so every later click was dropped.
      const message = e instanceof Error ? e.message : String(e);
      if (m?.type === 'merge') {
        this.pendingActions.fail(this.id, message);
      }
      this.deps.report(`${NOT_DONE[String(m?.type)] ?? 'Not done:'} ${message}`);
    }
    // After the user's own Cancel nothing changed: draw only a different page, since a redraw stops the recording the
    // user went back to while this read was running (bw-czcn.9).
    await this.render({ background: cancelled });
  }
}
