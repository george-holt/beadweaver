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
import { Issue, IssueBackend } from '../backend/types';
import { AcceptAndDeferResult, MergeResult, RejectResult, SetAsideResult } from '../dispatch/actions';
import { customerValueFor, LABEL_FAILED, LABEL_NEEDS_MERGE } from '../dispatch/conventions';
import { demoMediaOf } from '../dispatch/demoMedia';
import { RelaunchResult, ResumeResult, TakeoverResult } from '../dispatch/launcher';
import { PendingActions } from '../dispatch/pendingActions';
import { reviewCriteriaOf } from '../dispatch/verify';
import { DecisionDemoItem, DecisionPanelState, renderDecisionPanel } from './decisionHtml';

export const DECISION_PANEL_VIEW_TYPE = 'beadweaver.decision';

/** What the decision screen's buttons call; a subset of `DispatchActions` kept narrow for testing. */
export interface DecisionActions {
  merge(id: string, opts?: { review?: boolean; rating?: number; note?: string }): Promise<MergeResult>;
  reject(id: string, reason: string): Promise<RejectResult>;
  acceptAndDefer(id: string, deferred: readonly number[], reason: string): Promise<AcceptAndDeferResult>;
  relaunch(id: string): Promise<RelaunchResult>;
  sendBack(id: string, text: string): Promise<ResumeResult>;
  attach(id: string): Promise<TakeoverResult>;
  setAside(id: string): Promise<SetAsideResult>;
}

export interface DecisionPanelDeps {
  backend: Pick<IssueBackend, 'show'>;
  actions: DecisionActions;
  /** The one confirm Merge shows when nothing is marked unsatisfied (bw-puwb.2's `mergeConfirmText` wording). */
  confirmMerge(id: string, reviewCount: number): Promise<boolean>;
  /** Feedback after a button's action settles (success or refusal); the host decides how to show it. */
  report(message: string): void;
  /**
   * Pending actions (bw-tjvp): the shared host-side registry, so Merge… and Retry mark the bead pending the
   * instant their button fires, same as plain Merge and Verify now in `dispatchCommands.ts`. Optional,
   * defaulting to a private instance, so a fixture exercising none of this need not supply one.
   */
  pending?: PendingActions;
}

const MEDIA_KIND: Record<string, 'image' | 'video' | undefined> = { '.png': 'image', '.gif': 'image', '.mp4': 'video' };

/** One tab per bead id, like `BeadPanel`; re-reads on every change event and after every button press. */
export class DecisionPanel {
  private static readonly open = new Map<string, DecisionPanel>();
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  private lastIssue: Issue | undefined;
  private readonly pendingActions: PendingActions;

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

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let state: DecisionPanelState;
    let customerValue: string | undefined;
    try {
      const issue = await this.deps.backend.show(this.id);
      const labels = issue.labels ?? [];
      const kind = labels.includes(LABEL_NEEDS_MERGE) ? 'ready' : labels.includes(LABEL_FAILED) ? 'failed' : undefined;
      if (kind === undefined) {
        this.lastIssue = undefined;
        state = { kind: 'message', text: `${this.id} is not awaiting a decision: it is neither ready to merge nor failed.` };
      } else {
        const epic = issue.parent ? await this.deps.backend.show(issue.parent).catch(() => undefined) : undefined;
        customerValue = customerValueFor(issue, epic);
        this.lastIssue = issue;
        state = { kind, issue, epic, demoMedia: this.demoMediaFor(issue) };
      }
    } catch (err) {
      this.lastIssue = undefined;
      state = { kind: 'message', text: err instanceof Error ? err.message : String(err) };
    }
    if (seq === this.renderSeq && DecisionPanel.open.get(this.id) === this) {
      this.panel.title = `${this.id} decision`;
      this.panel.webview.html = renderDecisionPanel(state, customerValue, crypto.randomBytes(16).toString('hex'));
    }
  }

  /** Public for tests: a webview page cannot be driven from the extension host (same as `AskFormPanel`). */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; reason?: unknown; deferred?: unknown; rating?: unknown; note?: unknown } | undefined;
    const reason = typeof m?.reason === 'string' ? m.reason : '';
    const deferred = Array.isArray(m?.deferred) ? m.deferred.filter((n): n is number => Number.isInteger(n)) : [];
    switch (m?.type) {
      case 'merge': {
        const count = reviewCriteriaOf(this.lastIssue?.acceptanceCriteria).length;
        const confirmed = await this.deps.confirmMerge(this.id, count);
        if (!confirmed) {
          this.deps.report(`Not merged: you did not confirm`);
          break;
        }
        if (!this.pendingActions.start(this.id, 'merge')) {
          break;
        }
        // The rating is optional (bw-gmcr): a skipped radio leaves `m.rating` out of the posted message entirely.
        const rating = typeof m?.rating === 'number' && Number.isInteger(m.rating) && m.rating >= 1 && m.rating <= 5 ? m.rating : undefined;
        const note = typeof m?.note === 'string' ? m.note : '';
        const r = await this.deps.actions.merge(this.id, { review: true, rating, note });
        if (!r.queued) {
          this.pendingActions.fail(this.id, r.message);
        }
        this.deps.report(r.queued ? `${this.id} queued for merge.` : `Not merged: ${r.message}`);
        break;
      }
      case 'reject': {
        const r = await this.deps.actions.reject(this.id, reason);
        this.deps.report(r.resumed ? `${this.id} rejected and sent back.` : `Not rejected: ${r.message}`);
        break;
      }
      case 'acceptAndDefer': {
        const r = await this.deps.actions.acceptAndDefer(this.id, deferred, reason);
        this.deps.report(r.queued ? `${this.id} queued for merge; follow-up ${r.followUpId} created.` : `Not queued: ${r.message}`);
        break;
      }
      case 'retry': {
        if (!this.pendingActions.start(this.id, 'retry')) {
          break;
        }
        const r = await this.deps.actions.relaunch(this.id);
        if (!r.launched) {
          this.pendingActions.fail(this.id, r.message);
        }
        this.deps.report(r.launched ? `${this.id} relaunched.` : `Not relaunched: ${r.message}`);
        break;
      }
      case 'sendBack': {
        const r = await this.deps.actions.sendBack(this.id, reason);
        this.deps.report(r.resumed ? `${this.id} sent back.` : `Not sent back: ${r.message}`);
        break;
      }
      case 'takeOver': {
        const r = await this.deps.actions.attach(this.id);
        this.deps.report(r.tookOver ? `${this.id} taken over.` : `Not taken over: ${r.message}`);
        break;
      }
      case 'setAside': {
        const r = await this.deps.actions.setAside(this.id);
        this.deps.report(r.setAside ? `${this.id} set aside.` : `Not set aside: ${r.message}`);
        break;
      }
      default:
        return;
    }
    await this.render();
  }
}
