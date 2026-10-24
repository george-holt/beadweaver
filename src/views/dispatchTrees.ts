import * as vscode from 'vscode';
import { ACTIVE_BEADS_NODE_LABEL, ACTIVE_BEADS_NODE_ORDER, ActiveBeadsNode, activeBeadsGroupsOf } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { ACTIVE_BEADS_NODE_ICON, ActiveBeadsGroupNode, activeBeadsNodes, BeadNode, DependencyGroupNode, dependencyNodes, DEFAULT_ISSUE_FILTER, EpicBand, EpicNode, epicBands, epicBeadNodes, ISSUE_STATUS_LABEL, ISSUE_STATUSES, ISSUE_TYPES, IssueFilter, issueFilterDescription, isIssueFilterActive, LANDED_NODE_ICON, LandedNode, landedNode, noEpicBeadNodes, parseIssueFilter, PendingView } from './dispatchTreeModel';
import { messageFor } from './backendMessages';
import { PendingAsk } from '../dispatch/permissionBroker';
import { activeBeadsNeedsYouChildren, AskNode, FIRST_MOVE_LABEL, FIRST_MOVE_ORDER, FirstMoveGroupNode, GUARD_FRICTION_ROW_ID } from './needsYouModel';
import type { GuardFrictionAlert } from '../metrics/guardFriction';
import type { DispatchModel } from '../dispatch/model/dispatch';
import { menuFactsOf, treeMenuSuffix } from './beadContext';

export const EPICS_VIEW_ID = 'beadweaver.epics';

/**
 * A bead row's contextValue as the tree hands it to VS Code (bw-cmmw): its own kind, then the facts the graph's menu
 * gates on (`treeMenuSuffix`), so `view/item/context` offers it the same verbs as the same bead in the graph. The
 * guard-friction row is not a bead and keeps its bare kind.
 */
export function rowContextValue(model: DispatchModel | undefined, node: { id: string; contextValue: string }, asking: ReadonlySet<string>, epic = false): string {
  if (node.id === GUARD_FRICTION_ROW_ID) {
    return node.contextValue;
  }
  const item = epic ? undefined : model?.items.find((i) => i.id === node.id);
  return `${node.contextValue}${treeMenuSuffix(menuFactsOf(item, { epic, asking: asking.has(node.id) }))}`;
}

const askingIds = (asks: AskSource | undefined): ReadonlySet<string> => new Set((asks?.pending() ?? []).map((a) => a.beadId));

/** The "All Issues" tree's container for every open non-epic bead with no parent epic (bw-nzzt.3 AC2), a
 * sibling of the priority bands, last. Omitted entirely when there is no such bead. */
export interface NoEpicNode {
  kind: 'noEpic';
  id: string;
  label: string;
  children: BeadNode[];
}

type EpicsTreeNode = EpicBand | EpicNode | NoEpicNode | BeadNode | DependencyGroupNode | { message: string };

const isBand = (n: EpicsTreeNode): n is EpicBand => 'epics' in n;
const isEpic = (n: EpicsTreeNode): n is EpicNode => 'contextValue' in n && n.contextValue === 'epic';
const isNoEpic = (n: EpicsTreeNode): n is NoEpicNode => 'kind' in n && n.kind === 'noEpic';
const isDependencyGroup = (n: EpicsTreeNode): n is DependencyGroupNode => 'kind' in n && n.kind === 'dependencyGroup';

/**
 * The All Issues tree (`beadweaver.epics`, renamed from Epics: docs/design/dispatch-views.md Q2, Q11,
 * bw-nzzt.3): priority bands P0..P4, each holding its epics in epic order, each epic expanding to its open
 * beads, then a "No epic" node holding every open non-epic bead with no parent epic. Reads only the shared
 * `DispatchStore`, so a priority change or a rank-mode change reaches it as the same store event the Active
 * Beads pane follows.
 */
export class EpicsTreeProvider implements vscode.TreeDataProvider<EpicsTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** Handed to the tree last time, so `Focus Epic…` can reveal the object the tree holds. */
  private bands: EpicBand[] = [];
  private currentFilter: IssueFilter;

  constructor(
    private readonly store: DispatchStore,
    private readonly pending?: PendingSource,
    /** Where the filter is kept across a reload (bw-nzzt.4): the extension passes `context.workspaceState`. */
    private readonly filterState?: FilterMemento,
    /** The pending asks (bw-cmmw): a bead with one offers Answer/Deny Session's Ask here too, as in the graph. */
    private readonly asks?: AskSource,
  ) {
    this.currentFilter = parseIssueFilter(filterState?.get(ISSUE_FILTER_KEY));
    const sub = store.onDidChange(() => this.changed.fire());
    const unsubscribe = pending?.onDidChange(() => this.changed.fire());
    const unsubscribeAsks = asks?.onDidChange(() => this.changed.fire());
    this.subscription = { dispose: () => (sub.dispose(), unsubscribe?.dispose(), unsubscribeAsks?.()) };
  }

  /** The status/type/text filter the tree is showing (bw-nzzt.4). */
  get filter(): IssueFilter {
    return this.currentFilter;
  }

  /** Replaces the filter, stores it per workspace and redraws the tree. */
  async setFilter(filter: IssueFilter): Promise<void> {
    this.currentFilter = filter;
    this.changed.fire();
    await this.filterState?.update(ISSUE_FILTER_KEY, filter);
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
      item.contextValue = rowContextValue(this.store.model, node, askingIds(this.asks), true);
      item.iconPath = new vscode.ThemeIcon(this.store.focusEpicId === node.id ? 'target' : 'layers');
      return item;
    }
    if (isNoEpic(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      item.description = `${node.children.length} bead${node.children.length === 1 ? '' : 's'}`;
      item.contextValue = 'noEpic';
      item.iconPath = new vscode.ThemeIcon('question');
      return item;
    }
    if (isDependencyGroup(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      item.contextValue = 'dependencyGroup';
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    if (!('id' in node)) {
      return new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
    }
    // bw-eazq.4: a row with an open blocker or an open dependent is collapsible, to a lazily built
    // "Waiting on (n)" / "Unblocks (n)" pair (`dependencyNodes`, called from `getChildren` below).
    const hasDeps = (node.waitingOnCount ?? 0) > 0 || (node.unblocksCount ?? 0) > 0;
    const item = new vscode.TreeItem(node.label, hasDeps ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    item.id = node.id;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = rowContextValue(this.store.model, node, askingIds(this.asks));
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
      const bands = epicBands(model, this.currentFilter);
      this.bands = bands;
      const noEpic = noEpicBeadNodes(model, this.pending, this.currentFilter);
      const top: EpicsTreeNode[] = noEpic.length > 0 ? [...bands, { kind: 'noEpic', id: 'noEpic', label: 'No epic', children: noEpic }] : bands;
      return top.length > 0 ? top : [{ message: isIssueFilterActive(this.currentFilter) ? 'No issues match the filters.' : 'No open epics.' }];
    }
    if (isBand(node)) {
      return node.epics;
    }
    if (isNoEpic(node)) {
      return node.children;
    }
    if (isEpic(node)) {
      return epicBeadNodes(model, node.id, this.pending, this.currentFilter);
    }
    if (isDependencyGroup(node)) {
      return node.children;
    }
    // A bead row (bw-eazq.4): its own Waiting on / Unblocks children, built only now that it is expanded.
    return 'id' in node ? dependencyNodes(model, node.id) : [];
  }

  /** Only an epic's parent is needed: `reveal` of an epic walks up to its band. */
  getParent(node: EpicsTreeNode): EpicBand | undefined {
    return isEpic(node) ? this.bands.find((b) => b.epics.some((e) => e.id === node.id)) : undefined;
  }

  /** Every type a bead in the model carries, open or closed, for the type picker. */
  issueTypes(): string[] {
    const model = this.store.model;
    return model ? [...new Set([...model.items, ...model.closedItems].map((i) => i.issueType))].sort() : [];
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

export const epicsTree = (store: DispatchStore, pending?: PendingSource, filterState?: FilterMemento, asks?: AskSource) => new EpicsTreeProvider(store, pending, filterState, asks);

/** The workspaceState key the All Issues filter is stored under (bw-nzzt.4). */
export const ISSUE_FILTER_KEY = 'beadweaver.allIssues.filter';

/** What the All Issues tree needs of a `vscode.Memento`, so a test can pass a plain fake. */
export interface FilterMemento {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

/** Shows the Clear filters title-bar button only while a filter is active. */
export const ISSUE_FILTER_ACTIVE_CONTEXT = 'beadweaver.allIssues.filtered';

/** Puts the tree's current filter in the view's description and the context key Clear Filters reads. */
function showIssueFilter(provider: EpicsTreeProvider, view: { description?: string }): void {
  view.description = issueFilterDescription(provider.filter);
  void vscode.commands.executeCommand('setContext', ISSUE_FILTER_ACTIVE_CONTEXT, isIssueFilterActive(provider.filter));
}

/** What every filter command does once it has the new filter: store it, redraw, update the description. */
export async function applyIssueFilter(provider: EpicsTreeProvider, view: { description?: string }, filter: IssueFilter): Promise<void> {
  await provider.setFilter(filter);
  showIssueFilter(provider, view);
}

/**
 * The All Issues title-bar filter commands (bw-nzzt.4): Filter by Status… and Filter by Type… (multi-select
 * pickers), Filter by Text… (an input box) and Clear Filters. Each one replaces part of the filter; the view's
 * description and the context key that shows Clear Filters follow the filter, from the stored state onward.
 */
export function registerIssueFilterCommands(provider: EpicsTreeProvider, view: { description?: string }): vscode.Disposable[] {
  const apply = (filter: IssueFilter) => applyIssueFilter(provider, view, filter);
  showIssueFilter(provider, view);
  return [
    vscode.commands.registerCommand('beadweaver.filterIssuesByStatus', async () => {
      const picked = await vscode.window.showQuickPick(
        ISSUE_STATUSES.map((s) => ({ label: ISSUE_STATUS_LABEL[s], status: s, picked: provider.filter.statuses.includes(s) })),
        { canPickMany: true, title: 'Show issues with status' },
      );
      if (picked) {
        await apply({ ...provider.filter, statuses: picked.map((p) => p.status) });
      }
    }),
    vscode.commands.registerCommand('beadweaver.filterIssuesByType', async () => {
      const found = provider.issueTypes();
      const types = [...ISSUE_TYPES, ...found.filter((t) => !ISSUE_TYPES.includes(t))];
      const picked = await vscode.window.showQuickPick(
        types.map((t) => ({ label: t, picked: provider.filter.types.includes(t) })),
        { canPickMany: true, title: 'Show issues of type (none picked: every type)' },
      );
      if (picked) {
        await apply({ ...provider.filter, types: picked.length === types.length ? [] : picked.map((p) => p.label) });
      }
    }),
    vscode.commands.registerCommand('beadweaver.filterIssuesByText', async () => {
      const text = await vscode.window.showInputBox({ title: 'Filter issues by id or title', prompt: 'Case-insensitive; empty shows every issue', value: provider.filter.text });
      if (text !== undefined) {
        await apply({ ...provider.filter, text });
      }
    }),
    vscode.commands.registerCommand('beadweaver.clearIssueFilters', () => apply(DEFAULT_ISSUE_FILTER)),
  ];
}

export const ACTIVE_BEADS_VIEW_ID = 'beadweaver.activeBeads';

/** The Active Beads pane's "Needs you" lifecycle node, with its first-move sub-groups as children instead
 * of the flat bead list every other lifecycle node has (`ActiveBeadsGroupNode.children`'s own type). */
type NeedsYouLifecycleNode = Omit<ActiveBeadsGroupNode, 'children'> & { children: FirstMoveGroupNode[] };

type ActiveBeadsTreeNode = ActiveBeadsGroupNode | NeedsYouLifecycleNode | FirstMoveGroupNode | BeadNode | AskNode | DependencyGroupNode | LandedNode | { message: string };

const isLifecycleGroup = (n: ActiveBeadsTreeNode): n is ActiveBeadsGroupNode | NeedsYouLifecycleNode => 'kind' in n && n.kind === 'activeBeadsGroup';
const isFirstMove = (n: ActiveBeadsTreeNode): n is FirstMoveGroupNode => 'kind' in n && n.kind === 'firstMove';
const isActiveBeadsDependencyGroup = (n: ActiveBeadsTreeNode): n is DependencyGroupNode => 'kind' in n && n.kind === 'dependencyGroup';
const isLandedGroup = (n: ActiveBeadsTreeNode): n is LandedNode => 'kind' in n && n.kind === 'landed';
const isNeedsYouGroup = (g: ActiveBeadsGroupNode | NeedsYouLifecycleNode | LandedNode): g is NeedsYouLifecycleNode => 'activeNode' in g && g.activeNode === 'needsYou';

/** The pending asks of dispatched sessions: the permission broker, or a stand-in. */
export interface AskSource {
  pending(): PendingAsk[];
  onDidChange(cb: () => void): () => void;
}

/** The shared pending-actions registry (`PendingActions`), as both trees need it: `PendingView`'s two reads,
 * plus the change event that redraws a row the instant a mark starts, moves to a new phase, fails or clears
 * (bw-tjvp AC2/AC3). */
export interface PendingSource extends PendingView {
  onDidChange(cb: () => void): { dispose(): void };
}

/**
 * The Active Beads pane (bw-nzzt.2): replaces the Needs you, Queue and Sessions trees with one, grouped by
 * lifecycle node (`ACTIVE_BEADS_NODE_ORDER`), the Needs you node itself sub-grouped by first move
 * (`needsYouModel.ts`'s `activeBeadsNeedsYouChildren`) with pending asks folded into Answer.
 */
export class ActiveBeadsTreeProvider implements vscode.TreeDataProvider<ActiveBeadsTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** The lifecycle groups last handed to the tree, so `Show Bead…` and `reveal` can walk from a bead back
   * up through its (possibly two) parent levels. The Landed node (bw-vkgh.4) is always last. */
  private groups: (ActiveBeadsGroupNode | NeedsYouLifecycleNode | LandedNode)[] = [];

  constructor(
    private readonly store: DispatchStore,
    private readonly asks?: AskSource,
    private readonly pending?: PendingSource,
    /** The guard-friction check's current alert (bw-vzgs.8); its caller fires the store's change when it moves. */
    private readonly friction?: () => GuardFrictionAlert | undefined,
  ) {
    const unsubscribe = asks?.onDidChange(() => this.changed.fire());
    const sub = store.onDidChange(() => this.changed.fire());
    const unsubscribePending = pending?.onDidChange(() => this.changed.fire());
    this.subscription = { dispose: () => (sub.dispose(), unsubscribe?.(), unsubscribePending?.dispose()) };
  }

  getTreeItem(node: ActiveBeadsTreeNode): vscode.TreeItem {
    if ('message' in node) {
      return new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
    }
    if (isLifecycleGroup(node) || isLandedGroup(node)) {
      // An empty lifecycle node (bw-kbyk) has nothing to expand, so no arrow.
      const item = new vscode.TreeItem(node.label, node.children.length > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.id = node.id;
      // The Issues tree's own status-group contextValue (bw-xuxj precedent): the generic bead commands
      // (`viewItem != statusGroup`) already exclude it, so no new exclusion clause is needed here.
      item.contextValue = 'statusGroup';
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    if (isFirstMove(node)) {
      // An empty sub-group (bw-nzzt.6), like an empty lifecycle node, has nothing to expand.
      const item = new vscode.TreeItem(node.label, node.children.length > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.id = node.id;
      item.contextValue = 'statusGroup';
      return item;
    }
    if (isActiveBeadsDependencyGroup(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      item.contextValue = 'dependencyGroup';
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    // bw-eazq.4: a row with an open blocker or an open dependent is collapsible, to a lazily built
    // "Waiting on (n)" / "Unblocks (n)" pair (`dependencyNodes`, called from `getChildren` below).
    const hasDeps = (node.waitingOnCount ?? 0) > 0 || (node.unblocksCount ?? 0) > 0;
    const item = new vscode.TreeItem(node.label, hasDeps ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    // The `.shown` suffix (bw-mzcx) flips with the session, not the row's identity: stripped here so a row's tree
    // item id, and the selection/expansion VS Code tracks by it, survive Connect going disabled and re-enabled.
    // A compound id (contextValue plus bead id, not the bare id) because a bead with a label conflict, or an
    // asking bead whose own state also reads as Working, can be a row in more than one group at once.
    item.id = 'ask' in node ? node.treeId : `${node.contextValue.replace(/\.shown$/, '')}:${node.id}`;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = rowContextValue(this.store.model, node, askingIds(this.asks));
    item.iconPath = new vscode.ThemeIcon(node.icon ?? 'circle-outline', node.color ? new vscode.ThemeColor(node.color) : undefined);
    if ('ask' in node) {
      item.command = { command: 'beadweaver.answerAsk', title: 'Answer', arguments: [node.ask.beadId, node.ask.toolUseId] };
    }
    return item;
  }

  getChildren(node?: ActiveBeadsTreeNode): ActiveBeadsTreeNode[] {
    if (node) {
      if (isLifecycleGroup(node) || isLandedGroup(node)) {
        return node.children;
      }
      if (isFirstMove(node) || isActiveBeadsDependencyGroup(node)) {
        return node.children;
      }
      // A bead or ask row (bw-eazq.4): its own Waiting on / Unblocks children, built only now that it is expanded.
      return 'message' in node ? [] : (this.store.model ? dependencyNodes(this.store.model, node.id) : []);
    }
    const { model, error } = this.store;
    if (!model) {
      this.groups = [];
      return [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    const needsYouIds = activeBeadsGroupsOf(model.items).find((g) => g.node === 'needsYou')?.ids ?? [];
    // bw-nzzt.6: Answer, Check on it and Tidy up always show, an empty one as '<Label> (0)' -- filled in here, not in
    // the shared `activeBeadsNeedsYouChildren`, which the Now tab (nowModel.ts) reads for its non-empty groups only.
    const present = activeBeadsNeedsYouChildren(model, needsYouIds, this.asks?.pending(), this.pending, this.friction?.());
    const needsYouChildren = FIRST_MOVE_ORDER.map(
      (m): FirstMoveGroupNode => present.find((g) => g.move === m) ?? { kind: 'firstMove', id: `needsyou.move.${m}`, move: m, label: `${FIRST_MOVE_LABEL[m]} (0)`, children: [] },
    );
    const byNode = new Map<ActiveBeadsNode, ActiveBeadsGroupNode | NeedsYouLifecycleNode>(activeBeadsNodes(model, this.pending).map((g) => [g.activeNode, g]));
    // A pending ask can make Needs you non-empty even when its own bead's bucket is (its live, unstalled
    // session reads as Working): rebuilt from `needsYouChildren` directly, rather than trusting whatever
    // (possibly absent, possibly placeholder) entry `activeBeadsNodes` produced for it. Empty, it is
    // 'Needs you (0)' over its three '(0)' sub-groups.
    byNode.set('needsYou', {
      kind: 'activeBeadsGroup',
      id: 'active.needsYou',
      activeNode: 'needsYou',
      label: `${ACTIVE_BEADS_NODE_LABEL.needsYou} (${needsYouChildren.reduce((n, m) => n + m.children.length, 0)})`,
      icon: ACTIVE_BEADS_NODE_ICON.needsYou,
      children: needsYouChildren,
    });
    // bw-kbyk: every lifecycle node always shows, an empty one as '<Label> (0)', so the rows below it don't jump
    // as beads move between states. Filled in here, not in the shared `activeBeadsGroupsOf`/`activeBeadsNodes`,
    // whose other callers (the badge, nowModel's in-flight list) want only the non-empty ones. Same id either way.
    const lifecycleGroups = ACTIVE_BEADS_NODE_ORDER.map(
      (n): ActiveBeadsGroupNode | NeedsYouLifecycleNode =>
        byNode.get(n) ?? { kind: 'activeBeadsGroup', id: `active.${n}`, activeNode: n, label: `${ACTIVE_BEADS_NODE_LABEL[n]} (0)`, icon: ACTIVE_BEADS_NODE_ICON[n], children: [] },
    );
    // bw-nzzt.6: Landed always shows too, last, an empty one as 'Landed (0)' (a count, like every other empty node).
    const landed = landedNode(model) ?? { kind: 'landed', id: 'active.landed', label: 'Landed (0)', icon: LANDED_NODE_ICON, children: [] };
    const groups: (ActiveBeadsGroupNode | NeedsYouLifecycleNode | LandedNode)[] = [...lifecycleGroups, landed];
    this.groups = groups;
    return groups;
  }

  getParent(node: ActiveBeadsTreeNode): ActiveBeadsTreeNode | undefined {
    // A dependency-group header or one of its bead children (bw-eazq.4) is built fresh by `getChildren` each
    // time, not kept on `this.groups`, so its parent can't be looked up here -- same as any other node this
    // function doesn't recognise, it falls back to undefined.
    if ('message' in node || isLifecycleGroup(node) || isActiveBeadsDependencyGroup(node) || isLandedGroup(node)) {
      return undefined;
    }
    if (isFirstMove(node)) {
      return this.groups.filter(isNeedsYouGroup).find((g) => g.children.some((m) => m.id === node.id));
    }
    for (const g of this.groups) {
      if (isNeedsYouGroup(g)) {
        const move = g.children.find((m) => m.children.includes(node));
        if (move) {
          return move;
        }
      } else if (g.children.includes(node)) {
        return g;
      }
    }
    return undefined;
  }

  /** The node for `id` in the current list, if this tree shows it (the first match, in lifecycle-node order). */
  find(id: string): BeadNode | undefined {
    for (const g of this.groups) {
      if (isNeedsYouGroup(g)) {
        for (const m of g.children) {
          const hit = m.children.find((c) => c.id === id);
          if (hit) {
            return hit;
          }
        }
      } else {
        const hit = g.children.find((c) => c.id === id);
        if (hit) {
          return hit;
        }
      }
    }
    return undefined;
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}

export const activeBeadsTree = (store: DispatchStore, asks?: AskSource, pending?: PendingSource, friction?: () => GuardFrictionAlert | undefined) =>
  new ActiveBeadsTreeProvider(store, asks, pending, friction);
