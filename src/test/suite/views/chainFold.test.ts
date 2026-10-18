import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { FoldBead, FoldEdge, foldChains } from '../../../views/chainFold';
import { beadLayoutInputs, buildDependencyView } from '../../../views/dependencyViewModel';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');

// Same fixture dependencyLayout.test.ts uses (bw-uczr.2): its "rel" epic is an 18-step ladder, three of
// whose steps (rel12, rel13, rel18) also wait on another epic -- exactly the shape this bead's own
// description points at ("Release ladder's 17-step chain").
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js') as {
  complexScenario(): {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
};

function complexBeadLayoutInputs() {
  const { beads: rawBeads, deps } = complexScenario();
  const issues: Issue[] = rawBeads.map(
    (b) =>
      ({
        id: b.id,
        title: b.title,
        status: b.status ?? 'open',
        priority: Number(b.priority),
        issueType: b.type,
        acceptanceCriteria: b.acceptance ?? '',
        createdAt: '2026-10-09T00:00:00Z',
        updatedAt: '2026-10-09T00:00:00Z',
        ...(b.epic ? { parent: b.epic } : {}),
        ...(b.labels ? { labels: b.labels } : {}),
        dependencies: deps.filter((d) => d.id === b.id).map((d) => ({ dependsOnId: d.on, type: d.type })),
      }) as Issue,
  );
  const model = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
  return beadLayoutInputs(buildDependencyView(model));
}

function byId(beads: readonly FoldBead[]): Set<string> {
  return new Set(beads.map((b) => b.id));
}

function sortedEdges(edges: readonly FoldEdge[]): string[] {
  return edges.map((e) => `${e.from}>${e.to}`).sort();
}

/** A straight line a0 -> a1 -> ... -> aN-1, one epic, no branches: every member is 0-or-1 in, 0-or-1
 * out, the shape a chain's own open ends have (the Release ladder's rel07 has no open blocker,
 * rel24 nothing waiting on it, and the chain still folds end to end). */
function line(n: number, epic = 'g'): { beads: FoldBead[]; edges: FoldEdge[] } {
  const beads = Array.from({ length: n }, (_, i) => ({ id: `a${i}`, epic }));
  const edges = Array.from({ length: n - 1 }, (_, i) => ({ from: `a${i}`, to: `a${i + 1}` }));
  return { beads, edges };
}

/** b0 branches into b1 and x (two dependents); b1 -> b2 -> b3 is a straight run of 3; b3 and y both
 * feed b4 (two blockers). b0 and b4's own branching -- not a boundary with no edge at all -- is what
 * bounds the run, so it stays a run of 3 regardless of how an open end is treated. */
function branchedLine(epic = 'g'): { beads: FoldBead[]; edges: FoldEdge[] } {
  const beads = ['b0', 'b1', 'b2', 'b3', 'b4', 'x', 'y'].map((id) => ({ id, epic }));
  const edges = [
    { from: 'b0', to: 'b1' },
    { from: 'b0', to: 'x' },
    { from: 'b1', to: 'b2' },
    { from: 'b2', to: 'b3' },
    { from: 'b3', to: 'b4' },
    { from: 'y', to: 'b4' },
  ];
  return { beads, edges };
}

suite('chainFold: folding a long one-blocker-one-dependent run (bw-uczr.6)', () => {
  test('Release ladder folds end to end, including its own open ends', () => {
    const { beads, edges } = complexBeadLayoutInputs();
    assert.strictEqual(beads.filter((b) => b.epic === 'demo-rel').length, 18, 'premise: 18 open rel beads');

    const result = foldChains(beads, edges, { neverFold: () => false });
    const relChains = result.chains.filter((c) => c.epic === 'demo-rel');
    assert.deepStrictEqual(
      relChains.map((c) => [c.from, c.to, c.steps]),
      [['demo-rel07', 'demo-rel24', 18]],
      'rel12/13/18 each also wait on another epic, but that line is carried along rather than splitting the run',
    );

    const relOut = result.beads.filter((b) => b.epic === 'demo-rel').map((b) => b.id);
    assert.deepStrictEqual(relOut, ['chain:demo-rel07..demo-rel24']);
  });

  test('a bead that needs you splits the run at that bead', () => {
    const { beads, edges } = line(11); // a0 .. a10
    const withoutOverride = foldChains(beads, edges, { neverFold: () => false });
    assert.strictEqual(withoutOverride.chains.length, 1, 'premise: the whole run folds into one chain without an override');
    assert.deepStrictEqual(withoutOverride.chains[0].members, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10']);

    const result = foldChains(beads, edges, { neverFold: (id) => id === 'a5' });
    assert.deepStrictEqual(
      result.chains.map((c) => c.members),
      [
        ['a0', 'a1', 'a2', 'a3', 'a4'],
        ['a6', 'a7', 'a8', 'a9', 'a10'],
      ],
      'a5 needing you breaks the one 11-long run into two 5-long runs instead of one 11-long one',
    );
    assert.ok(byId(result.beads).has('a5'), 'a5 itself is never folded away');
    assert.ok(!byId(result.beads).has('a4') && !byId(result.beads).has('a6'), 'its neighbours are folded into their own side');
  });

  test('a run of 3 stays unfolded', () => {
    const { beads, edges } = branchedLine(); // b0 branches; b1-b2-b3 is a straight run of 3; b4 branches
    const result = foldChains(beads, edges, { neverFold: () => false });
    assert.strictEqual(result.chains.length, 0, 'a run of 3 is below the fold-in-4-or-more threshold');
    assert.deepStrictEqual(byId(result.beads), byId(beads));
    assert.deepStrictEqual(sortedEdges(result.edges), sortedEdges(edges));
  });

  test('unfolding (expanding every chain found) restores the original beads and edges', () => {
    const { beads, edges } = complexBeadLayoutInputs();
    const folded = foldChains(beads, edges, { neverFold: () => false });
    assert.ok(folded.chains.length > 0, 'premise: this fixture actually folds something');

    const expanded = new Set(folded.chains.map((c) => c.id));
    const restored = foldChains(beads, edges, { neverFold: () => false, expanded });

    assert.deepStrictEqual(restored.beads.map((b) => b.id).sort(), beads.map((b) => b.id).sort());
    assert.deepStrictEqual(sortedEdges(restored.edges), sortedEdges(edges));
    // chains is still reported (so the view knows a chain exists to re-collapse), only its members draw plain.
    assert.strictEqual(restored.chains.length, folded.chains.length);
  });
});
