import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { mergeAfterReview, mergeConfirmText, reviewIfAwaitingMerge } from '../../../views/mergeReview';

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: 'bw-m',
  title: 'Add the thing',
  status: 'in_progress',
  priority: 1,
  issueType: 'feature',
  dependencies: [],
  labels: ['dispatch-needs-merge'],
  acceptanceCriteria: '1. It adds the thing.\n2. It has tests.',
  metadata: {
    summary: 'Added the thing and its tests.',
    ac_evidence: JSON.stringify([
      { criterion: 1, met: true, evidence: 'src/thing.ts:3' },
      { criterion: 2, met: false, evidence: 'no test for the edge' },
    ]),
    verify: JSON.stringify({ passed: true, label: 'verified', at: '2026-10-07T00:00:00Z' }),
    git_branch: 'bead/bw-m',
  },
  ...over,
});

suite('mergeAfterReview: queues only on an explicit confirm', () => {
  const run = async (choice: 'merge' | 'sendBack' | undefined, ok = true, note: string | null = 'fix the badge', reviewCount = 1) => {
    const calls: string[] = [];
    const r = await mergeAfterReview('bw-m', {
      review: async () => (ok ? { ok: true as const, reviewCount } : { ok: false as const, message: 'not ready to merge' }),
      show: async (id) => void calls.push(`show ${id}`),
      confirm: async (_id, n) => (calls.push(`confirm ${n}`), choice),
      askNote: async () => (calls.push('askNote'), note ?? undefined),
      sendBack: async (_id, t) => (calls.push(`sendBack ${t}`), { resumed: true as const }),
      merge: async () => (calls.push('merge'), { queued: true as const }),
    });
    return { calls, r };
  };

  test('bead panel opened, then confirm (told the [review] count), then merge', async () => {
    const { calls, r } = await run('merge');
    assert.deepStrictEqual(calls, ['show bw-m', 'confirm 1', 'merge']);
    assert.deepStrictEqual(r, { ok: true });
  });

  test('declining offers Send back: the note entered reaches sendBack, nothing is queued', async () => {
    const { calls, r } = await run('sendBack');
    assert.deepStrictEqual(calls, ['show bw-m', 'confirm 1', 'askNote', 'sendBack fix the badge']);
    assert.deepStrictEqual(r, { ok: true });
  });

  test('declining Send back (no note) changes nothing', async () => {
    const { calls, r } = await run('sendBack', true, null);
    assert.deepStrictEqual(calls, ['show bw-m', 'confirm 1', 'askNote']);
    assert.deepStrictEqual(r, { ok: false, message: 'Not merged: you did not confirm' });
  });

  test('dismissing queues and sends back nothing', async () => {
    const { calls, r } = await run(undefined);
    assert.deepStrictEqual(calls, ['show bw-m', 'confirm 1']);
    assert.deepStrictEqual(r, { ok: false, message: 'Not merged: you did not confirm' });
  });

  test('a bead that cannot be reviewed shows nothing, asks nothing and queues nothing', async () => {
    const { calls, r } = await run('merge', false);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(r, { ok: false, message: 'not ready to merge' });
  });
});

suite('mergeConfirmText: the Merge... confirmation names the [review] count', () => {
  test('names the count when there are [review] criteria; unchanged without', () => {
    assert.match(mergeConfirmText('bw-m', 2), /Merging approves 2 \[review\] criteria/);
    assert.match(mergeConfirmText('bw-m', 1), /Merging approves 1 \[review\] criterion/);
    assert.strictEqual(
      mergeConfirmText('bw-m', 0),
      'Queue bw-m for the merge queue? It is re-checked on current main, squash-merged, pushed and closed.',
    );
  });
});

suite('reviewIfAwaitingMerge: a fresh read at the click decides whether the bead is reviewable', () => {
  const backend = (i: Issue) => ({ show: async () => i }) as never;

  test('a Ready-to-merge bead is reviewed, with its [review] criterion count', async () => {
    const r = await reviewIfAwaitingMerge(backend(issue()), 'bw-m');
    assert.deepStrictEqual(r, { ok: true, reviewCount: 0 });
  });

  test('counts [review] criteria', async () => {
    const r = await reviewIfAwaitingMerge(
      backend(issue({ acceptanceCriteria: '1. It adds the thing.\n2. [review] The badge looks right.' })),
      'bw-m',
    );
    assert.deepStrictEqual(r, { ok: true, reviewCount: 1 });
  });

  test('a bead that is no longer ready to merge is refused', async () => {
    const r = await reviewIfAwaitingMerge(backend(issue({ labels: ['dispatch-merging'] })), 'bw-m');
    assert.deepStrictEqual(r, { ok: false, message: 'bw-m is not ready to merge' });
  });
});
