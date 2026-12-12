import * as vscode from 'vscode';
import { Issue } from '../backend/types';
import { canRevert, HumanRevertResult, revertReasonPrefill } from '../dispatch/autoRevert';
import { VISIBLE_GROUP_LABEL } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { PendingActions, withPending } from '../dispatch/pendingActions';
import { activeBeadRowId, ActiveBeadsGroupNode, BeadNode, CLOSED_ROW_KIND, DependencyGroupNode, dependencyNodes, DEFAULT_ISSUE_FILTER, doneNode, EpicBand, EpicNode, epicBands, epicBeadNodes, ISSUE_STATUS_LABEL, ISSUE_STATUSES, ISSUE_TYPES, IssueFilter, issueFilterDescription, isIssueFilterActive, LandedNode, noEpicBeadNodes, parseIssueFilter, PendingView, queuedNode, workingNode } from './dispatchTreeModel';
import { messageFor } from './backendMessages';
import { welcomeRows } from './dispatchStripModel';
import { PendingAsk } from '../dispatch/permissionBroker';
import { pendingLabel, sortScopeKey } from '../dispatch/pendingActions';
import { activeBeadsNeedsYouRows, AskNode, CAPACITY_ASK_ROW_ID, GUARD_FRICTION_ROW_ID, NeedsYouChild } from './needsYouModel';
import type { CapacityAsk } from '../dispatch/capacityGate';
import type { GuardFrictionAlert } from '../metrics/guardFriction';
import type { DispatchModel } from '../dispatch/model/dispatch';
import { menuFactsOf, treeMenuSuffix } from './beadContext';
import { registerLoggedCommand } from './verbLog';

export const EPICS_VIEW_ID = 'beadweaver.epics';

/**
 * A bead row's contextValue as the tree hands it to VS Code (bw-cmmw): its own kind, then the facts the graph's menu
 * gates on (`treeMenuSuffix`), so `view/item/context` offers it the same verbs as the same bead in the graph. The
 * guard-friction row is not a bead and keeps its bare kind.
 */
export function rowContextValue(model: DispatchModel | undefined, node: { id: string; contextValue: string }, asking: ReadonlySet<string>, epic = false): string {
  if (node.id === GUARD_FRICTION_ROW_ID || node.id === CAPACITY_ASK_ROW_ID) {
    return node.contextValue;
  }
  const item = epic ? undefined : model?.items.find((i) => i.id === node.id);
  return `${node.contextValue}${treeMenuSuffix(menuFactsOf(item, { epic, asking: asking.has(node.id), closed: node.contextValue === CLOSED_ROW_KIND }))}`;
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
  /** Handed to the tree last time, so Show Bead… can reveal an epic the object the tree holds. */
  private bands: EpicBand[] = [];
  private currentFilter: IssueFilter;

  constructor(
    private readonly store: DispatchStore,
    private readonly pending?: PendingSource,
    /** Where the filter is kept across a reload (bw-nzzt.4): the extension passes `context.workspaceState`. */
    private readonly filterState?: FilterMemento,
    /** The pending asks (bw-cmmw): a bead with one offers Answer/Deny Session's Ask here too, as in the graph. */
    private readonly asks?: AskSource,
    /** `beadweaver.trees.dependencyExpansion` (bw-hbeg), read at each render. */
    private readonly showDependencies: () => boolean = readDependencyExpansion,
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
      const sorting = this.pending?.get(sortScopeKey(node.id));
      const sortFailure = this.pending?.failureFor(sortScopeKey(node.id));
      item.description = sorting ? `${pendingLabel(sorting)} ${node.description ?? ''}`.trim() : sortFailure ? `Not sorted: ${sortFailure} · ${node.description ?? ''}` : node.description;
      item.tooltip = node.tooltip;
      item.contextValue = rowContextValue(this.store.model, node, askingIds(this.asks), true);
      item.iconPath = new vscode.ThemeIcon('layers');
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
    // bw-eazq.4: with dependency expansion on (bw-hbeg), a row with an open blocker or an open dependent is
    // collapsible, to a lazily built "Waiting on (n)" / "Unblocks (n)" pair (`dependencyNodes`, from `getChildren`).
    const hasDeps = this.showDependencies() && ((node.waitingOnCount ?? 0) > 0 || (node.unblocksCount ?? 0) > 0);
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
      const body: EpicsTreeNode[] = top.length > 0 ? top : [{ message: isIssueFilterActive(this.currentFilter) ? 'No beads match the filters.' : 'No open epics.' }];
      // Sort by score on the epics (bw-gyke.2): a list-wide action, so the list itself says what it is doing.
      const sortRow = this.sortRow('epics');
      return sortRow ? [sortRow, ...body] : body;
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
    return 'id' in node && this.showDependencies() ? dependencyNodes(model, node.id) : [];
  }

  /** The top row while the epics are being sorted, or why the last sort changed nothing (the old order stays). */
  private sortRow(scope: string): { message: string } | undefined {
    const key = sortScopeKey(scope);
    const entry = this.pending?.get(key);
    if (entry) {
      return { message: `${pendingLabel(entry)} by priority then score` };
    }
    const failure = this.pending?.failureFor(key);
    return failure ? { message: `Not sorted: ${failure} (the order is unchanged)` } : undefined;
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

export const epicsTree = (store: DispatchStore, pending?: PendingSource, filterState?: FilterMemento, asks?: AskSource, showDependencies?: () => boolean) =>
  new EpicsTreeProvider(store, pending, filterState, asks, showDependencies);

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
    registerLoggedCommand('beadweaver.filterIssuesByStatus', async () => {
      const picked = await vscode.window.showQuickPick(
        ISSUE_STATUSES.map((s) => ({ label: ISSUE_STATUS_LABEL[s], status: s, picked: provider.filter.statuses.includes(s) })),
        { canPickMany: true, title: 'Show beads with status' },
      );
      if (picked) {
        await apply({ ...provider.filter, statuses: picked.map((p) => p.status) });
      }
    }),
    registerLoggedCommand('beadweaver.filterIssuesByType', async () => {
      const found = provider.issueTypes();
      const types = [...ISSUE_TYPES, ...found.filter((t) => !ISSUE_TYPES.includes(t))];
      const picked = await vscode.window.showQuickPick(
        types.map((t) => ({ label: t, picked: provider.filter.types.includes(t) })),
        { canPickMany: true, title: 'Show beads of type (none picked: every type)' },
      );
      if (picked) {
        await apply({ ...provider.filter, types: picked.length === types.length ? [] : picked.map((p) => p.label) });
      }
    }),
    registerLoggedCommand('beadweaver.filterIssuesByText', async () => {
      const text = await vscode.window.showInputBox({ title: 'Filter beads by id or title', prompt: 'Case-insensitive; empty shows every bead', value: provider.filter.text });
      if (text !== undefined) {
        await apply({ ...provider.filter, text });
      }
    }),
    registerLoggedCommand('beadweaver.clearIssueFilters', () => apply(DEFAULT_ISSUE_FILTER)),
  ];
}

export const ACTIVE_BEADS_VIEW_ID = 'beadweaver.activeBeads';

/**
 * `beadweaver.trees.dependencyExpansion` (bw-hbeg): whether a bead row in Active Beads and All Issues expands to its
 * Waiting on / Unblocks children (bw-eazq.4). Off by default: a collapsible row anywhere in a group gives every leaf
 * row beside it VS Code's twistie gap, so the default keeps the rows flush and wide.
 */
export const DEPENDENCY_EXPANSION_SETTING = 'trees.dependencyExpansion';

export const readDependencyExpansion = (): boolean => vscode.workspace.getConfiguration('beadweaver').get<boolean>(DEPENDENCY_EXPANSION_SETTING) === true;

/** The Active Beads pane's Needs You group (bw-hbeg): one flat list of bead, ask and guard-friction rows, no sub-groups. */
export interface NeedsYouGroupNode {
  kind: 'needsYouGroup';
  id: 'active.needsYou';
  label: string;
  children: (NeedsYouChild | AskNode)[];
}

/** The three group headers' words (bw-hbeg): "Needs You", on the Now tab's middle column too (bw-rjtj). */
export const ACTIVE_BEADS_GROUP_LABEL = { queued: VISIBLE_GROUP_LABEL.queued, working: VISIBLE_GROUP_LABEL.working, needsYou: 'Needs the user', done: VISIBLE_GROUP_LABEL.done } as const;

type ActiveBeadsGroup = ActiveBeadsGroupNode | NeedsYouGroupNode | LandedNode;

type ActiveBeadsTreeNode = ActiveBeadsGroup | BeadNode | AskNode | DependencyGroupNode | { message: string; id?: string; command?: string; icon?: string };
const isTopGroup = (n: ActiveBeadsTreeNode): n is ActiveBeadsGroup => 'kind' in n && (n.kind === 'activeBeadsGroup' || n.kind === 'needsYouGroup' || n.kind === 'landed');
const isActiveBeadsDependencyGroup = (n: ActiveBeadsTreeNode): n is DependencyGroupNode => 'kind' in n && n.kind === 'dependencyGroup';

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
 * The Active Beads pane (bw-nzzt.2; three flat groups, bw-hbeg): Working, Needs You and Done, each header words and a
 * count with no icon, and no sub-groups -- VS Code's tree drops a leaf row's twistie gap only when its parent has no
 * icon and no sibling is collapsible, so this keeps every row flush left. Needs You is `activeBeadsNeedsYouRows`
 * (pending asks first, then beads newest first); Done starts collapsed, and VS Code remembers a user's expand by id.
 */
export class ActiveBeadsTreeProvider implements vscode.TreeDataProvider<ActiveBeadsTreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscription: { dispose(): void };
  /** The groups last handed to the tree, so `Show Bead…` and `reveal` can walk from a bead back up to its group. */
  private groups: ActiveBeadsGroup[] = [];

  constructor(
    private readonly store: DispatchStore,
    private readonly asks?: AskSource,
    private readonly pending?: PendingSource,
    /** The guard-friction check's current alert (bw-vzgs.8); its caller fires the store's change when it moves. */
    private readonly friction?: () => GuardFrictionAlert | undefined,
    /** `beadweaver.trees.dependencyExpansion`, read at each render (a settings change refreshes the store). */
    private readonly showDependencies: () => boolean = readDependencyExpansion,
    /** The wait queue's capacity ask, when one is pending (bw-yjdk.4); its caller fires the store's change when it moves. */
    private readonly capacityAsk?: () => CapacityAsk | undefined,
    /** Beads held at the Launch gate (bw-uvke.12) as Needs You rows; its caller fires the store's change when they move. */
    private readonly launchRows?: () => readonly NeedsYouChild[],
  ) {
    const unsubscribe = asks?.onDidChange(() => this.changed.fire());
    const sub = store.onDidChange(() => this.changed.fire());
    const unsubscribePending = pending?.onDidChange(() => this.changed.fire());
    this.subscription = { dispose: () => (sub.dispose(), unsubscribe?.(), unsubscribePending?.dispose()) };
  }

  getTreeItem(node: ActiveBeadsTreeNode): vscode.TreeItem {
    if ('message' in node) {
      const row = new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
      if (node.id) {
        row.id = node.id;
      }
      if (node.command) {
        row.command = { command: node.command, title: node.message };
      }
      if (node.icon) {
        row.iconPath = new vscode.ThemeIcon(node.icon);
      }
      row.tooltip = node.message;
      return row;
    }
    if (isTopGroup(node)) {
      // An empty group (bw-kbyk) has nothing to expand, so no arrow; Done starts collapsed (bw-hbeg). No icon: an
      // icon on the parent would give every leaf row under it the twistie gap.
      const open = node.kind === 'landed' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded;
      const item = new vscode.TreeItem(node.label, node.children.length > 0 ? open : vscode.TreeItemCollapsibleState.None);
      item.id = node.id;
      // The Issues tree's own status-group contextValue (bw-xuxj precedent): the generic bead commands
      // (`viewItem != statusGroup`) already exclude it, so no new exclusion clause is needed here.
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
    // bw-eazq.4: with dependency expansion on (bw-hbeg), a row with an open blocker or an open dependent is
    // collapsible, to a lazily built "Waiting on (n)" / "Unblocks (n)" pair (`dependencyNodes`, from `getChildren`).
    const hasDeps = this.showDependencies() && ((node.waitingOnCount ?? 0) > 0 || (node.unblocksCount ?? 0) > 0);
    const item = new vscode.TreeItem(node.label, hasDeps ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    // Never encode the row's state in its id (bw-xcza, docs/design/dispatch-views.md "Tree row ids"): VS Code resolves a
    // context-menu handle by id, so a state change while the menu is open would make the verb's arg undefined. An ask
    // has its own `treeId`; a bead's row is `bead:<id>`, and one under Waiting on / Unblocks `dep:<id>`.
    item.id = 'ask' in node ? node.treeId : activeBeadRowId(node);
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = rowContextValue(this.store.model, node, askingIds(this.asks));
    item.iconPath = new vscode.ThemeIcon(node.icon ?? 'circle-outline', node.color ? new vscode.ThemeColor(node.color) : undefined);
    if ('ask' in node) {
      item.command = { command: 'beadweaver.answerAsk', title: 'Answer', arguments: [node.ask.beadId, node.ask.toolUseId] };
    } else if (node.fold) {
      // bw-szyr.5: a fold row opens its epic's queue in the Dispatch panel.
      item.command = { command: SHOW_QUEUE_COMMAND, title: 'Show queue', arguments: [node.fold.epicId ?? null] };
    } else if (node.contextValue.startsWith('needsyou.session-waiting')) {
      // bw-jpbr: a session waiting at its prompt (or stopped, which wears the same verbs) has one useful action.
      item.command = { command: 'beadweaver.showSessionBead', title: 'Show Session', arguments: [node.id] };
    }
    return item;
  }

  getChildren(node?: ActiveBeadsTreeNode): ActiveBeadsTreeNode[] {
    if (node) {
      if (isTopGroup(node) || isActiveBeadsDependencyGroup(node)) {
        return node.children;
      }
      // A bead or ask row (bw-eazq.4): its own Waiting on / Unblocks children, built only now that it is expanded.
      return 'message' in node || !this.showDependencies() ? [] : this.store.model ? dependencyNodes(this.store.model, node.id) : [];
    }
    const { model, error } = this.store;
    if (!model) {
      this.groups = [];
      return [{ message: error ? messageFor(error) : 'Reading beads…' }];
    }
    if (model.items.length === 0) {
      // bw-thax.2: an empty store shows the welcome rows (the same words as the Dispatch strip's), not four empty groups.
      this.groups = [];
      return welcomeRows();
    }
    // bw-kbyk: each group always shows, an empty one as '<Label> (0)', so the rows below it don't jump as beads move.
    // A pending ask can make Needs You non-empty even when no bead is in it, so its count is the rows under it.
    const rows = activeBeadsNeedsYouRows(model, this.asks?.pending(), this.pending, this.friction?.(), this.capacityAsk?.(), this.launchRows?.());
    const needsYou: NeedsYouGroupNode = { kind: 'needsYouGroup', id: 'active.needsYou', label: `${ACTIVE_BEADS_GROUP_LABEL.needsYou} (${rows.length})`, children: rows };
    const working = workingNode(model, this.pending, true);
    // bw-hfze.8: Queued is its own group, above Working. bw-szyr.5: a group's count is every bead in it, folded ones included, not the number of rows.
    const groups: ActiveBeadsGroup[] = [queuedNode(model, this.pending, true), working, needsYou, doneNode(model, this.pending)];
    this.groups = groups;
    return groups;
  }

  getParent(node: ActiveBeadsTreeNode): ActiveBeadsTreeNode | undefined {
    // A dependency-group header or one of its bead children (bw-eazq.4) is built fresh by `getChildren` each
    // time, not kept on `this.groups`, so its parent can't be looked up here -- same as any other node this
    // function doesn't recognise, it falls back to undefined.
    if ('message' in node || isTopGroup(node) || isActiveBeadsDependencyGroup(node)) {
      return undefined;
    }
    return this.groups.find((g) => (g.children as readonly BeadNode[]).includes(node));
  }

  /** The lowest row of Working (bw-szyr.5): where the conveyor is "now". The last node handed to the tree, so `reveal` finds it. */
  lowestWorking(): BeadNode | undefined {
    if (this.groups.length === 0) {
      this.getChildren();
    }
    // Queued sits above Working (bw-hfze.8): the conveyor's lowest row is Working's last, or Queued's when nothing is Working.
    const rows = ['active.queued', 'active.working'].flatMap((id) => (this.groups.find((g) => g.id === id)?.children ?? []) as readonly BeadNode[]);
    return rows[rows.length - 1];
  }

  /** The node for `id` in the current list, if this tree shows it (the first match, in group order). */
  find(id: string): BeadNode | undefined {
    for (const g of this.groups) {
      const hit = (g.children as readonly BeadNode[]).find((c) => c.id === id);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  }

  dispose(): void {
    this.subscription.dispose();
    this.changed.dispose();
  }
}

/** A fold row's command (bw-szyr.5): opens the Dispatch panel on that epic's queue; the argument is the epic id, or null for "No epic". */
export const SHOW_QUEUE_COMMAND = 'beadweaver.showQueue';

/** Brings Active Beads back to the bottom of Working (bw-szyr.5). */
export const JUMP_TO_NOW_COMMAND = 'beadweaver.jumpToNow';

/** The slice of a `vscode.TreeView` the conveyor's reveal needs, so a test can pass a spy. */
export interface RevealableView {
  readonly visible: boolean;
  reveal(element: BeadNode, options?: { select?: boolean; focus?: boolean; expand?: boolean | number }): Thenable<void>;
}

/**
 * The Active Beads pane opens scrolled to the bottom of Working with nothing selected (bw-szyr.5): `onShown` reveals the
 * lowest Working row, once, the first time the view is visible with such a row; a later refresh never calls `reveal`
 * again, so the user's scroll position is never taken back. `jumpToNow` is the explicit way back.
 */
export class WorkingReveal {
  private done = false;

  constructor(
    private readonly view: RevealableView,
    private readonly provider: Pick<ActiveBeadsTreeProvider, 'lowestWorking'>,
  ) {}

  /** Call on each model change and each visibility change; acts only the first time there is something to reveal. */
  async onShown(): Promise<void> {
    if (this.done || !this.view.visible) {
      return;
    }
    const lowest = this.provider.lowestWorking();
    if (lowest) {
      this.done = true;
      await this.reveal(lowest);
    }
  }

  async jumpToNow(): Promise<void> {
    const lowest = this.provider.lowestWorking();
    if (lowest) {
      await this.reveal(lowest);
    }
  }

  private async reveal(node: BeadNode): Promise<void> {
    try {
      await this.view.reveal(node, { select: false, focus: false });
    } catch {
      // The tree changed under the reveal; the user's place is theirs, so there is nothing to retry.
    }
  }
}

/**
 * Retry cleanup (bw-hbeg): the Done row's verb for a merged bead whose leftover worktree/branch the reconciler will
 * retry on its own, run now. The queue's own `retryCleanup` re-checks every safety condition and throws, removing
 * nothing, when one fails; either way the store is refreshed so the row moves on.
 */
export function retryCleanupHandler(deps: { retryCleanup(id: string): Promise<void>; info(message: string): void; warn(message: string): void; refresh(): void }) {
  return async (id: string | undefined): Promise<void> => {
    if (!id) {
      return;
    }
    try {
      await deps.retryCleanup(id);
      deps.info(`${id}: cleanup done`);
    } catch (err) {
      deps.warn(`${id}: cleanup not done: ${err instanceof Error ? err.message : String(err)}`);
    }
    deps.refresh();
  };
}

/**
 * The Retry cleanup and Delete origin branch anyway handlers (bw-gyke.10), with their pending marks: each marks its bead
 * pending the moment the work starts (for Delete, once its modal is confirmed, so cancelling it changes nothing), a throw
 * clears the mark with its reason, and a success is left for the next model read to resolve.
 */
export function cleanupHandlers(deps: {
  queue: { retryCleanup(id: string): Promise<void>; deleteOriginBranchAnyway(id: string): Promise<void> };
  pending: PendingActions;
  /** Asks before origin's branch is deleted; false is a cancel. */
  confirmDelete(id: string): Promise<boolean>;
  info(message: string): void;
  warn(message: string): void;
  refresh(): void;
}) {
  const marked = async (id: string, action: 'retryCleanup' | 'deleteBranch', act: () => Promise<void>): Promise<void> => {
    const ran = await withPending(deps.pending, id, action, async () => (await act(), { ok: true }));
    if (ran === undefined) {
      throw new Error('another action is already running on this bead');
    }
  };
  const io = { info: deps.info, warn: deps.warn, refresh: deps.refresh };
  return {
    retryCleanup: retryCleanupHandler({ ...io, retryCleanup: (id) => marked(id, 'retryCleanup', () => deps.queue.retryCleanup(id)) }),
    deleteOriginBranchAnyway: retryCleanupHandler({
      ...io,
      retryCleanup: async (id) => {
        if (!(await deps.confirmDelete(id))) {
          throw new Error('cancelled; nothing deleted');
        }
        await marked(id, 'deleteBranch', () => deps.queue.deleteOriginBranchAnyway(id));
      },
    }),
  };
}

/**
 * Revert… (bw-jktu): the verb on a merged bead. Asks for the reason (prefilled from the bead's last review_rejection),
 * then reverts and reopens it in one action; a bead that is not merged, a cancelled prompt and a revert that cannot be
 * made are each reported and change nothing.
 */
export function revertBeadHandler(deps: {
  show(id: string): Promise<Issue>;
  prompt(prefill: string): Promise<string | undefined>;
  revert(id: string, reason: string): Promise<HumanRevertResult>;
  info(message: string): void;
  warn(message: string): void;
  refresh(): void;
}) {
  return async (id: string | undefined): Promise<void> => {
    if (!id) {
      return;
    }
    try {
      const bead = await deps.show(id);
      if (!canRevert(bead)) {
        deps.warn(`${id} is not a merged bead (closed, with a merged_commit), so there is nothing to revert`);
        return;
      }
      const reason = await deps.prompt(revertReasonPrefill(bead));
      if (reason === undefined) {
        return;
      }
      const out = await deps.revert(id, reason);
      if (out.ok) {
        deps.info(`${id}: reverting through the merge queue as ${out.revertId}; it returns to its agent when that lands`);
      } else {
        deps.warn(`${id}: not reverted. ${out.message}`);
      }
    } catch (err) {
      deps.warn(`${id}: not reverted: ${err instanceof Error ? err.message : String(err)}`);
    }
    deps.refresh();
  };
}

export const activeBeadsTree = (store: DispatchStore, asks?: AskSource, pending?: PendingSource, friction?: () => GuardFrictionAlert | undefined, showDependencies?: () => boolean, capacityAsk?: () => CapacityAsk | undefined, launchRows?: () => readonly NeedsYouChild[]) =>
  new ActiveBeadsTreeProvider(store, asks, pending, friction, showDependencies, capacityAsk, launchRows);
