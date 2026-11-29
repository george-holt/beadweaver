import * as assert from 'assert';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.7: a pending Close takes the bead out of its group at once on every surface, and every count follows, so no surface
 * sits unchanged (still "Ready to merge", still counted as needing the user) while another says "Closing…".
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

async function harness() {
  const backend = new FakeIssueBackend();
  backend.seed(bead('bw-a', { labels: ['dispatch-needs-merge'] }));
  backend.seed(bead('bw-b', { labels: ['dispatch-needs-merge'] }));
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const pending = new PendingActions();
  store.attachPending(pending);
  return { store, pending, backend };
}

/** A refresh the way extension.ts runs one: read the store, then let the registry resolve against what it shows. */
async function refresh(h: Awaited<ReturnType<typeof harness>>): Promise<void> {
  await h.store.refresh();
  h.pending.resolveAgainst((id, action) => h.store.observedState(id, action));
}

function surfaces(h: Awaited<ReturnType<typeof harness>>, id: string) {
  const model = h.store.model!;
  const need = activeBeadsNeedsYouCount(model);
  return {
    inNeedsYou: model.needsYou.some((e) => e.id === id),
    state: model.items.find((i) => i.id === id)?.state,
    need,
    panelState: buildDispatchView(model, id).beads.find((b) => b.id === id)?.state,
    strip: buildStripView(model, Date.now(), need).text,
    statusBar: statusBarState(model, 0, Date.now(), need).text,
  };
}

suite('A pending Close is acknowledged at once on every surface (bw-gyke.7)', () => {
  test('the bead leaves Needs you in the model, the panel, the strip and the status bar the moment Close is pending', async () => {
    const h = await harness();
    const before = surfaces(h, 'bw-a');
    assert.strictEqual(before.inNeedsYou, true);
    assert.strictEqual(before.need, 2);

    h.pending.start('bw-a', 'close');
    const s = surfaces(h, 'bw-a');
    assert.strictEqual(s.inNeedsYou, false, 'no longer under Needs you');
    assert.notStrictEqual(s.state, 'awaiting-merge', 'the model no longer has it Ready to merge');
    assert.notStrictEqual(s.panelState, 'awaiting-merge', 'the Dispatch panel row has moved too');
    assert.strictEqual(s.need, 1, 'the count drops with it');
    assert.ok(s.strip.includes('1 need the user'), `strip: ${s.strip}`);
    assert.ok(s.statusBar.includes('1 need the user'), `status bar: ${s.statusBar}`);
    assert.strictEqual(surfaces(h, 'bw-b').inNeedsYou, true, 'the other bead is untouched');
  });

  test('a refresh that still reads the bead open does not end the pending Close or undo the overlay', async () => {
    const h = await harness();
    h.pending.start('bw-a', 'close');
    await refresh(h);
    await refresh(h);
    assert.ok(h.pending.has('bw-a'), 'still pending: the store has not closed it');
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, false);
    assert.strictEqual(surfaces(h, 'bw-a').need, 1);
  });

  test('once the store itself says closed, the pending mark resolves and the bead stays closed', async () => {
    const h = await harness();
    h.pending.start('bw-a', 'close');
    await h.backend.close('bw-a', 'done');
    await refresh(h);
    assert.strictEqual(h.pending.has('bw-a'), false, 'the observed change ended it');
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, false);
    assert.strictEqual(surfaces(h, 'bw-a').need, 1);
  });

  test('a mark taken back (cancel) leaves no pending word and no failure, so a Merge that must ask first is not left Merging', async () => {
    const h = await harness();
    h.pending.start('bw-a', 'merge');
    assert.strictEqual(surfaces(h, 'bw-a').state, 'merging');
    h.pending.cancel('bw-a');
    assert.strictEqual(h.pending.has('bw-a'), false);
    assert.strictEqual(h.pending.failedAction('bw-a'), undefined, 'not a failure');
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, true, 'back under Needs you, where the store has it');
    h.pending.cancel('bw-a'); // a second cancel is a no-op
  });

  test('a Close that fails puts the bead back under Needs you, with the reason', async () => {
    const h = await harness();
    h.pending.start('bw-a', 'close');
    h.pending.fail('bw-a', 'bd would not take the write');
    const s = surfaces(h, 'bw-a');
    assert.strictEqual(s.inNeedsYou, true, 'back under Needs you');
    assert.strictEqual(s.need, 2);
    assert.ok(h.pending.failedAction('bw-a')?.text.includes('bd would not take the write'));
  });
});
