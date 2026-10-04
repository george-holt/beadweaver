import * as assert from 'assert';
import { Queue } from '../../../views/queueModel';
import { renderQueue } from '../../../views/queueHtml';

const entry = (id: string, over: object = {}) => ({ id, title: `T ${id}`, priority: 1, effectivePriority: 1, unblocks: 0, why: 'P1, unblocks 0, 1 day old', ...over });

suite('renderQueue', () => {
  test('eligible beads appear in order with their why; ineligible ones with their reasons', () => {
    const q: Queue = {
      eligible: [entry('bw-a'), entry('bw-b', { why: 'P0 via bw-z, unblocks 3, 2 days old' })],
      ineligible: [{ ...entry('bw-c'), reasons: ['no acceptance criteria', 'carries the "draft" label'], flagged: true }],
    };
    const html = renderQueue(q);
    assert.ok(html.indexOf('bw-a') < html.indexOf('bw-b'));
    assert.ok(html.includes('P0 via bw-z, unblocks 3, 2 days old'));
    assert.ok(html.includes('no acceptance criteria') && html.includes('carries the &quot;draft&quot; label'));
    assert.ok(html.indexOf('bw-b') < html.indexOf('bw-c'));
  });

  test('bead text is escaped and the page has no script', () => {
    const html = renderQueue({ eligible: [entry('bw-a', { title: '<script>alert(1)</script>' })], ineligible: [] });
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
  });

  test('empty queue says so', () => {
    assert.ok(/nothing eligible/i.test(renderQueue({ eligible: [], ineligible: [] })));
  });
});
