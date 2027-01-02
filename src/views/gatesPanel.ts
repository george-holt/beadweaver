/**
 * The Gates panel (bw-uvke.1, docs/design/gates.md): opened by `beadweaver.showGates`. A snapshot of today's
 * lifecycle and the effective gate policy (bw-uvke.5) drawn from the project's settings when it opens, drawn again each
 * time it is re-shown or the scope picker changes. One tab. The picker's script only reports the chosen scope back.
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import type { Issue } from '../backend/types';
import { buildLifecycle, reviewCriteriaHistory, timeLimitRows, type LifecycleSettings } from '../gates/lifecycleModel';
import { gateCommandsOf } from '../dispatch/validations';
import { effectiveForScope, PROJECT_SCOPE, scopeChoices } from '../gates/scope';
import { readSettings, type ReadSettingsInput } from '../settings/settingsLayers';
import { effectiveGates } from '../gates/readPolicy';
import { GATE_NAMES, type GateEntry, type GateLoop, type GateName } from '../gates/policy';
import type { EditLayer } from '../gates/writePolicy';
import { parseAreasText, renderAreasEditor, renderGateEditor, renderGatesMessage, renderGatesPage, renderTimeLimitsEditor } from './gatesHtml';

export const GATES_PANEL_VIEW_TYPE = 'beadweaver.gates';

/** What saving an edit did, in words for the editor's notice. */
export interface EditOutcome {
  ok: boolean;
  text: string;
}

/** The writers behind the editor (bw-uvke.6); absent, the page is read-only. */
export interface GatesEditDeps {
  /** `loop` holds only the loop settings the user changed (bw-tfwx.16); absent, the gate's loop settings are left alone. */
  saveGate(layer: EditLayer, gate: GateName, entries: GateEntry[], loop?: GateLoop): Promise<EditOutcome>;
  saveAreas(layer: EditLayer, areas: Record<string, string[]>): Promise<EditOutcome>;
  /** The commands' time limits (bw-nfrt): replaces `gateTimeouts` in the layer. */
  saveTimeouts(layer: EditLayer, timeouts: Record<string, number>): Promise<EditOutcome>;
  /** The validations table's entry names, for a check entry to pick from. */
  checkNames(): string[];
}

export interface GatesPanelDeps {
  edit?: GatesEditDeps;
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
  /** What the panel shows instead of the page: a gate's editor, or the areas editor. */
  private editing: { kind: 'gate'; gate: GateName } | { kind: 'areas' } | { kind: 'limits' } | undefined;
  private notice: EditOutcome | undefined;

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
      logWebviewMessage('gates', m);
      void this.onMessage(m);
    });
    void this.render();
  }

  private async onMessage(m: unknown): Promise<void> {
    const msg = (m ?? {}) as { scope?: unknown; edit?: unknown; editAreas?: unknown; editLimits?: unknown; cancel?: unknown; save?: unknown; saveAreas?: unknown; saveTimeouts?: unknown };
    const edit = this.deps.edit;
    if (typeof msg.scope === 'string') {
      this.scope = msg.scope;
    } else if (edit && typeof msg.edit === 'string' && (GATE_NAMES as readonly string[]).includes(msg.edit)) {
      this.editing = { kind: 'gate', gate: msg.edit as GateName };
      this.notice = undefined;
    } else if (edit && msg.editAreas === true) {
      this.editing = { kind: 'areas' };
      this.notice = undefined;
    } else if (edit && msg.editLimits === true) {
      this.editing = { kind: 'limits' };
      this.notice = undefined;
    } else if (edit && this.editing?.kind === 'limits' && isRecord(msg.saveTimeouts) && isRecord(msg.saveTimeouts.timeouts) && isLayer(msg.saveTimeouts.layer)) {
      const layer = msg.saveTimeouts.layer;
      const timeouts = msg.saveTimeouts.timeouts as Record<string, number>;
      this.notice = await attempt(() => edit.saveTimeouts(layer, timeouts));
    } else if (msg.cancel === true) {
      this.editing = undefined;
      this.notice = undefined;
    } else if (edit && this.editing?.kind === 'gate' && isRecord(msg.save) && msg.save.gate === this.editing.gate && typeof msg.save.layer === 'string' && Array.isArray(msg.save.entries) && isLayer(msg.save.layer)) {
      const { layer, entries, loop } = msg.save as { layer: EditLayer; entries: GateEntry[]; loop?: unknown };
      const gate = this.editing.gate;
      const changed = isRecord(loop) ? (loop as GateLoop) : undefined;
      this.notice = await attempt(() => edit.saveGate(layer, gate, entries, changed));
    } else if (edit && this.editing?.kind === 'areas' && isRecord(msg.saveAreas) && typeof msg.saveAreas.text === 'string' && isLayer(msg.saveAreas.layer)) {
      const parsed = parseAreasText(msg.saveAreas.text);
      const layer = msg.saveAreas.layer;
      this.notice = 'problem' in parsed ? { ok: false, text: parsed.problem } : await attempt(() => edit.saveAreas(layer, parsed.areas));
    } else {
      return;
    }
    await this.render();
  }

  private async render(): Promise<void> {
    try {
      const beads = await Promise.resolve().then(() => this.deps.beads()).catch(() => [] as Issue[]);
      const source = this.deps.policySource();
      const choices = scopeChoices(source, beads);
      if (!choices.some((c) => c.value === this.scope)) { this.scope = PROJECT_SCOPE; }
      const layered = readSettings(source);
      const timeLimits = {
        rows: timeLimitRows(gateCommandsOf(this.deps.settings().validations), layered.settings.gateTimeouts),
        source: layered.sources.gateTimeouts,
      };
      if (this.editing?.kind === 'limits' && this.deps.edit) {
        const nonce = crypto.randomBytes(16).toString('hex');
        this.panel.webview.html = renderTimeLimitsEditor(timeLimits, { nonce, cspSource: this.panel.webview.cspSource, ...(this.notice ? { notice: this.notice } : {}) });
        return;
      }
      if (this.editing && this.editing.kind !== 'limits' && this.deps.edit) {
        const nonce = crypto.randomBytes(16).toString('hex');
        const eff = effectiveGates(source);
        const options = { nonce, cspSource: this.panel.webview.cspSource, checkNames: this.deps.edit.checkNames(), ...(this.editing.kind === 'gate' && eff.loops ? { loop: eff.loops[this.editing.gate] } : {}), ...(this.notice ? { notice: this.notice } : {}) };
        this.panel.webview.html = this.editing.kind === 'gate' ? renderGateEditor(this.editing.gate, eff.policy[this.editing.gate], options) : renderAreasEditor(eff.areas, options);
        return;
      }
      const lifecycle = buildLifecycle(this.deps.settings(), effectiveForScope(source, this.scope, beads), reviewCriteriaHistory(beads), timeLimits);
      this.panel.webview.html = renderGatesPage(lifecycle, {
        cspSource: this.panel.webview.cspSource,
        scopes: choices,
        scope: this.scope,
        nonce: crypto.randomBytes(16).toString('hex'),
        editable: this.deps.edit !== undefined,
      });
    } catch (err) {
      this.panel.webview.html = renderGatesMessage(err instanceof Error ? err.message : String(err));
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLayer = (v: unknown): v is EditLayer => v === 'global' || v === 'local' || v === 'team';

/** A writer that throws (a failed read-back, git or bd) becomes a refusal the editor shows, never an unhandled rejection. */
async function attempt(run: () => Promise<EditOutcome>): Promise<EditOutcome> {
  try { return await run(); } catch (err) { return { ok: false, text: err instanceof Error ? err.message : String(err) }; }
}
