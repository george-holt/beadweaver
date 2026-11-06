/**
 * The Gates panel (bw-uvke.1, docs/design/gates.md): opened by `beadweaver.showGates`. Read-only: a snapshot of today's
 * lifecycle and the effective gate policy (bw-uvke.5) drawn from the project's settings when it opens, drawn again each
 * time it is re-shown or the scope picker changes. One tab. The picker's script only reports the chosen scope back.
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import type { Issue } from '../backend/types';
import { buildLifecycle, reviewCriteriaHistory, type LifecycleSettings } from '../gates/lifecycleModel';
import { effectiveForScope, PROJECT_SCOPE, scopeChoices } from '../gates/scope';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import { renderGatesMessage, renderGatesPage } from './gatesHtml';

export const GATES_PANEL_VIEW_TYPE = 'beadweaver.gates';

export interface GatesPanelDeps {
  /** The project's settings the page draws from; may throw, in which case the page says why. */
  settings(): LifecycleSettings;
  /** Where the gate policy layers are read from. */
  policySource(): ReadSettingsInput;
  /** The beads the picker offers; may fail, in which case it offers none. */
  beads(): Promise<Issue[]>;
}

export class GatesPanel {
  private static current: GatesPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private scope = PROJECT_SCOPE;
  private deps: GatesPanelDeps;

  static show(deps: GatesPanelDeps): GatesPanel {
    if (GatesPanel.current) {
      GatesPanel.current.panel.reveal();
      GatesPanel.current.deps = deps;
      void GatesPanel.current.render();
      return GatesPanel.current;
    }
    return new GatesPanel(deps);
  }

  private constructor(deps: GatesPanelDeps) {
    this.deps = deps;
    this.panel = vscode.window.createWebviewPanel(GATES_PANEL_VIEW_TYPE, 'Gates', vscode.ViewColumn.Active, { enableScripts: true });
    GatesPanel.current = this;
    this.panel.onDidDispose(() => {
      GatesPanel.current = undefined;
    });
    this.panel.webview.onDidReceiveMessage((m: unknown) => {
      const scope = (m as { scope?: unknown } | undefined)?.scope;
      if (typeof scope === 'string') {
        this.scope = scope;
        void this.render();
      }
    });
    void this.render();
  }

  private async render(): Promise<void> {
    try {
      const beads = await Promise.resolve().then(() => this.deps.beads()).catch(() => [] as Issue[]);
      const source = this.deps.policySource();
      const choices = scopeChoices(source, beads);
      if (!choices.some((c) => c.value === this.scope)) { this.scope = PROJECT_SCOPE; }
      const lifecycle = buildLifecycle(this.deps.settings(), effectiveForScope(source, this.scope, beads), reviewCriteriaHistory(beads));
      this.panel.webview.html = renderGatesPage(lifecycle, {
        cspSource: this.panel.webview.cspSource,
        scopes: choices,
        scope: this.scope,
        nonce: crypto.randomBytes(16).toString('hex'),
      });
    } catch (err) {
      this.panel.webview.html = renderGatesMessage(err instanceof Error ? err.message : String(err));
    }
  }
}
