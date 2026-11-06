import * as assert from 'assert';
import type { Issue } from '../../backend/types';
import { buildLifecycle, reviewCriteriaHistory } from '../../gates/lifecycleModel';
import { renderGatesPage } from '../../views/gatesHtml';

/** bw-uvke.14: the Gates page shows how often each human entry was judged, and flags "never varied" candidates. */
const bead = (id: string, metadata: Record<string, unknown>): Issue => ({ id, title: id, status: 'closed', priority: 2, issueType: 'task', dependencies: [], metadata });
const approval = (criteria: number[], deferred?: Record<string, string>): string => JSON.stringify({ criteria, by: 'h', at: '2026-10-01T00:00:00Z', ...(deferred ? { deferred } : {}) });
const rejection = (criteria: number[]): string => JSON.stringify({ criteria, reason: 'no', by: 'h', at: '2026-10-02T00:00:00Z' });

const page = (beads: Issue[]): string => renderGatesPage(buildLifecycle(undefined, undefined, reviewCriteriaHistory(beads)));
/** The Review criteria row. */
const row = (html: string): string => {
  const from = html.indexOf('Review criteria');
  assert.ok(from >= 0);
  return html.slice(from, html.indexOf('</li>', from));
};

suite('gates: history', () => {
  test('five approvals and no rejections flag the entry as a candidate', () => {
    const r = row(page([bead('a', { review_approval: approval([1, 2, 3, 4, 5]) })]));
    assert.ok(r.includes('Judged 5 times: 5 approved, 0 rejected.'), r);
    assert.ok(r.includes('data-verdict="candidate"') && r.includes('Never varied in 5 judgments'), r);
    assert.ok(r.includes('evidence, not a change'), r);
  });

  test('a rejection means it is not a candidate', () => {
    const r = row(page([bead('a', { review_approval: approval([1, 2, 3, 4, 5]) }), bead('b', { review_rejection: rejection([1]) })]));
    assert.ok(r.includes('5 approved, 1 rejected'), r);
    assert.ok(!r.includes('candidate'), r);
  });

  test('a deferred criterion counts as a rejection', () => {
    const h = reviewCriteriaHistory([bead('a', { review_approval: approval([1, 2, 3], { '2': 'bw-x' }) })]);
    assert.deepStrictEqual([h.approvals, h.rejections, h.verdict], [2, 1, 'varied']);
  });

  test('fewer than three judgments says too few', () => {
    const r = row(page([bead('a', { review_approval: approval([1, 2]) })]));
    assert.ok(r.includes('data-verdict="too-few"') && r.includes('Too few judgments'), r);
    assert.ok(!r.includes('candidate'), r);
  });

  test('without a history the row shows none', () => {
    assert.ok(!renderGatesPage(buildLifecycle()).includes('Judged '));
  });
});
