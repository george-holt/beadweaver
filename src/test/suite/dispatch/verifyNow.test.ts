import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { recheckOutcome, VerifyNowFacts, verifyNowDecision, verifyNowHint } from '../../../dispatch/verifyNow';

/**
 * bw-eptd.11: Verify now is offered on every open bead, and what it does comes from one function, `verifyNowDecision`:
 * re-check a bead waiting on you or ready to merge (bw-eptd.7 AC6) and say how it came out, verify, leave a working
 * session alone, bring a session with nothing to re-check forward with why, or say why there is nothing to do. Trigger
 * case: bw-apqe, dispatch-waiting / checks-failed, whose handoff (22:11:25Z) was rejected as "from an earlier attempt" by
 * a verify (06:36:59Z) that postdates it, so it was not owed a verify and Verify now was simply missing.
 */

const SESSION = '57f04559-06eb-4a8e-b5c6-780b9b201d7d';
const HANDOFF_AT = '2026-10-24T22:11:25Z';
const VERIFIED_AT = '2026-10-25T06:36:59Z';
const REJECTED = 'handoff_at 2026-10-24T22:11:25Z is from an earlier attempt (session started 2026-10-24T22:11:52Z)';
const REJECTED_RECORD = JSON.stringify({ passed: false, label: 'dispatch-waiting', reason: REJECTED, checks: [], at: VERIFIED_AT });

function bead(labels: string[], meta: Record<string, unknown> = {}, over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/wt/bw-x', dispatch_session: SESSION, ...meta },
    ...over,
  };
}

/** bw-apqe as it was on 2026-10-25: waiting on a failed check, its only handoff already verified and rejected. */
const APQE = bead(['dispatch-waiting'], { waiting_reason: 'checks-failed', handoff_at: HANDOFF_AT, verify: REJECTED_RECORD });

const facts = (state: VerifyNowFacts['state'], over: Partial<VerifyNowFacts> = {}): VerifyNowFacts => ({ state, endedNoHandoff: false, sessionWaiting: false, ...over });

suite('verifyNowDecision: what Verify now does, per bead (bw-eptd.11)', () => {
  test('bw-apqe (waiting, its handoff older than its last verify) and a ready-to-merge bead are re-checked as they stand (bw-eptd.7 AC6)', () => {
    assert.deepStrictEqual(verifyNowDecision(APQE, facts('failed')), { kind: 'recheck' });
    assert.deepStrictEqual(verifyNowDecision(bead(['dispatch-needs-merge'], { handoff_at: HANDOFF_AT, verify: JSON.stringify({ passed: true, at: VERIFIED_AT }) }), facts('awaiting-merge')), { kind: 'recheck' });
    assert.deepStrictEqual(verifyNowDecision(APQE, facts('in-session', { sessionWaiting: true })), { kind: 'recheck' }, 'waiting at its prompt: still a re-check, no session touched');
    assert.match(verifyNowHint({ kind: 'recheck' }), /re-checks its current handoff and branch, with no session/);
  });

  test('a re-check is then explained from the bead read back: passed, or still waiting with verify.reason', () => {
    assert.strictEqual(recheckOutcome(bead(['dispatch-needs-merge'], { verify: JSON.stringify({ passed: true, at: VERIFIED_AT }) })), `bw-x re-checked at ${VERIFIED_AT}: passed, ready to merge`);
    assert.strictEqual(recheckOutcome(APQE), `bw-x re-checked at ${VERIFIED_AT}: still waiting on the user, rejected: ${REJECTED}`);
  });

  test('AC2: owed a verify (a handoff since the last verify) or ended without a handoff: verify', () => {
    const owed = bead(['dispatch-running'], { handoff_at: '2026-10-25T07:00:00Z', verify: JSON.stringify({ passed: false, at: VERIFIED_AT }) });
    assert.deepStrictEqual(verifyNowDecision(owed, facts('session-lost')), { kind: 'verify' });
    assert.deepStrictEqual(verifyNowDecision(bead(['dispatch-running']), facts('session-lost', { endedNoHandoff: true })), { kind: 'verify' });
    assert.deepStrictEqual(verifyNowDecision(bead(['dispatch-retrying']), facts('retrying', { endedNoHandoff: true })), { kind: 'verify' });
  });

  test('AC2: a bead the model saw ended, re-read as no longer running or retrying, is not verified on that stale flag', () => {
    const d = verifyNowDecision(bead(['dispatch-merging']), facts('session-lost', { endedNoHandoff: true }));
    assert.strictEqual(d.kind, 'none');
  });

  test('AC3: a live session that is working is left alone, with the reason', () => {
    for (const [labels, state] of [[['dispatch-running'], 'in-session'], [['dispatch-retrying'], 'retrying']] as const) {
      const d = verifyNowDecision(bead([...labels]), facts(state));
      assert.strictEqual(d.kind, 'working', state);
      assert.match(d.kind === 'working' ? d.reason : '', /bw-x's session is still working; verify runs on its own when it hands off/);
    }
  });

  test('AC4: a session with nothing to re-check (session-lost, its handoff already verified) is brought forward with a prompt naming both timestamps and verify.reason', () => {
    const d = verifyNowDecision(bead(['dispatch-running'], { handoff_at: HANDOFF_AT, verify: REJECTED_RECORD }), facts('session-lost'));
    assert.strictEqual(d.kind, 'resume');
    const prompt = d.kind === 'resume' ? d.prompt : '';
    assert.ok(prompt.includes(HANDOFF_AT) && prompt.includes(VERIFIED_AT) && prompt.includes(REJECTED), prompt);
    assert.match(prompt, /^Verify now was requested, but the agent's last handoff \(2026-10-24T22:11:25Z\) was already verified at 2026-10-25T06:36:59Z and rejected: /);
    assert.match(prompt, /If the work is complete and committed, the agent re-submits its handoff; otherwise it says what is missing\.$/);
    assert.ok(d.kind === 'resume' && d.reason.includes(VERIFIED_AT) && d.reason.includes(REJECTED), 'the notification carries the same reason');
  });

  test('AC4: a session that has written no handoff yet is told so', () => {
    const d = verifyNowDecision(bead(['dispatch-running']), facts('session-lost'));
    assert.strictEqual(d.kind, 'resume');
    assert.match(d.kind === 'resume' ? d.prompt : '', /has not written a handoff yet/);
  });

  test('AC5: nothing to verify, re-check or resume: a notification with the specific reason', () => {
    const cases: [string, Issue, VerifyNowFacts | undefined, RegExp][] = [
      ['never dispatched', bead([], {}, { status: 'open', metadata: {} }), facts('ready'), /never dispatched/],
      ['no worktree', bead(['dispatch-waiting'], { waiting_reason: 'checks-failed', git_worktree_path: undefined }), facts('failed'), /records no git_worktree_path/],
      ['closed', bead(['dispatch-running'], {}, { status: 'closed' }), undefined, /is closed/],
      ['held', bead(['dispatch-waiting', 'hold'], { waiting_reason: 'checks-failed' }), facts('failed'), /on hold/],
      ['verifying', bead(['dispatch-verifying']), facts('verifying'), /verify is already running/],
      ['merging', bead(['dispatch-merging']), facts('merging'), /merge queue/],
      ['queued', bead(['dispatch-queued']), facts('queued'), /waiting for a session slot/],
      ['outside (claimed by hand)', bead([], {}, { metadata: {} }), facts('outside'), /held by a user/],
      ['no recorded session', bead(['dispatch-running'], { dispatch_session: undefined }), facts('session-lost'), /no dispatched session to resume/],
    ];
    for (const [name, issue, f, want] of cases) {
      const d = verifyNowDecision(issue, f);
      assert.strictEqual(d.kind, 'none', name);
      assert.match(d.kind === 'none' ? d.reason : '', want, name);
      assert.ok(d.kind === 'none' && d.reason.startsWith('bw-x '), `${name}: names the bead`);
    }
  });
});
