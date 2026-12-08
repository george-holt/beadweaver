/**
 * A native tree that stops redrawing (bw-unhg). VS Code can reject a refresh with `No tree item with id '1/active.done'
 * found` (a request for a handle the extension host has just dropped); the rejected refresh never reaches the
 * provider, so the pane keeps its old rows, and nothing on our side notices: the model is current, only the drawing
 * is stale. Observed: bw-jewa shown as Session lost for 9 hours while the store said Ready to merge.
 *
 * Every refresh VS Code honours asks the provider for the root (`getChildren()` with no element). So a change event
 * that is not followed by a root request while the view is visible has been lost, and is fired again (a few times,
 * a beat apart) until the root is asked for. The next real change event starts the count over.
 *
 * No `vscode` value import: the provider's event and the timers are structural, so tests pass fakes.
 */

interface Disposable {
  dispose(): void;
}
type Event<T> = (listener: (e: T) => unknown) => Disposable;

/** The part of a `vscode.TreeDataProvider` this wrapper forwards. */
export interface HealableTreeProvider<T, I> {
  onDidChangeTreeData?: Event<unknown>;
  getTreeItem(element: T): I | Thenable<I>;
  getChildren(element?: T): T[] | null | undefined | Thenable<T[] | null | undefined>;
  getParent?(element: T): T | null | undefined | Thenable<T | null | undefined>;
}

export interface SelfHealOptions {
  /** True while the view shows; a hidden view is not asked for rows, and VS Code refreshes it when it is shown. */
  visible: () => boolean;
  /** How long to wait for a root request after a change before firing again. */
  waitMs?: number;
  /** How many times to fire again for one change before giving up until the next. */
  maxRetries?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class SelfHealingTreeProvider<T, I> implements HealableTreeProvider<T, I>, Disposable {
  private readonly listeners = new Set<() => unknown>();
  private readonly subscription: Disposable | undefined;
  private timer: unknown;
  private retries = 0;
  /** How many times a lost refresh was fired again; read by tests and the log. */
  refires = 0;
  readonly getParent?: (element: T) => T | null | undefined | Thenable<T | null | undefined>;
  readonly onDidChangeTreeData: Event<void> = (listener) => {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  };

  private readonly waitMs: number;
  private readonly maxRetries: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly inner: HealableTreeProvider<T, I>,
    private readonly options: SelfHealOptions,
  ) {
    this.waitMs = options.waitMs ?? 1500;
    this.maxRetries = options.maxRetries ?? 3;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    if (inner.getParent) {
      this.getParent = (element) => inner.getParent!(element);
    }
    this.subscription = inner.onDidChangeTreeData?.(() => {
      this.retries = 0;
      this.fire();
    });
  }

  private fire(): void {
    // Armed before the listeners run: a host that asks for the root at once must find the watch to cancel.
    this.watch();
    this.listeners.forEach((l) => l());
  }

  private watch(): void {
    this.cancel();
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      if (!this.options.visible() || this.retries >= this.maxRetries) {
        return;
      }
      this.retries++;
      this.refires++;
      this.fire();
    }, this.waitMs);
  }

  private cancel(): void {
    if (this.timer !== undefined) {
      this.clearTimer(this.timer);
      this.timer = undefined;
    }
  }

  getTreeItem(element: T): I | Thenable<I> {
    return this.inner.getTreeItem(element);
  }

  getChildren(element?: T): T[] | null | undefined | Thenable<T[] | null | undefined> {
    if (element === undefined) {
      // The root was asked for: the refresh was honoured.
      this.cancel();
      this.retries = 0;
    }
    return this.inner.getChildren(element);
  }

  dispose(): void {
    this.cancel();
    this.subscription?.dispose();
    this.listeners.clear();
  }
}
