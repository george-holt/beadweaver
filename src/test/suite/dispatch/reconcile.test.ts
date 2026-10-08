import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { reconcileBead, ReconcileFacts } from '../../../dispatch/reconcile';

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

  test('an unknown outcome is not a handoff', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'banana', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /no handoff/);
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
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /no handoff/);
  });

  test('has a verify record: skip', () => {
    const p = reconcileBead(bead(['dispatch-running'], { metadata: { outcome: 'done', verify: '{"passed":true}', git_worktree_path: 'C:/wt' } }), facts());
    assert.strictEqual(p.mode, 'skip');
    assert.match(p.reason, /verify record/);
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

suite('reconcileBead R2 status-matches-label', () => {
  for (const label of ['running', 'retrying', 'needs-input', 'failed', 'needs-merge', 'merging', 'queued']) {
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
