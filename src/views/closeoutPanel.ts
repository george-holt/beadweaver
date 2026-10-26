/**
 * The epic close-out panel (bw-msxj.2, docs/design/closeout.md): opened by `beadweaver.closeoutReview` (Close-out
 * Review…, on any epic row of either surface, any time) through `CommandDeps.openCloseout` (dispatchCommands.ts,
 * extension.ts). Modelled on `DecisionPanel`: rendering is pure (closeoutHtml.ts); this class owns the webview and
 * the gather. The bundle is a snapshot of the store when the panel opens, gathered again each time it is re-shown.
 */

import * as vscode from 'vscode';
import { CloseoutBundle } from '../closeout/evidence';
import { renderCloseoutMessage, renderCloseoutPanel } from './closeoutHtml';

export const CLOSEOUT_PANEL_VIEW_TYPE = 'beadweaver.closeout';

export interface CloseoutPanelDeps {
  /** The epic's evidence bundle (`gatherEvidence` over the store); rejects when the epic cannot be read. */
  gather(epicId: string): Promise<CloseoutBundle>;
}

/** One tab per epic id, like `DecisionPanel`. */
export class CloseoutPanel {
  private static readonly open = new Map<string, CloseoutPanel>();
  readonly panel: vscode.WebviewPanel;
  /** Settles when the latest gather has been rendered (tests and the demo wait on it). */
  rendered: Promise<void>;
  private renderSeq = 0;

  static show(epicId: string, deps: CloseoutPanelDeps): CloseoutPanel {
    const existing = CloseoutPanel.open.get(epicId);
    if (existing) {
      existing.panel.reveal();
      existing.rendered = existing.render(deps);
      return existing;
    }
    return new CloseoutPanel(epicId, deps);
  }

  private constructor(
    private readonly epicId: string,
    deps: CloseoutPanelDeps,
  ) {
    this.panel = vscode.window.createWebviewPanel(CLOSEOUT_PANEL_VIEW_TYPE, `${epicId} close-out`, vscode.ViewColumn.Active, { enableScripts: false });
    CloseoutPanel.open.set(epicId, this);
    this.panel.onDidDispose(() => CloseoutPanel.open.delete(epicId));
    this.panel.webview.html = renderCloseoutMessage(`Gathering the close-out evidence for ${epicId}…`);
    this.rendered = this.render(deps);
  }

  private async render(deps: CloseoutPanelDeps): Promise<void> {
    const seq = ++this.renderSeq;
    let html: string;
    try {
      html = renderCloseoutPanel(await deps.gather(this.epicId));
    } catch (err) {
      html = renderCloseoutMessage(err instanceof Error ? err.message : String(err));
    }
    if (seq === this.renderSeq && CloseoutPanel.open.get(this.epicId) === this) {
      this.panel.webview.html = html;
    }
  }
}
