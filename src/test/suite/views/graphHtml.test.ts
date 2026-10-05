import * as assert from 'assert';
import { buildGraph } from '../../../views/graphModel';
import { renderGraph } from '../../../views/graphHtml';
import { Issue } from '../../../backend/types';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `T ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

suite('renderGraph', () => {
  test('each node is drawn with its id and a state class and word, not colour alone', () => {
    const html = renderGraph(buildGraph([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-b')]));
    assert.match(html, /class="node state-running"[^>]*data-id="bw-a"/);
    assert.match(html, /class="node state-eligible"[^>]*data-id="bw-b"/);
    assert.ok(html.includes('>running<') && html.includes('>eligible<'));
  });

  test('a blocking edge is drawn; overlapping metadata.footprint draws no conflict connector, list or legend entry', () => {
    const html = renderGraph(
      buildGraph([
        bead('bw-a', { metadata: { footprint: '["src/x/**"]' } }),
        bead('bw-b', { dependencies: [{ dependsOnId: 'bw-a', type: 'blocks' }] }),
        bead('bw-c', { metadata: { footprint: '["src/x/y"]' } }),
      ]),
    );
    assert.match(html, /class="edge" data-from="bw-a" data-to="bw-b"/);
    assert.ok(!/conflict/i.test(html));
    assert.ok(!/footprint/i.test(html));
  });

  test('titles and globs are escaped and the page has no script', () => {
    const html = renderGraph(buildGraph([bead('bw-a', { title: '<img onerror=x>' })]));
    assert.ok(!html.includes('<img onerror'));
    assert.ok(!/<script/i.test(html));
  });

  test('an empty graph says so', () => {
    assert.ok(renderGraph(buildGraph([])).includes('No open beads'));
  });
});
