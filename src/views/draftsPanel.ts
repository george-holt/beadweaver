import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { approveDraft } from './draftsApprove';
import { renderDrafts } from './draftsHtml';
import type { FlagsOf } from './issuesListHtml';
import { DraftItem, buildDrafts } from './draftsModel';
import { esc } from './html';
import { messageFor } from './backendMessages';

export const DRAFTS_VIEW_TYPE = 'beadweaver.drafts';

/** Everything the panel touches outside itself, so tests can substitute each. */
export interface DraftsDeps {
  load: () => Promise<Issue[]>;
  getBackend: () => IssueBackend | undefined;
  onChange: vscode.Event<void>;
  showError: (message: string) => void;
  /** Hold and session flags for each row's menu (bw-steg). */
  flagsOf?: FlagsOf;
}

/** The draft gate in an editor tab: beads labelled `draft`, each with Approve. One per window; re-reads on every change event. */
export class DraftsPanel {
  static current: DraftsPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  /** The page last assigned, minus its nonce: an identical read must not reload the page (bw-mysd.5). */
  private shownContent: string | undefined;
  /** What the tab currently shows: messages from the page are checked against this, never trusted. */
  private shown: DraftItem[] = [];

  static show(deps: DraftsDeps): DraftsPanel {
    if (DraftsPanel.current) {
      DraftsPanel.current.panel.reveal();
      return DraftsPanel.current;
    }
    return (DraftsPanel.current = new DraftsPanel(deps));
  }

  private constructor(private readonly deps: DraftsDeps) {
    this.panel = vscode.window.createWebviewPanel(DRAFTS_VIEW_TYPE, 'Beadweaver Drafts', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.listener = deps.onChange(() => void this.render());
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      DraftsPanel.current = undefined;
    });
    void this.render();
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; id?: unknown } | undefined;
    if (m?.type !== 'approve' || typeof m.id !== 'string') {
      return;
    }
    const id = m.id;
    if (!this.shown.some((d) => d.id === id)) {
      return this.deps.showError(`${id} is not a draft`);
    }
    try {
      const backend = this.deps.getBackend();
      if (!backend) {
        throw new Error('No folder is open');
      }
      await approveDraft(backend, id);
    } catch (err) {
      return this.deps.showError(`Could not approve ${id}: ${(err as Error).message}`);
    }
    await this.render();
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let drafts: DraftItem[] | undefined;
    let text = '';
    try {
      drafts = buildDrafts(await this.deps.load());
    } catch (err) {
      text = messageFor(err);
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && DraftsPanel.current === this) {
      this.shown = drafts ?? [];
      const page = (nonce: string) =>
        drafts
          ? renderDrafts(drafts, nonce, this.deps.flagsOf)
          : `<!DOCTYPE html><html><body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground)"><p>${esc(text)}</p></body></html>`;
      const content = page('');
      if (content === this.shownContent) {
        return;
      }
      this.shownContent = content;
      this.panel.webview.html = page(crypto.randomBytes(16).toString('hex'));
    }
  }
}
