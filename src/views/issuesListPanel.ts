import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { PaintChannel } from '../metrics/paintTrace';
import { stateDigestFor, stateModelUpdate, stateUnchanged } from '../metrics/stateLatency';
import { Issue } from '../backend/types';
import { FlagsOf, StateOf, renderIssuesList } from './issuesListHtml';
import { messageFor } from './backendMessages';

export const ISSUES_LIST_VIEW_TYPE = 'beadweaver.issuesList';

/** The issues table in an editor tab. One per window; showing again focuses the existing tab. */
export class IssuesListPanel {
  static current: IssuesListPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('issuesList', this.panel));
  }
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  /** The ids of the issues in the table last drawn: a bead not among them has no row in this list (bw-pjwd.5). */
  private renderedIds = new Set<string>();
  /** The page last assigned, minus its per-render nonce and clock: an identical read must not reload the page (bw-mysd.5). */
  private shownContent: string | undefined;

  /** Labels the next render filters to, then undefined: the saved filter is the webview's own after that (bw-mxvu). */
  private pendingLabels: string[] | undefined;

  /** `labels`, when given, filters the list to beads carrying all of them (Browse Labels); an already-open list is told, a new one starts with them. */
  static show(load: () => Promise<Issue[]>, onChange: vscode.Event<void>, stateOf?: StateOf, labels?: string[], flagsOf?: FlagsOf): IssuesListPanel {
    if (IssuesListPanel.current) {
      IssuesListPanel.current.panel.reveal();
      if (labels) {
        void IssuesListPanel.current.paint.post({ type: 'setLabels', labels });
      }
      return IssuesListPanel.current;
    }
    return (IssuesListPanel.current = new IssuesListPanel(load, onChange, stateOf, labels, flagsOf));
  }

  private constructor(
    private readonly load: () => Promise<Issue[]>,
    onChange: vscode.Event<void>,
    private readonly stateOf?: StateOf,
    initialLabels?: string[],
    private readonly flagsOf?: FlagsOf,
  ) {
    this.pendingLabels = initialLabels;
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

  /** Whether the table last drawn has a row for `id`. */
  hasRow(id: string): boolean {
    return this.renderedIds.has(id);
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
      // Ages are redrawn by the page itself every 30s, so the clock is not part of the content. The initial
      // labels are not either: they only seed the webview's own filter, so a pending set forces a draw instead.
      const content = renderIssuesList(state, '', 0, this.stateOf, undefined, this.flagsOf);
      const labels = this.pendingLabels;
      this.pendingLabels = undefined;
      if (content === this.shownContent && labels === undefined) {
        // The page already draws this: it shows any state action's result if the cockpit's state holds it (bw-pjwd.5).
        this.paint.whenSettled(() => stateUnchanged('issuesList', (id) => ({ state: this.stateOf?.(id), held: this.flagsOf?.(id)?.held })));
        return;
      }
      this.shownContent = content;
      this.renderedIds = new Set(state.kind === 'issues' ? state.issues.map((i) => i.id) : []);
      // What this page shows of the beads a state action is timing (bw-pjwd.5): the cockpit's state, which the rows' menus are drawn from.
      const read = (id: string) => ({ state: this.stateOf?.(id), held: this.flagsOf?.(id)?.held });
      stateModelUpdate('issuesList', read);
      this.paint.setHtml(() => renderIssuesList(state, crypto.randomBytes(16).toString('hex'), Date.now(), this.stateOf, labels, this.flagsOf), stateDigestFor(read));
    }
  }
}
