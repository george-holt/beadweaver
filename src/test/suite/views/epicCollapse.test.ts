import * as assert from 'assert';
import { collapseAllRule, collapseEpics,collapsedEpicOf, collapsedId, restoreCollapsedEpics, revealNeeds, toggleCollapsed } from '../../../views/epicCollapse';

// Two epics and a loose bead: a1 -> a2 inside A; a1 -> b1 and a2 -> b1 across; b1 -> b2 inside B; b2 -> c1 to C.
const beads = [
  { id: 'a1', epic: 'A' },
  { id: 'a2', epic: 'A' },
  { id: 'b1', epic: 'B' },
  { id: 'b2', epic: 'B' },
  { id: 'c1', epic: 'C' },
];
const edges = [
  { from: 'a1', to: 'a2' },
  { from: 'a1', to: 'b1' },
  { from: 'a2', to: 'b1' },
  { from: 'b1', to: 'b2' },
  { from: 'b2', to: 'c1' },
];

suite('epicCollapse (bw-tujc)', () => {
  test('nothing collapsed: beads and lines are as given, one count each', () => {
    const r = collapseEpics(beads, edges, new Set());
    assert.deepStrictEqual(r.beads, beads);
    assert.deepStrictEqual(r.edges.map((e) => `${e.from}>${e.to}:${e.count}`), ['a1>a2:1', 'a1>b1:1', 'a2>b1:1', 'b1>b2:1', 'b2>c1:1']);
    assert.deepStrictEqual(r.boxes, []);
  });

  test('a collapsed epic is one pseudo-bead; its lines to an outside bead are one line with a count', () => {
    const r = collapseEpics(beads, edges, new Set(['A']));
    assert.deepStrictEqual(r.beads.map((b) => b.id), ['b1', 'b2', 'c1', collapsedId('A')]);
    const line = r.edges.find((e) => e.from === collapsedId('A') && e.to === 'b1');
    assert.strictEqual(line?.count, 2, 'a1>b1 and a2>b1 aggregate');
    assert.strictEqual(r.edges.filter((e) => e.to === 'b1').length, 1);
  });

  test('lines wholly inside a collapsed epic are not returned', () => {
    const r = collapseEpics(beads, edges, new Set(['A', 'B']));
    assert.ok(!r.edges.some((e) => e.from === e.to));
    assert.deepStrictEqual(r.edges.map((e) => `${e.from}>${e.to}:${e.count}`), [`${collapsedId('A')}>${collapsedId('B')}:2`, `${collapsedId('B')}>c1:1`]);
  });

  test('no returned line ends at a hidden bead, whatever is collapsed', () => {
    for (const set of [['A'], ['B'], ['A', 'B'], ['A', 'B', 'C'], ['C']]) {
      const r = collapseEpics(beads, edges, new Set(set));
      const shown = new Set(r.beads.map((b) => b.id));
      for (const e of r.edges) {
        assert.ok(shown.has(e.from) && shown.has(e.to), `${e.from}>${e.to} with ${set.join(',')} collapsed`);
      }
      const total = r.edges.reduce((n, e) => n + e.count, 0);
      const inside = edges.filter((e) => set.includes(beads.find((b) => b.id === e.from)!.epic) && set.includes(beads.find((b) => b.id === e.to)!.epic) && beads.find((b) => b.id === e.from)!.epic === beads.find((b) => b.id === e.to)!.epic).length;
      assert.strictEqual(total, edges.length - inside, 'every line not inside one collapsed epic is counted exactly once');
    }
  });

  test('an unknown epic id collapses nothing; the pseudo id round-trips', () => {
    assert.deepStrictEqual(collapseEpics(beads, edges, new Set(['nope'])).beads, beads);
    assert.strictEqual(collapsedEpicOf(collapsedId('A')), 'A');
    assert.strictEqual(collapsedEpicOf('a1'), undefined);
  });

  test('the saved list keeps only strings, and a toggle adds then removes an id', () => {
    assert.deepStrictEqual(restoreCollapsedEpics(['A', 3, 'A', null, 'B']), ['A', 'B']);
    assert.deepStrictEqual(restoreCollapsedEpics(undefined), []);
    assert.deepStrictEqual(toggleCollapsed(['A'], 'B'), ['A', 'B']);
    assert.deepStrictEqual(toggleCollapsed(['A', 'B'], 'A'), ['B']);
  });

  test('revealNeeds (bw-umqu): a bead in a collapsed lane opens that lane; a closed one also needs Show done', () => {
    const card = (id: string) => ({ id });
    const lane = (id: string, open: string[], done: string[] = []) => ({ id, columns: [open.map(card), [], [], []], plan: [], doneCards: done.map(card) }) as never;
    const lanes = [lane('A', ['a1']), lane('B', ['b1'], ['b9'])];
    assert.deepStrictEqual(revealNeeds(lanes, 'a1', ['A', 'B']), { collapsed: ['B'], showDone: false });
    assert.deepStrictEqual(revealNeeds(lanes, 'b9', ['A', 'B']), { collapsed: ['A'], showDone: true });
    assert.deepStrictEqual(revealNeeds(lanes, 'b9', []), { collapsed: [], showDone: true });
    const open = ['B'];
    assert.strictEqual(revealNeeds(lanes, 'a1', open).collapsed, open, 'nothing to open: the same list comes back');
    assert.deepStrictEqual(revealNeeds(lanes, 'nope', ['A']), { collapsed: ['A'], showDone: false });
  });

  test('collapse all (bw-wxtv): from a mixed state it collapses every epic, with the Collapse all label and icon', () => {
    const r = collapseAllRule(['A', 'B', 'C'], ['B']);
    assert.strictEqual(r.action, 'collapse');
    assert.strictEqual(r.label, 'Collapse all');
    assert.strictEqual(r.icon, 'collapse-all');
    assert.deepStrictEqual([...r.next].sort(), ['A', 'B', 'C']);
    // Nothing collapsed is also "any expanded".
    assert.strictEqual(collapseAllRule(['A', 'B'], []).action, 'collapse');
  });

  test('collapse all (bw-wxtv): from all collapsed it expands every epic, with the Expand all label and icon', () => {
    const r = collapseAllRule(['A', 'B', 'C'], ['C', 'A', 'B']);
    assert.strictEqual(r.action, 'expand');
    assert.strictEqual(r.label, 'Expand all');
    assert.strictEqual(r.icon, 'expand-all');
    assert.deepStrictEqual(r.next, []);
  });

  test('collapse all (bw-wxtv): ids the view does not draw are kept, and an epic that appears later is expanded', () => {
    assert.deepStrictEqual([...collapseAllRule(['A'], ['Z']).next].sort(), ['A', 'Z']);
    assert.deepStrictEqual(collapseAllRule(['A'], ['A', 'Z']).next, ['Z']);
    // Collapse all names today's epics; D, which appears afterwards, is not in the list, so it is drawn expanded.
    const after = collapseAllRule(['A', 'B'], []).next;
    assert.ok(!after.includes('D'));
    assert.strictEqual(collapseAllRule(['A', 'B', 'D'], after).action, 'collapse', 'D is expanded, so the toggle still reads Collapse all');
  });
});
