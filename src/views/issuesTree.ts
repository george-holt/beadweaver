import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../backend/types';

export type IssueNode =
  | { kind: 'group'; status: string; issues: Issue[] }
  | { kind: 'issue'; issue: Issue }
  | { kind: 'message'; text: string };

export interface RefreshTiming {
  /** Wait this long after a file event before refreshing, so one bd write becomes one refresh. */
  debounceMs: number;
  /** Ignore file events this long after our own read: bd read commands touch .beads internals. */
  quietMs: number;
}

/** bd's built-in statuses (`bd statuses`), in the order a person scans them. Others follow alphabetically. */
const STATUS_ORDER = ['in_progress', 'open', 'blocked', 'hooked', 'deferred', 'pinned', 'closed'];
const EXPANDED_STATUSES = new Set(['in_progress', 'open']);

export function groupByStatus(issues: Issue[]): IssueNode[] {
  const byStatus = new Map<string, Issue[]>();
  for (const issue of issues) {
    byStatus.set(issue.status, [...(byStatus.get(issue.status) ?? []), issue]);
  }
  const rank = (s: string) => (STATUS_ORDER.includes(s) ? STATUS_ORDER.indexOf(s) : STATUS_ORDER.length);
  return [...byStatus.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((status) => ({
      kind: 'group',
      status,
      issues: byStatus.get(status)!.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)),
    }));
}

function messageFor(err: unknown): string {
  if (err instanceof BackendError) {
    switch (err.kind) {
      case 'no-workspace':
        return 'No Beads workspace (.beads) in this folder.';
      case 'bd-missing':
        return 'The bd CLI was not found on PATH.';
      default:
        return `Could not read issues: ${err.message}`;
    }
  }
  return `Could not read issues: ${err instanceof Error ? err.message : String(err)}`;
}

export class IssuesTreeProvider implements vscode.TreeDataProvider<IssueNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private pending: ReturnType<typeof setTimeout> | undefined;
  private reading = 0;
  private quietUntil = 0;

  constructor(
    private readonly getBackend: () => IssueBackend | undefined,
    private readonly timing: RefreshTiming = { debounceMs: 300, quietMs: 1500 },
  ) {}

  /** Re-read now (the refresh command). */
  refresh(): void {
    this.changed.fire();
  }

  /** A `.beads` file changed: refresh once things settle, unless the change is our own read's footprint. */
  requestRefresh(): void {
    if (this.reading > 0 || Date.now() < this.quietUntil) {
      return;
    }
    clearTimeout(this.pending);
    this.pending = setTimeout(() => {
      this.pending = undefined;
      this.refresh();
    }, this.timing.debounceMs);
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
        item.contextValue = 'issue';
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
    const backend = this.getBackend();
    if (!backend) {
      return [{ kind: 'message', text: 'Open a folder with a Beads workspace to see its issues.' }];
    }
    this.reading++;
    try {
      const issues = await backend.list();
      return issues.length ? groupByStatus(issues) : [{ kind: 'message', text: 'No issues in this workspace.' }];
    } catch (err) {
      return [{ kind: 'message', text: messageFor(err) }];
    } finally {
      this.reading--;
      this.quietUntil = Date.now() + this.timing.quietMs;
    }
  }

  dispose(): void {
    clearTimeout(this.pending);
    this.changed.dispose();
  }
}
