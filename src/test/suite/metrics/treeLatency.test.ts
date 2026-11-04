import * as assert from 'assert';
import { ActionLatency, LatencySample, ViewSpec } from '../../../metrics/actionLatency';
import { LatencyTreeProvider, TreeExpansion } from '../../../metrics/treeLatency';

interface Row {
  id: string;
}
interface Item {
  id: string;
  label: string;
  description: string;
}

/** A fake tree: rows' descriptions change, `fire()` is onDidChangeTreeData, and every call is counted. */
class FakeTree {
  descriptions = new Map<string, string>([['a', 'running']]);
  listeners: Array<(e: unknown) => unknown> = [];
  itemCalls: string[] = [];
  childCalls = 0;
  reveals = 0;
  expands = 0;
  onDidChangeTreeData = (l: (e: unknown) => unknown) => {
    this.listeners.push(l);
    return { dispose: () => undefined };
  };
  getTreeItem(r: Row): Item {
    this.itemCalls.push(r.id);
    return { id: r.id, label: r.id, description: this.descriptions.get(r.id) ?? '' };
  }
  getChildren(): Row[] {
    this.childCalls++;
    return [...this.descriptions.keys()].map((id) => ({ id }));
  }
  fire(): void {
    this.listeners.forEach((l) => l(undefined));
  }
  /** What VS Code does after the event: ask for the rows. */
  render(): void {
    for (const r of this.getChildren()) {
      wrapped.getTreeItem(r);
    }
  }
}

let wrapped: LatencyTreeProvider<Row, Item>;

const rig = (visible: () => boolean = () => true) => {
  const samples: LatencySample[] = [];
  let t = 0;
  const latency = new ActionLatency({
    sink: { append: (s) => void samples.push(s), flush: async () => undefined },
    now: () => t,
    wall: () => new Date('2026-11-04T10:00:00Z'),
    setTimer: () => 1,
    clearTimer: () => undefined,
    build: undefined,
  });
  const tree = new FakeTree();
  wrapped = new LatencyTreeProvider<Row, Item>(tree, latency, 'activeBeads');
  const spec: ViewSpec = {
    view: 'activeBeads',
    proxy: true,
    visible,
    expect: [{ tag: 'confirmed', matches: (c) => (c as Item).id === 'a' && (c as Item).description === 'merged' }],
  };
  return { samples, latency, tree, spec, tick: (ms: number) => void (t += ms) };
};

suite('tree latency (bw-pjwd.3)', () => {
  test('AC1: a visible view arrives at the first getTreeItem for the changed id after onDidChangeTreeData; earlier calls do not count; proxy', () => {
    const r = rig();
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
    r.tick(10);
    r.tree.render(); // before the change: the old content, and not armed
    r.tree.descriptions.set('a', 'merged');
    r.tick(5);
    // A fetch between the model update and the event is not an arrival either.
    wrapped.getTreeItem({ id: 'a' });
    assert.strictEqual(r.samples.length, 0, 'getTreeItem before the change event does not count');
    r.tick(20);
    r.tree.fire();
    assert.strictEqual(r.samples.length, 0, 'the event alone is not arrival for a visible view');
    r.tick(7);
    r.tree.render();
    assert.strictEqual(r.samples.length, 1);
    const [s] = r.samples;
    assert.strictEqual(s.outcome, 'ok');
    assert.strictEqual(s.views[0].arrival, 'paint');
    assert.strictEqual(s.views[0].actualMs, 42);
    assert.strictEqual(s.views[0].proxy, true);
    assert.strictEqual(s.proxy, true);
    assert.strictEqual(s.marks.actual.responsiveMs, undefined, 'no responsive mark for a native tree');
  });

  test('AC1: a fetch after the change that still shows the old content does not count', () => {
    const r = rig();
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
    r.tree.fire();
    r.tree.render(); // description is still "running"
    assert.strictEqual(r.samples.length, 0);
    r.tree.descriptions.set('a', 'merged');
    r.tree.fire();
    r.tree.render();
    assert.strictEqual(r.samples.length, 1);
  });

  test('AC2: a hidden view records arrival:model at the provider update', () => {
    let shown = false;
    const r = rig(() => shown);
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
    r.tick(12);
    r.tree.descriptions.set('a', 'merged');
    r.tree.fire();
    assert.strictEqual(r.samples.length, 1);
    assert.strictEqual(r.samples[0].views[0].arrival, 'model');
    assert.strictEqual(r.samples[0].views[0].actualMs, 12);
    assert.strictEqual(r.samples[0].views[0].proxy, true);
    assert.deepStrictEqual(r.tree.itemCalls, [], 'nothing asked the view to paint');
  });

  test('AC2: a collapsed parent records arrival:model at the provider update', () => {
    const listeners: Record<string, (e: { element: Row }) => void> = {};
    const view = {
      visible: true,
      onDidChangeVisibility: () => ({ dispose: () => undefined }),
      onDidExpandElement: (l: (e: { element: Row }) => void) => ((listeners.expand = l), { dispose: () => undefined }),
      onDidCollapseElement: (l: (e: { element: Row }) => void) => ((listeners.collapse = l), { dispose: () => undefined }),
    };
    const expansion = new TreeExpansion<Row>(view, (row) => row.id);
    const r = rig(() => expansion.rowShown(['group']));
    listeners.collapse({ element: { id: 'group' } });
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
    r.tree.descriptions.set('a', 'merged');
    r.tree.fire();
    assert.strictEqual(r.samples.length, 1);
    assert.strictEqual(r.samples[0].views[0].arrival, 'model');
    // Expanded again: the same change is waited for at the row fetch.
    listeners.expand({ element: { id: 'group' } });
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
    r.tree.fire();
    assert.strictEqual(r.samples.length, 1);
    r.tree.render();
    assert.strictEqual(r.samples[1].views[0].arrival, 'paint');
  });

  test('AC2: reveal and expand are never called, and getChildren runs the same number of times with latency on and off', () => {
    const run = (observed: boolean): number => {
      const r = rig();
      if (observed) {
        r.latency.begin({ action: 'beadweaver.merge', beadId: 'a', views: [r.spec] });
      }
      const target = observed ? wrapped : (r.tree as unknown as LatencyTreeProvider<Row, Item>);
      r.tree.descriptions.set('a', 'merged');
      r.tree.fire();
      for (const row of target.getChildren() as Row[]) {
        target.getTreeItem(row);
      }
      assert.strictEqual(r.tree.reveals, 0);
      assert.strictEqual(r.tree.expands, 0);
      return r.tree.childCalls;
    };
    assert.strictEqual(run(true), run(false));
  });
});
