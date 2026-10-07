import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildMergeReview, mergeAfterReview, reviewIfAwaitingMerge } from '../../../views/mergeReview';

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

suite('buildMergeReview: what Merge… shows before anything is queued (bw-rdcs.10)', () => {
  test('shows the handoff summary, the evidence per criterion, the verify result and the diff', () => {
    const t = buildMergeReview(issue(), 'diff --git a/x b/x\n+added');
    assert.match(t, /Added the thing and its tests\./);
    assert.match(t, /1\. It adds the thing\./);
    assert.match(t, /met.*src\/thing\.ts:3/);
    assert.match(t, /NOT met.*no test for the edge/);
    assert.match(t, /Verify: passed/);
    assert.match(t, /```diff\ndiff --git a\/x b\/x\n\+added\n```/);
  });

  test('a failed verify shows its reason; a missing handoff, verify or diff says so rather than showing nothing', () => {
    const failed = buildMergeReview(issue({ metadata: { verify: JSON.stringify({ passed: false, reason: 'tests red' }) } }), '');
    assert.match(failed, /Verify: FAILED.*tests red/);
    assert.match(failed, /No handoff summary/);
    assert.match(failed, /No evidence recorded/);
    assert.match(failed, /No changes/);
    assert.match(buildMergeReview(issue({ metadata: {} }), undefined), /No verify result/);
    assert.match(buildMergeReview(issue(), undefined), /diff could not be read/i);
  });

  test('a criterion with no evidence entry is listed as having none', () => {
    const t = buildMergeReview(issue({ metadata: { ac_evidence: '[]' } }), 'd');
    assert.match(t, /2\. It has tests\.\n\s+No evidence/);
  });
});

suite('mergeAfterReview: queues only on an explicit confirm', () => {
  const run = async (confirmed: boolean, ok = true) => {
    const calls: string[] = [];
    const r = await mergeAfterReview('bw-m', {
      review: async () => (ok ? { ok: true as const, text: 'T' } : { ok: false as const, message: 'not awaiting merge' }),
      show: async (t) => void calls.push(`show ${t}`),
      confirm: async () => (calls.push('confirm'), confirmed),
      merge: async () => (calls.push('merge'), { queued: true as const }),
    });
    return { calls, r };
  };

  test('review shown, then confirm, then merge', async () => {
    const { calls, r } = await run(true);
    assert.deepStrictEqual(calls, ['show T', 'confirm', 'merge']);
    assert.deepStrictEqual(r, { ok: true });
  });

  test('declining queues nothing', async () => {
    const { calls, r } = await run(false);
    assert.deepStrictEqual(calls, ['show T', 'confirm']);
    assert.deepStrictEqual(r, { ok: false, message: 'Not merged: you did not confirm' });
  });

  test('a bead that cannot be reviewed shows nothing, asks nothing and queues nothing', async () => {
    const { calls, r } = await run(true, false);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(r, { ok: false, message: 'not awaiting merge' });
  });
});

suite('reviewIfAwaitingMerge: the review is built from a fresh read at the click', () => {
  const backend = (i: Issue) => ({ show: async () => i }) as never;

  test('a Ready-to-merge bead is reviewed with the diff of the branch it records now', async () => {
    const asked: string[] = [];
    const r = await reviewIfAwaitingMerge(backend(issue()), 'bw-m', async (b) => (asked.push(b), 'D'));
    assert.deepStrictEqual(asked, ['bead/bw-m']);
    assert.ok(r.ok && r.text.includes('```diff\nD\n```'));
  });

  test('a bead that is no longer awaiting merge is refused with no diff read; an unreadable diff is shown as such, not hidden', async () => {
    let read = 0;
    const r = await reviewIfAwaitingMerge(backend(issue({ labels: ['dispatch-merging'] })), 'bw-m', async () => (read++, 'D'));
    assert.deepStrictEqual([r.ok, read], [false, 0]);
    const u = await reviewIfAwaitingMerge(backend(issue()), 'bw-m', async () => undefined);
    assert.ok(u.ok && /diff could not be read/i.test(u.text));
  });
});
