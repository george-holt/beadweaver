import * as vscode from 'vscode';
import { DispatchModel } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { BeadNode, queueNodes, sessionNodes } from './dispatchTreeModel';
import { messageFor } from './issuesTree';

export const QUEUE_VIEW_ID = 'beadweaver.queue';
export const SESSIONS_VIEW_ID = 'beadweaver.sessions';

type TreeNode = BeadNode | { message: string };

const isBead = (n: TreeNode): n is BeadNode => 'id' in n;

/** A flat list of beads from the shared `DispatchStore`: the Queue and Sessions trees differ only in `build`. */
export class DispatchTreeProvider implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** The nodes last handed to the tree, so `Show Bead…` can reveal the very object the tree holds. */
  private nodes: BeadNode[] = [];

  constructor(
    private readonly store: DispatchStore,
    private readonly build: (model: DispatchModel) => BeadNode[],
    private readonly emptyText: string,
  ) {
    this.subscription = store.onDidChange(() => this.changed.fire());
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (!isBead(node)) {
      return new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.id = node.id;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = node.contextValue;
    if (node.icon) {
      item.iconPath = new vscode.ThemeIcon(node.icon, node.color ? new vscode.ThemeColor(node.color) : undefined);
    }
    item.command = { command: 'beadweaver.openBead', title: 'Open Bead', arguments: [node.id] };
    return item;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    if (node) {
      return [];
    }
    const { model, error } = this.store;
    if (!model) {
      this.nodes = [];
      return [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    this.nodes = this.build(model);
    return this.nodes.length > 0 ? this.nodes : [{ message: this.emptyText }];
  }

  getParent(): undefined {
    return undefined;
  }

  /** The node for `id` in the current list, if this tree shows it. */
  find(id: string): BeadNode | undefined {
    return this.nodes.find((n) => n.id === id);
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}

export const queueTree = (store: DispatchStore) => new DispatchTreeProvider(store, queueNodes, 'No eligible beads.');
export const sessionsTree = (store: DispatchStore) => new DispatchTreeProvider(store, sessionNodes, 'No held or in-progress beads.');
