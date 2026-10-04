import * as vscode from 'vscode';
import { Issue } from '../backend/types';
import { renderGraph } from './graphHtml';
import { buildGraph } from './graphModel';
import { esc } from './html';
import { messageFor } from './issuesTree';

export const GRAPH_VIEW_TYPE = 'beadweaver.graph';

export interface GraphSource {
  list(): Promise<Issue[]>;
}

/** The dependency graph in an editor tab. One per window; re-renders when `onChange` fires (the `.beads` watcher). */
export class GraphPanel {
  static current: GraphPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;

  static show(getSource: () => GraphSource | undefined, onChange: vscode.Event<void>): GraphPanel {
    if (GraphPanel.current) {
      GraphPanel.current.panel.reveal();
      return GraphPanel.current;
    }
    return (GraphPanel.current = new GraphPanel(getSource, onChange));
  }

  private constructor(
    private readonly getSource: () => GraphSource | undefined,
    onChange: vscode.Event<void>,
  ) {
    this.panel = vscode.window.createWebviewPanel(GRAPH_VIEW_TYPE, 'Beadweaver Graph', vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    this.listener = onChange(() => void this.render());
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      GraphPanel.current = undefined;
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
      html = renderGraph(buildGraph(await source.list()));
    } catch (err) {
      html = `<!DOCTYPE html><html><body><p>${esc(messageFor(err))}</p></body></html>`;
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && GraphPanel.current === this) {
      this.panel.webview.html = html;
    }
  }
}
