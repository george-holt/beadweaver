/**
 * The Gates panel (bw-uvke.1, docs/design/gates.md): opened by `beadweaver.showGates`. Read-only: a snapshot of today's
 * lifecycle drawn from the project's settings when it opens, drawn again each time it is re-shown. One tab.
 */

import * as vscode from 'vscode';
import { buildLifecycle, type LifecycleSettings } from '../gates/lifecycleModel';
import { renderGatesMessage, renderGatesPage } from './gatesHtml';

export const GATES_PANEL_VIEW_TYPE = 'beadweaver.gates';

export interface GatesPanelDeps {
  /** The project's settings the page draws from; may throw, in which case the page says why. */
  settings(): LifecycleSettings;
}

export class GatesPanel {
  private static current: GatesPanel | undefined;
  readonly panel: vscode.WebviewPanel;

  static show(deps: GatesPanelDeps): GatesPanel {
    if (GatesPanel.current) {
      GatesPanel.current.panel.reveal();
      GatesPanel.current.render(deps);
      return GatesPanel.current;
    }
    return new GatesPanel(deps);
  }

  private constructor(deps: GatesPanelDeps) {
    this.panel = vscode.window.createWebviewPanel(GATES_PANEL_VIEW_TYPE, 'Gates', vscode.ViewColumn.Active, { enableScripts: false });
    GatesPanel.current = this;
    this.panel.onDidDispose(() => {
      GatesPanel.current = undefined;
    });
    this.render(deps);
  }

  private render(deps: GatesPanelDeps): void {
    try {
      this.panel.webview.html = renderGatesPage(buildLifecycle(deps.settings()), { cspSource: this.panel.webview.cspSource });
    } catch (err) {
      this.panel.webview.html = renderGatesMessage(err instanceof Error ? err.message : String(err));
    }
  }
}
