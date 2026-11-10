import * as assert from 'assert';
import {
  adoptPending,
  announceSlingDone,
  announceSlingStart,
  clearFailure,
  clearPending,
  isPending,
  markFailure,
  markPending,
  NO_FAILURE,
  NO_PENDING,
  pruneToKnownIds,
  resolvePending,
  setPhase,
} from '../../../views/pendingSling';

suite('pendingSling (bw-xuhh)', () => {
  test('markPending marks only the given id, with no phase yet', () => {
    const p = markPending(NO_PENDING, 'bw-a');
    assert.strictEqual(isPending(p, 'bw-a'), true);
    assert.strictEqual(isPending(p, 'bw-b'), false);
    assert.deepStrictEqual(p, { 'bw-a': {} });
  });

  test('setPhase updates the phase of a pending id, leaving other pending ids untouched', () => {
    const p = markPending(markPending(NO_PENDING, 'bw-a'), 'bw-b');
    const next = setPhase(p, 'bw-a', 'Creating worktree');
    assert.deepStrictEqual(next, { 'bw-a': { phase: 'Creating worktree' }, 'bw-b': {} });
  });

  test('setPhase for an id that is not pending is ignored (same reference back)', () => {
    const p = markPending(NO_PENDING, 'bw-a');
    assert.strictEqual(setPhase(p, 'bw-stale', 'Starting session'), p);
  });

  test('adoptPending marks an id this page did not start (a card menu, a palette run) and keeps a phase it already has (bw-augu)', () => {
    const fresh = adoptPending(NO_PENDING, 'bw-a', '');
    assert.deepStrictEqual(fresh, { 'bw-a': {} }, 'an empty phase marks it pending with no phase text');
    assert.deepStrictEqual(adoptPending(NO_PENDING, 'bw-a', 'Creating worktree'), { 'bw-a': { phase: 'Creating worktree' } });
    assert.deepStrictEqual(adoptPending(markPending(NO_PENDING, 'bw-a'), 'bw-a', 'Creating worktree'), { 'bw-a': { phase: 'Creating worktree' } });
    assert.strictEqual(adoptPending(fresh, 'bw-a', ''), fresh, 'an id already pending with no phase, told again with none, changes nothing');
  });

  test('clearPending drops exactly the given id', () => {
    const p = markPending(markPending(NO_PENDING, 'bw-a'), 'bw-b');
    assert.deepStrictEqual(clearPending(p, 'bw-a'), { 'bw-b': {} });
  });

  test('clearPending of an id already absent returns the same reference (no-op)', () => {
    const p = markPending(NO_PENDING, 'bw-a');
    assert.strictEqual(clearPending(p, 'bw-z'), p);
  });

  test('resolvePending drops a pending id once the fresh model no longer shows it ready', () => {
    const p = markPending(markPending(NO_PENDING, 'bw-a'), 'bw-b');
    const rows = [
      { id: 'bw-a', state: 'in-session' as const },
      { id: 'bw-b', state: 'ready' as const },
    ];
    const next = resolvePending(p, rows, 'ready');
    assert.deepStrictEqual(next, { 'bw-b': {} });
  });

  test('resolvePending with several from-states keeps a sling of a waiting bead until the model shows it queued (bw-vddu)', () => {
    const p = markPending(NO_PENDING, 'bw-w');
    const from = ['ready', 'waiting'] as const;
    assert.strictEqual(resolvePending(p, [{ id: 'bw-w', state: 'waiting' }], from), p);
    assert.deepStrictEqual(resolvePending(p, [{ id: 'bw-w', state: 'queued' }], from), {});
  });

  test('resolvePending drops a pending id the fresh model does not list at all', () => {
    const p = markPending(NO_PENDING, 'bw-a');
    const next = resolvePending(p, [], 'ready');
    assert.deepStrictEqual(next, {});
  });

  test('resolvePending changes nothing (same reference) when every pending id is still ready', () => {
    const p = markPending(NO_PENDING, 'bw-a');
    const rows = [{ id: 'bw-a', state: 'ready' as const }];
    assert.strictEqual(resolvePending(p, rows, 'ready'), p);
  });

  test('announceSlingStart names the bead, and its phase once there is one', () => {
    assert.strictEqual(announceSlingStart('bw-a'), 'Starting bw-a');
    assert.strictEqual(announceSlingStart('bw-a', 'Creating worktree'), 'Starting bw-a: Creating worktree');
  });

  test('announceSlingDone: started, queued, or the refusal reason', () => {
    assert.strictEqual(announceSlingDone('bw-a', true), 'bw-a started');
    assert.strictEqual(announceSlingDone('bw-a', true, { queued: true }), 'bw-a queued');
    assert.strictEqual(announceSlingDone('bw-a', false, { message: 'already running' }), 'bw-a not started: already running');
  });

  test('markFailure records the reason; clearFailure drops exactly the given id (AC6)', () => {
    const f = markFailure(markFailure(NO_FAILURE, 'bw-a', 'already running'), 'bw-b', 'ineligible');
    assert.deepStrictEqual(f, { 'bw-a': 'already running', 'bw-b': 'ineligible' });
    assert.deepStrictEqual(clearFailure(f, 'bw-a'), { 'bw-b': 'ineligible' });
  });

  test('clearFailure of an id already absent returns the same reference (no-op)', () => {
    const f = markFailure(NO_FAILURE, 'bw-a', 'x');
    assert.strictEqual(clearFailure(f, 'bw-z'), f);
  });

  test('pruneToKnownIds drops entries for ids the fresh model no longer lists, for either a pending or a failure map', () => {
    const pending = markPending(markPending(NO_PENDING, 'bw-a'), 'bw-b');
    assert.deepStrictEqual(pruneToKnownIds(pending, new Set(['bw-a'])), { 'bw-a': {} });
    const failures = markFailure(markFailure(NO_FAILURE, 'bw-a', 'x'), 'bw-b', 'y');
    assert.deepStrictEqual(pruneToKnownIds(failures, new Set(['bw-b'])), { 'bw-b': 'y' });
  });

  test('pruneToKnownIds changes nothing (same reference) when every id is still known', () => {
    const pending = markPending(NO_PENDING, 'bw-a');
    assert.strictEqual(pruneToKnownIds(pending, new Set(['bw-a', 'bw-b'])), pending);
  });
});
