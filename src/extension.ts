import * as vscode from 'vscode';
import { BdBackend, execBd } from './backend/bdBackend';
import { Launcher, SessionTerminals } from './dispatch/launcher';
import { StallMonitor } from './dispatch/stall';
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

/** Watches `.beads/**` for changes made outside VS Code (a terminal, an AI agent). Re-created when the folder changes. */
function watchBeads(provider: IssuesTreeProvider): vscode.Disposable {
  const folder = beadsFolder();
  if (!folder) {
    return new vscode.Disposable(() => {});
  }
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '.beads/**'));
  const onEvent = (uri: vscode.Uri) => {
    // Bead worktrees live under .beads/worktrees; their churn is not issue data.
    if (!/[\\/]\.beads[\\/]worktrees[\\/]/.test(uri.fsPath)) {
      provider.requestRefresh();
    }
  };
  return vscode.Disposable.from(watcher, watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent), watcher.onDidDelete(onEvent));
}

/** One VS Code terminal per launched bead, named for it; forgotten when the user closes it. */
class VsCodeTerminals implements SessionTerminals {
  private readonly byBead = new Map<string, vscode.Terminal>();
  /** Beads whose current session has already been reported ended, so command-end then close fires once. */
  private readonly ended = new Set<string>();

  /** @param onSessionEnd called once per launched session, when its command finishes or its terminal closes */
  constructor(
    private readonly cwd: () => string | undefined,
    private readonly onSessionEnd: (beadId: string) => void,
  ) {}

  open(beadId: string, command: string): void {
    const terminal = vscode.window.createTerminal({ name: `bead ${beadId}`, cwd: this.cwd() });
    this.byBead.set(beadId, terminal);
    this.ended.delete(beadId);
    terminal.show();
    terminal.sendText(command);
  }

  focus(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    terminal?.show();
    return terminal !== undefined;
  }

  /** The shell command in `terminal` finished (needs shell integration; otherwise only closing the terminal is seen). */
  commandEnded(terminal: vscode.Terminal): void {
    for (const [id, t] of this.byBead) {
      if (t === terminal) {
        this.end(id);
      }
    }
  }

  forget(closed: vscode.Terminal): void {
    for (const [id, t] of this.byBead) {
      if (t === closed) {
        this.end(id);
        this.byBead.delete(id);
      }
    }
  }

  private end(beadId: string): void {
    if (!this.ended.has(beadId)) {
      this.ended.add(beadId);
      this.onSessionEnd(beadId);
    }
  }
}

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
  const getBackend = () => {
    const folder = beadsFolder();
    return folder ? new BdBackend(folder.uri.fsPath, execBd) : undefined;
  };
  const provider = new IssuesTreeProvider(getBackend);
  const openIssuesList = () => IssuesListPanel.show(() => provider.load(), provider.onDidChangeTreeData);
  const openBead = (id: string) => BeadPanel.show(id, getBackend, provider.onDidChangeTreeData);
  const openInbox = () =>
    InboxPanel.show({
      load: () => provider.load(),
      getBackend,
      onChange: provider.onDidChangeTreeData,
      readDiff: gitBranchDiff(beadsFolder()?.uri.fsPath ?? '.'),
      showText: async (content) => {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'diff', content }));
      },
      showError: (m) => void vscode.window.showErrorMessage(m),
      inbox: (issues) => inboxFor(issues),
    });
  const openDrafts = () =>
    DraftsPanel.show({
      load: () => provider.load(),
      getBackend,
      onChange: provider.onDidChangeTreeData,
      showError: (m) => void vscode.window.showErrorMessage(m),
    });
  const openQueue = () => QueuePanel.show(getBackend, provider.onDidChangeTreeData);
  const openGraph = () => GraphPanel.show(getBackend, provider.onDidChangeTreeData);
  // A dispatched session ended: verify it (a no-op unless the bead is still dispatch-running).
  const verifySession = async (id: string) => {
    const backend = getBackend();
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
      provider.requestRefresh();
    }
  };
  const terminals = new VsCodeTerminals(() => beadsFolder()?.uri.fsPath, (id) => void verifySession(id));
  // One Launcher per workspace folder: its queue is what serializes launches.
  let shared: Launcher | undefined;
  const sharedLauncher = () => {
    const backend = getBackend();
    return (shared ??= backend ? new Launcher(backend, terminals, maxSessions) : undefined);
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
      provider.requestRefresh();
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
      provider.requestRefresh();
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
    onChange: () => provider.requestRefresh(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
  });
  stallMonitor.start();
  const inboxFor = (issues: readonly Issue[], stalledIds: readonly string[] = stallMonitor.stalled()) => buildInbox(issues, stalledIds);
  let watching = watchBeads(provider);

  context.subscriptions.push(
    provider,
    { dispose: () => stallMonitor.stop() },
    { dispose: () => watching.dispose() },
    vscode.window.createTreeView('beadweaver.issues', { treeDataProvider: provider }),
    vscode.window.onDidCloseTerminal((t) => terminals.forget(t)),
    vscode.window.onDidEndTerminalShellExecution((e) => terminals.commandEnded(e.terminal)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      shared = undefined;
      watching.dispose();
      watching = watchBeads(provider);
      provider.refresh();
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
    vscode.commands.registerCommand('beadweaver.ping', () => {
      void vscode.window.showInformationMessage('Beadweaver is active.');
    }),
  );
  return { issuesProvider: provider, openIssuesList, openBead, openInbox, openDrafts, openQueue, openGraph, stallMonitor, inboxFor };
}

export function deactivate(): void {}
