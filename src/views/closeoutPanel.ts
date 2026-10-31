/**
 * The epic close-out panel (bw-msxj.2, docs/design/closeout.md): opened by `beadweaver.closeoutReview` (Close-out
 * Review…, on any epic row of either surface, any time) through `CommandDeps.openCloseout` (dispatchCommands.ts,
 * extension.ts). Modelled on `DecisionPanel`: rendering is pure (closeoutHtml.ts); this class owns the webview, the
 * gather and the evidence-path messages its page posts (bw-fwnf). The bundle is a snapshot of the store when the
 * panel opens, gathered again each time it is re-shown.
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { CloseoutBundle } from '../closeout/evidence';
import { renderCloseoutMessage, renderCloseoutPanel } from './closeoutHtml';
import { MainFiles } from '../dispatch/mainFiles';
import { checkoutSource, EVIDENCE_PATH_MESSAGES, EvidencePathDeps, EvidenceSource, firstSource, handleEvidencePathMessage, mainSource } from './evidencePaths';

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
}

const reportWithVscode = (message: string): void =>
  void (message.startsWith('Not ') ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));

/** One tab per epic id, like `DecisionPanel`. */
export class CloseoutPanel {
  private static readonly open = new Map<string, CloseoutPanel>();
  readonly panel: vscode.WebviewPanel;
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
    this.panel = vscode.window.createWebviewPanel(CLOSEOUT_PANEL_VIEW_TYPE, `${epicId} close-out`, vscode.ViewColumn.Active, { enableScripts: true });
    CloseoutPanel.open.set(epicId, this);
    this.panel.onDidDispose(() => CloseoutPanel.open.delete(epicId));
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.webview.html = renderCloseoutMessage(`Gathering the close-out evidence for ${epicId}…`);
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
      html =
        root === undefined
          ? renderCloseoutPanel(bundle)
          : renderCloseoutPanel(bundle, {
              nonce: crypto.randomBytes(16).toString('hex'),
              exists: (rel) => root.kind(rel) === 'file',
              folderExists: (rel) => root.kind(rel) === 'folder',
            });
    } catch (err) {
      html = renderCloseoutMessage(err instanceof Error ? err.message : String(err));
    }
    if (seq === this.renderSeq && CloseoutPanel.open.get(this.epicId) === this) {
      this.fileRoot = root;
      this.panel.webview.html = html;
    }
  }

  /** Public for tests: a webview page cannot be driven from the extension host (same as `DecisionPanel`). */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; path?: unknown; line?: unknown } | undefined;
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
