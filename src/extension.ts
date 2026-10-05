import * as os from 'os';
import * as vscode from 'vscode';
import { BdBackend, execBd } from './backend/bdBackend';
import { findCollisions, readStorageProfile, StorageIdentity } from './backend/storageCollision';
import { setDoltPassword, workspaceEnv } from './backend/storageProfile';
import { findCommandProblems, nodeCommandFs } from './dispatch/commandShadow';
import { DISPATCH_COMMAND, PLAN_DRAFT_COMMAND } from './dispatch/conventions';
import { Launcher } from './dispatch/launcher';
import { SessionRegistry, TerminalWindow } from './dispatch/sessions';
import { watchBeadsFolder } from './dispatch/beadsWatch';
import { SnapshotSource, snapshotBackend } from './dispatch/snapshot';
import { CHECK_EVERY_MS, StallMonitor } from './dispatch/stall';
import { gitMergeGit } from './dispatch/mergeGit';
import { MergeWatch } from './dispatch/mergeWatcher';
import { listRunning, worktreeActivityMs } from './dispatch/stallAdapters';
import { gitVerifyWorkspace, verifyFinishedSession } from './dispatch/verifyWorkspace';
import { Issue } from './backend/types';
import { buildInbox, InboxCategory } from './views/inboxModel';
import { BeadPanel } from './views/beadPanel';
import { DraftsPanel } from './views/draftsPanel';
import { InboxPanel, gitBranchDiff } from './views/inboxPanel';
import { IssuesListPanel } from './views/issuesListPanel';
import { IssuesTreeProvider } from './views/issuesTree';
import { GraphPanel } from './views/graphPanel';
import { QueuePanel } from './views/queuePanel';

/** The workspace folder whose `.beads` the views show: the first one (multi-root is an open question in docs/design/architecture.md). */
function beadsFolder(): vscode.WorkspaceFolder | undefined {
  return vscode.workspace.workspaceFolders?.[0];
}

/** Watches `.beads` for changes made outside VS Code (a terminal, an AI agent), minus bead worktrees. Re-created when the folder changes. */
function watchBeads(source: SnapshotSource): vscode.Disposable {
  const folder = beadsFolder();
  return folder ? watchBeadsFolder(folder.uri, () => source.requestRefresh()) : new vscode.Disposable(() => {});
}

/** `vscode.window` as the session registry's port. */
const vscodeTerminalWindow: TerminalWindow<vscode.Terminal> = {
  get terminals() {
    return vscode.window.terminals;
  },
  create: (o) => vscode.window.createTerminal(o),
  onDidClose: (cb) => vscode.window.onDidCloseTerminal(cb),
  onDidEndCommand: (cb) => vscode.window.onDidEndTerminalShellExecution((e) => cb(e.terminal)),
};

const DEFAULT_MAX_SESSIONS = 2;

/** `beadweaver.lite.maxSessions`, read per launch; anything that is not a positive integer falls back to the default. */
function maxSessions(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('maxSessions', DEFAULT_MAX_SESSIONS);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MAX_SESSIONS;
}

/** `beadweaver.lite.verifyCommands`, read per verify; non-string entries and blanks are dropped. */
function verifyCommands(): string[] {
  const v = vscode.workspace.getConfiguration('beadweaver.lite').get<unknown>('verifyCommands', []);
  return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && c.trim() !== '') : [];
}

const DEFAULT_STALL_MINUTES = 30;

/** `beadweaver.lite.stallMinutes`, read each tick; anything that is not a positive integer falls back to the default. */
function stallMinutes(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('stallMinutes', DEFAULT_STALL_MINUTES);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_STALL_MINUTES;
}

/** What the host-level tests can reach: the real provider, wired to the real watcher and bd. */
export interface BeadweaverApi {
  issuesProvider: IssuesTreeProvider;
  snapshot: SnapshotSource;
  openIssuesList(): IssuesListPanel;
  openBead(id: string): BeadPanel;
  stallMonitor: StallMonitor;
  /** The attention inbox over `issues`, with stalled decided by `stalledIds` (default: the monitor's). */
  inboxFor(issues: readonly Issue[], stalledIds?: readonly string[]): InboxCategory[];
  openInbox(): InboxPanel;
  openDrafts(): DraftsPanel;
  openQueue(): QueuePanel;
  openGraph(): GraphPanel;
}

export function activate(context: vscode.ExtensionContext): BeadweaverApi {
  // Fresh reads, for decisions and writes: launch, takeover and verify must not act on a cached snapshot.
  const getRealBackend = () => {
    const folder = beadsFolder();
    return folder ? new BdBackend(folder.uri.fsPath, execBd, workspaceEnv(folder.uri.fsPath, context.secrets)) : undefined;
  };
  // One shared read of the bead store; every view and the stall monitor pull from it (bw-bhmc.1).
  const source = new SnapshotSource(getRealBackend);
  const getBackend = () => snapshotBackend(source, getRealBackend());
  const provider = new IssuesTreeProvider(source);
  const openIssuesList = () => IssuesListPanel.show(() => source.get(), source.onDidChange);
  const openBead = (id: string) => BeadPanel.show(id, getBackend, source.onDidChange);
  const openInbox = () =>
    InboxPanel.show({
      load: () => source.get(),
      getBackend,
      onChange: source.onDidChange,
      readDiff: gitBranchDiff(beadsFolder()?.uri.fsPath ?? '.'),
      showText: async (content) => {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'diff', content }));
      },
      showError: (m) => void vscode.window.showErrorMessage(m),
      inbox: (issues) => inboxFor(issues),
    });
  const openDrafts = () =>
    DraftsPanel.show({
      load: () => source.get(),
      getBackend,
      onChange: source.onDidChange,
      showError: (m) => void vscode.window.showErrorMessage(m),
    });
  const openQueue = () => QueuePanel.show(getBackend, source.onDidChange);
  const openGraph = () => GraphPanel.show(getBackend, source.onDidChange);
  // A dispatched session ended: verify it (a no-op unless the bead is still dispatch-running).
  const verifySession = async (id: string) => {
    const backend = getRealBackend();
    if (!backend) {
      return;
    }
    try {
      const r = await verifyFinishedSession(
        id,
        backend,
        (issue) => {
          const wt = issue.metadata?.git_worktree_path;
          return typeof wt === 'string' && wt.trim() !== '' ? gitVerifyWorkspace(wt) : undefined;
        },
        verifyCommands(),
      );
      if (r) {
        const msg = `${id}: ${r.label}${r.reason ? ` — ${r.reason}` : ''}`;
        void (r.passed ? vscode.window.showInformationMessage(msg) : vscode.window.showWarningMessage(msg));
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`Verify of ${id} failed: ${(err as Error).message}`);
    } finally {
      source.requestRefresh();
    }
  };
  const commandProblems = (name: string) => {
    const workspace = beadsFolder()?.uri.fsPath;
    return workspace ? findCommandProblems(name, { home: os.homedir(), workspace }, nodeCommandFs()) : [];
  };
  // The draft gate is only a gate if /bw-plan-epic-draft is the command that runs: say so at startup, once.
  const startupProblems = [DISPATCH_COMMAND, PLAN_DRAFT_COMMAND].flatMap(commandProblems);
  if (startupProblems.length > 0) {
    void vscode.window.showWarningMessage(`Beadweaver commands may not run as shipped: ${startupProblems.join('; ')}`);
  }
  const terminals = new SessionRegistry(vscodeTerminalWindow, () => beadsFolder()?.uri.fsPath);
  terminals.onSessionEnded((id) => void verifySession(id));
  // After a window reload, `bead <id>` terminals persist; re-associate them (docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3).
  terminals.adopt();
  // One Launcher per workspace folder: its queue is what serializes launches.
  let shared: Launcher | undefined;
  const sharedLauncher = () => {
    const backend = getRealBackend();
    return (shared ??= backend ? new Launcher(backend, terminals, maxSessions, () => commandProblems(DISPATCH_COMMAND)) : undefined);
  };
  const launchBead = async (id?: string) => {
    const l = sharedLauncher();
    const target = id ?? (await vscode.window.showInputBox({ prompt: 'Bead id to launch' }));
    if (!l || !target) {
      return;
    }
    try {
      const r = await l.launch(target);
      if (!r.launched) {
        void vscode.window.showWarningMessage(`Not launched: ${r.message}`);
      } else if (r.recordError) {
        void vscode.window.showWarningMessage(`Launched, but ${r.recordError}`);
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`Launch of ${target} failed: ${(err as Error).message}`);
    } finally {
      source.requestRefresh();
    }
  };
  const takeOverBead = async (id?: string) => {
    const l = sharedLauncher();
    const target = id ?? (await vscode.window.showInputBox({ prompt: 'Bead id to take over' }));
    if (!l || !target) {
      return;
    }
    try {
      const r = await l.takeover(target);
      if (!r.tookOver) {
        void vscode.window.showWarningMessage(`Not taken over: ${r.message}`);
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`Takeover of ${target} failed: ${(err as Error).message}`);
    } finally {
      source.requestRefresh();
    }
  };
  const stallMonitor = new StallMonitor({
    now: () => Date.now(),
    stallAfterMinutes: stallMinutes,
    listRunning: async () => {
      const backend = getBackend();
      return backend ? listRunning(backend) : [];
    },
    worktreeActivityMs,
    // The stalled set changed, not the beads: redraw from the snapshot, no read.
    onChange: () => source.notify(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
  });
  stallMonitor.start();
  const inboxFor = (issues: readonly Issue[], stalledIds: readonly string[] = stallMonitor.stalled()) => buildInbox(issues, stalledIds);
  // Merge watcher: each snapshot change (the .beads watcher and the safety poll both feed it) checks held beads' branches against main.
  const mergeWatch = new MergeWatch(
    getBackend,
    // Resolved per call: the workspace folder can change after activation.
    { mergeCommit: (branch) => gitMergeGit(beadsFolder()?.uri.fsPath ?? '.').mergeCommit(branch) },
    (m) => void vscode.window.showWarningMessage(m),
  );
  const checkMerges = async () => {
    try {
      await mergeWatch.check(await source.get());
    } catch {
      // an unreadable snapshot is the views' error to show, not the merge watcher's
    }
  };
  // Two folders on one shared-server database lock each other out: warn once per distinct collision (bw-qscg).
  const warnedCollisions = new Set<string>();
  const checkCollisions = () => {
    const profiles = (vscode.workspace.workspaceFolders ?? []).map((f) => readStorageProfile(f.uri.fsPath)).filter((p): p is StorageIdentity => !!p);
    for (const c of findCollisions(profiles)) {
      if (!warnedCollisions.has(c.message)) {
        warnedCollisions.add(c.message);
        void vscode.window.showWarningMessage(c.message);
      }
    }
  };
  checkCollisions();
  let watching = watchBeads(source);
  source.startSafetyPoll(CHECK_EVERY_MS);
  void checkMerges();

  context.subscriptions.push(
    source,
    provider,
    source.onDidChange(() => void checkMerges()),
    { dispose: () => stallMonitor.stop() },
    { dispose: () => watching.dispose() },
    vscode.window.createTreeView('beadweaver.issues', { treeDataProvider: provider }),
    { dispose: () => terminals.dispose() },
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      shared = undefined;
      checkCollisions();
      watching.dispose();
      watching = watchBeads(source);
      void source.invalidate();
    }),
    vscode.commands.registerCommand('beadweaver.refreshIssues', () => provider.refresh()),
    vscode.commands.registerCommand('beadweaver.openIssuesList', openIssuesList),
    vscode.commands.registerCommand('beadweaver.openInbox', openInbox),
    vscode.commands.registerCommand('beadweaver.openDrafts', openDrafts),
    vscode.commands.registerCommand('beadweaver.openQueue', openQueue),
    vscode.commands.registerCommand('beadweaver.openGraph', openGraph),
    vscode.commands.registerCommand('beadweaver.openBead', (id: string) => openBead(id)),
    vscode.commands.registerCommand('beadweaver.launchBead', launchBead),
    vscode.commands.registerCommand('beadweaver.takeOverBead', takeOverBead),
    vscode.commands.registerCommand('beadweaver.setDoltPassword', async () => {
      const folder = beadsFolder();
      if (!folder) {
        void vscode.window.showWarningMessage('No Beads workspace (.beads) in this folder.');
        return;
      }
      const password = await vscode.window.showInputBox({
        title: 'Beadweaver: Set Dolt Password',
        prompt: 'Dolt server password for this workspace. Leave empty to clear the stored password.',
        password: true,
        ignoreFocusOut: true,
      });
      if (password === undefined) {
        return;
      }
      await setDoltPassword(folder.uri.fsPath, context.secrets, password === '' ? undefined : password);
      void source.invalidate();
      void vscode.window.showInformationMessage(password === '' ? 'Dolt password cleared.' : 'Dolt password stored.');
    }),
    vscode.commands.registerCommand('beadweaver.ping', () => {
      void vscode.window.showInformationMessage('Beadweaver is active.');
    }),
  );
  return { issuesProvider: provider, snapshot: source, openIssuesList, openBead, openInbox, openDrafts, openQueue, openGraph, stallMonitor, inboxFor };
}

export function deactivate(): void {}
