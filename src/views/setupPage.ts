import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { beadsTracked, modeWarning, recommendedMode, recordMode, repoMode, type RepoMode, type StoreLocation } from '../backend/stealth';
import { projectName, readProjectSettings, writeProjectLanding } from '../settings/projectSettings';
import { setTargetBranch, type TargetResult } from '../dispatch/targetBranch';
import { applyUsageMetricsChoice, readUsageMetrics, realMetricsRunner, type MetricsRunner } from '../backend/usageMetrics';
import { renderSetup, type SetupModel } from './setupHtml';
import { setupNeeds, validateIdPrefix, type FolderFacts } from './setupNeeds';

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
  /** The repo's default branch, named in the target field's hint (bw-rjqy). Git-backed in the extension, so injected: the page model starts no process. */
  defaultBranch?: () => string | undefined;
  /** Validates and records the target branch (bw-rjqy); the real `setTargetBranch` (git) by default, a fake in a unit test. */
  setTarget?: (branch: string) => TargetResult;
  /** The repo's local branches, listed on the page to pick the target from (bw-rjqy); injected for the same reason as `defaultBranch`. */
  branches?: () => string[];
  /** Runs bd and dolt for the usage-figures switch (bw-egej.2); the real processes by default, a fake or an isolated home in a test. */
  metricsRunner?: MetricsRunner;
  /** What the folder has (git, identity, init.defaultBranch) so the page asks only for what it lacks (bw-dmyj); git-backed in the extension. */
  folder?: () => FolderFacts;
  /** Shows the outcome of a successful save once the page has closed (bw-hzqw); a VS Code notification by default, a fake in a test. */
  notify?: (message: string, level: 'info' | 'warning') => void;
}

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

/**
 * Applies a `choose` message from the page: validates it, records it under the home folder and reports the warning
 * (Stealth over tracked beads). Writes nothing in the repository. Returns the status line for the page.
 */
export function applyChoice(deps: SetupDeps, message: unknown): { ok: boolean; message: string; warning?: string } {
  const m = message as { mode?: unknown; storeLocation?: unknown; targetBranch?: unknown; landing?: unknown } | undefined;
  // Only the current values are accepted from the page; the old `shared`/`stealth` are read from files, never chosen (bw-gmwb).
  if (m?.mode !== 'stealthOff' && m?.mode !== 'stealthOn') {
    return { ok: false, message: 'Choose Stealth on or Stealth off first.' };
  }
  // bw-perw: how a Stealth repo's beads land; absent leaves the recorded choice alone, '' clears it, anything else unknown refuses the save.
  const landing = m.landing;
  if (landing !== undefined && landing !== '' && landing !== 'pullRequest' && landing !== 'local') {
    return { ok: false, message: 'Landing must be pull request, local, or left to decide from origin.' };
  }
  // bw-dmyj: the id prefix is only validated here; bd init uses it in a later bead (bw-yqgh).
  const idPrefix = (message as { idPrefix?: unknown }).idPrefix;
  if (idPrefix !== undefined) {
    const problem = typeof idPrefix === 'string' ? validateIdPrefix(idPrefix) : 'The id prefix must be text.';
    if (problem) {
      return { ok: false, message: problem };
    }
  }
  const location: StoreLocation | undefined = m.storeLocation === 'checkout' || m.storeLocation === 'home' ? m.storeLocation : undefined;
  // bw-rjqy: the target branch is saved with the choice; a message without the field leaves the recorded target alone.
  // It goes first, so a branch that does not exist refuses the whole save and nothing is written.
  let targetNote = '';
  if (typeof m.targetBranch === 'string') {
    const t = (deps.setTarget ?? ((b: string) => setTargetBranch(deps.home, deps.repoRoot, b)))(m.targetBranch);
    if (!t.ok) {
      return { ok: false, message: t.message };
    }
    targetNote = ` ${t.message}`;
  }
  try {
    recordMode(deps.home, deps.repoRoot, m.mode, location);
    if (m.mode === 'stealthOn' && landing !== undefined) {
      writeProjectLanding(deps.home, projectName(deps.repoRoot), landing === '' ? undefined : landing);
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const warning = modeWarning(m.mode, (deps.tracked ?? beadsTracked)(deps.repoRoot));
  deps.onChosen?.(m.mode, warning);
  return { ok: true, message: `Saved: ${m.mode === 'stealthOn' ? 'Stealth on' : 'Stealth off'}.${targetNote}${warning ? ` ${warning}` : ''}`, ...(warning ? { warning } : {}) };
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
    const r = applyChoice(this.deps, message);
    const metrics = await applyUsageMetricsChoice(this.metricsRunner, message);
    const text = metrics ? `${r.message} ${metrics.message}` : r.message;
    if (r.ok) {
      // bw-hzqw: a saved choice closes the page; the outcome goes to a notification so it is not lost with it.
      this.panel.dispose();
      const level = r.warning ? 'warning' : 'info';
      (this.deps.notify ?? defaultNotify)(text, level);
      return;
    }
    void this.paint.post({ type: 'status', message: text });
    if (metrics) {
      await this.postMetricsStatus();
    }
  }
}
