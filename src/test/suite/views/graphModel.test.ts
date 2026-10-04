import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildGraph, GraphNode } from '../../../views/graphModel';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `T ${id}`,
    status: 'open',
    priority: 2,
    issueType: 'task',
    metadata: { footprint: `["src/${id}/**"]` },
    dependencies: [],
    ...over,
  };
}

const blocks = (...ids: string[]) => ids.map((dependsOnId) => ({ dependsOnId, type: 'blocks' }));
const node = (nodes: GraphNode[], id: string) => nodes.find((n) => n.id === id)!;

suite('buildGraph', () => {
  test('state: each lifecycle label maps to its state; closed beads are left out', () => {
    const all = [
      bead('bw-draft', { labels: ['draft'] }),
      bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-input', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
      bead('bw-fail', { status: 'in_progress', labels: ['dispatch-failed'] }),
      bead('bw-merge', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
      bead('bw-human', { status: 'in_progress', labels: ['dispatch-human'] }),
      bead('bw-open'),
      bead('bw-done', { status: 'closed' }),
    ];
    const g = buildGraph(all);
    assert.deepStrictEqual(
      g.nodes.map((n) => [n.id, n.state]),
      [
        ['bw-draft', 'draft'],
        ['bw-fail', 'failed'],
        ['bw-human', 'human'],
        ['bw-input', 'needs-input'],
        ['bw-merge', 'needs-merge'],
        ['bw-open', 'eligible'],
        ['bw-run', 'running'],
      ],
    );
  });

  test('an open bead with an open blocker is blocked; a closed blocker does not block', () => {
    const all = [
      bead('bw-a'),
      bead('bw-b', { dependencies: blocks('bw-a') }),
      bead('bw-done', { status: 'closed' }),
      bead('bw-c', { dependencies: blocks('bw-done') }),
    ];
    const g = buildGraph(all);
    assert.strictEqual(node(g.nodes, 'bw-b').state, 'blocked');
    assert.strictEqual(node(g.nodes, 'bw-c').state, 'eligible');
  });

  test('edges run blocker to waiter over open beads only, blocks type only', () => {
    const all = [
      bead('bw-a'),
      bead('bw-b', { dependencies: [...blocks('bw-a'), { dependsOnId: 'bw-p', type: 'parent-child' }] }),
      bead('bw-p', { issueType: 'epic' }),
      bead('bw-c', { dependencies: blocks('bw-gone') }),
    ];
    assert.deepStrictEqual(buildGraph(all).edges, [{ from: 'bw-a', to: 'bw-b' }]);
  });

  test('layers follow the longest blocking chain; a cycle does not hang', () => {
    const all = [
      bead('bw-a'),
      bead('bw-b', { dependencies: blocks('bw-a') }),
      bead('bw-c', { dependencies: blocks('bw-a', 'bw-b') }),
      bead('bw-x', { dependencies: blocks('bw-y') }),
      bead('bw-y', { dependencies: blocks('bw-x') }),
    ];
    const g = buildGraph(all);
    assert.deepStrictEqual([node(g.nodes, 'bw-a').layer, node(g.nodes, 'bw-b').layer, node(g.nodes, 'bw-c').layer], [0, 1, 2]);
    assert.strictEqual(g.nodes.length, 5);
  });

  test('conflicts: overlapping footprints between open beads, with the two globs; disjoint ones are not', () => {
    const all = [
      bead('bw-a', { metadata: { footprint: '["src/views/**"]' } }),
      bead('bw-b', { metadata: { footprint: '["src/views/graph*"]' } }),
      bead('bw-c', { metadata: { footprint: '["docs/**"]' } }),
      bead('bw-d', { status: 'closed', metadata: { footprint: '["src/views/**"]' } }),
      bead('bw-e', { metadata: undefined }),
    ];
    assert.deepStrictEqual(buildGraph(all).conflicts, [{ a: 'bw-a', b: 'bw-b', globs: ['src/views/**', 'src/views/graph*'] }]);
  });

  test('a node knows whether it has a conflict', () => {
    const all = [
      bead('bw-a', { metadata: { footprint: '["src/**"]' } }),
      bead('bw-b', { metadata: { footprint: '["src/x"]' } }),
      bead('bw-c', { metadata: { footprint: '["docs"]' } }),
    ];
    const g = buildGraph(all);
    assert.deepStrictEqual(g.nodes.map((n) => n.conflicts), [['bw-b'], ['bw-a'], []]);
  });
});
