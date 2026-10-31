import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { Issue } from '../backend/types';
import { StateOf, renderIssuesList } from './issuesListHtml';
import { messageFor } from './backendMessages';

export const ISSUES_LIST_VIEW_TYPE = 'beadweaver.issuesList';

/** The issues table in an editor tab. One per window; showing again focuses the existing tab. */
export class IssuesListPanel {
  static current: IssuesListPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  /** The page last assigned, minus its per-render nonce and clock: an identical read must not reload the page (bw-mysd.5). */
  private shownContent: string | undefined;

  static show(load: () => Promise<Issue[]>, onChange: vscode.Event<void>, stateOf?: StateOf): IssuesListPanel {
    if (IssuesListPanel.current) {
      IssuesListPanel.current.panel.reveal();
      return IssuesListPanel.current;
    }
    return (IssuesListPanel.current = new IssuesListPanel(load, onChange, stateOf));
  }

  private constructor(
    private readonly load: () => Promise<Issue[]>,
    onChange: vscode.Event<void>,
    private readonly stateOf?: StateOf,
  ) {
    this.panel = vscode.window.createWebviewPanel(ISSUES_LIST_VIEW_TYPE, 'Beadweaver Issues', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.listener = onChange(() => void this.render());
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      IssuesListPanel.current = undefined;
    });
    void this.render();
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let state: Parameters<typeof renderIssuesList>[0];
    try {
      state = { kind: 'issues', issues: await this.load() };
    } catch (err) {
      state = { kind: 'message', text: messageFor(err) };
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && IssuesListPanel.current === this) {
      // Ages are redrawn by the page itself every 30s, so the clock is not part of the content.
      const content = renderIssuesList(state, '', 0, this.stateOf);
      if (content === this.shownContent) {
        return;
      }
      this.shownContent = content;
      this.panel.webview.html = renderIssuesList(state, crypto.randomBytes(16).toString('hex'), Date.now(), this.stateOf);
    }
  }
}
