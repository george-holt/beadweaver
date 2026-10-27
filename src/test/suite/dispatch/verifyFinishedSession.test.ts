import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_DISPATCH_STARTED_AT, META_HANDOFF_AT } from '../../../dispatch/conventions';
import { retryFailedVerify } from '../../../dispatch/retry';
import { VerifyBackend } from '../../../dispatch/verify';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';

// Moved from src/test/integration/verifyWorkspace.test.ts (bw-ebra): every fake here is in-memory, so it runs with the
// extension tests the merge gate runs. In the integration file, bw-eptd.3 and bw-eptd.6 changed verify's labels and
// merged with 8 of these tests red, because nothing gating ran them.
suite('verifyFinishedSession', () => {
  function bead(labels: string[], meta: Record<string, unknown> = {}): Issue {
    return {
      id: 'bw-x',
      title: 'x',
      status: 'in_progress',
      priority: 1,
      issueType: 'task',
      acceptanceCriteria: 'It works',
      labels,
      dependencies: [],
      metadata: { git_worktree_path: '/wt', ...meta },
    };
  }
  function backendOf(issue: Issue): VerifyBackend {
    return {
      async show() {
        return JSON.parse(JSON.stringify(issue));
      },
      async relabel(_id, add, remove) {
        issue.labels = [...(issue.labels ?? []).filter((x) => x !== add && !remove.includes(x)), add];
      },
      async setMetadata(_id, k, v) {
        issue.metadata = { ...issue.metadata, [k]: v };
      },
      async unsetMetadata(_id, k) {
        const rest = { ...issue.metadata };
        delete rest[k];
        issue.metadata = rest;
      },
    };
  }
  const ws ={ changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) };

  test('a dispatch-running bead is verified and its label set', async () => {
    const issue = bead(['dispatch-running'], { outcome: 'blocked', summary: 'stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  test('bw-rzuv.5: a bead already dispatch-verifying (the host died mid-verify) is verified again and the label swapped for the result', async () => {
    const issue = bead(['dispatch-verifying'], { outcome: 'blocked', summary: 'stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  test('bw-vczt.2: dispatch-verifying replaces dispatch-running, then the result label replaces it, each in one write: exactly one dispatch-* label after every write (bw-yyag)', async () => {
    const issue = bead(['dispatch-running'], { outcome: 'blocked', summary: 'stuck' });
    const backend = backendOf(issue);
    const steps: string[] = [];
    const dispatchLabelCount = () => (issue.labels ?? []).filter((x) => x.startsWith('dispatch-')).length;
    const recording: VerifyBackend = {
      ...backend,
      async relabel(id, add, remove) {
        await backend.relabel(id, add, remove);
        steps.push(`${add} for ${remove.join(',')}`);
        assert.strictEqual(dispatchLabelCount(), 1, `after relabel to ${add}: ${issue.labels}`);
      },
    };
    const r = await verifyFinishedSession('bw-x', recording, () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.deepStrictEqual(steps, ['dispatch-verifying for dispatch-running', 'dispatch-waiting for dispatch-verifying']);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  test('bw-vczt.2: the same swap from dispatch-retrying', async () => {
    const issue = bead(['dispatch-retrying'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' });
    const steps: string[] = [];
    const backend = backendOf(issue);
    const recording: VerifyBackend = {
      ...backend,
      async relabel(id, add, remove) {
        await backend.relabel(id, add, remove);
        steps.push(`${add} for ${remove.join(',')}`);
      },
    };
    const r = await verifyFinishedSession('bw-x', recording, () => passingWs, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(steps, ['dispatch-verifying for dispatch-retrying', 'dispatch-needs-merge for dispatch-verifying']);
  });

  for (const label of ['dispatch-human', 'dispatch-needs-merge', 'dispatch-failed', 'dispatch-needs-input']) {
    test(`not dispatch-running (${label}): left alone`, async () => {
      const issue = bead([label], { outcome: 'done' });
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
      assert.strictEqual(r, undefined);
      assert.deepStrictEqual(issue.labels, [label]);
      assert.strictEqual(issue.metadata?.verify, undefined);
    });
  }

  test('no worktree path on the bead: throws and does not touch labels', async () => {
    const issue = bead(['dispatch-running'], { git_worktree_path: undefined, outcome: 'done' });
    await assert.rejects(verifyFinishedSession('bw-x', backendOf(issue), () => undefined, ['npm test']), /worktree/i);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
  });

  // bw-rdcs.19's dispatch-submitted suite was removed here: bw-eptd.6 retired the label (Submit now hands off into the
  // one lifecycle), so verify no longer starts from it. A bead still carrying it is migrated by reconcile R10, covered
  // by reconcile.test.ts 'reconcileBead R10 migrate-manual (bw-eptd.6)' and reconciler.test.ts 'a migrated
  // dispatch-submitted bead, its handoff fresh, is then verified by R1'.

  test('a bead still on the legacy dispatch-retrying label (its resumed session just exited) is verified too (bw-rdcs.5, bw-eptd.4)', async () => {
    const issue = bead(['dispatch-retrying'], { outcome: 'blocked', summary: 'still stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  const SESSION = '11111111-2222-4333-8444-555555555555';
  const failingWs = { ...ws, run: async () => ({ exitCode: 1, output: '2 failing' }) };
  const passingWs = { ...ws, run: async () => ({ exitCode: 0, output: '9 passing' }) };
  const doneBead = () => bead(['dispatch-running'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', dispatch_session: SESSION });
  /** No live session (bw-eptd.4): each retry resumes the ended one in a hidden terminal, recorded in `started`. */
  const retryDeps = (issue: Issue, started: string[], budget: number) => ({
    backend: backendOf(issue),
    message: async () => ({ sent: false as const, reason: 'no-session' as const, message: 'none' }),
    openTerminal: (_id: string, command: string) => void started.push(command),
    retries: () => budget,
    permissionFlags: () => '',
  });

  test('chain: fail -> retry -> the resumed session fixes it -> ready to merge, count 1 (bw-rdcs.5 AC1, AC4)', async () => {
    const issue = doneBead();
    const started: string[] = [];
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual((await retryFailedVerify('bw-x', retryDeps(issue, started, 1))).retried, true);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.match(started[0], /--resume 11111111-2222-4333-8444-555555555555 ".*2 failing/);
    // The stub openTerminal runs no session; a real resumed session writes its own handoff, so stamp
    // handoff_at after the retry's dispatch_started_at (bw-krsy staleHandoff).
    const resumedAt = Date.parse(String(issue.metadata?.[META_DISPATCH_STARTED_AT]));
    await backendOf(issue).setMetadata('bw-x', META_HANDOFF_AT, new Date(resumedAt + 1000).toISOString());
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => passingWs, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    assert.strictEqual(issue.metadata?.dispatch_retry_count, '1');
  });

  test('chain: fail -> retry -> fails again -> Waiting on you (checks-failed, no second retry) (bw-rdcs.5 AC2, bw-eptd.4)', async () => {
    const issue = doneBead();
    const started: string[] = [];
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    await retryFailedVerify('bw-x', retryDeps(issue, started, 1));
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    const again = await retryFailedVerify('bw-x', retryDeps(issue, started, 1));
    assert.strictEqual(again.retried === false && again.reason, 'budget-spent');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
    assert.strictEqual(started.length, 1);
  });
});
