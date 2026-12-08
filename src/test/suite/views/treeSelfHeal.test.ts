import * as assert from 'assert';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { ActiveBeadsTreeProvider } from '../../../views/dispatchTrees';
import { SelfHealingTreeProvider } from '../../../views/treeSelfHeal';
import { bead } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

/** A manual clock: timers run only when the test advances it. */
class Clock {
  now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  setTimer = (fn: () => void, ms: number): unknown => {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  };
  clearTimer = (h: unknown): void => void this.timers.delete(h as number);
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) {
        break;
      }
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
    }
    this.now = end;
  }
}

/** A store whose labels a test moves, firing the change event the way DispatchStore does. */
function movableStore(labels: string[]) {
  const listeners = new Set<() => void>();
  const store = {
    model: undefined as unknown,
    error: undefined,
    onDidChange: (cb: () => void) => (listeners.add(cb), { dispose: () => void listeners.delete(cb) }),
  };
  const set = (next: string[]) => {
    store.model = deriveDispatch({ issues: [bead('bw-jewa', { status: 'in_progress', labels: next })], liveSessions: new Set<string>(next.includes('dispatch-running') ? ['bw-jewa'] : []), now: 0 }, PREFS);
  };
  set(labels);
  return { store: store as unknown as DispatchStore, move: (next: string[]) => (set(next), listeners.forEach((l) => l())) };
}

/**
 * VS Code's side of a native tree: it paints what the provider last handed it. A refresh it rejects (`No tree item
 * with id '1/active.done' found`) never reaches the provider, so the painted rows stay as they were.
 */
class FakeHost {
  painted: string[] = [];
  rejectNext = 0;
  constructor(private readonly provider: SelfHealingTreeProvider<never, unknown> & { getChildren(e?: unknown): unknown }, private readonly rows: (provider: unknown) => string[]) {
    provider.onDidChangeTreeData(() => this.refresh());
  }
  private refresh(): void {
    if (this.rejectNext > 0) {
      this.rejectNext--;
      return;
    }
    this.provider.getChildren();
    this.painted = this.rows(this.provider);
  }
}

const rowsOf = (tree: ActiveBeadsTreeProvider) => () => tree.getChildren().flatMap((g) => tree.getChildren(g).map((n) => `${(g as { id: string }).id}:${(n as { id: string }).id}`));

suite('Active Beads tree redraws after VS Code rejects a tree item id (bw-unhg)', () => {
  const setup = (labels: string[]) => {
    const clock = new Clock();
    const s = movableStore(labels);
    const tree = new ActiveBeadsTreeProvider(s.store);
    const healing = new SelfHealingTreeProvider(tree, { visible: () => true, waitMs: 1000, maxRetries: 3, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    const host = new FakeHost(healing as never, rowsOf(tree));
    return { clock, s, tree, healing, host };
  };

  test('without the wrapper a rejected refresh leaves the stale row (the reproduction)', () => {
    const s = movableStore(['dispatch-running']);
    const tree = new ActiveBeadsTreeProvider(s.store);
    const rows = rowsOf(tree);
    let painted = rows();
    let reject = true;
    tree.onDidChangeTreeData(() => {
      if (reject) {
        reject = false;
        return;
      }
      painted = rows();
    });
    s.move(['dispatch-needs-merge']);
    assert.notDeepStrictEqual(painted, rows(), 'the pane still shows the old state while the store has moved on');
  });

  test('a refresh VS Code rejected is fired again until the root is asked for, and the pane shows current data', () => {
    const { clock, s, tree, host, healing } = setup(['dispatch-running']);
    host.rejectNext = 1;
    s.move(['dispatch-needs-merge']);
    assert.deepStrictEqual(host.painted, [], 'the first refresh was rejected');
    clock.advance(1000);
    assert.strictEqual(healing.refires, 1);
    assert.deepStrictEqual(host.painted, rowsOf(tree)());
  });

  test('a bead moving from dispatch-running to dispatch-needs-merge shows Ready to merge with no reload', () => {
    const { clock, s, tree, host } = setup(['dispatch-running']);
    s.move(['dispatch-running']);
    const running = host.painted.join();
    host.rejectNext = 2;
    s.move(['dispatch-needs-merge']);
    clock.advance(5000);
    const ready = host.painted;
    assert.notStrictEqual(ready.join(), running);
    const bead = tree.getChildren().flatMap((g) => tree.getChildren(g)).find((n) => (n as { id: string }).id === 'bw-jewa') as { description?: string; label: string };
    assert.ok(/ready to merge/i.test(`${bead.label} ${bead.description ?? ''} ${(bead as { tooltip?: string }).tooltip ?? ''}`), 'the row says Ready to merge');
  });

  test('an honoured refresh is not fired again, and a hidden view is left alone', () => {
    const { clock, s, healing } = setup(['dispatch-running']);
    s.move(['dispatch-needs-merge']);
    clock.advance(10_000);
    assert.strictEqual(healing.refires, 0);

    const clock2 = new Clock();
    const s2 = movableStore(['dispatch-running']);
    const hidden = new SelfHealingTreeProvider(new ActiveBeadsTreeProvider(s2.store), { visible: () => false, waitMs: 1000, setTimer: clock2.setTimer, clearTimer: clock2.clearTimer });
    hidden.onDidChangeTreeData(() => undefined);
    s2.move(['dispatch-needs-merge']);
    clock2.advance(10_000);
    assert.strictEqual(hidden.refires, 0);
  });

  test('it gives up after maxRetries and the next change starts over', () => {
    const { clock, s, host, healing } = setup(['dispatch-running']);
    host.rejectNext = 99;
    s.move(['dispatch-needs-merge']);
    clock.advance(60_000);
    assert.strictEqual(healing.refires, 3);
    host.rejectNext = 0;
    s.move(['dispatch-running']);
    assert.ok(host.painted.length > 0);
  });
});
