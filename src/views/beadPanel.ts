import { execFile } from 'child_process';
import * as vscode from 'vscode';
import { IssueBackend } from '../backend/types';
import { BeadPanelState, renderBeadPanel } from './beadPanelHtml';
import { messageFor } from './issuesTree';

export const BEAD_PANEL_VIEW_TYPE = 'beadweaver.bead';

/** Files changed on the bead's branch relative to `main`; undefined when there is no such branch (or no git). */
export type ChangedFilesReader = (beadId: string) => Promise<string[] | undefined>;

export function gitChangedFiles(cwd: string): ChangedFilesReader {
  return (beadId) =>
    new Promise((resolve) => {
      if (!/^[A-Za-z0-9._-]+$/.test(beadId)) {
        return resolve(undefined);
      }
      execFile('git', ['diff', '--name-only', `main...bead/${beadId}`], { cwd, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
        resolve(err ? undefined : stdout.split(/\r?\n/).filter(Boolean)),
      );
    });
}

/** One bead in an editor tab. One tab per bead id; showing again focuses it. Re-reads on every change event. */
export class BeadPanel {
  private static readonly open = new Map<string, BeadPanel>();
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;

  static show(
    id: string,
    getBackend: () => IssueBackend | undefined,
    changedFiles: ChangedFilesReader,
    onChange: vscode.Event<void>,
  ): BeadPanel {
    const existing = BeadPanel.open.get(id);
    if (existing) {
      existing.panel.reveal();
      return existing;
    }
    return new BeadPanel(id, getBackend, changedFiles, onChange);
  }

  private constructor(
    private readonly id: string,
    private readonly getBackend: () => IssueBackend | undefined,
    private readonly changedFiles: ChangedFilesReader,
    onChange: vscode.Event<void>,
  ) {
    this.panel = vscode.window.createWebviewPanel(BEAD_PANEL_VIEW_TYPE, id, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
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
      const issue = await backend.show(this.id);
      state = { kind: 'bead', issue, changedFiles: await this.changedFiles(this.id) };
    } catch (err) {
      state = { kind: 'message', text: messageFor(err) };
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && BeadPanel.open.get(this.id) === this) {
      this.panel.title = state.kind === 'bead' ? state.issue.id : this.id;
      this.panel.webview.html = renderBeadPanel(state);
    }
  }
}
