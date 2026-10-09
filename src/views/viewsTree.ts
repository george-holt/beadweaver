import * as vscode from 'vscode';

export const VIEWS_VIEW_ID = 'beadweaver.views';

export interface ViewEntry {
  label: string;
  command: string;
  icon: string;
}

/**
 * One item per Beadweaver panel. A test (viewsTree.test.ts) fails when a contributed `beadweaver.open*`
 * command is missing from here or from the overflow menus, so a new view cannot ship without an entry point.
 */
export const VIEW_ENTRIES: readonly ViewEntry[] = [
  { label: 'Dispatch', command: 'beadweaver.openDispatch', icon: 'layout' },
  { label: 'Slot Planner', command: 'beadweaver.openPlanner', icon: 'layers' },
  { label: 'Planning', command: 'beadweaver.openPlanning', icon: 'graph-line' },
  { label: 'Drafts', command: 'beadweaver.openDrafts', icon: 'edit' },
  { label: 'Issues List', command: 'beadweaver.openIssuesList', icon: 'list-flat' },
];

export class ViewsTreeProvider implements vscode.TreeDataProvider<ViewEntry> {
  getTreeItem(entry: ViewEntry): vscode.TreeItem {
    const item = new vscode.TreeItem(entry.label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon(entry.icon);
    item.command = { command: entry.command, title: entry.label };
    return item;
  }

  getChildren(element?: ViewEntry): ViewEntry[] {
    return element ? [] : [...VIEW_ENTRIES];
  }
}
