import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { BackendError, IssueBackend } from '../backend/types';
import { BeadPanelState, renderBeadPanel } from './beadPanelHtml';
import type { StateOf } from './issuesListHtml';
import { messageFor } from './issuesTree';

export const BEAD_PANEL_VIEW_TYPE = 'beadweaver.bead';

/** One bead in an editor tab. One tab per bead id; showing again focuses it. Re-reads on every change event. */
export class BeadPanel {
  private static readonly open = new Map<string, BeadPanel>();
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;

  static show(
    id: string,
    getBackend: () => IssueBackend | undefined,
    onChange: vscode.Event<void>,
    stateOf?: StateOf,
  ): BeadPanel {
    const existing = BeadPanel.open.get(id);
    if (existing) {
      existing.panel.reveal();
      return existing;
    }
    return new BeadPanel(id, getBackend, onChange, stateOf);
  }

  private constructor(
    private readonly id: string,
    private readonly getBackend: () => IssueBackend | undefined,
    onChange: vscode.Event<void>,
    private readonly stateOf?: StateOf,
  ) {
    this.panel = vscode.window.createWebviewPanel(BEAD_PANEL_VIEW_TYPE, id, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
    BeadPanel.open.set(id, this);
    this.listener = onChange(() => void this.render());
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      BeadPanel.open.delete(id);
    });
    void this.render();
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let state: BeadPanelState;
    try {
      const backend = this.getBackend();
      if (!backend) {
        throw new Error('No folder is open');
      }
      const [issue, comments, dependents] = await Promise.all([
        backend.show(this.id),
        backend.comments(this.id).catch(() => []),
        backend.dependents(this.id).catch(() => []),
      ]);
      state = { kind: 'bead', issue, comments, dependents };
    } catch (err) {
      // `show` only ever asks bd for this one id, so a command-failed here means bd could not find
      // it — deleted (bw-yzwf.7) or never existed — rather than some other command failure.
      state = { kind: 'message', text: err instanceof BackendError && err.kind === 'command-failed' ? `${this.id} was deleted.` : messageFor(err) };
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && BeadPanel.open.get(this.id) === this) {
      this.panel.title = state.kind === 'bead' ? state.issue.id : this.id;
      this.panel.webview.html = renderBeadPanel(state, crypto.randomBytes(16).toString('hex'), this.stateOf);
    }
  }
}
