import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { applyRevertReturn, reconcileBead, ReconcileFacts, releaseHold, RevertReturnBackend, revertReturns } from '../../../dispatch/reconcile';
import { InFlightGuard, Reconciler, ReconcilerPorts } from '../../../dispatch/reconciler';

const GRACE = 120_000;

function bead(labels: string[], over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-a',
    title: 'a',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels,
    dependencies: [],
    metadata: { outcome: 'done', git_worktree_path: 'C:/wt/bw-a' },
    ...over,
  };
}

/** Not live since `NOW - 5 min`, nothing in flight: past grace. */
const NOW = 1_000_000_000;
function facts(over: Partial<ReconcileFacts> = {}): ReconcileFacts {
  return { live: false, verifyInFlight: false, notLiveSinceMs: NOW - 5 * 60_000, now: NOW, graceMs: GRACE, ...over };
}

const HANDOFF_AT = '2026-10-08T10:05:00.000Z';
const VERIFY_AT = '2026-10-08T10:01:00.000Z';
const verifyAt = (at: string) => JSON.stringify({ passed: false, at });

suite('reconcileBead R1 verify-handoff: the fresh-handoff rule (bw-eptd.6)', () => {
  const fresh = (labels: string[], over: Record<string, unknown> = {}) =>
    bead(labels, { metadata: { outcome: 'done', git_worktree_path: 'C:/wt', handoff_at: HANDOFF_AT, verify: verifyAt(VERIFY_AT), ...over } });

  for (const label of ['dispatch-running', 'dispatch-waiting', 'dispatch-needs-merge']) {
    test(`${label} with handoff_at after the last verify record: auto, live or not`, () => {
      for (const live of [false, true]) {
        const p = reconcileBead(fresh([label]), facts({ live }));
        assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'auto' }, `live=${live}`);
      }
    });
  }

  test('a bead still on dispatch-retrying is migrated to dispatch-running first, live or not, fresh handoff or not (bw-eptd.4 AC3)', () => {
    for (const live of [false, true]) {
      for (const b of [bead(['dispatch-retrying'], { metadata: { git_worktree_path: 'C:/wt' } }), fresh(['dispatch-retrying'])]) {
        const p = reconcileBead(b, facts({ live }));
        assert.deepStrictEqual({ kind: p.kind, mode: p.mode, relabel: p.relabel }, { kind: 'migrate-retrying', mode: 'auto', relabel: { to: 'dispatch-running', from: ['dispatch-retrying'] } });
      }
    }
  });

  test('no verify record at all: a handoff is fresh', () => {
    const p = reconcileBead(fresh(['dispatch-running'], { verify: undefined }), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'auto' });
  });

  for (const outcome of ['done', 'blocked', 'needs-input']) {
    test(`outcome ${outcome}: verified the same way (verify decides what the outcome means)`, () => {
      assert.strictEqual(reconcileBead(fresh(['dispatch-running'], { outcome }), facts()).mode, 'auto');
    });
  }

  test('handoff_at at or before the verify record: not fresh, so no verify', () => {
    for (const at of [VERIFY_AT, '2026-10-08T09:00:00.000Z']) {
      assert.notStrictEqual(reconcileBead(fresh(['dispatch-waiting'], { handoff_at: at }), facts()).kind, 'verify-handoff', at);
    }
  });

  test('an unparseable verify record or handoff_at is not fresh', () => {
    assert.notStrictEqual(reconcileBead(fresh(['dispatch-waiting'], { verify: 'not json' }), facts()).kind, 'verify-handoff');
    assert.notStrictEqual(reconcileBead(fresh(['dispatch-waiting'], { handoff_at: 'garbage' }), facts()).kind, 'verify-handoff');
  });

  test('a verify in flight in this window: skip, and the reason says so', () => {
    const p = reconcileBead(fresh(['dispatch-running']), facts({ verifyInFlight: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'skip' });
    assert.match(p.reason, /in flight/);
  });

  test('within grace, or never seen: skip; exactly at grace: auto', () => {
    assert.match(reconcileBead(fresh(['dispatch-running']), facts({ notLiveSinceMs: NOW - GRACE + 1 })).reason, /within grace/);
    assert.match(reconcileBead(fresh(['dispatch-running']), facts({ notLiveSinceMs: undefined })).reason, /within grace/);
    assert.strictEqual(reconcileBead(fresh(['dispatch-running']), facts({ notLiveSinceMs: NOW - GRACE })).mode, 'auto');
  });

  test('no worktree recorded: not owed a verify', () => {
    assert.notStrictEqual(reconcileBead(fresh(['dispatch-waiting'], { git_worktree_path: undefined }), facts()).kind, 'verify-handoff');
  });

  test('the merge queue\'s and the wait queue\'s states are never verified', () => {
    for (const label of ['dispatch-merging', 'dispatch-queued']) {
      assert.notStrictEqual(reconcileBead(fresh([label]), facts()).kind, 'verify-handoff', label);
    }
  });

  test('dispatch-verifying (a verify cut off mid-run, bw-rzuv.5): auto past the grace, even with a stale handoff and a live session', () => {
    const p = reconcileBead(fresh(['dispatch-verifying'], { handoff_at: '2026-10-08T09:00:00.000Z' }), facts({ live: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'auto' });
    assert.match(p.reason, /no verify in flight in this window/);
    assert.strictEqual(reconcileBead(fresh(['dispatch-verifying']), facts({ verifyInFlight: true })).mode, 'skip');
  });

  test('verify starts at once: dispatch-verifying is auto within the grace and when never seen before (bw-xncg.2)', () => {
    for (const notLiveSinceMs of [NOW, undefined]) {
      const p = reconcileBead(fresh(['dispatch-verifying']), facts({ notLiveSinceMs }));
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'auto' }, String(notLiveSinceMs));
    }
  });

  test('verify claim: another window\'s claim younger than verifyStartMs skips; older, or answered by a result since, or this window\'s own, does not (bw-xncg.2)', () => {
    const START = 60_000;
    const claim = (window: string, atMs: number) => JSON.stringify({ window, at: new Date(atMs).toISOString() });
    const f = facts({ notLiveSinceMs: NOW, windowId: 'me', verifyStartMs: START });
    // No verify record unless a case gives one: `fresh`'s own is dated 2026, long after NOW.
    const mode = (meta: Record<string, unknown>) => reconcileBead(fresh(['dispatch-verifying'], { verify: undefined, ...meta }), f).mode;
    assert.strictEqual(mode({ verify_claim: claim('other', NOW - START + 1) }), 'skip', 'live claim');
    assert.strictEqual(mode({ verify_claim: claim('other', NOW - START) }), 'auto', 'stale claim is taken over');
    assert.strictEqual(mode({ verify_claim: claim('me', NOW - 1) }), 'auto', 'own claim');
    assert.strictEqual(mode({ verify_claim: claim('other', NOW - 1000), verify: JSON.stringify({ at: new Date(NOW - 999).toISOString() }) }), 'auto', 'answered claim');
    assert.strictEqual(mode({ verify_claim: 'not json' }), 'auto', 'malformed claim');
    assert.strictEqual(reconcileBead(fresh(['dispatch-verifying'], { verify: undefined, verify_claim: claim('other', NOW - 1) }), facts({ notLiveSinceMs: NOW })).mode, 'auto', 'claims not honoured without verifyStartMs');
  });

  test('could not start: dispatch-verifying with no git_worktree_path is moved to dispatch-waiting (checks-failed) with the reason (bw-xncg.2)', () => {
    const p = reconcileBead(fresh(['dispatch-verifying', 'pool:x'], { git_worktree_path: undefined }), facts({ notLiveSinceMs: undefined }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-cannot-start', mode: 'auto' });
    assert.deepStrictEqual(p.relabel?.from, ['dispatch-verifying']);
    assert.strictEqual(p.relabel?.to, 'dispatch-waiting');
    assert.strictEqual(p.relabel?.waitingReason, 'checks-failed');
    assert.match(String(p.relabel?.failureReason), /^verification could not start: /);
    assert.strictEqual(reconcileBead(fresh(['dispatch-verifying', 'hold'], { git_worktree_path: undefined }), facts()).kind, 'none', 'held');
  });

  test('closed bead: nothing', () => {
    const p = reconcileBead(bead(['dispatch-running'], { status: 'closed' }), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'none', mode: 'skip' });
  });
});

suite('reconcileBead R1b verify-lost-session: the offer (bw-rzuv.3)', () => {
  const stale = (labels: string[], over: Record<string, unknown> = {}) => bead(labels, { metadata: { git_worktree_path: 'C:/wt', ...over } });

  for (const label of ['dispatch-running']) {
    test(`${label}, not live past the grace, no fresh handoff: offered, never applied`, () => {
      for (const meta of [{}, { outcome: 'done', handoff_at: '2026-10-08T09:00:00.000Z', verify: verifyAt(VERIFY_AT) }]) {
        const p = reconcileBead(stale([label], meta), facts());
        assert.deepStrictEqual({ kind: p.kind, mode: p.mode, reason: p.reason }, { kind: 'verify-lost-session', mode: 'offer', reason: 'session ended without a fresh handoff' });
      }
    });
  }

  test('live, in-flight and in-grace beads are not offered', () => {
    const b = stale(['dispatch-running']);
    assert.match(reconcileBead(b, facts({ live: true })).reason, /live/);
    assert.match(reconcileBead(b, facts({ verifyInFlight: true })).reason, /in flight/);
    assert.match(reconcileBead(b, facts({ notLiveSinceMs: NOW - 1 })).reason, /within grace/);
  });
});

suite('reconcileBead R8b merge-fix-idle: a merge-fix session that ends its turn with no handoff (bw-cbqz.4)', () => {
  const fix = (over: Record<string, unknown> = {}, labels = ['dispatch-running']) =>
    bead(labels, { metadata: { git_worktree_path: 'C:/wt/bw-a', outcome: 'done', handoff_at: '2026-10-08T09:00:00.000Z', verify: verifyAt('2026-10-08T09:30:00.000Z'), merge_fix_count: 1, dispatch_started_at: '2026-10-08T10:00:00.000Z', ...over } });
  const idle = (over: Partial<ReconcileFacts> = {}) => facts({ live: true, sessionStopped: true, lastReply: 'Test-slot contention, not a code break: re-queue the merge.', ...over });

  test('AC1/AC2: running, merge-fix spent, session idle past the grace, no handoff since it started: Waiting on you with the reply as the reason', () => {
    const p = reconcileBead(fix(), idle());
    assert.strictEqual(p.kind, 'merge-fix-idle');
    assert.strictEqual(p.mode, 'auto');
    assert.deepStrictEqual(p.relabel, {
      to: 'dispatch-waiting',
      from: ['dispatch-running'],
      waitingReason: 'checks-failed',
      failureReason: 'The merge-fix session ended without a new handoff; its last reply: Test-slot contention, not a code break: re-queue the merge.',
    });
  });

  test('no reply to quote: the reason still says the session ended without a handoff', () => {
    const p = reconcileBead(fix(), idle({ lastReply: undefined }));
    assert.strictEqual(p.relabel?.failureReason, 'The merge-fix session ended without a new handoff');
  });

  test('a long reply is bounded', () => {
    const p = reconcileBead(fix(), idle({ lastReply: 'x'.repeat(5000) }));
    assert.ok((p.relabel?.failureReason ?? '').length < 700);
  });

  test('not when the session handed off since it started (AC3: that handoff goes through verify as before)', () => {
    const p = reconcileBead(fix({ handoff_at: '2026-10-08T10:05:00.000Z', verify: verifyAt('2026-10-08T09:30:00.000Z') }), idle());
    assert.strictEqual(p.kind, 'verify-handoff');
  });

  test('not while the session is working or has not been idle for the grace (sessionStopped unset)', () => {
    assert.notStrictEqual(reconcileBead(fix(), idle({ sessionStopped: false })).kind, 'merge-fix-idle');
  });

  test('not for a bead that never had a merge fix (a first session idling is bw-dxyw\'s session-stopped, the human continues it)', () => {
    assert.notStrictEqual(reconcileBead(fix({ merge_fix_count: undefined }), idle()).kind, 'merge-fix-idle');
    assert.notStrictEqual(reconcileBead(fix({ merge_fix_count: 0 }), idle()).kind, 'merge-fix-idle');
  });

  test('not for a held bead, nor one not running', () => {
    assert.strictEqual(reconcileBead(fix({}, ['dispatch-running', 'hold']), idle()).kind, 'none');
    assert.notStrictEqual(reconcileBead(fix({}, ['dispatch-waiting']), idle()).kind, 'merge-fix-idle');
  });
});

suite('reconcileBead R10 migrate-manual (bw-eptd.6)', () => {
  for (const label of ['dispatch-human', 'dispatch-submitted']) {
    test(`${label}: relabelled dispatch-running in one write`, () => {
      const p = reconcileBead(bead([label]), facts());
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode, relabel: p.relabel }, { kind: 'migrate-manual', mode: 'auto', relabel: { to: 'dispatch-running', from: [label] } });
    });
  }

  test('a legacy label beside dispatch-running is removed by the same rule', () => {
    const p = reconcileBead(bead(['dispatch-running', 'dispatch-human']), facts());
    assert.deepStrictEqual(p.relabel, { to: 'dispatch-running', from: ['dispatch-human'] });
  });

  test('held: never migrated while held', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-human', 'hold']), facts()).kind, 'none');
  });

  test('open + dispatch-submitted: R2 fixes the status first', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-submitted'], { status: 'open' }), facts()).kind, 'status-matches-label');
  });

  test('open + only dispatch-human: migrated to dispatch-running (R2 then makes it in_progress)', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-human'], { status: 'open' }), facts()).kind, 'migrate-manual');
  });
});

suite('reconcileBead R2status-matches-label', () => {
  for (const label of ['running', 'retrying', 'needs-input', 'failed', 'needs-merge', 'merging', 'queued', 'submitted']) {
    test(`open + dispatch-${label}: auto in_progress`, () => {
      const p = reconcileBead(bead([`dispatch-${label}`], { status: 'open' }), facts({ live: true }));
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'status-matches-label', mode: 'auto' });
    });
  }

  test('in_progress + dispatch-merging: never any action', () => {
    const p = reconcileBead(bead(['dispatch-merging']), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'none', mode: 'skip' });
  });

  test('open with no dispatch label: nothing', () => {
    assert.strictEqual(reconcileBead(bead([], { status: 'open' }), facts()).mode, 'skip');
  });

  test('open + dispatch-cleanup-pending (not a held label): nothing', () => {
    const p = reconcileBead(bead(['dispatch-cleanup-pending'], { status: 'open' }), facts());
    assert.strictEqual(p.kind, 'none');
  });
});

suite('reconcileBead R3 retry-cleanup (bw-rzuv.4)', () => {
  const closed = (over: Partial<Issue> = {}) =>
    bead(['dispatch-cleanup-pending'], { status: 'closed', metadata: { merged_commit: 'abc123', git_worktree_path: 'C:/wt/bw-a', git_branch: 'bead/bw-a' }, ...over });
  const ready = { mergedOnMain: true, worktreeDirty: false, queueBusy: false };

  test('closed, cleanup-pending, merged_commit on main, clean, queue idle: auto', () => {
    const p = reconcileBead(closed(), facts(ready));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'retry-cleanup', mode: 'auto' });
  });

  // bw-hbeg: a case no later pass fixes on its own is an offer (a person must look), not a skip.
  test('a dirty worktree is offered, never auto, and the reason says why', () => {
    const p = reconcileBead(closed(), facts({ ...ready, worktreeDirty: true }));
    assert.strictEqual(p.kind, 'retry-cleanup');
    assert.strictEqual(p.mode, 'offer');
    assert.match(p.reason, /uncommitted or untracked/);
  });

  test('never while a merge-queue pass is running', () => {
    const p = reconcileBead(closed(), facts({ ...ready, queueBusy: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'retry-cleanup', mode: 'skip' });
    assert.match(p.reason, /merge-queue pass is running/);
  });

  test('merged_commit missing or not on main: offered, never auto (bw-hbeg)', () => {
    assert.strictEqual(reconcileBead(closed({ metadata: {} }), facts(ready)).mode, 'offer');
    const p = reconcileBead(closed(), facts({ ...ready, mergedOnMain: false }));
    assert.strictEqual(p.mode, 'offer');
    assert.match(p.reason, /not on main/);
  });

  test('facts not gathered (undefined): skip, never auto', () => {
    assert.strictEqual(reconcileBead(closed(), facts()).mode, 'skip');
  });

  test('a closed bead without the label: nothing', () => {
    assert.strictEqual(reconcileBead(closed({ labels: [] }), facts(ready)).kind, 'none');
  });
});

suite('reconcileBead: a held bead proposes nothing (bw-eptd.5)', () => {
  for (const labels of [['dispatch-running', 'hold'], ['dispatch-retrying', 'hold'], ['dispatch-verifying', 'hold'], ['dispatch-needs-input', 'hold'], ['dispatch-failed', 'hold'], ['dispatch-merging', 'hold'], ['dispatch-queued', 'hold'], ['dispatch-human', 'hold'], ['dispatch-submitted', 'hold'], ['hold']]) {
    test(`held (${labels.join(', ')}): skip, none, whatever it would otherwise do`, () => {
      const p = reconcileBead(bead(labels), facts({ live: false, verifyInFlight: false }));
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode, reason: p.reason }, { kind: 'none', mode: 'skip', reason: 'held' });
    });
  }

  test('held beats even a live session or a fresh handoff that would otherwise auto-verify', () => {
    const held = bead(['dispatch-running', 'hold'], { metadata: { outcome: 'done', git_worktree_path: 'C:/wt' } });
    assert.strictEqual(reconcileBead(held, facts({ live: true })).mode, 'skip');
    assert.strictEqual(reconcileBead(held, facts()).kind, 'none');
  });

  test('a closed bead carrying hold is unaffected: closed-handling runs first', () => {
    const p = reconcileBead(bead(['dispatch-cleanup-pending', 'hold'], { status: 'closed', metadata: {} }), facts());
    // retry-cleanup's own answer (no merged_commit: an offer, bw-hbeg), not the hold's skip
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'retry-cleanup', mode: 'offer' });
  });
});

suite('releaseHold: re-deriving the next step from facts (bw-eptd.5)', () => {
  const HOLD_AT = '2026-10-19T10:00:00.000Z';
  const BEFORE = '2026-10-19T09:00:00.000Z';
  const AFTER = '2026-10-19T11:00:00.000Z';

  test('a fresh handoff (at or after hold_at) runs verify', () => {
    assert.deepStrictEqual(releaseHold({ live: false, handoffAt: AFTER, holdAt: HOLD_AT }).kind, 'verify');
    assert.deepStrictEqual(releaseHold({ live: false, handoffAt: HOLD_AT, holdAt: HOLD_AT }).kind, 'verify');
  });

  test('a fresh handoff wins even over a live session (the session already finished and wrote it)', () => {
    assert.strictEqual(releaseHold({ live: true, handoffAt: AFTER, holdAt: HOLD_AT }).kind, 'verify');
  });

  test('a live session with no fresh handoff is left running, not verified', () => {
    assert.strictEqual(releaseHold({ live: true, holdAt: HOLD_AT }).kind, 'none');
    assert.strictEqual(releaseHold({ live: true, handoffAt: BEFORE, holdAt: HOLD_AT }).kind, 'none');
  });

  test('no live session and no fresh handoff: restored to the state it was held in', () => {
    const r = releaseHold({ live: false, holdAt: HOLD_AT });
    assert.strictEqual(r.kind, 'none');
    assert.match(r.reason, /held in/);
  });

  test('a stale handoff (before hold_at) does not count as fresh', () => {
    assert.strictEqual(releaseHold({ live: false, handoffAt: BEFORE, holdAt: HOLD_AT }).kind, 'none');
  });
});

suite('reconcileBead R3b mark-cleanup-pending (bw-ftbk)', () => {
  const unlabeledClosed = (over: Partial<Issue> = {}) =>
    bead([], { status: 'closed', metadata: { git_worktree_path: 'C:/wt/bw-a', git_branch: 'bead/bw-a' }, ...over });
  const eligible = { unlabeledHasLeftover: true, unlabeledCommit: 'sq1', unlabeledWorktreeDirty: false };

  test('closed, no dispatch-cleanup-pending label, a merged leftover, clean: auto', () => {
    const p = reconcileBead(unlabeledClosed(), facts(eligible));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'mark-cleanup-pending', mode: 'auto' });
  });

  test('no recorded workspace at all (facts never gathered): nothing, same as any other closed bead', () => {
    const p = reconcileBead(unlabeledClosed({ metadata: {} }), facts());
    assert.strictEqual(p.kind, 'none');
  });

  test('a recorded workspace, but nothing left on disk to clean up: skip, no auto', () => {
    const p = reconcileBead(unlabeledClosed(), facts({ ...eligible, unlabeledHasLeftover: false, unlabeledCommit: undefined }));
    assert.strictEqual(p.kind, 'mark-cleanup-pending');
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /no worktree or branch left/);
  });

  test('neither a recorded merged_commit nor the branch tip is provably on main: skip (never guesses merged)', () => {
    const p = reconcileBead(unlabeledClosed(), facts({ ...eligible, unlabeledCommit: undefined }));
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /provably on main/);
  });

  test('a dirty leftover worktree is skipped, and the reason says why', () => {
    const p = reconcileBead(unlabeledClosed(), facts({ ...eligible, unlabeledWorktreeDirty: true }));
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /uncommitted or untracked/);
  });

  test('already dispatch-cleanup-pending: handled by R3 instead, never this rule', () => {
    const p = reconcileBead(unlabeledClosed({ labels: ['dispatch-cleanup-pending'] }), facts(eligible));
    assert.strictEqual(p.kind, 'retry-cleanup');
  });
});

suite('reconcileBead R6 un-park (bw-eptd.9 AC2)', () => {
  const parked = (over: Partial<Issue> = {}) => bead(['dispatch-parked'], { metadata: { parked_on: 'sha1' }, ...over });

  test('main moved on from parked_on: auto, back to dispatch-merging', () => {
    const p = reconcileBead(parked(), facts({ mainSha: 'sha2' }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'un-park', mode: 'auto' });
    assert.match(p.reason, /sha2/);
  });

  test('main unchanged since parking: skip', () => {
    const p = reconcileBead(parked(), facts({ mainSha: 'sha1' }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'un-park', mode: 'skip' });
  });

  test("main's sha not gathered: skip, never auto on a guess", () => {
    const p = reconcileBead(parked(), facts({ mainSha: undefined }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'un-park', mode: 'skip' });
  });

  test('live, verifyInFlight or any other fact never changes an un-park decision (main alone decides it)', () => {
    assert.strictEqual(reconcileBead(parked(), facts({ mainSha: 'sha2', live: true })).mode, 'auto');
  });

  test('a parked_on read back with a trailing newline still matches main: not un-parked again and again', () => {
    const p = reconcileBead(parked({ metadata: { parked_on: 'sha1\n' } }), facts({ mainSha: 'sha1' }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'un-park', mode: 'skip' });
  });
});

suite('reconcileBead R8 session-waiting / session-busy (bw-eptd.3)', () => {
  test('dispatch-running, live, its session waiting at the prompt: session-waiting, relabelled dispatch-waiting (question)', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts({ live: true, sessionStatus: 'waiting' }));
    assert.deepStrictEqual(
      { kind: p.kind, mode: p.mode, relabel: p.relabel },
      { kind: 'session-waiting', mode: 'auto', relabel: { to: 'dispatch-waiting', from: ['dispatch-running'], waitingReason: 'question' } },
    );
  });

  test('dispatch-waiting (question), live, its session busy again: session-busy, relabelled dispatch-running', () => {
    const p = reconcileBead(bead(['dispatch-waiting'], { metadata: { git_worktree_path: 'C:/wt', waiting_reason: 'question' } }), facts({ live: true, sessionStatus: 'busy' }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode, relabel: p.relabel }, { kind: 'session-busy', mode: 'auto', relabel: { to: 'dispatch-running', from: ['dispatch-waiting'] } });
  });

  test('a waiting session moves only a live dispatch-running bead: not a needs-merge bead, not one with no live session', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-needs-merge']), facts({ live: true, sessionStatus: 'waiting' })).kind, 'none', 'needs-merge');
    assert.notStrictEqual(reconcileBead(bead(['dispatch-running']), facts({ live: false, sessionStatus: 'waiting' })).kind, 'session-waiting', 'not live');
  });

  test('bw-tagp AC3: dispatch-waiting (question), live, its turn died mid-request: relabelled dispatch-running, no question stands', () => {
    const p = reconcileBead(bead(['dispatch-waiting'], { metadata: { git_worktree_path: 'C:/wt', waiting_reason: 'question' } }), facts({ live: true, sessionDeadTurn: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode, relabel: p.relabel }, { kind: 'session-busy', mode: 'auto', relabel: { to: 'dispatch-running', from: ['dispatch-waiting'] } });
  });

  test('a waiting (question) bead whose live session is idle, not busy, stays waiting', () => {
    const p = reconcileBead(bead(['dispatch-waiting'], { metadata: { git_worktree_path: 'C:/wt', waiting_reason: 'question' } }), facts({ live: true }));
    assert.strictEqual(p.kind, 'none');
  });
});

suite('reconcileBead: unusual metadata shapes (bw-jztx.5)', () => {
  const START = 60_000;
  const claimFacts = facts({ notLiveSinceMs: NOW, windowId: 'me', verifyStartMs: START });
  const verifying = (meta: Record<string, unknown>) => bead(['dispatch-verifying'], { metadata: { git_worktree_path: 'C:/wt', handoff_at: HANDOFF_AT, ...meta } });
  const iso = (ms: number) => new Date(ms).toISOString();

  test('a verify_claim stored as a JSON object, not a string, holds a verify back the same way', () => {
    const p = reconcileBead(verifying({ verify_claim: { window: 'other', at: iso(NOW - 1) } }), claimFacts);
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-handoff', mode: 'skip' });
    assert.match(p.reason, /claimed by window other/);
  });

  test('a verify_claim with an empty or non-string window is malformed: it holds nothing back', () => {
    for (const window of ['', 42]) {
      assert.strictEqual(reconcileBead(verifying({ verify_claim: JSON.stringify({ window, at: iso(NOW - 1) }) }), claimFacts).mode, 'auto', JSON.stringify(window));
    }
  });

  test('a verify result older than the claim does not answer it; one recorded at the claim\'s own instant does', () => {
    const claim = JSON.stringify({ window: 'other', at: iso(NOW - 1000) });
    assert.strictEqual(reconcileBead(verifying({ verify_claim: claim, verify: JSON.stringify({ at: iso(NOW - 2000) }) }), claimFacts).mode, 'skip', 'older result: still a live claim');
    assert.strictEqual(reconcileBead(verifying({ verify_claim: claim, verify: JSON.stringify({ at: iso(NOW - 1000) }) }), claimFacts).mode, 'auto', 'result at the claim instant answers it');
  });

  test('a verify record stored as a JSON object is read like its JSON string: older than the handoff owes a verify, newer does not', () => {
    const running = (verify: unknown) => bead(['dispatch-running'], { metadata: { git_worktree_path: 'C:/wt', handoff_at: HANDOFF_AT, verify } });
    assert.strictEqual(reconcileBead(running({ passed: false, at: VERIFY_AT }), facts()).kind, 'verify-handoff', 'older object record');
    assert.notStrictEqual(reconcileBead(running({ passed: true, at: '2026-10-08T11:00:00.000Z' }), facts()).kind, 'verify-handoff', 'newer object record');
  });

  test('a verify record of JSON null is unreadable: not fresh, and nothing throws', () => {
    const b = bead(['dispatch-running'], { metadata: { git_worktree_path: 'C:/wt', handoff_at: HANDOFF_AT, verify: 'null' } });
    let p: ReturnType<typeof reconcileBead> | undefined;
    assert.doesNotThrow(() => (p = reconcileBead(b, facts())));
    assert.notStrictEqual(p?.kind, 'verify-handoff');
  });

  test('a null or whitespace-only git_worktree_path is no worktree: dispatch-verifying cannot start', () => {
    for (const git_worktree_path of [null, '   ']) {
      assert.strictEqual(reconcileBead(verifying({ git_worktree_path }), facts()).kind, 'verify-cannot-start', JSON.stringify(git_worktree_path));
    }
  });

  test('a bead with no metadata at all is reconciled without throwing', () => {
    const none = { metadata: undefined };
    const closed = reconcileBead(bead(['dispatch-cleanup-pending'], { status: 'closed', ...none }), facts({ mergedOnMain: true, worktreeDirty: false }));
    assert.deepStrictEqual({ kind: closed.kind, mode: closed.mode }, { kind: 'retry-cleanup', mode: 'offer' }, 'closed cleanup-pending, no merged_commit');
    const parked = reconcileBead(bead(['dispatch-parked'], none), facts({ mainSha: 'sha2' }));
    assert.deepStrictEqual({ kind: parked.kind, mode: parked.mode }, { kind: 'un-park', mode: 'auto' }, 'parked');
    assert.strictEqual(reconcileBead(bead(['dispatch-verifying'], none), facts()).kind, 'verify-cannot-start', 'verifying');
  });

  test('a merge-queue state beside another label still blocks a verify (any NOT_VERIFIABLE label, not only a lone one)', () => {
    for (const labels of [['dispatch-merging', 'pool:x'], ['dispatch-needs-merge', 'dispatch-queued']]) {
      const b = bead(labels, { metadata: { git_worktree_path: 'C:/wt', handoff_at: HANDOFF_AT } });
      assert.notStrictEqual(reconcileBead(b, facts()).kind, 'verify-handoff', labels.join(','));
    }
  });

  test('could not start, but a verify is in flight in this window: skip, no relabel', () => {
    const p = reconcileBead(bead(['dispatch-verifying'], { metadata: { handoff_at: HANDOFF_AT } }), facts({ verifyInFlight: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode, relabel: p.relabel }, { kind: 'verify-cannot-start', mode: 'skip', relabel: undefined });
  });

  test('could not start, already also carrying dispatch-waiting: the relabel removes dispatch-verifying only, never the label it adds', () => {
    const p = reconcileBead(bead(['dispatch-verifying', 'dispatch-waiting'], { metadata: { handoff_at: HANDOFF_AT } }), facts());
    assert.strictEqual(p.kind, 'verify-cannot-start');
    assert.deepStrictEqual(p.relabel?.from, ['dispatch-verifying']);
  });
});

suite('reconcile R12 return-reverted (bw-zwmx.4)', () => {
  const SHA = 'c0ffee0123456789';
  const REVERT_SHA = 'abcdef9876543210';
  const mk = (id: string, over: Partial<Issue> = {}): Issue => ({ id, title: id, status: 'open', priority: 1, issueType: 'task', labels: [], dependencies: [], metadata: {}, ...over });
  /** culprit (closed, merged, cleanup pending), the revert bead (closed, merged) and the red-main bead (open). */
  const store = (revertOver: Partial<Issue> = {}): Issue[] => [
    mk('bw-culprit', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: SHA, handoff_at: HANDOFF_AT, verify: '{}', git_branch: 'bead/bw-culprit' } }),
    mk('bw-revert', { status: 'closed', metadata: { reverts_commit: SHA, merged_commit: REVERT_SHA }, ...revertOver }),
    mk('bw-red', { metadata: { red_main_test: 'parses a date', red_main_since: 'aaa111', red_main_commit: 'bbb222', culprit_commit: SHA, culprit_bead: 'bw-culprit', revert_bead: 'bw-revert' } }),
  ];

  /** A backend over `beads`, applying each write the way bd does. */
  function backendOver(beads: Issue[]): RevertReturnBackend {
    const get = (id: string): Issue => beads.find((b) => b.id === id)!;
    return {
      reopen: async (id) => void (get(id).status = 'open'),
      close: async (id, reason) => {
        get(id).status = 'closed';
        get(id).metadata = { ...get(id).metadata, close_reason: reason };
      },
      removeLabel: async (id, label) => void (get(id).labels = (get(id).labels ?? []).filter((l) => l !== label)),
      setMetadata: async (id, key, value) => void (get(id).metadata = { ...get(id).metadata, [key]: value }),
      unsetMetadata: async (id, key) => {
        const m = { ...get(id).metadata };
        delete m[key];
        get(id).metadata = m;
      },
      appendNotes: async (id, text) => void (get(id).notes = `${get(id).notes ?? ''}${text}\n`),
    } as RevertReturnBackend;
  }

  function rigOver(beads: Issue[]) {
    const logs: string[] = [];
    const guard = new InFlightGuard((l) => logs.push(l));
    const backend = backendOver(beads);
    const ports: ReconcilerPorts = {
      list: async () => beads.map((b) => ({ ...b })),
      show: async (id) => ({ ...beads.find((b) => b.id === id)! }),
      live: () => new Set(),
      isInFlight: (id) => guard.has(id),
      endSession: async () => {},
      setStatus: async () => {},
      appendNotes: async () => {},
      log: (l) => logs.push(l),
      now: () => NOW,
      graceMs: () => GRACE,
      returnReverted: (r, culprit) => applyRevertReturn(backend, culprit, r),
    };
    return { rec: new Reconciler(ports), logs };
  }

  test('AC1: a closed, merged revert reopens its closed culprit ready to dispatch, with reverted_by and the reason, and closes the red-main bead', async () => {
    const beads = store();
    const { rec } = rigOver(beads);
    await rec.check();
    const culprit = beads.find((b) => b.id === 'bw-culprit')!;
    assert.strictEqual(culprit.status, 'open');
    assert.deepStrictEqual(culprit.labels, [], 'no dispatch-* label: ready to dispatch');
    assert.strictEqual(culprit.metadata?.reverted_by, 'bw-revert');
    assert.strictEqual(culprit.metadata?.merged_commit, undefined, 'the undone merge is no longer recorded');
    assert.strictEqual(culprit.metadata?.git_branch, 'bead/bw-culprit', 'its branch record is kept for the next session');
    for (const where of [String(culprit.metadata?.failure_reason), culprit.notes ?? '']) {
      assert.match(where, /parses a date/, 'the failing test');
      assert.match(where, /aaa111\.\.bbb222/, 'the bisect range');
      assert.match(where, new RegExp(SHA), 'the bisect result');
      assert.match(where, new RegExp(REVERT_SHA), 'the revert commit');
    }
    const red = beads.find((b) => b.id === 'bw-red')!;
    assert.strictEqual(red.status, 'closed');
    assert.match(String(red.metadata?.close_reason), /bw-revert/);
  });

  test('AC1: a second pass changes nothing, even after the rework closes again', async () => {
    const beads = store();
    const { rec } = rigOver(beads);
    await rec.check();
    const after = JSON.stringify(beads);
    await rec.check();
    assert.strictEqual(JSON.stringify(beads), after, 'second pass');
    beads[0].status = 'closed'; // the rework merged and closed
    const closedAgain = JSON.stringify(beads);
    await rec.check();
    assert.strictEqual(JSON.stringify(beads), closedAgain, 'reverted_by keeps a closed rework from being reopened');
  });

  test('AC2: an unmerged revert bead changes nothing (open, in the queue, or closed without a merged_commit)', async () => {
    for (const over of [
      { status: 'open', metadata: { reverts_commit: SHA } },
      { status: 'in_progress', labels: ['dispatch-merging'], metadata: { reverts_commit: SHA } },
      { status: 'closed', metadata: { reverts_commit: SHA } },
    ] as Partial<Issue>[]) {
      const beads = store(over);
      const before = JSON.stringify(beads);
      assert.deepStrictEqual(revertReturns(beads), []);
      await rigOver(beads).rec.check();
      assert.strictEqual(JSON.stringify(beads), before, JSON.stringify(over));
    }
  });

  test('a culprit that is not closed is left alone, while the red-main bead is still closed by the revert', async () => {
    const beads = store();
    beads[0].status = 'in_progress';
    await rigOver(beads).rec.check();
    assert.strictEqual(beads[0].status, 'in_progress');
    assert.strictEqual(beads[0].metadata?.reverted_by, undefined);
    assert.strictEqual(beads[2].status, 'closed');
  });

  test('a failed write is logged and retried on the next pass, never thrown out of the pass', async () => {
    const beads = store();
    const r = rigOver(beads);
    const ports = (r.rec as unknown as { ports: ReconcilerPorts }).ports;
    let fail = true;
    const real = ports.returnReverted!;
    ports.returnReverted = async (x, c) => {
      if (fail) {
        throw new Error('store busy');
      }
      return real(x, c);
    };
    await r.rec.check();
    assert.match(r.logs.join('\n'), /could not return bw-culprit.*store busy/);
    assert.strictEqual(beads[0].status, 'closed');
    fail = false;
    await r.rec.check();
    assert.strictEqual(beads[0].status, 'open');
  });
});
