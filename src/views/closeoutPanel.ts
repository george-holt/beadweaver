/**
 * The epic close-out panel (bw-msxj.2, docs/design/closeout.md): opened by `beadweaver.closeoutReview` (Close-out
 * Review…, on any epic row of either surface, any time) through `CommandDeps.openCloseout` (dispatchCommands.ts,
 * extension.ts). Modelled on `DecisionPanel`: rendering is pure (closeoutHtml.ts); this class owns the webview, the
 * gather and the evidence-path messages its page posts (bw-fwnf). The bundle is a snapshot of the store when the
 * panel opens, gathered again each time it is re-shown.
 */

import * as crypto from 'crypto';
import * as os from 'os';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { CloseoutBundle } from '../closeout/evidence';
import { CloseoutReasoning } from '../closeout/reason';
import { createFollowUpBead, editEpicCriterion, OutcomesBackend, reparentChildren } from '../closeout/outcomes';
import { DeferredCriterion } from '../dispatch/followUp';
import { renderCloseoutMessage, renderCloseoutPanel } from './closeoutHtml';
import { MainFiles } from '../dispatch/mainFiles';
import { checkoutSource, drawWithEvidence, EVIDENCE_PATH_MESSAGES, EvidencePathDeps, EvidenceSource, firstSource, handleEvidencePathMessage, mainSource } from './evidencePaths';

export const CLOSEOUT_PANEL_VIEW_TYPE = 'beadweaver.closeout';

export interface CloseoutPanelDeps extends Partial<EvidencePathDeps> {
  /** The epic's evidence bundle (`gatherEvidence` over the store); rejects when the epic cannot be read. */
  gather(epicId: string): Promise<CloseoutBundle>;
  /**
   * The checkout the bundle's paths are relative to (the main checkout, where merged children's demos and the spec
   * pages are); absent, paths show without their Reveal / Copy full path actions.
   */
  repoRoot?: () => string | undefined;
  /** The main ref's files (bw-axzc.2): tried before `repoRoot`, so merged evidence is main's whatever branch the checkout has out. */
  mainFiles?: () => MainFiles | undefined;
  /** The epic's saved report as reasoning (bw-msxj.8); absent or undefined: the page says there is no report yet. */
  reasoning?(epicId: string): Promise<CloseoutReasoning | undefined>;
  /** Re-run the reasoners and save the new report (bw-msxj.8); the panel then renders what `reasoning` returns. */
  rerun?(epicId: string): Promise<void>;
  /** The store the outcomes write to (bw-msxj.10); absent: the outcome messages answer "no store is wired". */
  outcomes?: OutcomesBackend;
  /** Asks the human to confirm one write, naming it; every outcome runs only on `true` (bw-msxj.10). */
  confirm?(question: string): Promise<boolean>;
  /** Repo-relative path of the epic's newest saved report, for the follow-up's pointer. */
  reportPath?(epicId: string): Promise<string | undefined>;
}

const confirmWithVscode = async (question: string): Promise<boolean> => (await vscode.window.showWarningMessage(question, { modal: true }, 'Yes')) === 'Yes';

const reportWithVscode = (message: string): void =>
  void (message.startsWith('Not ') ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));

/** One tab per epic id, like `DecisionPanel`. */
export class CloseoutPanel {
  private static readonly open = new Map<string, CloseoutPanel>();
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('closeout', this.panel));
  }
  /** Settles when the latest gather has been rendered (tests and the demo wait on it). */
  rendered: Promise<void>;
  private renderSeq = 0;
  private deps: CloseoutPanelDeps;
  /** The root the last render resolved evidence paths against; the page's messages resolve against the same one. */
  private fileRoot: EvidenceSource | undefined;

  static show(epicId: string, deps: CloseoutPanelDeps): CloseoutPanel {
    const existing = CloseoutPanel.open.get(epicId);
    if (existing) {
      existing.panel.reveal();
      existing.deps = deps;
      existing.rendered = existing.render();
      return existing;
    }
    return new CloseoutPanel(epicId, deps);
  }

  private constructor(
    private readonly epicId: string,
    deps: CloseoutPanelDeps,
  ) {
    this.deps = deps;
    this.panel = vscode.window.createWebviewPanel(CLOSEOUT_PANEL_VIEW_TYPE, `${epicId} close-out`, vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri), vscode.Uri.file(os.tmpdir()), ...(deps.repoRoot?.() ? [vscode.Uri.file(deps.repoRoot()!)] : [])],
    });
    CloseoutPanel.open.set(epicId, this);
    this.panel.onDidDispose(() => CloseoutPanel.open.delete(epicId));
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('closeout', m), void this.handleMessage(m)));
    this.paint.setHtml(() => renderCloseoutMessage(`Gathering the close-out evidence for ${epicId}…`));
    this.rendered = this.render();
  }

  /** Main's files first, then the checkout (bw-axzc.2): what is merged is on main whatever branch the checkout has out. */
  private evidenceSource(): EvidenceSource | undefined {
    const main = this.deps.mainFiles?.();
    const root = this.deps.repoRoot?.();
    const sources = [...(main ? [mainSource(main)] : []), ...(root === undefined ? [] : [checkoutSource(root)])];
    return sources.length === 0 ? undefined : firstSource(...sources);
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let html: string;
    const root = this.evidenceSource();
    try {
      const bundle = await this.deps.gather(this.epicId);
      const reasoning = await this.deps.reasoning?.(this.epicId);
      html =
        root === undefined
          ? renderCloseoutPanel(bundle)
          : await drawWithEvidence(root, () =>
              renderCloseoutPanel(bundle, {
                nonce: crypto.randomBytes(16).toString('hex'),
                exists: (rel) => root.kind(rel) === 'file',
                folderExists: (rel) => root.kind(rel) === 'folder',
                reasoning,
                cspSource: this.panel.webview.cspSource,
                // An image a report cites loads through the webview URI of the file the evidence source vouches for.
                imageSrc: (ref) => {
                  const file = root.resolve(ref);
                  return file?.kind === 'file' ? this.panel.webview.asWebviewUri(vscode.Uri.file(file.full)).toString() : undefined;
                },
              }),
            );
    } catch (err) {
      html = renderCloseoutMessage(err instanceof Error ? err.message : String(err));
    }
    if (seq === this.renderSeq && CloseoutPanel.open.get(this.epicId) === this) {
      this.fileRoot = root;
      this.paint.setHtml(() => html);
    }
  }

  /** Re-run action (bw-msxj.8): runs the reasoners through `deps.rerun`, then renders the new report. */
  private async rerun(): Promise<void> {
    const report = this.deps.report ?? reportWithVscode;
    if (!this.deps.rerun) {
      report('Not re-run: no reasoner is wired to this panel.');
      return;
    }
    try {
      await this.deps.rerun(this.epicId);
    } catch (e) {
      report(`Not re-run: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.rendered = this.render();
    await this.rendered;
  }

  /** Outcome actions (bw-msxj.10): ask the human, write only on a yes, read back, then re-render to show the result. */
  private async outcome(m: { type: string; n?: unknown; text?: unknown; childIds?: unknown; toEpicId?: unknown; reason?: unknown; criteria?: unknown }): Promise<void> {
    const report = this.deps.report ?? reportWithVscode;
    const backend = this.deps.outcomes;
    if (!backend) {
      report('Not done: no store is wired to this panel.');
      return;
    }
    const ask = this.deps.confirm ?? confirmWithVscode;
    try {
      let done: string;
      if (m.type === 'editCriterion') {
        const n = Number(m.n);
        const text = String(m.text ?? '');
        const confirm = await ask(`Reword criterion ${n} of ${this.epicId} to: ${text}`);
        await editEpicCriterion(backend, { epicId: this.epicId, n, text, confirm });
        done = `Reworded criterion ${n} of ${this.epicId}.`;
      } else if (m.type === 'reparent') {
        const childIds = Array.isArray(m.childIds) ? m.childIds.map(String) : [];
        const toEpicId = String(m.toEpicId ?? '');
        const confirm = await ask(`Move ${childIds.join(', ')} under ${toEpicId}?`);
        const r = await reparentChildren(backend, { childIds, toEpicId, confirm });
        done = `Moved ${r.moved.join(', ')} under ${toEpicId}.`;
      } else {
        const reason = String(m.reason ?? '');
        const reportPath = await this.deps.reportPath?.(this.epicId);
        if (!reportPath) {
          report('Not done: this epic has no saved close-out report to point the follow-up at.');
          return;
        }
        const criteria = Array.isArray(m.criteria) ? (m.criteria as DeferredCriterion[]) : [];
        const confirm = await ask(`File a follow-up under ${this.epicId}: ${reason}`);
        const r = await createFollowUpBead(backend, { epicId: this.epicId, reportPath, reason, criteria, confirm });
        done = `Filed ${r.id} under ${this.epicId}.`;
      }
      report(done);
      this.rendered = this.render();
      await this.rendered;
    } catch (e) {
      report(`${e instanceof Error ? e.message : String(e)}`.replace(/^(?!Not )/, 'Not done: '));
    }
  }

  /** Public for tests: a webview page cannot be driven from the extension host (same as `DecisionPanel`). */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; path?: unknown; line?: unknown } | undefined;
    if (m?.type === 'rerun') {
      await this.rerun();
      return;
    }
    if (m?.type === 'editCriterion' || m?.type === 'reparent' || m?.type === 'followUp') {
      await this.outcome(m as { type: string });
      return;
    }
    if (!m || !EVIDENCE_PATH_MESSAGES.has(m.type)) {
      return;
    }
    const report = this.deps.report ?? reportWithVscode;
    try {
      await handleEvidencePathMessage(m, this.fileRoot, { ...this.deps, report }, 'the main checkout');
    } catch (e) {
      report(`Not done: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
