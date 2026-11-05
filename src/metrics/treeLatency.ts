/**
 * Sidebar tree arrival (bw-pjwd.3, docs/design/action-latency.md): the Active Beads and Epics views are native
 * TreeViews with no paint signal. After the provider has changed and fired `onDidChangeTreeData`, the first
 * `getTreeItem` VS Code makes for a row is the closest observable proxy for "the row was drawn", so it is reported
 * to the sample as a paint (the sample's ViewSpec labels it `proxy: true`; no responsive mark is recorded for it).
 *
 * When the view is not visible or the changed row's parent is collapsed, VS Code never asks for the row; the
 * sample's own `visible()` is false then and the change counts as `arrival: 'model'` at the provider update.
 * Nothing here calls `reveal`, expands a node, or adds a `getChildren` call: the wrapper only observes.
 *
 * No `vscode` value import: the provider's event and the view's events are structural, so tests pass fakes.
 */

import type { ActionLatency } from './actionLatency';

interface Disposable {
  dispose(): void;
}
type Event<T> = (listener: (e: T) => unknown) => Disposable;

/** The part of a `vscode.TreeDataProvider` this wrapper forwards. */
export interface ObservableTreeProvider<T, I> {
  onDidChangeTreeData?: Event<unknown>;
  getTreeItem(element: T): I | Thenable<I>;
  getChildren(element?: T): T[] | null | undefined | Thenable<T[] | null | undefined>;
  getParent?(element: T): T | null | undefined | Thenable<T | null | undefined>;
}

/** The digest a `ViewExpectation.matches` receives for a fetched row: its id and what it shows. */
export interface TreeRowDigest {
  id?: string;
  label?: unknown;
  description?: unknown;
  contextValue?: string;
  tooltip?: unknown;
}

export const treeRowDigest = (item: TreeRowDigest): TreeRowDigest => ({
  id: item.id,
  label: item.label,
  description: item.description,
  contextValue: item.contextValue,
  tooltip: item.tooltip,
});

/**
 * A provider that behaves exactly like `inner` and reports to `latency` as `view`. Hand this (not `inner`) to
 * `createTreeView`; keep using `inner` for its own methods.
 */
export class LatencyTreeProvider<T, I extends TreeRowDigest> implements ObservableTreeProvider<T, I>, Disposable {
  /** True from a change event until the next one is consumed: only fetches after a change are arrivals. */
  private armed = false;
  private readonly subscription: Disposable | undefined;
  /** Re-fires the inner provider's event; typed `void` (what both sidebar trees fire) so a `TreeDataProvider` accepts this wrapper. */
  readonly onDidChangeTreeData: Event<void>;
  readonly getParent?: (element: T) => T | null | undefined | Thenable<T | null | undefined>;

  constructor(
    private readonly inner: ObservableTreeProvider<T, I>,
    private readonly latency: ActionLatency,
    private readonly view: string,
    private readonly digest: (item: I) => unknown = treeRowDigest,
    /** What the provider's model now holds, handed to a hidden view's model arrival so an update that lacks the action's result is not one (bw-pjwd.5). */
    private readonly modelContent?: () => unknown,
  ) {
    // Our subscription is registered first, so by the time VS Code's own listener asks for the rows we are armed.
    this.subscription = inner.onDidChangeTreeData?.(() => this.changed());
    this.onDidChangeTreeData = (listener) => inner.onDidChangeTreeData?.(() => listener()) ?? { dispose: () => undefined };
    if (inner.getParent) {
      this.getParent = (element) => inner.getParent!(element);
    }
  }

  private changed(): void {
    this.armed = true;
    // A hidden view or collapsed parent: the sample's `visible()` decides; a visible one ignores this call.
    this.latency.onModelUpdate(this.view, this.modelContent?.());
  }

  getTreeItem(element: T): I | Thenable<I> {
    const item = this.inner.getTreeItem(element);
    if (this.armed) {
      const report = (i: I) => this.latency.onPaint(this.view, this.digest(i));
      if (typeof (item as Thenable<I>)?.then === 'function') {
        return (item as Thenable<I>).then((i) => (report(i), i));
      }
      report(item as I);
    }
    return item;
  }

  getChildren(element?: T): T[] | null | undefined | Thenable<T[] | null | undefined> {
    return this.inner.getChildren(element);
  }

  dispose(): void {
    this.subscription?.dispose();
    this.latency.onViewDisposed(this.view);
  }
}

/** The part of a `vscode.TreeView` the tracker reads. */
export interface TrackableTreeView<T> {
  readonly visible: boolean;
  onDidChangeVisibility: Event<unknown>;
  onDidExpandElement: Event<{ element: T }>;
  onDidCollapseElement: Event<{ element: T }>;
}

/**
 * What a ViewSpec's `visible()` needs: whether the view is showing and whether a row's parent is expanded. A
 * parent is taken as expanded unless the user collapsed it (or `defaultExpanded` says it starts collapsed, as Done
 * does); expansion state is only ever read from the view's own events, never by expanding or revealing.
 */
export class TreeExpansion<T> implements Disposable {
  private readonly state = new Map<string, boolean>();
  private readonly subs: Disposable[];

  constructor(
    private readonly view: TrackableTreeView<T>,
    private readonly idOf: (element: T) => string,
    private readonly defaultExpanded: (id: string) => boolean = () => true,
  ) {
    this.subs = [
      view.onDidExpandElement((e) => void this.state.set(idOf(e.element), true)),
      view.onDidCollapseElement((e) => void this.state.set(idOf(e.element), false)),
    ];
  }

  get visible(): boolean {
    return this.view.visible;
  }

  expanded(id: string): boolean {
    return this.state.get(id) ?? this.defaultExpanded(id);
  }

  /** True when the view shows and every ancestor id in `parents` is expanded. */
  rowShown(parents: readonly string[]): boolean {
    return this.view.visible && parents.every((p) => this.expanded(p));
  }

  dispose(): void {
    this.subs.forEach((s) => s.dispose());
  }
}
