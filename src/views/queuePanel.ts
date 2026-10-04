import * as vscode from 'vscode';
import { Issue } from '../backend/types';
import { esc } from './html';
import { messageFor } from './issuesTree';
import { renderQueue } from './queueHtml';
import { buildQueue } from './queueModel';

export const QUEUE_VIEW_TYPE = 'beadweaver.queue';

/** `bd ready` and the full list, read together so the graph inputs and the ready set agree. */
export interface QueueSource {
  ready(): Promise<Issue[]>;
  list(): Promise<Issue[]>;
}

/** The launch queue in an editor tab. One per window; re-renders when `onChange` fires (the `.beads` watcher). */
export class QueuePanel {
  static current: QueuePanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;

  static show(getSource: () => QueueSource | undefined, onChange: vscode.Event<void>): QueuePanel {
    if (QueuePanel.current) {
      QueuePanel.current.panel.reveal();
      return QueuePanel.current;
    }
    return (QueuePanel.current = new QueuePanel(getSource, onChange));
  }

  private constructor(
    private readonly getSource: () => QueueSource | undefined,
    onChange: vscode.Event<void>,
  ) {
    this.panel = vscode.window.createWebviewPanel(QUEUE_VIEW_TYPE, 'Beadweaver Queue', vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    this.listener = onChange(() => void this.render());
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      QueuePanel.current = undefined;
    });
    void this.render();
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    let html: string;
    try {
      const source = this.getSource();
      if (!source) {
        throw new Error('No workspace folder is open.');
      }
      const [ready, all] = await Promise.all([source.ready(), source.list()]);
      html = renderQueue(buildQueue(ready, all, Date.now()));
    } catch (err) {
      html = `<!DOCTYPE html><html><body><p>${esc(messageFor(err))}</p></body></html>`;
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && QueuePanel.current === this) {
      this.panel.webview.html = html;
    }
  }
}
