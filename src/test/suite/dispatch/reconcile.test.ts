import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { reconcileBead, ReconcileFacts, releaseHold } from '../../../dispatch/reconcile';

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

suite('reconcileBead R1 verify-lost-session', () => {
  test('running, not live, past grace, handoff, no verify record, worktree: auto', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-lost-session', mode: 'auto' });
  });

  for (const outcome of ['done', 'blocked', 'needs-input']) {
    test(`outcome ${outcome} counts as a handoff`, () => {
      const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome, git_worktree_path: 'C:/wt' } }), facts());
      assert.strictEqual(p.mode, 'auto');
    });
  }

  test('a dispatch-retrying bead past grace with no fresh handoff is offered too (bw-rzuv.3)', () => {
    const p = reconcileBead(bead(['dispatch-retrying'], { metadata: { git_worktree_path: 'C:/wt' } }), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-lost-session', mode: 'offer' });
  });

  test('live, in-flight and in-grace beads are not offered (bw-rzuv.3)', () => {
    const b = bead(['dispatch-running'], { metadata: { git_worktree_path: 'C:/wt' } });
    assert.strictEqual(reconcileBead(b, facts({ live: true })).mode, 'skip');
    assert.strictEqual(reconcileBead(b, facts({ verifyInFlight: true })).mode, 'skip');
    assert.strictEqual(reconcileBead(b, facts({ notLiveSinceMs: NOW - 1 })).mode, 'skip');
  });

  test('an unknown outcome is not a handoff', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'banana', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'offer');
    assert.strictEqual(p.reason, 'session ended without a fresh handoff');
  });

  test('live: skip', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts({ live: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-lost-session', mode: 'skip' });
    assert.match(p.reason, /live/);
  });

  test('verify already in flight: skip', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts({ verifyInFlight: true }));
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /in flight/);
  });

  test('within grace: skip', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts({ notLiveSinceMs: NOW - GRACE + 1 }));
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /within grace/);
  });

  test('exactly at grace: auto', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-running']), facts({ notLiveSinceMs: NOW - GRACE })).mode, 'auto');
  });

  test('never seen not live: within grace', () => {
    const p = reconcileBead(bead(['dispatch-running']), facts({ notLiveSinceMs: undefined }));
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /within grace/);
  });

  test('no outcome: skip, no handoff', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'offer');
    assert.strictEqual(p.reason, 'session ended without a fresh handoff');
  });

  test('has a verify record and no start stamp (legacy): skip', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', verify: '{"passed":true}', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'offer');
    assert.strictEqual(p.reason, 'session ended without a fresh handoff');
  });

  test('no start stamp, handoff_at after verify.at (bw-rzuv.6): auto', () => {
    const verify = JSON.stringify({ passed: false, at: '2026-10-08T18:45:09Z' });
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', verify, handoff_at: '2026-10-08T20:22:03Z', git_worktree_path: 'C:/wt' } }), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-lost-session', mode: 'auto' });
  });

  test('no start stamp, handoff_at before verify.at (bw-rzuv.6): skip', () => {
    const verify = JSON.stringify({ passed: false, at: '2026-10-08T20:22:03Z' });
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', verify, handoff_at: '2026-10-08T18:45:09Z', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'offer');
    assert.strictEqual(p.reason, 'session ended without a fresh handoff');
  });

  test('no start stamp, verify record without a parseable at (bw-rzuv.6): offered, not applied', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', verify: 'not json', handoff_at: '2026-10-08T20:22:03Z', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'offer');
  });

  test('no worktree recorded: skip', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done' } }), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /worktree/);
  });

  test('closed bead: nothing', () => {
    const p = reconcileBead(bead(['dispatch-running'], { status: 'closed' }), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.strictEqual(p.kind, 'none');
  });

  test('dispatch-human beats running: skip, the human\'s', () => {
    const p = reconcileBead(bead(['dispatch-running', 'dispatch-human']), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /human/);
  });
});

suite('reconcileBead R1 freshness stamps (bw-rzuv.2)', () => {
  const T0 = '2026-10-08T10:00:00.000Z';
  const T1 = '2026-10-08T10:05:00.000Z';
  const meta = (over: Record<string, string>) => ({ outcome: 'done', verify: '{"passed":false}', git_worktree_path: 'C:/wt', ...over });
  const STALE = { mode: 'offer', reason: 'session ended without a fresh handoff' };

  for (const label of ['dispatch-running', 'dispatch-retrying']) {
    test(`${label}: handoff_at after dispatch_started_at: auto, even with a verify record`, () => {
      const p = reconcileBead(bead([label], { metadata: meta({ dispatch_started_at: T0, handoff_at: T1 }) }), facts());
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'verify-lost-session', mode: 'auto' });
    });

    test(`${label}: handoff_at equal to dispatch_started_at: auto`, () => {
      assert.strictEqual(reconcileBead(bead([label], { metadata: meta({ dispatch_started_at: T0, handoff_at: T0 }) }), facts()).mode, 'auto');
    });

    test(`${label}: a stale handoff (before the session start): skip`, () => {
      const p = reconcileBead(bead([label], { metadata: meta({ dispatch_started_at: T1, handoff_at: T0 }) }), facts());
      assert.deepStrictEqual({ mode: p.mode, reason: p.reason }, STALE);
    });

    test(`${label}: a start stamp but no handoff_at: skip, not fresh`, () => {
      const p = reconcileBead(bead([label], { metadata: meta({ dispatch_started_at: T0 }) }), facts());
      assert.deepStrictEqual({ mode: p.mode, reason: p.reason }, STALE);
    });

    test(`${label}: fresh handoff but within grace / live / in flight: skip`, () => {
      const b = bead([label], { metadata: meta({ dispatch_started_at: T0, handoff_at: T1 }) });
      assert.match(reconcileBead(b, facts({ notLiveSinceMs: NOW - GRACE + 1 })).reason, /within grace/);
      assert.match(reconcileBead(b, facts({ live: true })).reason, /live/);
      assert.match(reconcileBead(b, facts({ verifyInFlight: true })).reason, /in flight/);
    });
  }

  test('dispatch-retrying with no stamps and no verify record: the legacy case, auto', () => {
    assert.strictEqual(reconcileBead(bead(['dispatch-retrying'], { metadata: { outcome: 'done', git_worktree_path: 'C:/wt' } }), facts()).mode, 'auto');
  });

  test('dispatch-retrying with a start stamp and no handoff at all: skip, session ended without a fresh handoff', () => {
    const p = reconcileBead(bead(['dispatch-retrying'], { metadata: { git_worktree_path: 'C:/wt', dispatch_started_at: T0 } }), facts());
    assert.deepStrictEqual({ mode: p.mode, reason: p.reason }, STALE);
  });

  test('a fresh handoff but no worktree recorded: skip', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', dispatch_started_at: T0, handoff_at: T1 } }), facts());
    assert.match(p.reason, /worktree/);
  });

  test('an unparseable stamp is not fresh', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: meta({ dispatch_started_at: 'garbage', handoff_at: T1 }) }), facts());
    assert.deepStrictEqual({ mode: p.mode, reason: p.reason }, STALE);
  });
});

suite('reconcileBead R5 submitted-verify (bw-rdcs.19)', () => {
  test('in_progress + dispatch-submitted: auto at once, no grace or liveness needed', () => {
    const p = reconcileBead(bead(['dispatch-submitted']), facts({ notLiveSinceMs: undefined, live: false }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'submitted-verify', mode: 'auto' });
  });

  test('a verify already in flight for this bead: skip', () => {
    const p = reconcileBead(bead(['dispatch-submitted']), facts({ verifyInFlight: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'submitted-verify', mode: 'skip' });
    assert.match(p.reason, /in flight/);
  });

  test('open + dispatch-submitted: R2 fixes the status first, not R5', () => {
    const p = reconcileBead(bead(['dispatch-submitted'], { status: 'open' }), facts());
    assert.strictEqual(p.kind, 'status-matches-label');
  });
});

suite('reconcileBead R2status-matches-label', () => {
  for (const label of ['running', 'retrying', 'needs-input', 'failed', 'needs-merge', 'merging', 'queued', 'submitted']) {
    test(`open + dispatch-${label}: auto in_progress`, () => {
      const p = reconcileBead(bead([`dispatch-${label}`], { status: 'open' }), facts({ live: true }));
      assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'status-matches-label', mode: 'auto' });
    });
  }

  test('open + only dispatch-human: skip, the human\'s', () => {
    const p = reconcileBead(bead(['dispatch-human'], { status: 'open' }), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode, reason: p.reason }, { kind: 'none', mode: 'skip', reason: "dispatch-human is the human's" });
  });

  test('in_progress + dispatch-merging: never any action', () => {
    const p = reconcileBead(bead(['dispatch-merging']), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'none', mode: 'skip' });
  });

  test('in_progress + dispatch-human: never any action', () => {
    const p = reconcileBead(bead(['dispatch-human']), facts());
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

  test('a dirty worktree is skipped, and the reason says why', () => {
    const p = reconcileBead(closed(), facts({ ...ready, worktreeDirty: true }));
    assert.strictEqual(p.kind, 'retry-cleanup');
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /uncommitted or untracked/);
  });

  test('never while a merge-queue pass is running', () => {
    const p = reconcileBead(closed(), facts({ ...ready, queueBusy: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'retry-cleanup', mode: 'skip' });
    assert.match(p.reason, /merge-queue pass is running/);
  });

  test('merged_commit missing or not on main: skip', () => {
    assert.strictEqual(reconcileBead(closed({ metadata: {} }), facts(ready)).mode, 'skip');
    const p = reconcileBead(closed(), facts({ ...ready, mergedOnMain: false }));
    assert.strictEqual(p.mode, 'skip');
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
    assert.strictEqual(p.mode, 'skip');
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

suite('reconcileBead R4 resume-verify (bw-rzuv.5)', () => {
  const verifying = (over: Partial<Issue> = {}) => bead(['dispatch-verifying'], over);

  test('dispatch-verifying, nothing in flight, held for the grace: auto', () => {
    const p = reconcileBead(verifying(), facts());
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'resume-verify', mode: 'auto' });
  });

  test('a verify in flight in this host is skipped, and the reason says so', () => {
    const p = reconcileBead(verifying(), facts({ verifyInFlight: true }));
    assert.deepStrictEqual({ kind: p.kind, mode: p.mode }, { kind: 'resume-verify', mode: 'skip' });
    assert.match(p.reason, /verify in flight/);
  });

  test('within the grace, or never seen: skip', () => {
    assert.match(reconcileBead(verifying(), facts({ notLiveSinceMs: NOW - GRACE + 1 })).reason, /within grace/);
    assert.strictEqual(reconcileBead(verifying(), facts({ notLiveSinceMs: undefined })).mode, 'skip');
  });

  test('a live session does not skip it: the session stays alive, idle, after its handoff (bw-eptd.2)', () => {
    assert.deepStrictEqual(
      (({ kind, mode }) => ({ kind, mode }))(reconcileBead(verifying(), facts({ live: true }))),
      { kind: 'resume-verify', mode: 'auto' },
    );
  });

  test('no worktree to verify in: skip', () => {
    const p = reconcileBead(verifying({ metadata: { outcome: 'done' } }), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /no git_worktree_path/);
  });

  test('dispatch-merging or dispatch-human beside it: not R4', () => {
    assert.notStrictEqual(reconcileBead(verifying({ labels: ['dispatch-verifying', 'dispatch-merging'] }), facts()).kind, 'resume-verify');
    assert.strictEqual(reconcileBead(verifying({ labels: ['dispatch-verifying', 'dispatch-human'] }), facts()).kind, 'none');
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
});
