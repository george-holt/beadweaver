import * as vscode from 'vscode';
import { BackendError, Issue } from '../backend/types';
import { SnapshotSource } from '../dispatch/snapshot';

export type IssueNode =
  | { kind: 'group'; status: string; issues: Issue[] }
  | { kind: 'issue'; issue: Issue }
  | { kind: 'message'; text: string };

/** bd's built-in statuses (`bd statuses`), in the order a person scans them. Others follow alphabetically. */
const STATUS_ORDER = ['in_progress', 'open', 'blocked', 'hooked', 'deferred', 'pinned', 'closed'];
const EXPANDED_STATUSES = new Set(['in_progress', 'open']);

export function groupByStatus(issues: Issue[]): IssueNode[] {
  const byStatus = new Map<string, Issue[]>();
  for (const issue of issues) {
    byStatus.set(issue.status, [...(byStatus.get(issue.status) ?? []), issue]);
  }
  return [...byStatus.keys()]
    .sort((a, b) => statusRank(a) - statusRank(b) || a.localeCompare(b))
    .map((status) => ({
      kind: 'group',
      status,
      issues: byStatus.get(status)!.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)),
    }));
}

export function statusRank(status: string): number {
  return STATUS_ORDER.includes(status) ? STATUS_ORDER.indexOf(status) : STATUS_ORDER.length;
}

export function messageFor(err: unknown): string {
  if (err instanceof BackendError) {
    switch (err.kind) {
      case 'no-workspace':
        return 'No Beads workspace (.beads) in this folder.';
      case 'bd-missing':
        return 'The bd CLI was not found on PATH.';
      case 'access-denied':
        return `The Dolt server refused the credentials (run "Beadweaver: Set Dolt Password" to store one): ${err.message}`;
      case 'tls':
        return `The Dolt server's TLS certificate was not accepted (it must chain to the system trust store): ${err.message}`;
      case 'unreachable':
        return `The Dolt server is unreachable (for a shared local server, run \`bd dolt start\`): ${err.message}`;
      case 'database-not-found':
        return `The Dolt server does not have this project's database: ${err.message}`;
      case 'identity-mismatch':
        return `Another project has taken over this project's Dolt database (prefix collision): ${err.message}`;
      default:
        return `Could not read issues: ${err.message}`;
    }
  }
  return `Could not read issues: ${err instanceof Error ? err.message : String(err)}`;
}

export class IssuesTreeProvider implements vscode.TreeDataProvider<IssueNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: vscode.Disposable;

  constructor(private readonly source: SnapshotSource) {
    this.subscription = source.onDidChange(() => this.changed.fire());
  }

  /** The refresh command: read now; the tree redraws if the output differs. */
  refresh(): void {
    void this.source.refresh();
  }

  getTreeItem(node: IssueNode): vscode.TreeItem {
    switch (node.kind) {
      case 'group': {
        const item = new vscode.TreeItem(
          `${node.status} (${node.issues.length})`,
          EXPANDED_STATUSES.has(node.status) ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.contextValue = 'statusGroup';
        return item;
      }
      case 'issue': {
        const { issue } = node;
        const item = new vscode.TreeItem(`${issue.id} ${issue.title}`, vscode.TreeItemCollapsibleState.None);
        item.description = [`P${issue.priority}`, issue.issueType, issue.assignee].filter(Boolean).join(' · ');
        item.tooltip = `${issue.id}: ${issue.title}\n${issue.status} · P${issue.priority} · ${issue.issueType}`;
        // Distinguishes status for package.json's `when` clauses (e.g. hiding Close Issue on a closed issue, offering Undefer only on a deferred one).
        const statusValue = issue.status === 'closed' ? 'issue.closed' : issue.status === 'deferred' ? 'issue.deferred' : 'issue.open';
        // `.epic` suffix (bw-yzwf.8) gates New Child Bead... to epic rows; every existing `=~ /^issue\./` when-clause
        // still matches, but an exact `viewItem == issue.open`/`issue.deferred` match needs its own `(\.epic)?` allowance.
        item.contextValue = issue.issueType === 'epic' ? `${statusValue}.epic` : statusValue;
        return item;
      }
      case 'message':
        return new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
    }
  }

  async getChildren(node?: IssueNode): Promise<IssueNode[]> {
    if (node) {
      return node.kind === 'group' ? node.issues.map((issue) => ({ kind: 'issue', issue })) : [];
    }
    if (!this.source.available()) {
      return [{ kind: 'message', text: 'Open a folder with a Beads workspace to see its issues.' }];
    }
    try {
      const issues = await this.source.get();
      return issues.length ? groupByStatus(issues) : [{ kind: 'message', text: 'No issues in this workspace.' }];
    } catch (err) {
      return [{ kind: 'message', text: messageFor(err) }];
    }
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}
