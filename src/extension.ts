import * as vscode from 'vscode';
import { BdBackend, execBd } from './backend/bdBackend';
import { BeadPanel, gitChangedFiles } from './views/beadPanel';
import { IssuesListPanel } from './views/issuesListPanel';
import { IssuesTreeProvider } from './views/issuesTree';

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

/** What the host-level tests can reach: the real provider, wired to the real watcher and bd. */
export interface BeadweaverApi {
  issuesProvider: IssuesTreeProvider;
  openIssuesList(): IssuesListPanel;
  openBead(id: string): BeadPanel;
}

export function activate(context: vscode.ExtensionContext): BeadweaverApi {
  const getBackend = () => {
    const folder = beadsFolder();
    return folder ? new BdBackend(folder.uri.fsPath, execBd) : undefined;
  };
  const provider = new IssuesTreeProvider(getBackend);
  const openIssuesList = () => IssuesListPanel.show(() => provider.load(), provider.onDidChangeTreeData);
  const openBead = (id: string) =>
    BeadPanel.show(id, getBackend, gitChangedFiles(beadsFolder()?.uri.fsPath ?? '.'), provider.onDidChangeTreeData);
  let watching = watchBeads(provider);

  context.subscriptions.push(
    provider,
    { dispose: () => watching.dispose() },
    vscode.window.createTreeView('beadweaver.issues', { treeDataProvider: provider }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      watching.dispose();
      watching = watchBeads(provider);
      provider.refresh();
    }),
    vscode.commands.registerCommand('beadweaver.refreshIssues', () => provider.refresh()),
    vscode.commands.registerCommand('beadweaver.openIssuesList', openIssuesList),
    vscode.commands.registerCommand('beadweaver.openBead', (id: string) => openBead(id)),
    vscode.commands.registerCommand('beadweaver.ping', () => {
      void vscode.window.showInformationMessage('Beadweaver is active.');
    }),
  );
  return { issuesProvider: provider, openIssuesList, openBead };
}

export function deactivate(): void {}
