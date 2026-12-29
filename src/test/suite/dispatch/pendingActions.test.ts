import * as assert from 'assert';
import { PENDING_FROM_STATES, PENDING_LIMIT_MS, pendingLabel, PendingActions } from '../../../dispatch/pendingActions';
import { timedOutActionRows } from '../../../views/needsYouModel';

suite('PendingActions (bw-tjvp): the shared host-side pending-mark registry', () => {
  test('AC3/AC5: start() marks an id pending the instant it fires, and a repeat for the same id is dropped', () => {
    const p = new PendingActions();
    assert.strictEqual(p.start('bw-a', 'merge'), true, 'the first start wins');
    assert.ok(p.has('bw-a'));
    assert.deepStrictEqual(p.get('bw-a')?.action, 'merge');
    assert.strictEqual(p.start('bw-a', 'merge'), false, 'a repeat while pending is dropped');
    assert.strictEqual(p.start('bw-a', 'verify'), false, 'dropped regardless of which action the repeat names');
  });

  test('a stub never resolving still shows the mark the instant start() returns, before anything async runs', () => {
    const p = new PendingActions();
    let neverResolves: Promise<void> | undefined;
    const act = (): Promise<void> => (neverResolves = new Promise(() => undefined));
    p.start('bw-a', 'verify');
    void act(); // the actual bd/git call this stands in for never settles
    assert.ok(p.has('bw-a'), 'the mark is visible without awaiting the stub');
    assert.ok(neverResolves);
  });

  test('setPhase updates an id already pending; ignored for an id not (or no longer) pending', () => {
    const p = new PendingActions();
    p.start('bw-a', 'sling');
    p.setPhase('bw-a', 'Creating worktree');
    assert.strictEqual(p.get('bw-a')?.phase, 'Creating worktree');
    p.setPhase('bw-b', 'ignored');
    assert.strictEqual(p.get('bw-b'), undefined);
  });

  test('AC4/AC6: fail() clears the pending mark right away and records the reason inline, alongside the toast the caller still shows itself', () => {
    const p = new PendingActions();
    p.start('bw-a', 'merge');
    p.fail('bw-a', 'bw-a changed before it could be merged');
    assert.strictEqual(p.has('bw-a'), false, 'cleared immediately, not waiting for a model refresh');
    assert.strictEqual(p.failureFor('bw-a'), 'bw-a changed before it could be merged');
  });

  test('fail() is a no-op for an id that was never marked pending (defence in depth)', () => {
    const p = new PendingActions();
    p.fail('bw-a', 'should not happen');
    assert.strictEqual(p.failureFor('bw-a'), undefined);
  });

  test('a fresh start() clears a stale failure: retrying supersedes the last reason', () => {
    const p = new PendingActions();
    p.start('bw-a', 'merge');
    p.fail('bw-a', 'first attempt failed');
    assert.strictEqual(p.failureFor('bw-a'), 'first attempt failed');
    p.start('bw-a', 'merge');
    assert.strictEqual(p.failureFor('bw-a'), undefined);
    assert.ok(p.has('bw-a'));
  });

  test('AC4: resolveAgainst only clears a success once a fresh model shows the bead out of its action\'s own "from" state', () => {
    const p = new PendingActions();
    p.start('bw-m', 'merge');
    p.resolveAgainst((id) => (id === 'bw-m' ? 'awaiting-merge' : undefined));
    assert.ok(p.has('bw-m'), 'still "awaiting-merge": not resolved yet, no timer involved');
    p.resolveAgainst((id) => (id === 'bw-m' ? 'merging' : undefined));
    assert.strictEqual(p.has('bw-m'), false, 'the model shows it left awaiting-merge: resolved');
  });

  test('a sling of a waiting bead stays pending while the bead still reads waiting, and resolves once it is queued (bw-vddu)', () => {
    const p = new PendingActions();
    p.start('bw-w', 'sling');
    p.resolveAgainst((id) => (id === 'bw-w' ? 'waiting' : undefined));
    assert.ok(p.has('bw-w'), 'still "waiting": the sling has not landed yet');
    p.resolveAgainst((id) => (id === 'bw-w' ? 'queued' : undefined));
    assert.strictEqual(p.has('bw-w'), false);
  });

  test('resolveAgainst also clears a pending mark for a bead the fresh model no longer lists at all', () => {
    const p = new PendingActions();
    p.start('bw-m', 'merge');
    p.resolveAgainst(() => undefined);
    assert.strictEqual(p.has('bw-m'), false);
  });

  test('resolveAgainst clears a lingering inline failure once the model no longer lists the bead', () => {
    const p = new PendingActions();
    p.start('bw-m', 'merge');
    p.fail('bw-m', 'nope');
    p.resolveAgainst((id) => (id === 'bw-m' ? 'awaiting-merge' : undefined));
    assert.strictEqual(p.failureFor('bw-m'), 'nope', 'still listed: the reason stays until the bead is gone or a fresh attempt starts');
    p.resolveAgainst(() => undefined);
    assert.strictEqual(p.failureFor('bw-m'), undefined);
  });

  test('onDidChange fires on start, setPhase, fail and a resolving resolveAgainst; not on a resolveAgainst that changes nothing', () => {
    const p = new PendingActions();
    let fires = 0;
    const sub = p.onDidChange(() => fires++);
    p.start('bw-a', 'merge');
    assert.strictEqual(fires, 1);
    p.setPhase('bw-a', 'phase');
    assert.strictEqual(fires, 2);
    p.fail('bw-a', 'reason');
    assert.strictEqual(fires, 3);
    p.resolveAgainst((id) => (id === 'bw-a' ? 'awaiting-merge' : undefined)); // 'bw-a' is still listed: nothing to clear
    assert.strictEqual(fires, 3, 'no-op resolve does not fire');
    p.start('bw-b', 'merge');
    p.resolveAgainst((id) => (id === 'bw-b' ? 'merged' : undefined)); // not in merge's "from" states: resolves
    assert.strictEqual(fires, 5);
    sub.dispose();
    p.start('bw-c', 'merge');
    assert.strictEqual(fires, 5, 'disposed: no further notifications');
  });

  test('bw-gyke.6 AC1: an action that never reports past its limit ends and is listed under Needs you as not finished', () => {
    let clock = 1_000;
    const p = new PendingActions(undefined, () => clock);
    p.start('bw-a', 'sling');
    clock += PENDING_LIMIT_MS.sling - 1;
    p.expire();
    assert.ok(p.has('bw-a'), 'one ms short of the limit: still pending');
    clock += 1;
    p.expire();
    assert.strictEqual(p.has('bw-a'), false, 'the mark ends at the limit');
    assert.match(p.timedOut().get('bw-a')?.message ?? '', /did not finish/);
    const rows = timedOutActionRows(p.timedOut(), [{ id: 'bw-a', title: 'Thing', priority: 2 }]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].id, 'bw-a');
    assert.match(rows[0].description, /Did not finish/);
    assert.match(rows[0].tooltip, /did not finish/);
    p.start('bw-a', 'sling');
    assert.strictEqual(p.timedOut().size, 0, 'a fresh attempt supersedes the timeout');
  });

  test('bw-gyke.6 AC2: an action still reporting phases is not timed out', () => {
    let clock = 0;
    const p = new PendingActions(undefined, () => clock);
    p.start('bw-a', 'sling');
    clock += PENDING_LIMIT_MS.sling - 1;
    p.setPhase('bw-a', 'Creating worktree');
    clock += PENDING_LIMIT_MS.sling - 1;
    p.expire();
    assert.ok(p.has('bw-a'), 'the phase report restarted the limit');
    assert.strictEqual(p.timedOut().size, 0);
    clock += 1;
    p.expire();
    assert.strictEqual(p.has('bw-a'), false, 'but silence after the last report still times out');
  });

  test('bw-wmuy: a timed-out entry is dropped once its bead has left the action\'s from-states, and kept while it has not', () => {
    let clock = 0;
    const p = new PendingActions(undefined, () => clock);
    p.start('bw-a', 'sling');
    clock += PENDING_LIMIT_MS.sling;
    p.expire();
    assert.strictEqual(p.timedOut().size, 1);
    p.resolveAgainst(() => 'ready');
    assert.strictEqual(p.timedOut().size, 1, 'still ready: the Start really did not finish');
    p.resolveAgainst((_id, action) => (action === 'sling' ? 'queued' : undefined) ?? 'queued');
    assert.strictEqual(p.timedOut().size, 0, 'the bead moved on (queued): the row goes');
  });

  test('pendingLabel: the word alone, or with the phase appended once known', () => {
    assert.strictEqual(pendingLabel({ action: 'merge', startedAt: 0 }), 'Merging…');
    assert.strictEqual(pendingLabel({ action: 'verify', startedAt: 0, phase: 'rerunning checks' }), 'Verifying… rerunning checks');
  });

  test('PENDING_FROM_STATES names a state list for every action', () => {
    // Exact: a missing "from" state resolves a pending mark the moment the model shows the bead still in it.
    assert.deepStrictEqual(PENDING_FROM_STATES, {
      sling: ['ready', 'waiting'],
      merge: ['awaiting-merge'],
      verify: ['session-lost', 'retrying'],
      retry: ['failed'],
      sort: [], // a list-wide mark with no bead state behind it: its command clears it (bw-gyke.2)
      close: PENDING_FROM_STATES.close, // pinned to every open state in pendingVerbs.test.ts
      setAside: ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'retrying', 'stopped'],
      release: ['held'],
      relaunch: ['session-lost', 'stopped'],
      retryCleanup: ['cleanup-pending'],
      deleteBranch: ['cleanup-pending'],
    });
  });
});
