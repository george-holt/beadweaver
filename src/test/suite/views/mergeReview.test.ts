import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { buildMergeReview, mergeAfterReview, mergeConfirmText, reviewIfAwaitingMerge } from '../../../views/mergeReview';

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
  const run = async (choice: 'merge' | 'sendBack' | undefined, ok = true, note: string | null = 'fix the badge', reviewCount = 1) => {
    const calls: string[] = [];
    const r = await mergeAfterReview('bw-m', {
      review: async () => (ok ? { ok: true as const, text: 'T', reviewCount } : { ok: false as const, message: 'not awaiting merge' }),
      show: async (t) => void calls.push(`show ${t}`),
      confirm: async (_id, n) => (calls.push(`confirm ${n}`), choice),
      askNote: async () => (calls.push('askNote'), note ?? undefined),
      sendBack: async (_id, t) => (calls.push(`sendBack ${t}`), { resumed: true as const }),
      merge: async () => (calls.push('merge'), { queued: true as const }),
    });
    return { calls, r };
  };

  test('review shown, then confirm (told the [review] count), then merge', async () => {
    const { calls, r } = await run('merge');
    assert.deepStrictEqual(calls, ['show T', 'confirm 1', 'merge']);
    assert.deepStrictEqual(r, { ok: true });
  });

  test('declining offers Send back: the note entered reaches sendBack, nothing is queued', async () => {
    const { calls, r } = await run('sendBack');
    assert.deepStrictEqual(calls, ['show T', 'confirm 1', 'askNote', 'sendBack fix the badge']);
    assert.deepStrictEqual(r, { ok: true });
  });

  test('declining Send back (no note) changes nothing', async () => {
    const { calls, r } = await run('sendBack', true, null);
    assert.deepStrictEqual(calls, ['show T', 'confirm 1', 'askNote']);
    assert.deepStrictEqual(r, { ok: false, message: 'Not merged: you did not confirm' });
  });

  test('dismissing queues and sends back nothing', async () => {
    const { calls, r } = await run(undefined);
    assert.deepStrictEqual(calls, ['show T', 'confirm 1']);
    assert.deepStrictEqual(r, { ok: false, message: 'Not merged: you did not confirm' });
  });

  test('a bead that cannot be reviewed shows nothing, asks nothing and queues nothing', async () => {
    const { calls, r } = await run('merge', false);
    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(r, { ok: false, message: 'not awaiting merge' });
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

suite('buildMergeReview: Awaiting your review (bw-puwb.2)', () => {
  const rev = (over: Partial<Issue> = {}) =>
    issue({
      acceptanceCriteria: '1. It adds the thing.\n2. [review] The badge looks right.\n3. [review] The copy reads well.',
      metadata: {
        summary: 's',
        ac_evidence: JSON.stringify([
          { criterion: 1, met: true, evidence: 'src/thing.ts:3' },
          { criterion: 2, met: true, evidence: 'screenshot taken', review: 'docs/shot.png: judge the badge colour' },
          { criterion: 3, met: true, evidence: 'copy written', review: 'steps in docs/copy.md' },
        ]),
        git_branch: 'bead/bw-m',
      },
      ...over,
    });

  test('starts its criteria output with Awaiting your review listing each [review] criterion and its review text', () => {
    const t = buildMergeReview(rev(), 'D');
    const at = t.indexOf('Awaiting your review');
    assert.ok(at >= 0 && at < t.indexOf('Acceptance criteria and evidence'));
    const section = t.slice(at, t.indexOf('Acceptance criteria and evidence'));
    assert.match(section, /2\. \[review\] The badge looks right\.\n\s+Review: docs\/shot\.png: judge the badge colour/);
    assert.match(section, /3\. \[review\] The copy reads well\.\n\s+Review: steps in docs\/copy\.md/);
    assert.ok(!section.includes('It adds the thing'));
    assert.match(t, /1\. It adds the thing\.\n\s+met: src\/thing\.ts:3/);
  });

  test('a [review] criterion with no review pointer says so', () => {
    const t = buildMergeReview(rev({ metadata: { summary: 's' } }), 'D');
    assert.match(t, /Awaiting your review[\s\S]*2\. \[review\][\s\S]*No review pointer recorded/);
  });

  test('a bead without [review] criteria has no such section', () => {
    assert.ok(!buildMergeReview(issue(), 'D').includes('Awaiting your review'));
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
