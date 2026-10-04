import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildInbox } from '../../../views/inboxModel';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `T ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], updatedAt: '2026-10-03T11:59:00Z', ...over };
}

suite('buildInbox', () => {
  test('nothing needing attention: every category empty', () => {
    const inbox = buildInbox([bead('bw-a', { labels: ['dispatch-running'] }), bead('bw-b', { status: 'open' })]);
    assert.deepStrictEqual(inbox.map((c) => [c.kind, c.items.length]), [
      ['needs-input', 0], ['failed', 0], ['ready-to-merge', 0], ['stalled', 0], ['merged-unverified', 0],
    ]);
  });

  test('needs input carries the question from handoff metadata', () => {
    const inbox = buildInbox([bead('bw-q', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } })]);
    const [item] = inbox.find((c) => c.kind === 'needs-input')!.items;
    assert.strictEqual(item.id, 'bw-q');
    assert.strictEqual(item.detail, 'Which port?');
  });

  test('needs input with no question still lists the bead and says so', () => {
    const [item] = buildInbox([bead('bw-q', { labels: ['dispatch-needs-input'] })]).find((c) => c.kind === 'needs-input')!.items;
    assert.ok(/no question/i.test(item.detail));
  });

  test('failed carries the failure reason', () => {
    const [item] = buildInbox([bead('bw-f', { labels: ['dispatch-failed'], metadata: { failure_reason: 'verify: 2 tests failed' } })]).find((c) => c.kind === 'failed')!.items;
    assert.strictEqual(item.detail, 'verify: 2 tests failed');
  });

  test('ready to merge: dispatch-needs-merge, with the branch to open', () => {
    const [item] = buildInbox([bead('bw-m', { labels: ['dispatch-needs-merge'], metadata: { git_branch: 'bead/bw-m', summary: 'built it' } })]).find((c) => c.kind === 'ready-to-merge')!.items;
    assert.strictEqual(item.id, 'bw-m');
    assert.strictEqual(item.detail, 'built it');
    assert.strictEqual(item.branch, 'bead/bw-m');
  });

  test('stalled: a dispatch-running bead whose id the stall monitor reported', () => {
    const inbox = buildInbox([
      bead('bw-old', { labels: ['dispatch-running'] }),
      bead('bw-new', { labels: ['dispatch-running'] }),
      bead('bw-notrunning', { status: 'open' }),
    ], ['bw-old', 'bw-notrunning']);
    assert.deepStrictEqual(inbox.find((c) => c.kind === 'stalled')!.items.map((i) => i.id), ['bw-old']);
  });

  test('an old updated_at alone no longer stalls a bead: the monitor decides', () => {
    const inbox = buildInbox([bead('bw-a', { labels: ['dispatch-running'], updatedAt: '2020-01-01T00:00:00Z' })], []);
    assert.strictEqual(inbox.find((c) => c.kind === 'stalled')!.items.length, 0);
  });

  test('a stalled bead that also needs input is listed once, under needs input', () => {
    const inbox = buildInbox([bead('bw-a', { labels: ['dispatch-running', 'dispatch-needs-input'] })], ['bw-a']);
    assert.deepStrictEqual(inbox.map((c) => c.items.length), [1, 0, 0, 0, 0]);
  });

  test('merged but unverified: flagged by the merge watcher, whatever the status', () => {
    const [item] = buildInbox([bead('bw-u', { status: 'in_progress', metadata: { merged_unverified: 'abc1234' } })]).find((c) => c.kind === 'merged-unverified')!.items;
    assert.strictEqual(item.id, 'bw-u');
    assert.ok(item.detail.includes('abc1234'));
  });

  test('a bead appears in one category only; closed beads never appear except merged-unverified', () => {
    const inbox = buildInbox([bead('bw-c', { status: 'closed', labels: ['dispatch-failed'] })]);
    assert.strictEqual(inbox.flatMap((c) => c.items).length, 0);
  });
});
