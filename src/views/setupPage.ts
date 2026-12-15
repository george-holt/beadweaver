import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { recommendedMode, repoMode, type RepoMode } from '../backend/stealth';
import { formDigest } from '../metrics/formLatency';
import type { SetupGitDetails } from './setupGit';
import { projectName, readProjectSettings } from '../settings/projectSettings';
import { applyUsageMetricsChoice, readUsageMetrics, realMetricsRunner, type MetricsRunner } from '../backend/usageMetrics';
import { renderSetup, renderSetupDetails, type SetupModel } from './setupHtml';
import { setupNeeds } from './setupNeeds';
import { applyChoice, saveChoice, type SetupDeps } from './setupSave';

// What Save choice does lives in setupSave.ts (no vscode import); re-exported so the page and its callers keep one import.
export { applyChoice, saveChoice, type SaveResult, type SetupDeps } from './setupSave';
export type { FolderFacts } from './setupNeeds';

export const SETUP_VIEW_TYPE = 'beadweaver.setup';
/** Context key the walkthrough step completes on (the choice is not a VS Code setting). */
export const MODE_CHOSEN_CONTEXT = 'beadweaver.modeChosen';

/** The details a test (or a caller that already has them) injects synchronously; none when the page must read git itself. */
function injectedDetails(deps: SetupDeps): SetupGitDetails | undefined {
  if (!deps.tracked && !deps.folder && !deps.defaultBranch && !deps.branches) {
    return undefined;
  }
  const defaultBranch = deps.defaultBranch?.();
  return {
    tracked: deps.tracked?.(deps.repoRoot) ?? false,
    ...(defaultBranch ? { defaultBranch } : {}),
    branches: deps.branches?.() ?? [],
    // Absent `folder` means an existing repo with a complete identity: nothing extra is asked.
    folder: deps.folder?.() ?? { hasGit: true, userName: 'set', userEmail: 'set' },
  };
}

/**
 * The model the page renders for `deps`: pure of the webview, so a test reads it directly. It runs no git (bw-whwv): the
 * git-derived parts come from `details` (what {@link readSetupGitDetails} read) or from the sync fakes a test injects. Without
 * either the model is the git-free first paint, `gitPending`: no mode suggested, no branches, no identity fields.
 */
export function setupModel(deps: SetupDeps, details: SetupGitDetails | undefined = injectedDetails(deps)): SetupModel {
  const tracked = details?.tracked ?? false;
  const read = repoMode(deps.home, deps.repoRoot);
  const defaultBranch = details?.defaultBranch;
  const facts = details?.folder ?? { hasGit: true, userName: 'set', userEmail: 'set' };
  return {
    repoName: projectName(deps.repoRoot),
    storeFolder: deps.repoRoot,
    beadsTracked: tracked,
    ...(details ? {} : { gitPending: true }),
    // bw-dmyj (human decision 2026-11-12): when setup will create the repo, no mode is preselected and none is suggested.
    // For an existing repo the rule is unchanged: the recorded mode, else recommendedMode (stealth.ts). Pinned in setupModel.test.ts.
    ...(read.recorded ? { preselected: read.mode } : details && facts.hasGit ? { preselected: recommendedMode(tracked) } : {}),
    needs: setupNeeds(deps.repoRoot, facts),
    ...(read.recorded ? { recorded: read.mode } : {}),
    storeLocation: read.storeLocation ?? 'checkout',
    targetBranch: readProjectSettings(deps.home, projectName(deps.repoRoot)).targetBranch ?? '',
    landing: readProjectSettings(deps.home, projectName(deps.repoRoot)).landing ?? '',
    ...(defaultBranch ? { defaultBranch } : {}),
    branches: details?.branches ?? [],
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

  /** The mode the user picked on the page, once they have: what late git details must not override (bw-whwv). */
  private picked: RepoMode | undefined;
  /** Resolves once the git details have been read and posted (or at once when none are to be read); never rejects. */
  readonly ready: Promise<void>;

  private constructor(private deps: SetupDeps) {
    this.panel = vscode.window.createWebviewPanel(SETUP_VIEW_TYPE, 'Set up Beadweaver', vscode.ViewColumn.Active, { enableScripts: true });
    this.panel.onDidDispose(() => (SetupPage.current = undefined));
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('setup', m), void this.handleMessage(m)));
    // The panel is drawn from what needs no git; the details follow (bw-whwv).
    this.paint.setHtml(() => renderSetup(setupModel(deps), crypto.randomBytes(16).toString('hex')), formDigest('setup', 'setup'));
    this.ready = this.loadDetails();
    void this.postMetricsStatus();
  }

  /** Reads git off the host thread and posts what it adds; the user's own pick, if any, stays. Keeps the facts for Save. */
  private async loadDetails(): Promise<void> {
    if (!this.deps.gitDetails || setupModel(this.deps).gitPending !== true) {
      return;
    }
    try {
      const details = await this.deps.gitDetails();
      // Save reads the same facts the page now shows, and never runs git on the host thread.
      this.deps = { ...this.deps, tracked: () => details.tracked, folder: () => details.folder };
      void this.paint.post(renderSetupDetails(setupModel(this.deps, details), this.picked));
    } catch (err) {
      void this.paint.post({ type: 'status', message: `Could not read this folder's git details: ${err instanceof Error ? err.message : String(err)}` });
    }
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

  /** Change... (bw-huzd): the page keeps one repoRoot, so a changed store closes it and shows it again for the new folder. */
  private async changeStore(): Promise<void> {
    const { changeStore, reopen } = this.deps;
    if (!changeStore) {
      return;
    }
    let saved: string | undefined;
    try {
      saved = await changeStore();
    } catch (err) {
      void this.paint.post({ type: 'status', message: `Could not change the bead store: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    if (!saved) {
      return;
    }
    this.panel.dispose();
    reopen?.();
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; mode?: unknown } | undefined;
    if (m?.type === 'picked') {
      if (m.mode === 'stealthOff' || m.mode === 'stealthOn') {
        this.picked = m.mode;
      }
      return;
    }
    if (m?.type === 'backupStore') {
      // The page stays open: the backup is its own command with its own prompts.
      const run = this.deps.runCommand ?? ((c: string) => vscode.commands.executeCommand(c));
      void run('beadweaver.backupStore');
      return;
    }
    if (m?.type === 'cancel') {
      this.panel.dispose();
      return;
    }
    if (m?.type === 'changeStore') {
      await this.changeStore();
      return;
    }
    if (m?.type !== 'choose') {
      return;
    }
    // Save needs the git facts (hasGit, tracked beads): wait for the read rather than run git on the host thread.
    await this.ready;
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
