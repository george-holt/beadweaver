import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { renderInbox } from '../../../views/inboxHtml';
import { buildInbox } from '../../../views/inboxModel';

const NOW = Date.parse('2026-10-03T12:00:00Z');
const bead = (id: string, over: Partial<Issue>): Issue => ({
  id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], updatedAt: '2026-10-03T11:59:00Z', ...over,
});

/** One fixture bead per category. */
const FIXTURES: Issue[] = [
  bead('bw-in', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } }),
  bead('bw-fl', { labels: ['dispatch-failed'], metadata: { failure_reason: 'verify: 2 failed' } }),
  bead('bw-mg', { labels: ['dispatch-needs-merge'], metadata: { summary: 'built it', git_branch: 'bead/bw-mg' } }),
  bead('bw-st', { labels: ['dispatch-running'], updatedAt: '2026-10-03T10:00:00Z' }),
  bead('bw-un', { status: 'closed', metadata: { merged_unverified: 'abc1234' } }),
];

suite('renderInbox', () => {
  test('every category is rendered from fixture beads: heading, bead id, title and detail', () => {
    const html = renderInbox(buildInbox(FIXTURES, NOW));
    for (const want of [
      'Needs input', 'bw-in', 'Title bw-in', 'Which port?',
      'Failed', 'bw-fl', 'verify: 2 failed',
      'Ready to merge', 'bw-mg', 'built it', 'bead/bw-mg',
      'Stalled', 'bw-st', 'no activity for 120 min',
      'Merged, acceptance criteria not confirmed', 'bw-un', 'abc1234',
    ]) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
  });

  test('empty categories say so; an entirely empty inbox says nothing needs attention', () => {
    const html = renderInbox(buildInbox([], NOW));
    assert.ok(html.includes('Nothing needs your attention'));
  });

  test('bead data is HTML-escaped and the page carries no script', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const html = renderInbox(buildInbox([bead('bw-x', { title: evil, labels: ['dispatch-needs-input'], metadata: { question: evil } })], NOW));
    assert.ok(!html.includes(evil));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!/<script/i.test(html));
  });
});
