import * as vscode from 'vscode';
import { DispatchModel } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { BeadNode, EpicBand, EpicNode, epicBands, epicBeadNodes, queueNodes, SidebarGroupNode, sidebarGroupNodes } from './dispatchTreeModel';
import { messageFor } from './issuesTree';
import { PendingAsk } from '../dispatch/permissionBroker';
import { AskNode, NeedsYouNode, needsYouNodes } from './needsYouModel';

export const QUEUE_VIEW_ID = 'beadweaver.queue';
export const SESSIONS_VIEW_ID = 'beadweaver.sessions';
export const EPICS_VIEW_ID = 'beadweaver.epics';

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

type SessionsTreeNode = SidebarGroupNode | BeadNode | { message: string };

const isSidebarGroup = (n: SessionsTreeNode): n is SidebarGroupNode => 'kind' in n && n.kind === 'sidebarGroup';

/**
 * The Sessions tree's successor (docs/decisions.md's §4.12 table, bw-fvas; bw-xuxj): Active, Queued, Yours,
 * Blocked and Needs planning as collapsible sections (`statusGroup`, the same contextValue the Issues tree's
 * own status groups use, so the generic bead commands already exclude it) over `sidebarGroupNodes`. Needs you
 * and Ready keep their own trees (`NeedsYouTreeProvider`, `queueTree`), so a bead is never a second home for
 * itself across the sidebar.
 */
export class SessionsTreeProvider implements vscode.TreeDataProvider<SessionsTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** The groups last handed to the tree, so `reveal`/`find` can walk from a bead back to its group. */
  private groups: SidebarGroupNode[] = [];

  constructor(private readonly store: DispatchStore) {
    this.subscription = store.onDidChange(() => this.changed.fire());
  }

  getTreeItem(node: SessionsTreeNode): vscode.TreeItem {
    if (isSidebarGroup(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = node.id;
      item.contextValue = 'statusGroup';
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    if (!('id' in node)) {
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
    return item;
  }

  getChildren(node?: SessionsTreeNode): SessionsTreeNode[] {
    if (node) {
      return isSidebarGroup(node) ? node.children : [];
    }
    const { model, error } = this.store;
    if (!model) {
      this.groups = [];
      return [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    const groups = sidebarGroupNodes(model);
    this.groups = groups;
    return groups.length > 0 ? groups : [{ message: 'No held or in-progress beads.' }];
  }

  getParent(node: SessionsTreeNode): SidebarGroupNode | undefined {
    return isSidebarGroup(node) || !('id' in node) ? undefined : this.groups.find((g) => g.children.some((c) => c.id === node.id));
  }

  /** The node for `id` in the current list, if this tree shows it. */
  find(id: string): BeadNode | undefined {
    return this.groups.flatMap((g) => g.children).find((n) => n.id === id);
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}

export const sessionsTree = (store: DispatchStore) => new SessionsTreeProvider(store);

type EpicsTreeNode = EpicBand | EpicNode | BeadNode | { message: string };

const isBand = (n: EpicsTreeNode): n is EpicBand => 'epics' in n;
const isEpic = (n: EpicsTreeNode): n is EpicNode => 'contextValue' in n && n.contextValue === 'epic';

/**
 * The Epics tree (docs/design/dispatch-views.md Q2, Q11): priority bands P0..P4, each holding its epics in
 * epic order, each epic expanding to its open beads. Reads only the shared `DispatchStore`, so a priority
 * change or a rank-mode change reaches it as the same store event the Queue tree follows.
 */
export class EpicsTreeProvider implements vscode.TreeDataProvider<EpicsTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** Handed to the tree last time, so `Focus Epic…` can reveal the object the tree holds. */
  private bands: EpicBand[] = [];

  constructor(private readonly store: DispatchStore) {
    this.subscription = store.onDidChange(() => this.changed.fire());
  }

  getTreeItem(node: EpicsTreeNode): vscode.TreeItem {
    if (isBand(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `band.${node.label}`;
      item.description = `${node.epics.length} epic${node.epics.length === 1 ? '' : 's'}`;
      item.contextValue = 'epicBand';
      return item;
    }
    if (isEpic(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      item.description = node.description;
      item.tooltip = node.tooltip;
      item.contextValue = node.contextValue;
      item.iconPath = new vscode.ThemeIcon(this.store.focusEpicId === node.id ? 'target' : 'layers');
      return item;
    }
    if (!('id' in node)) {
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
    return item;
  }

  getChildren(node?: EpicsTreeNode): EpicsTreeNode[] {
    const { model, error } = this.store;
    if (!model) {
      return node ? [] : [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    if (!node) {
      const bands = epicBands(model);
      this.bands = bands;
      return bands.length > 0 ? bands : [{ message: 'No open epics.' }];
    }
    if (isBand(node)) {
      return node.epics;
    }
    return isEpic(node) ? epicBeadNodes(model, node.id) : [];
  }

  /** Only an epic's parent is needed: `reveal` of an epic walks up to its band. */
  getParent(node: EpicsTreeNode): EpicBand | undefined {
    return isEpic(node) ? this.bands.find((b) => b.epics.some((e) => e.id === node.id)) : undefined;
  }

  /** The epic node the tree currently holds for `id`. */
  findEpic(id: string): EpicNode | undefined {
    return this.bands.flatMap((b) => b.epics).find((e) => e.id === id);
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}

export const epicsTree = (store: DispatchStore) => new EpicsTreeProvider(store);

export const NEEDS_YOU_VIEW_ID = 'beadweaver.needsYou';

type NeedsYouTreeNode = NeedsYouNode | BeadNode | AskNode | { message: string };

/** The pending asks of dispatched sessions: the permission broker, or a stand-in. */
export interface AskSource {
  pending(): PendingAsk[];
  onDidChange(cb: () => void): () => void;
}

/** The beads waiting on a human, grouped by why, straight from the model's needs-you list; pending asks lead (bw-qjxw.2). */
export class NeedsYouTreeProvider implements vscode.TreeDataProvider<NeedsYouTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };

  constructor(
    private readonly store: DispatchStore,
    private readonly asks?: AskSource,
  ) {
    const unsubscribe = asks?.onDidChange(() => this.changed.fire());
    const sub = store.onDidChange(() => this.changed.fire());
    this.subscription = { dispose: () => (sub.dispose(), unsubscribe?.()) };
  }

  getTreeItem(node: NeedsYouTreeNode): vscode.TreeItem {
    if ('message' in node) {
      return new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
    }
    if ('kind' in node) {
      const group = node.kind === 'group' || node.kind === 'asking';
      const item = new vscode.TreeItem(node.label, group ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.id = node.id;
      if (node.kind === 'summary') {
        item.iconPath = new vscode.ThemeIcon('info');
        item.tooltip = node.tooltip;
      } else {
        item.iconPath = new vscode.ThemeIcon(node.icon, node.color ? new vscode.ThemeColor(node.color) : undefined);
      }
      return item;
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    // The `.shown` suffix (bw-mzcx) flips with the session, not the row's identity: stripped here so a row's tree
    // item id, and the selection/expansion VS Code tracks by it, survive Connect going disabled and re-enabled.
    item.id = 'ask' in node ? node.treeId : `${node.contextValue.replace(/\.shown$/, '')}:${node.id}`;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = node.contextValue;
    item.iconPath = new vscode.ThemeIcon(node.icon ?? 'circle-outline', node.color ? new vscode.ThemeColor(node.color) : undefined);
    if ('ask' in node) {
      item.command = { command: 'beadweaver.answerAsk', title: 'Answer', arguments: [node.ask.beadId, node.ask.toolUseId] };
    }
    return item;
  }

  getChildren(node?: NeedsYouTreeNode): NeedsYouTreeNode[] {
    if (node) {
      return 'kind' in node && (node.kind === 'group' || node.kind === 'asking') ? node.children : [];
    }
    const { model, error } = this.store;
    if (!model) {
      return [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    const nodes = needsYouNodes(model, this.asks?.pending());
    return nodes.length > 0 ? nodes : [{ message: 'Nothing needs you.' }];
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}
