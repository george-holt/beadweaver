import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildInbox, STALL_AFTER_MS } from '../../../views/inboxModel';

const NOW = Date.parse('2026-10-03T12:00:00Z');

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `T ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], updatedAt: '2026-10-03T11:59:00Z', ...over };
}

suite('buildInbox', () => {
  test('nothing needing attention: every category empty', () => {
    const inbox = buildInbox([bead('bw-a', { labels: ['dispatch-running'] }), bead('bw-b', { status: 'open' })], NOW);
    assert.deepStrictEqual(inbox.map((c) => [c.kind, c.items.length]), [
      ['needs-input', 0], ['failed', 0], ['ready-to-merge', 0], ['stalled', 0], ['merged-unverified', 0],
    ]);
  });

  test('needs input carries the question from handoff metadata', () => {
    const inbox = buildInbox([bead('bw-q', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } })], NOW);
    const [item] = inbox.find((c) => c.kind === 'needs-input')!.items;
    assert.strictEqual(item.id, 'bw-q');
    assert.strictEqual(item.detail, 'Which port?');
  });

  test('needs input with no question still lists the bead and says so', () => {
    const [item] = buildInbox([bead('bw-q', { labels: ['dispatch-needs-input'] })], NOW).find((c) => c.kind === 'needs-input')!.items;
    assert.ok(/no question/i.test(item.detail));
  });

  test('failed carries the failure reason', () => {
    const [item] = buildInbox([bead('bw-f', { labels: ['dispatch-failed'], metadata: { failure_reason: 'verify: 2 tests failed' } })], NOW).find((c) => c.kind === 'failed')!.items;
    assert.strictEqual(item.detail, 'verify: 2 tests failed');
  });

  test('ready to merge: dispatch-needs-merge, with the branch to open', () => {
    const [item] = buildInbox([bead('bw-m', { labels: ['dispatch-needs-merge'], metadata: { git_branch: 'bead/bw-m', summary: 'built it' } })], NOW).find((c) => c.kind === 'ready-to-merge')!.items;
    assert.strictEqual(item.id, 'bw-m');
    assert.strictEqual(item.detail, 'built it');
    assert.strictEqual(item.branch, 'bead/bw-m');
  });

  test('stalled: dispatch-running with no update for longer than the threshold', () => {
    const old = new Date(NOW - STALL_AFTER_MS - 1000).toISOString();
    const fresh = new Date(NOW - STALL_AFTER_MS + 60_000).toISOString();
    const inbox = buildInbox([
      bead('bw-old', { labels: ['dispatch-running'], updatedAt: old }),
      bead('bw-new', { labels: ['dispatch-running'], updatedAt: fresh }),
      bead('bw-nodate', { labels: ['dispatch-running'], updatedAt: undefined }),
    ], NOW);
    assert.deepStrictEqual(inbox.find((c) => c.kind === 'stalled')!.items.map((i) => i.id), ['bw-old']);
  });

  test('a stalled threshold can be overridden', () => {
    const inbox = buildInbox([bead('bw-a', { labels: ['dispatch-running'], updatedAt: new Date(NOW - 5000).toISOString() })], NOW, 1000);
    assert.strictEqual(inbox.find((c) => c.kind === 'stalled')!.items.length, 1);
  });

  test('merged but unverified: flagged by the merge watcher, whatever the status', () => {
    const [item] = buildInbox([bead('bw-u', { status: 'in_progress', metadata: { merged_unverified: 'abc1234' } })], NOW).find((c) => c.kind === 'merged-unverified')!.items;
    assert.strictEqual(item.id, 'bw-u');
    assert.ok(item.detail.includes('abc1234'));
  });

  test('a bead appears in one category only; closed beads never appear except merged-unverified', () => {
    const inbox = buildInbox([bead('bw-c', { status: 'closed', labels: ['dispatch-failed'] })], NOW);
    assert.strictEqual(inbox.flatMap((c) => c.items).length, 0);
  });
});
