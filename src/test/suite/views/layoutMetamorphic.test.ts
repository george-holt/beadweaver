import * as assert from 'assert';
import { GraphFixture, buildGraphFixtures } from '../../fixtures/edges/fixtures';
import { Box, LayoutEdge, Pt, layoutGraphView } from '../../../views/dependencyLayout';
import { GraphLayoutInputs } from '../../../views/dispatchGraphModel';
import { splitImplied } from '../../../views/transitiveReduction';

/**
 * Metamorphic tests for the Graph view's layout (bw-jztx.14, building on bw-trds's steady geometry): there is no one
 * correct layout to assert, but an input change that should not matter must not move a card or reroute a line a user
 * was following. Each relation lays out an input, applies a change, lays out again and compares.
 *
 * Kept to three fixtures: layout is heavy (the edgeQuality gallery never finished under mutation).
 */
const FIXTURES = ['complex-demo', 'cross-epic-fanout', 'today-scenario'];

/** What a layout says, keyed by ids so two layouts of reordered or renamed input can be compared. */
interface Snapshot {
  groups: Map<string, Box>;
  nodes: Map<string, Box>;
  /** Each line's polyline by `from>to`: the router's for an in-epic line, the cross router's for another. */
  lines: Map<string, Pt[]>;
}

type Layout = Awaited<ReturnType<typeof layoutGraphView>>;

const epicOfBead = (inputs: GraphLayoutInputs): Map<string, string> => new Map(inputs.beads.map((b) => [b.id, b.epic]));

function snapshot(l: Layout, inputs: GraphLayoutInputs): Snapshot {
  const lines = new Map<string, Pt[]>();
  l.edges.forEach((e, i) => {
    if (e.points.length > 0) lines.set(`${inputs.edges[i].from}>${inputs.edges[i].to}`, e.points);
  });
  for (const r of l.routes) {
    r.edges.forEach((edgeIndex, k) => {
      const e = inputs.edges[edgeIndex];
      lines.set(`${e.from}>${e.to}`, r.routes.routes[k].points);
    });
  }
  return { groups: new Map(l.groups.map((g) => [g.id, g])), nodes: new Map(l.nodes.map((n) => [n.id, n])), lines };
}

const shift = (pts: readonly Pt[], by: Pt): Pt[] => pts.map((p) => ({ x: p.x - by.x, y: p.y - by.y }));

/** An epic as drawn, in its own box's coordinates: where its box and cards and in-epic lines sit, wherever the box is. */
function epicRelative(s: Snapshot, inputs: GraphLayoutInputs, epic: string): unknown {
  const box = s.groups.get(epic)!;
  const epicOf = epicOfBead(inputs);
  const cards = [...s.nodes.values()].filter((n) => epicOf.get(n.id) === epic).sort((a, b) => a.id.localeCompare(b.id));
  const lines = inputs.edges
    .filter((e) => epicOf.get(e.from) === epic && epicOf.get(e.to) === epic)
    .map((e) => `${e.from}>${e.to}`)
    .sort();
  return {
    size: [box.w, box.h],
    cards: cards.map((n) => [n.id, n.x - box.x, n.y - box.y]),
    lines: lines.map((k) => [k, shift(s.lines.get(k) ?? [], box)]),
  };
}

/** Failing relations are described in the message; an object that differs is shown whole. */
function same(actual: unknown, expected: unknown, what: string): void {
  assert.deepStrictEqual(actual, expected, what);
}

const clone = (i: GraphLayoutInputs): GraphLayoutInputs => ({ groups: [...i.groups], beads: i.beads.map((b) => ({ ...b })), edges: i.edges.map((e) => ({ ...e })) });

/** A deterministic shuffle (no Math.random: a failure must reproduce). */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Whether `to` can reach `from` along `edges`, i.e. adding from>to would close a cycle. */
function reaches(edges: readonly LayoutEdge[], start: string, goal: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === goal) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

suite('layout stability: changes that should not matter do not move cards or reroute lines (bw-jztx.14)', function () {
  this.timeout(120_000);
  const fixtures = buildGraphFixtures().filter((f) => FIXTURES.includes(f.name));
  const base = new Map<string, Promise<Layout>>();
  const baseOf = (f: GraphFixture): Promise<Layout> => {
    if (!base.has(f.name)) base.set(f.name, layoutGraphView(f.inputs.groups, f.inputs.beads, f.inputs.edges));
    return base.get(f.name)!;
  };
  const lay = (i: GraphLayoutInputs): Promise<Layout> => layoutGraphView(i.groups, i.beads, i.edges);

  for (const f of fixtures) {
    test(`${f.name}: a bead added in a new epic after the others moves no existing card and reroutes no existing line`, async () => {
      const before = snapshot(await baseOf(f), f.inputs);
      const next = clone(f.inputs);
      next.groups.push({ id: 'zz-new', title: 'New epic' });
      next.beads.push({ id: 'zz-new-0', epic: 'zz-new' });
      const after = snapshot(await lay(next), next);
      same([...after.groups].filter(([id]) => id !== 'zz-new'), [...before.groups], 'epic boxes');
      same([...after.nodes].filter(([id]) => id !== 'zz-new-0'), [...before.nodes], 'cards');
      same([...after.lines], [...before.lines], 'lines');
    });

    test(`${f.name}: the same input with its edges in another order lays out identically`, async () => {
      const before = snapshot(await baseOf(f), f.inputs);
      const next = clone(f.inputs);
      next.edges = shuffled(next.edges, 7);
      const after = snapshot(await lay(next), next);
      same(sortedEntries(after.groups), sortedEntries(before.groups), 'epic boxes');
      same(sortedEntries(after.nodes), sortedEntries(before.nodes), 'cards');
      same(sortedEntries(after.lines), sortedEntries(before.lines), 'lines');
    });

    test(`${f.name}: a bead renamed to an id of the same length keeps its card and its lines' shape`, async () => {
      const before = snapshot(await baseOf(f), f.inputs);
      const victim = f.inputs.edges[0]?.from ?? f.inputs.beads[0].id;
      const renamed = `${victim.slice(0, -1)}${victim.endsWith('Z') ? 'Y' : 'Z'}`;
      assert.strictEqual(renamed.length, victim.length);
      assert.ok(!f.inputs.beads.some((b) => b.id === renamed), 'the new id is free');
      const next = clone(f.inputs);
      const swap = (id: string): string => (id === victim ? renamed : id);
      next.beads = next.beads.map((b) => ({ ...b, id: swap(b.id) }));
      next.edges = next.edges.map((e) => ({ from: swap(e.from), to: swap(e.to) }));
      const after = snapshot(await lay(next), next);
      const back = (key: string): string => key.split('>').map((id) => (id === renamed ? victim : id)).join('>');
      same(after.nodes.size, before.nodes.size, 'every card kept');
      for (const [id, n] of before.nodes) {
        const moved = after.nodes.get(id === victim ? renamed : id)!;
        same([moved.x, moved.y, moved.w, moved.h], [n.x, n.y, n.w, n.h], `card ${id}`);
      }
      same(sortedEntries(new Map([...after.lines].map(([k, v]) => [back(k), v]))), sortedEntries(before.lines), 'lines');
    });
  }

  for (const f of fixtures) {
    test(`${f.name}: an edge added inside one epic leaves every other epic's cards and in-epic lines as they were`, async () => {
      const before = snapshot(await baseOf(f), f.inputs);
      const epicOf = epicOfBead(f.inputs);
      // The first epic with two beads that no line joins either way, so the new edge closes no cycle and is not
      // implied by a longer path (bw-ubdh: an implied line is left out of the layout, so it would add nothing).
      let pick: { from: string; to: string; epic: string } | undefined;
      for (const g of f.inputs.groups) {
        const own = f.inputs.beads.filter((b) => b.epic === g.id);
        for (const a of own) {
          const impliedNow = splitImplied(f.inputs.edges).implied.length;
          const b = own.find(
            (x) =>
              x.id !== a.id &&
              !reaches(f.inputs.edges, x.id, a.id) &&
              !reaches(f.inputs.edges, a.id, x.id) &&
              // ...and hides no line that was drawn: the new edge must not make an existing one implied either.
              splitImplied([...f.inputs.edges, { from: a.id, to: x.id }]).implied.length === impliedNow,
          );
          if (b) {
            pick = { from: a.id, to: b.id, epic: g.id };
            break;
          }
        }
        if (pick) break;
      }
      assert.ok(pick, 'the fixture has a pair to join');
      const next = clone(f.inputs);
      next.edges.push({ from: pick.from, to: pick.to });
      const after = snapshot(await lay(next), next);
      for (const g of f.inputs.groups) {
        if (g.id === pick.epic || !before.groups.has(g.id)) continue;
        same(epicRelative(after, next, g.id), epicRelative(before, f.inputs, g.id), `epic ${g.id}`);
      }
      assert.ok(epicOf.get(pick.from) === pick.epic);
    });
  }
});

function sortedEntries<V>(m: Map<string, V>): [string, V][] {
  return [...m].sort(([a], [b]) => a.localeCompare(b));
}
