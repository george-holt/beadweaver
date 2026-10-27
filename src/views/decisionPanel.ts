/**
 * The decision screen (bw-jmqz.5, bw-btfj, docs/design/dispatch-views.md): one panel shown both at Merge (a
 * Ready-to-merge bead) and at Stuck (a Failed one). Reached from `beadweaver.mergeReviewBead` (Merge…, everywhere
 * it is offered) and from `beadweaver.openDecisionBead` (the Failed/Stuck Needs-you row's click), both calling
 * `DecisionPanel.show` through `CommandDeps.openDecision` (dispatchCommands.ts, extension.ts) rather than the old
 * bead-panel-plus-modal combo (removed from mergeReview.ts). Rendering is pure (decisionHtml.ts); this class owns
 * the webview, the fresh read that decides which state to show, and the button messages the page posts back.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { AcceptAndDeferResult, DecisionSendResult, MergeResult, RejectResult, SetAsideResult } from '../dispatch/actions';
import { customerValueFor, isFailureWait, LABEL_NEEDS_MERGE, META_MERGED_COMMIT } from '../dispatch/conventions';
import { demoMediaOf } from '../dispatch/demoMedia';
import { ShowSessionResult } from '../dispatch/launcher';
import { Decision, decisionOf } from '../dispatch/verify';
import { PendingActions } from '../dispatch/pendingActions';
import { DecisionDemoItem, DecisionPanelState, renderDecisionPanel } from './decisionHtml';
import { WhyDeps, WhyHost } from './whyHost';

export const DECISION_PANEL_VIEW_TYPE = 'beadweaver.decision';

/** What the decision screen's buttons call; a subset of `DispatchActions` kept narrow for testing. */
export interface DecisionActions {
  merge(id: string, opts?: { review?: boolean; rating?: number; note?: string }): Promise<MergeResult>;
  reject(id: string, reason: string): Promise<RejectResult>;
  acceptAndDefer(id: string, deferred: readonly number[], reason: string): Promise<AcceptAndDeferResult>;
  showSession(id: string): Promise<ShowSessionResult>;
  setAside(id: string): Promise<SetAsideResult>;
  /** The decision's option (bw-beyk): Talk, then the choice typed into the session with "wait for my reply before acting". */
  pickDecision(id: string, option: string): Promise<DecisionSendResult>;
  /** Discuss… (bw-beyk): Talk, then ask the session to restate the decision in at most 5 lines and wait. */
  discussDecision(id: string): Promise<DecisionSendResult>;
  /** The decision's technical detail was opened (bw-beyk): an event only. */
  decisionDetail(id: string): Promise<void>;
}

export interface DecisionPanelDeps {
  backend: Pick<IssueBackend, 'show'>;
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
  /** Opens a resolved evidence file, at a 1-based line when given; defaults to `vscode.open`. Injectable for tests. */
  openFile?: (uri: vscode.Uri, line?: number) => Thenable<unknown>;
  /** The Why section's reads and verbs (bw-uzkw.4); absent, it shows the bead's own fields only. */
  why?: WhyDeps;
}

const MEDIA_KIND: Record<string, 'image' | 'video' | undefined> = { '.png': 'image', '.gif': 'image', '.svg': 'image', '.mp4': 'video' };

/** Where evidence paths resolve (bw-tqme): the repo root once `merged_commit` is stamped, the bead's worktree before. */
function evidenceRoot(issue: Issue, repoRoot: string | undefined): string | undefined {
  const meta = issue.metadata ?? {};
  const merged = typeof meta[META_MERGED_COMMIT] === 'string' && meta[META_MERGED_COMMIT] !== '';
  const worktree = typeof meta.git_worktree_path === 'string' && meta.git_worktree_path.trim() !== '' ? meta.git_worktree_path : undefined;
  return merged ? repoRoot : worktree;
}

/**
 * `rel` as an existing file strictly inside `root`, or undefined: evidence is agent-written, so an absolute path,
 * a `..` escape or anything that is not a regular file is refused rather than opened.
 */
export function resolveEvidenceFile(root: string, rel: string): string | undefined {
  if (rel === '' || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    return undefined;
  }
  const full = path.resolve(root, rel);
  const inside = path.relative(path.resolve(root), full);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
    return undefined;
  }
  try {
    return fs.statSync(full).isFile() ? full : undefined;
  } catch {
    return undefined;
  }
}

const openWithVscode = (uri: vscode.Uri, line?: number): Thenable<unknown> =>
  vscode.commands.executeCommand('vscode.open', uri, line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0) } : undefined);

/** The refusal prefix each action reports, reused for a thrown error (bw-stnt). */
const NOT_DONE: Record<string, string> = {
  openFile: 'Not opened:',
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
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  private readonly pendingActions: PendingActions;
  /** The root the last render linked evidence paths against; `openFile` resolves against the same one. */
  private fileRoot: string | undefined;
  /** The decision the last render showed (bw-beyk): a posted option index is mapped to its label against it. */
  private decision: Decision | undefined;
  private readonly why: WhyHost;

  static show(id: string, deps: DecisionPanelDeps, onChange: vscode.Event<void>): DecisionPanel {
    const existing = DecisionPanel.open.get(id);
    if (existing) {
      existing.panel.reveal();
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
    this.panel = vscode.window.createWebviewPanel(DECISION_PANEL_VIEW_TYPE, `${id} decision`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.pendingActions = deps.pending ?? new PendingActions();
    this.why = new WhyHost(deps.why);
    DecisionPanel.open.set(id, this);
    this.listener = onChange(() => void this.render());
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      DecisionPanel.open.delete(id);
    });
    void this.render();
  }

  /** Demo media under `docs/demos/<id>/` in the bead's own worktree, as webview-servable URIs; `[]` without a worktree or evidence. */
  private demoMediaFor(issue: Issue): DecisionDemoItem[] {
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

  /** A criterion's media path (bw-msxj.14) as a webview URI, only for an image or video file strictly inside `root`. */
  private evidenceMedia(root: string, rel: string): DecisionDemoItem | undefined {
    const kind = MEDIA_KIND[path.extname(rel).toLowerCase()];
    const file = kind ? resolveEvidenceFile(root, rel) : undefined;
    return kind && file ? { rel, uri: this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString(), kind } : undefined;
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let state: DecisionPanelState;
    let customerValue: string | undefined;
    try {
      const issue = await this.deps.backend.show(this.id);
      const labels = issue.labels ?? [];
      const kind = labels.includes(LABEL_NEEDS_MERGE) ? 'ready' : isFailureWait(issue) ? 'failed' : undefined;
      if (kind === undefined) {
        state = { kind: 'message', text: `${this.id} is not awaiting a decision: it is neither ready to merge nor waiting on you for a failure.` };
      } else {
        const epic = issue.parent ? await this.deps.backend.show(issue.parent).catch(() => undefined) : undefined;
        customerValue = customerValueFor(issue, epic);
        const root = evidenceRoot(issue, this.deps.repoRoot?.());
        this.fileRoot = root;
        const fileExists = root === undefined ? undefined : (rel: string) => resolveEvidenceFile(root, rel) !== undefined;
        const mediaFor = root === undefined ? undefined : (rel: string) => this.evidenceMedia(root, rel);
        this.decision = kind === 'failed' ? decisionOf(issue, issue.metadata ?? {}) : undefined;
        state = { kind, issue, epic, demoMedia: this.demoMediaFor(issue), fileExists, mediaFor, decision: this.decision, ...this.why.state(issue) };
      }
    } catch (err) {
      state = { kind: 'message', text: err instanceof Error ? err.message : String(err) };
    }
    if (seq === this.renderSeq && DecisionPanel.open.get(this.id) === this) {
      this.panel.title = `${this.id} decision`;
      this.panel.webview.html = renderDecisionPanel(state, customerValue, crypto.randomBytes(16).toString('hex'));
    }
  }

  /** Public for tests: a webview page cannot be driven from the extension host (same as `AskFormPanel`). */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; reason?: unknown; deferred?: unknown; rating?: unknown; note?: unknown; path?: unknown; line?: unknown; index?: unknown } | undefined;
    const reason = typeof m?.reason === 'string' ? m.reason : '';
    const deferred = Array.isArray(m?.deferred) ? m.deferred.filter((n): n is number => Number.isInteger(n)) : [];
    if (m && (m.type === 'explainCost' || m.type === 'openCause')) {
      await this.why.handle(this.id, m as { type?: unknown; index?: unknown }, () => this.deps.backend.show(this.id));
      if (m.type === 'explainCost') {
        await this.render();
      }
      return;
    }
    try {
      switch (m?.type) {
        case 'openFile': {
          // A file link (bw-tqme): re-checked here, not trusted from the page, and no re-render after.
          const rel = typeof m.path === 'string' ? m.path : '';
          const file = this.fileRoot === undefined ? undefined : resolveEvidenceFile(this.fileRoot, rel);
          if (!file) {
            this.deps.report(`Not opened: ${rel || '(no path)'} is not a file inside ${this.fileRoot ?? "the bead's worktree"}.`);
            return;
          }
          const line = typeof m.line === 'number' && Number.isInteger(m.line) && m.line > 0 ? m.line : undefined;
          await (this.deps.openFile ?? openWithVscode)(vscode.Uri.file(file), line);
          return;
        }
        case 'merge': {
          if (!this.pendingActions.start(this.id, 'merge')) {
            break;
          }
          // The rating is optional (bw-gmcr): a skipped radio leaves `m.rating` out of the posted message entirely.
          const rating = typeof m?.rating === 'number' && Number.isInteger(m.rating) && m.rating >= 1 && m.rating <= 5 ? m.rating : undefined;
          const note = typeof m?.note === 'string' ? m.note : '';
          const r = await this.deps.actions.merge(this.id, { review: true, rating, note });
          if (r.queued) {
            this.deps.report(`${this.id} queued for merge.`);
            this.panel.dispose();
            return;
          }
          this.pendingActions.fail(this.id, r.message);
          this.deps.report(`Not merged: ${r.message}`);
          break;
        }
        case 'reject': {
          // bw-eptd.7: the rejection is recorded, then Reject behaves as Show Session -- the session comes forward.
          const r = await this.deps.actions.reject(this.id, reason);
          if (r.rejected) {
            this.deps.report(r.shown ? `${this.id} rejected; its session is open for you to say what to change.` : `${this.id} rejected, but its session was not shown: ${r.message}`);
            this.panel.dispose();
            return;
          }
          this.deps.report(`Not rejected: ${r.message}`);
          break;
        }
        case 'acceptAndDefer': {
          const r = await this.deps.actions.acceptAndDefer(this.id, deferred, reason);
          if (r.queued) {
            this.deps.report(`${this.id} queued for merge; follow-up ${r.followUpId} created.`);
            this.panel.dispose();
            return;
          }
          this.deps.report(`Not queued: ${r.message}`);
          break;
        }
        case 'showSession': {
          const r = await this.deps.actions.showSession(this.id);
          if (!r.shown) {
            this.deps.report(`Session not shown: ${r.message}`);
          }
          break;
        }
        case 'setAside': {
          const r = await this.deps.actions.setAside(this.id);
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
          const r = await this.deps.actions.pickDecision(this.id, option);
          this.deps.report(r.sent ? `${this.id}: "${option}" sent to its session; it will reply before acting.` : `Not sent: ${r.message}`);
          break;
        }
        case 'decisionDiscuss': {
          const r = await this.deps.actions.discussDecision(this.id);
          this.deps.report(r.sent ? `${this.id}: its session will restate the decision and wait for you.` : `Not sent: ${r.message}`);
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
    await this.render();
  }
}
