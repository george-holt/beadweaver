import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { beadsTracked, recommendedMode, repoMode } from '../backend/stealth';
import { projectName, readProjectSettings } from '../settings/projectSettings';
import { applyUsageMetricsChoice, readUsageMetrics, realMetricsRunner, type MetricsRunner } from '../backend/usageMetrics';
import { renderSetup, type SetupModel } from './setupHtml';
import { setupNeeds } from './setupNeeds';
import { applyChoice, saveChoice, type SetupDeps } from './setupSave';

// What Save choice does lives in setupSave.ts (no vscode import); re-exported so the page and its callers keep one import.
export { applyChoice, saveChoice, type SaveResult, type SetupDeps } from './setupSave';
export type { FolderFacts } from './setupNeeds';

export const SETUP_VIEW_TYPE = 'beadweaver.setup';
/** Context key the walkthrough step completes on (the choice is not a VS Code setting). */
export const MODE_CHOSEN_CONTEXT = 'beadweaver.modeChosen';

/** The model the page renders for `deps`: pure of the webview, so a test reads it directly. */
export function setupModel(deps: SetupDeps): SetupModel {
  const tracked = (deps.tracked ?? beadsTracked)(deps.repoRoot);
  const read = repoMode(deps.home, deps.repoRoot);
  const defaultBranch = deps.defaultBranch?.();
  // Absent `folder` means an existing repo with a complete identity: nothing extra is asked.
  const facts = deps.folder?.() ?? { hasGit: true, userName: 'set', userEmail: 'set' };
  return {
    repoName: projectName(deps.repoRoot),
    beadsTracked: tracked,
    // bw-dmyj (human decision 2026-11-12): when setup will create the repo, no mode is preselected and none is suggested.
    // For an existing repo the rule is unchanged: the recorded mode, else recommendedMode (stealth.ts). Pinned in setupModel.test.ts.
    ...(read.recorded ? { preselected: read.mode } : facts.hasGit ? { preselected: recommendedMode(tracked) } : {}),
    needs: setupNeeds(deps.repoRoot, facts),
    ...(read.recorded ? { recorded: read.mode } : {}),
    storeLocation: read.storeLocation ?? 'checkout',
    targetBranch: readProjectSettings(deps.home, projectName(deps.repoRoot)).targetBranch ?? '',
    landing: readProjectSettings(deps.home, projectName(deps.repoRoot)).landing ?? '',
    ...(defaultBranch ? { defaultBranch } : {}),
    branches: deps.branches?.() ?? [],
  };
}

function defaultNotify(message: string, level: 'info' | 'warning'): void {
  // Not awaited: the promise settles only when the notification is dismissed.
  void (level === 'warning' ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));
}

/** The setup page in an editor tab (bw-dfsv.1): opened by the walkthrough step and on first open of an unset repo. */
export class SetupPage {
  /** The open page, if any; public so a test can see that a successful save closed it (bw-hzqw). */
  static current: SetupPage | undefined;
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
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('setup', m), void this.handleMessage(m)));
    this.paint.setHtml(() => renderSetup(setupModel(deps), crypto.randomBytes(16).toString('hex')));
    void this.postMetricsStatus();
  }

  private get metricsRunner(): MetricsRunner {
    return this.deps.metricsRunner ?? realMetricsRunner();
  }

  /** Tells the page whether bd and Dolt currently send usage figures, so its switch starts at the real state (bw-egej.2). */
  private async postMetricsStatus(): Promise<void> {
    const s = await readUsageMetrics(this.metricsRunner);
    if (s.bdOn !== undefined) {
      void this.paint.post({ type: 'metrics', off: !s.bdOn && !s.doltOn });
    }
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    if ((message as { type?: unknown } | undefined)?.type !== 'choose') {
      return;
    }
    const r = await saveChoice(this.deps, message);
    if (r.kind === 'plan') {
      // bw-mmxu: nothing was changed. The page lists the changes for approval and any missing dependency.
      void this.paint.post({ type: 'plan', message: r.message, changes: r.changes, missing: r.missing });
      return;
    }
    if (r.kind === 'refused') {
      void this.paint.post({ type: 'status', message: r.message });
      return;
    }
    // The usage-figures switch is the user's, outside the repo; it applies only once the whole save has succeeded.
    const metrics = await applyUsageMetricsChoice(this.metricsRunner, message);
    const text = metrics ? `${r.message} ${metrics.message}` : r.message;
    // bw-hzqw: a saved choice closes the page; the outcome goes to a notification so it is not lost with it.
    this.panel.dispose();
    (this.deps.notify ?? defaultNotify)(text, r.warning ? 'warning' : 'info');
  }
}
