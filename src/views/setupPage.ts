import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { beadsTracked, modeWarning, recommendedMode, recordMode, repoMode, type RepoMode, type StoreLocation } from '../backend/stealth';
import { projectName } from '../settings/projectSettings';
import { renderSetup, type SetupModel } from './setupHtml';

export const SETUP_VIEW_TYPE = 'beadweaver.setup';
/** Context key the walkthrough step completes on (the choice is not a VS Code setting). */
export const MODE_CHOSEN_CONTEXT = 'beadweaver.modeChosen';

export interface SetupDeps {
  home: string;
  repoRoot: string;
  /** Whether the repo tracks `.beads/`; the real check by default (a test passes a fake). */
  tracked?: (repoRoot: string) => boolean;
  /** Called after a choice is recorded. */
  onChosen?: (mode: RepoMode, warning: string | undefined) => void;
}

/** The model the page renders for `deps`: pure of the webview, so a test reads it directly. */
export function setupModel(deps: SetupDeps): SetupModel {
  const tracked = (deps.tracked ?? beadsTracked)(deps.repoRoot);
  const read = repoMode(deps.home, deps.repoRoot);
  return {
    repoName: projectName(deps.repoRoot),
    beadsTracked: tracked,
    preselected: read.recorded ? read.mode : recommendedMode(tracked),
    ...(read.recorded ? { recorded: read.mode } : {}),
    storeLocation: read.storeLocation ?? 'checkout',
  };
}

/**
 * Applies a `choose` message from the page: validates it, records it under the home folder and reports the warning
 * (Stealth over tracked beads). Writes nothing in the repository. Returns the status line for the page.
 */
export function applyChoice(deps: SetupDeps, message: unknown): { ok: boolean; message: string; warning?: string } {
  const m = message as { mode?: unknown; storeLocation?: unknown } | undefined;
  if (m?.mode !== 'shared' && m?.mode !== 'stealth') {
    return { ok: false, message: 'Choose Shared or Stealth first.' };
  }
  const location: StoreLocation | undefined = m.storeLocation === 'checkout' || m.storeLocation === 'home' ? m.storeLocation : undefined;
  try {
    recordMode(deps.home, deps.repoRoot, m.mode, location);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const warning = modeWarning(m.mode, (deps.tracked ?? beadsTracked)(deps.repoRoot));
  deps.onChosen?.(m.mode, warning);
  return { ok: true, message: `Saved: ${m.mode === 'stealth' ? 'Stealth' : 'Shared'}.${warning ? ` ${warning}` : ''}`, ...(warning ? { warning } : {}) };
}

/** The setup page in an editor tab (bw-dfsv.1): opened by the walkthrough step and on first open of an unset repo. */
export class SetupPage {
  private static current: SetupPage | undefined;
  readonly panel: vscode.WebviewPanel;
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('setup', this.panel));
  }

  static show(deps: SetupDeps): SetupPage {
    if (SetupPage.current) {
      SetupPage.current.panel.reveal();
      return SetupPage.current;
    }
    return (SetupPage.current = new SetupPage(deps));
  }

  private constructor(private readonly deps: SetupDeps) {
    this.panel = vscode.window.createWebviewPanel(SETUP_VIEW_TYPE, 'Set up Beadweaver', vscode.ViewColumn.Active, { enableScripts: true });
    this.panel.onDidDispose(() => (SetupPage.current = undefined));
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('setup', m), this.handleMessage(m)));
    this.paint.setHtml(() => renderSetup(setupModel(deps), crypto.randomBytes(16).toString('hex')));
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  handleMessage(message: unknown): void {
    if ((message as { type?: unknown } | undefined)?.type !== 'choose') {
      return;
    }
    const r = applyChoice(this.deps, message);
    void this.paint.post({ type: 'status', message: r.message });
  }
}
