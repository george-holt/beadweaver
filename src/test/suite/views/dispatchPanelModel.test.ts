import * as assert from 'assert';
import { DispatchPrefs, DispatchState, deriveDispatch } from '../../../dispatch/model/dispatch';
import {
  ActionKind,
  WEEK_DURATION_MS,
  WINDOW_DURATION_MS,
  batchLands,
  buildCapacityMeters,
  buildDispatchView,
  editBatch,
  filterEpicCards,
  formatPaceDuration,
  needsAttention,
  stateBarLabelsFit,
  TextSegment,
} from '../../../views/dispatchPanelModel';
import { LIVE_SESSIONS, NOW, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';
import { DEFAULT_CAPACITY_RESERVE, capacityOutlook } from '../../../dispatch/capacityOutlook';
import { capacityWarning } from '../../../views/needsYouModel';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = (over: Partial<DispatchPrefs> = {}) => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over });
const HATCHED: DispatchState[] = ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours'];

suite('buildDispatchView: the hold overlay shows as "<state> - held" (bw-eptd.5)', () => {
  const liveSessions = new Set([...LIVE_SESSIONS, 'bw-held']);
  const held = deriveDispatch({ issues: [...syntheticIssues(), bead('bw-held', { status: 'in_progress', labels: ['dispatch-running', 'hold'], parent: 'bw-e1' })], liveSessions, now: NOW }, PREFS);

  test('the beads row stateLabel carries the overlay; an unheld bead in the same state does not', () => {
    const row = buildDispatchView(held, undefined).beads.find((b) => b.id === 'bw-held')!;
    assert.strictEqual(row.stateLabel, 'In session - held');
    const plain = buildDispatchView(held, undefined).beads.find((b) => b.id === 'bw-run')!;
    assert.strictEqual(plain.stateLabel, 'In session');
  });

  test('the selected bead column carries it too', () => {
    const column = buildDispatchView(held, 'bw-held').selected!;
    assert.strictEqual(column.stateLabel, 'In session - held');
  });
});

suite('buildDispatchView: dispatch bar', () => {
  test('its counts equal the model ledger', () => {
    const m = model();
    const { bar } = buildDispatchView(m, undefined);
    const by = m.ledger.byState;
    assert.strictEqual(bar.inSession, by['in-session']);
    assert.strictEqual(bar.heldNoSession, HATCHED.reduce((n, s) => n + by[s], 0));
    assert.strictEqual(bar.eligible, by.ready);
    assert.strictEqual(bar.gated, by.gated);
    assert.strictEqual(bar.blocked1 + bar.blocked2plus, by.waiting);
    assert.ok(bar.inSession > 0 && bar.heldNoSession > 0 && bar.eligible > 0 && bar.gated > 0 && bar.blocked1 > 0, 'the fixture exercises every segment');
  });

  test('blocked 1 and blocked 2+ split the waiting beads by how many blockers are unmet', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-two', { dependencies: [{ dependsOnId: 'bw-r1', type: 'blocks' }, { dependsOnId: 'bw-r2', type: 'blocks' }] }),
    ];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const { bar } = buildDispatchView(m, undefined);
    const waiting = m.items.filter((i) => i.state === 'waiting');
    assert.strictEqual(bar.blocked2plus, waiting.filter((i) => i.unmet.length >= 2).length);
    assert.strictEqual(bar.blocked1, waiting.filter((i) => i.unmet.length === 1).length);
    assert.strictEqual(bar.blocked2plus, 1);
  });

  test('a slot cell is working only for an in-session bead whose session is mid-turn', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, workingSessions: new Set(['bw-run']), now: NOW }, PREFS);
    const cells = buildDispatchView(m, undefined).slots.cells.filter((c) => c.id);
    assert.deepStrictEqual(cells.map((c) => [c.id, c.working]).sort(), [['bw-lost', false], ['bw-run', true]]);
  });

  test('the posted view\'s top-level panel working is false with no items in session, true with one working item, and false when the only live items are waiting at a prompt or lost', () => {
    const empty = buildDispatchView(deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS), undefined);
    assert.strictEqual(empty.working, false, 'no items in session');

    const oneWorking = buildDispatchView(
      deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, workingSessions: new Set(['bw-run']), now: NOW }, PREFS),
      undefined,
    );
    assert.strictEqual(oneWorking.working, true, 'one working item');

    // bw-lost (session-lost: a running label with no live session) and bw-input (needs-input) are the only
    // live-ish items once bw-run (the only in-session bead) is removed -- waiting at a prompt or lost, neither
    // mid-turn.
    const heldOnly = buildDispatchView(
      deriveDispatch({ issues: syntheticIssues().filter((i) => i.id !== 'bw-run'), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS),
      undefined,
    );
    assert.strictEqual(heldOnly.working, false, 'only a prompt or a lost session');
  });

  // bw-pfru: the logo's motion rule is "any agent spending tokens". Verify and the merge queue run git/npm in the
  // extension host, but a bead's own session can still be mid-turn after its label moved on; a merge-queue conflict
  // sent back to the session relabels it dispatch-running first (retry.ts's sendMergeFix), so it is in-session.
  test('panel working is true while a verifying or merging bead\'s session (or a conflict sent back to it) is spending tokens, and false when they are idle', () => {
    const issues = [
      ...syntheticIssues().filter((i) => i.id !== 'bw-run'),
      bead('bw-vf', { status: 'in_progress', labels: ['dispatch-verifying'] }),
      bead('bw-mg', { status: 'in_progress', labels: ['dispatch-merging'] }),
      bead('bw-fix', { status: 'in_progress', labels: ['dispatch-running'] }),
    ];
    const live = new Set([...LIVE_SESSIONS, 'bw-vf', 'bw-mg', 'bw-fix']);
    const view = (busy: string[]) => buildDispatchView(deriveDispatch({ issues, liveSessions: live, workingSessions: new Set(busy), now: NOW }, PREFS), undefined);
    assert.strictEqual(view([]).working, false, 'every session idle');
    assert.strictEqual(view(['bw-vf']).working, true, 'verifying bead, session mid-turn');
    assert.strictEqual(view(['bw-mg']).working, true, 'merging bead, session mid-turn');
    assert.strictEqual(view(['bw-fix']).working, true, 'merge conflict sent back to the session');
    const vf = view(['bw-vf']).slots.cells.find((c) => c.id === 'bw-vf');
    assert.ok(vf === undefined || !vf.working, 'a slot cell still animates only for in-session work');
  });

  test('an empty store gives an all-zero bar and no slots in use', () => {
    const v = buildDispatchView(deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS), undefined);
    assert.deepStrictEqual(v.bar, { inSession: 0, heldNoSession: 0, eligible: 0, gated: 0, blocked1: 0, blocked2plus: 0 });
    assert.strictEqual(v.slots.used, 0);
    assert.strictEqual(v.slots.cells.length, 3);
  });
});

suite('buildDispatchView: slot strip, held strip, state bar', () => {
  test('the slot strip has `cap` cells, filled by the beads that use a slot (a lost session still does)', () => {
    const m = model();
    const { slots } = buildDispatchView(m, undefined);
    assert.strictEqual(slots.cap, 3);
    assert.strictEqual(slots.cells.length, 3);
    assert.deepStrictEqual(slots.cells.filter((c) => c.id).map((c) => c.id).sort(), ['bw-lost', 'bw-run']);
    assert.strictEqual(slots.used, 2);
    assert.strictEqual(slots.free, 1);
  });

  test('over the cap, every bead using a slot is still shown', () => {
    const { slots } = buildDispatchView(model({ cap: 1 }), undefined);
    assert.strictEqual(slots.cells.length, 2);
    assert.strictEqual(slots.free, 0);
  });

  test('the held strip lists held beads that use no slot, each with its state', () => {
    const { held } = buildDispatchView(model(), undefined);
    const byId = new Map(held.map((h) => [h.id, h.state]));
    assert.deepStrictEqual([...byId.keys()].sort(), ['bw-fail', 'bw-input', 'bw-merge', 'bw-out', 'bw-yours']);
    assert.strictEqual(byId.get('bw-input'), 'needs-input');
    assert.strictEqual(held.find((h) => h.id === 'bw-fail')!.stale, true);
  });

  test('bw-dkrz folded in: queued, verifying, merging and cleanup-pending are each counted (held, no slot), and in the strip; retrying holds a slot instead', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'] }),
      bead('bw-vf', { status: 'in_progress', labels: ['dispatch-verifying'] }),
      bead('bw-mg', { status: 'in_progress', labels: ['dispatch-merging'] }),
      bead('bw-rt', { status: 'in_progress', labels: ['dispatch-retrying'] }),
      bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
    ];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const { bar, held, slots } = buildDispatchView(m, undefined);
    assert.strictEqual(bar.heldNoSession, m.ledger.byState['session-lost'] + m.ledger.byState['needs-input'] + m.ledger.byState.failed + m.ledger.byState['awaiting-merge'] + m.ledger.byState.yours + m.ledger.byState.queued + m.ledger.byState.verifying + m.ledger.byState.merging + m.ledger.byState['cleanup-pending']);
    const heldIds = new Set(held.map((h) => h.id));
    for (const id of ['bw-q', 'bw-vf', 'bw-mg', 'bw-cl']) {
      assert.ok(heldIds.has(id), `${id} missing from the held strip`);
    }
    assert.ok(!heldIds.has('bw-rt'), 'retrying holds a slot, so it is not in the held strip');
    assert.ok(slots.cells.some((c) => c.id === 'bw-rt'), 'retrying is in the slot strip instead');
  });

  test('a held cell flags attention: session-lost, needs-input, failed, awaiting-merge and stale `yours`, not outside or fresh `yours`', () => {
    const { held } = buildDispatchView(model(), undefined);
    const attention = new Map(held.map((h) => [h.id, h.attention]));
    assert.strictEqual(attention.get('bw-fail'), true, 'failed always needs attention');
    assert.strictEqual(attention.get('bw-input'), true, 'needs-input always needs attention');
    assert.strictEqual(attention.get('bw-merge'), true, 'awaiting-merge always needs attention');
    assert.strictEqual(attention.get('bw-yours'), true, 'stale yours needs attention');
    assert.strictEqual(attention.get('bw-out'), false, 'in progress outside the dispatcher is an expected, quiet wait');
  });

  test('the held strip carries manualClaim, so its context menu can hide Hand back to system and Take over (bw-vsnu)', () => {
    const issues = [...syntheticIssues(), bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-1' } })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const { held } = buildDispatchView(m, undefined);
    assert.strictEqual(held.find((h) => h.id === 'bw-chat')!.manualClaim, true);
    assert.strictEqual(held.find((h) => h.id === 'bw-yours')!.manualClaim, false);
  });

  test('the bar model lists the seven groups in README order, each count equal to its model group, summing to every open bead', () => {
    const m = model();
    const { stateBar } = buildDispatchView(m, undefined);
    assert.deepStrictEqual(stateBar.map((c) => c.group), ['you', 'system', 'queue', 'yours', 'ready', 'blocked', 'plan']);
    assert.deepStrictEqual(stateBar.map((c) => c.label), ['Needs you', 'System working', 'Queued', 'Yours', 'Ready', 'Blocked', 'Needs planning']);
    for (const c of stateBar) {
      assert.strictEqual(c.count, m.items.filter((i) => i.group === c.group).length, c.group);
    }
    assert.strictEqual(stateBar.reduce((n, c) => n + c.count, 0), m.items.length);
  });

  test('a queued bead counts under Queued, not under Ready', () => {
    const m = deriveDispatch({ issues: [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'] })], liveSessions: new Set<string>(), now: NOW }, PREFS);
    const by = Object.fromEntries(buildDispatchView(m, undefined).stateBar.map((c) => [c.group, c.count]));
    assert.strictEqual(by.queue, 1);
    assert.strictEqual(by.ready, 0);
  });

  test('each segment is drawn at its attention level: Needs you act, the system and yours glance, the rest ignore', () => {
    const levels = Object.fromEntries(buildDispatchView(model(), undefined).stateBar.map((c) => [c.group, c.attention]));
    assert.deepStrictEqual(levels, { you: 'act', system: 'glance', queue: 'glance', yours: 'glance', ready: 'ignore', blocked: 'ignore', plan: 'ignore' });
  });

  test('the pools chip carries the model ledger\'s live pool counts unchanged (bw-hjrn.4)', () => {
    const m = model({ pools: { sessions: 3, gpu: 2 } });
    assert.deepStrictEqual(buildDispatchView(m, undefined).pools, m.ledger.pools);
    assert.deepStrictEqual(m.ledger.pools, [{ name: 'gpu', size: 2, used: 0 }]);
  });
});

suite('stateBarLabelsFit: the bar segment label (count + word; icon, colour and position always show) moves to mouseover when there is no room', () => {
  const WIDE = [{ label: 'Needs you', count: 3 }, { label: 'System working', count: 12 }, { label: 'Ready', count: 40 }];

  test('a wide bar fits every visible segment\'s label', () => {
    assert.strictEqual(stateBarLabelsFit(2000, WIDE), true);
  });

  test('a narrow bar moves the labels to hover for the same counts', () => {
    assert.strictEqual(stateBarLabelsFit(10, WIDE), false);
  });

  test('a zero-count segment needs no label width, so it never forces the hover fallback by itself', () => {
    const oneSegment = [{ label: 'Needs you', count: 1 }];
    const withZeros = [{ label: 'Needs you', count: 1 }, { label: 'System working', count: 0 }, { label: 'Ready', count: 0 }];
    assert.strictEqual(stateBarLabelsFit(200, oneSegment), stateBarLabelsFit(200, withZeros));
  });

  test('an all-zero bar always fits (nothing to show)', () => {
    assert.strictEqual(stateBarLabelsFit(0, [{ label: 'Needs you', count: 0 }]), true);
  });

  test('a longer word or a bigger count needs more width', () => {
    const short = [{ label: 'Ready', count: 1 }];
    const long = [{ label: 'Needs planning', count: 1234 }];
    const width = 120;
    assert.strictEqual(stateBarLabelsFit(width, short), true);
    assert.strictEqual(stateBarLabelsFit(width, long), false);
  });
});

suite('buildDispatchView: epics and beads', () => {
  test('bw-reme.1: every epic row carries its epic priority', () => {
    const m = model();
    const { epics } = buildDispatchView(m, undefined);
    assert.deepStrictEqual(epics.map((e) => e.priority), m.epics.map((e) => e.priority));
    assert.ok(epics.every((e) => Number.isInteger(e.priority)));
  });

  test('epic rows carry the rank number and a stripe cycling orange, purple, neutral; no state colour', () => {
    const { epics } = buildDispatchView(model(), undefined);
    assert.deepStrictEqual(epics.map((e) => [e.id, e.rank, e.stripe]), [['bw-e2', 1, 'orange'], ['bw-e1', 2, 'purple']]);
  });

  test('bw-reme.5: each epic row carries 7 group counts that sum to its open items and match the items groups', () => {
    const m = model();
    const { epics } = buildDispatchView(m, undefined);
    for (const e of epics) {
      const mine = m.items.filter((i) => i.epicId === e.id);
      assert.deepStrictEqual(e.stateBar.map((s) => s.group), ['you', 'system', 'queue', 'yours', 'ready', 'blocked', 'plan'], e.id);
      assert.deepStrictEqual(
        e.stateBar.map((s) => s.count),
        e.stateBar.map((s) => mine.filter((i) => i.group === s.group).length),
        e.id,
      );
      assert.strictEqual(e.stateBar.reduce((n, s) => n + s.count, 0), mine.length, `${e.id}: counts sum to the epic's open items`);
    }
    assert.ok(epics.some((e) => e.stateBar.find((s) => s.group === 'you')!.count > 0) && epics.some((e) => e.stateBar.find((s) => s.group === 'ready')!.count > 0), 'the fixture exercises the counts');
  });

  test('every open work item is a row; the queue order is the model rank', () => {
    const m = model();
    const v = buildDispatchView(m, undefined);
    assert.deepStrictEqual(v.beads.map((b) => b.id).sort(), m.items.map((i) => i.id).sort());
    assert.deepStrictEqual(v.beads.filter((b) => b.rank !== undefined).sort((a, b) => a.rank! - b.rank!).map((b) => b.id), m.queue);
  });

  test('`ids` lists exactly the beads the page can name', () => {
    const m = model();
    const v = buildDispatchView(m, undefined);
    assert.deepStrictEqual([...v.ids].sort(), m.items.map((i) => i.id).sort());
  });
});

suite('buildDispatchView: bead column', () => {
  const column = (id: string) => buildDispatchView(model(), id).selected!;
  const kinds = (id: string): ActionKind[] => column(id).actions.map((a) => a.kind);

  test('nothing is selected for no id, an unknown id or a closed bead', () => {
    assert.strictEqual(buildDispatchView(model(), undefined).selected, undefined);
    assert.strictEqual(buildDispatchView(model(), 'bw-nope').selected, undefined);
    assert.strictEqual(buildDispatchView(model(), 'bw-done').selected, undefined);
  });

  test('the action that names the fix, for each §4.1 state', () => {
    // Hold (bw-eptd.5) trails every state's own verbs (HOLDABLE_STATES: every state but cleanup-pending) -- even
    // outside, which had none before, now gets just Hold -- and Verify now (bw-eptd.11), which is on every open bead.
    assert.deepStrictEqual(kinds('bw-run'), ['stop', 'viewOutput', 'showSession', 'verifyNow', 'hold']);
    assert.deepStrictEqual(kinds('bw-lost'), ['relaunch', 'viewOutput', 'showSession', 'verifyNow', 'setAside', 'hold']);
    // bw-eptd.6: no Take over (attach) or Hand back to system on any state. bw-eptd.7: the five verbs on every bead
    // waiting on you, then the decision screen and the diff.
    assert.deepStrictEqual(kinds('bw-input'), ['showSession', 'verifyNow', 'merge', 'setAside', 'hold']);
    assert.deepStrictEqual(kinds('bw-fail'), ['openDetails', 'showSession', 'verifyNow', 'merge', 'setAside', 'hold', 'viewDecision']);
    assert.deepStrictEqual(kinds('bw-merge'), ['showSession', 'verifyNow', 'merge', 'setAside', 'hold', 'mergeReview', 'openDiff']);
    assert.deepStrictEqual(kinds('bw-yours'), ['showSession', 'verifyNow', 'setAside', 'hold']);
    assert.deepStrictEqual(kinds('bw-out'), ['verifyNow', 'hold']);
  });

  test('a manual claim gets only Set aside (plus Hold), names its chat session in reason, and a dead one says so (bw-vsnu)', () => {
    const issues = [...syntheticIssues(), bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-session-abc' } })];
    const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
    const c = buildDispatchView(m, 'bw-chat').selected!;
    assert.deepStrictEqual(c.actions.map((a) => a.kind), ['verifyNow', 'setAside', 'hold']);
    assert.strictEqual(c.manualClaim, true);
    assert.strictEqual(c.sessionDead, true);
    assert.strictEqual(c.reason, 'Claimed in a chat session (chat-session-abc) that is no longer running');
  });

  test('labels name the fix', () => {
    const label = (id: string) => column(id).actions[0]?.label;
    assert.strictEqual(label('bw-run'), 'Stop');
    assert.strictEqual(label('bw-lost'), 'Relaunch');
    assert.strictEqual(label('bw-input'), 'Show Session');
    assert.strictEqual(label('bw-fail'), 'Open handoff');
    assert.strictEqual(label('bw-merge'), 'Show Session');
    assert.strictEqual(label('bw-yours'), 'Show Session');
  });

  test('open beads: sling when eligible; otherwise the gate or blocker that must be cleared (Hold trails every one, bw-eptd.5)', () => {
    // Start session (bw-eptd.6) follows Sling on an Eligible bead.
    assert.deepStrictEqual(column('bw-r1').actions.map((a) => [a.kind, a.label]), [['sling', 'Start'], ['startSession', 'Start & show'], ['verifyNow', 'Verify now'], ['hold', 'Hold']]);
    assert.deepStrictEqual(column('bw-noac').actions.map((a) => [a.kind, a.label]), [['openDetails', 'Write acceptance criteria'], ['verifyNow', 'Verify now'], ['hold', 'Hold']]);
    assert.deepStrictEqual(column('bw-gate').actions.map((a) => [a.kind, a.label]), [['openDetails', 'Resolve: needs-design'], ['verifyNow', 'Verify now'], ['hold', 'Hold']]);
    // bw-vddu: a waiting bead also offers Sling (queued behind its blockers), after the blocker to open.
    assert.deepStrictEqual(column('bw-xblk').actions.map((a) => [a.kind, a.label, a.target]), [['select', 'Open bw-r2', 'bw-r2'], ['sling', 'Start', undefined], ['verifyNow', 'Verify now', undefined], ['hold', 'Hold', undefined]]);
    assert.deepStrictEqual(column('bw-draft').actions.map((a) => [a.kind, a.label]), [['openDetails', 'Resolve: carries the "draft" label'], ['verifyNow', 'Verify now'], ['hold', 'Hold']]);
    assert.deepStrictEqual(column('bw-def').actions.map((a) => a.kind), ['openDetails', 'verifyNow', 'hold']);
  });

  test('the gate strip is deps, label, criteria; a held bead has none', () => {
    assert.deepStrictEqual(column('bw-noac').gates.map((g) => [g.gate, g.ok]), [['deps', true], ['label', true], ['criteria', false]]);
    assert.deepStrictEqual(column('bw-run').gates, []);
  });

  test('the unblock path groups what must clear first: start now, in flight, gated, also blocked', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-top', { dependencies: [{ dependsOnId: 'bw-r1', type: 'blocks' }, { dependsOnId: 'bw-run', type: 'blocks' }, { dependsOnId: 'bw-gate', type: 'blocks' }, { dependsOnId: 'bw-xblk', type: 'blocks' }] }),
    ];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const groups = Object.fromEntries(buildDispatchView(m, 'bw-top').selected!.unblockPath.map((g) => [g.group, g.beads.map((b) => b.id)]));
    assert.deepStrictEqual(groups, { start: ['bw-r1', 'bw-r2'], 'in-flight': ['bw-run'], gated: ['bw-gate'], blocked: ['bw-xblk'] });
  });

  test('OPENS, ADVANCES and REACH on the selected column; an in-flight blocker names its fix with the freed count', () => {
    const issues = [...syntheticIssues(), bead('bw-need', { dependencies: blocks('bw-merge') })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const merge = buildDispatchView(m, 'bw-merge').selected!;
    assert.deepStrictEqual(merge.opens, ['bw-need']);
    assert.deepStrictEqual(merge.advances, []);
    assert.strictEqual(merge.unblockCount, 1);

    const need = buildDispatchView(m, 'bw-need').selected!;
    const inFlight = need.unblockPath.find((g) => g.group === 'in-flight')!;
    assert.deepStrictEqual(inFlight.beads.map((b) => b.id), ['bw-merge']);
    assert.strictEqual(inFlight.beads[0].fix, 'Merge, frees 1');
  });

  test('a queued bead slung behind its blockers says so (bw-fuzw)', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'blocked' } })];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.strictEqual(buildDispatchView(m, 'bw-q').selected!.reason, 'Queued: waiting for its blockers to close');
  });

  test('a queued bead waiting on a full pool names it (bw-hjrn.4)', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu' } })];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.strictEqual(buildDispatchView(m, 'bw-q').selected!.reason, 'Queued: waiting for a free unit in pool "gpu"');
  });

  test('bw-ayyu: a queued row names the pool holder and its current state, derived from the snapshot with no store write', () => {
    const waiting = bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued', 'pool:plan-jbnb-1'], metadata: { dispatch_wait_reason: 'pool:plan-jbnb-1' } });
    const reasonWith = (holderLabel: string) => {
      const holder = bead('bw-x', { status: 'in_progress', labels: [holderLabel, 'pool:plan-jbnb-1'] });
      const m = deriveDispatch({ issues: [waiting, holder], liveSessions: new Set<string>(), now: NOW }, PREFS);
      return buildDispatchView(m, 'bw-q').selected!.reason;
    };
    const before = JSON.stringify(waiting);
    const failed = reasonWith('dispatch-failed');
    const merge = reasonWith('dispatch-needs-merge');
    assert.match(failed, /^Queued: waiting for a free unit in pool "plan-jbnb-1", held by bw-x \(.+\)$/);
    assert.notStrictEqual(failed, merge, 'the holder changing state changes the row text');
    assert.strictEqual(JSON.stringify(waiting), before, 'and the waiting bead is untouched');
  });

  test('bw-ayyu: a stored legacy `held by` value still renders its holder when the snapshot has none', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued', 'pool:plan-jbnb-1'], metadata: { dispatch_wait_reason: 'pool:plan-jbnb-1 held by bw-x (failed)' } })];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.match(buildDispatchView(m, 'bw-q').selected!.reason, /^Queued: waiting for a free unit in pool "plan-jbnb-1", held by bw-x \(/);
  });

  test('the reason says why the bead is not simply startable', () => {
    assert.match(column('bw-noac').reason, /acceptance/i);
    assert.match(column('bw-xblk').reason, /bw-r2/);
    assert.match(column('bw-r1').reason, /#\d+/);
  });

  test('priority inheritance is carried', () => {
    const risen = model().items.find((i) => i.priorityFrom !== undefined && i.state === 'ready')!;
    const c = buildDispatchView(model(), risen.id).selected!;
    assert.strictEqual(c.priorityFrom, risen.priorityFrom);
    assert.ok(c.effectivePriority < c.priority);
  });
});

suite('buildDispatchView: epic focus', () => {
  test('the focused epic is carried only while it is an open epic of the model', () => {
    assert.strictEqual(buildDispatchView(model(), undefined, 'bw-e1').focusEpicId, 'bw-e1');
    assert.strictEqual(buildDispatchView(model(), undefined, 'bw-nope').focusEpicId, undefined);
    assert.strictEqual(buildDispatchView(model(), undefined, 'bw-run').focusEpicId, undefined, 'a bead is not an epic');
    assert.strictEqual(buildDispatchView(model(), undefined).focusEpicId, undefined);
  });
});

suite('buildDispatchView: lanes', () => {
  test('the canvas is every epic by default, with the selected unblock path', () => {
    const m = model();
    const v = buildDispatchView(m, 'bw-xblk', undefined);
    assert.deepStrictEqual(v.lanes.lanes.map((l) => l.id).slice(0, -1), m.epics.map((e) => e.id));
    assert.deepStrictEqual(v.lanes.path, ['bw-r2']);
  });

  test('a focused epic is the single-epic view: one lane', () => {
    const v = buildDispatchView(model(), undefined, 'bw-e2');
    assert.deepStrictEqual(v.lanes.lanes.map((l) => l.id), ['bw-e2']);
  });

  test('a focus that is not an open epic falls back to every epic', () => {
    const v = buildDispatchView(model(), undefined, 'bw-nope');
    assert.strictEqual(v.focusEpicId, undefined);
    assert.ok(v.lanes.lanes.length > 1);
  });
});

suite('buildDispatchView: epic map', () => {
  const cards = () => buildDispatchView(model(), undefined).epicMap;
  const card = (id: string) => cards().find((c) => c.id === id)!;

  test('cards come in epic order, with the rank and stripe of the epic rows', () => {
    const view = buildDispatchView(model(), undefined);
    assert.deepStrictEqual(view.epicMap.map((c) => [c.id, c.rank, c.stripe]), view.epics.map((e) => [e.id, e.rank, e.stripe]));
    assert.deepStrictEqual(view.epicMap.map((c) => c.id), ['bw-e2', 'bw-e1']);
  });

  test('the mini bar counts equal the model: done, in session, held, eligible, gated, blocked', () => {
    const m = model();
    for (const c of cards()) {
      const e = m.epics.find((x) => x.id === c.id)!;
      const mine = m.items.filter((i) => i.epicId === c.id);
      const n = (s: DispatchState) => mine.filter((i) => i.state === s).length;
      assert.deepStrictEqual(c.bar, {
        done: e.done,
        inSession: n('in-session'),
        held: HATCHED.reduce((t, s) => t + n(s), 0),
        eligible: e.eligible,
        gated: n('gated'),
        blocked: n('waiting'),
      });
      assert.strictEqual(c.open, e.open);
      assert.strictEqual(c.capstone, e.capstone);
    }
    assert.deepStrictEqual(card('bw-e1').bar, { done: 1, inSession: 1, held: 5, eligible: 2, gated: 3, blocked: 0 });
  });

  test('cross-epic needs and unblocks follow the unmet blocks edges between epics', () => {
    // bw-xblk (Beta) waits on bw-r2 (Alpha).
    assert.deepStrictEqual(card('bw-e2').needs.map((n) => n.id), ['bw-e1']);
    assert.deepStrictEqual(card('bw-e2').unblocks, []);
    assert.deepStrictEqual(card('bw-e1').unblocks.map((n) => n.id), ['bw-e2']);
    assert.deepStrictEqual(card('bw-e1').needs, []);
    assert.deepStrictEqual(card('bw-e1').unblocks[0], { id: 'bw-e2', rank: 1, title: 'Beta' });
  });

  test('a blocker in the same epic, or outside any epic, is not a cross-epic edge', () => {
    const issues = syntheticIssues();
    issues.push(bead('bw-same', { parent: 'bw-e2', dependencies: [{ dependsOnId: 'bw-x1', type: 'blocks' }] }));
    issues.push(bead('bw-none', { parent: 'bw-e2', dependencies: [{ dependsOnId: 'bw-n1', type: 'blocks' }] }));
    const c = buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), undefined).epicMap;
    assert.deepStrictEqual(c.find((x) => x.id === 'bw-e2')!.needs.map((n) => n.id), ['bw-e1']);
    assert.deepStrictEqual(c.find((x) => x.id === 'bw-e1')!.unblocks.map((n) => n.id), ['bw-e2']);
  });

  test('a card is live with a session, parked with only held beads, else idle', () => {
    assert.strictEqual(card('bw-e1').live, 'session');
    assert.strictEqual(card('bw-e2').live, 'none');
    const parked = deriveDispatch({ issues: syntheticIssues(), liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(buildDispatchView(parked, undefined).epicMap.find((c) => c.id === 'bw-e1')!.live, 'parked');
  });

  test('each filter shows exactly the epics it names', () => {
    const all = cards();
    assert.deepStrictEqual(filterEpicCards(all, 'all').map((c) => c.id), ['bw-e2', 'bw-e1']);
    assert.deepStrictEqual(filterEpicCards(all, 'in-flight').map((c) => c.id), ['bw-e1']);
    assert.deepStrictEqual(filterEpicCards(all, 'has-eligible').map((c) => c.id), ['bw-e2', 'bw-e1']);
    const quiet = all.map((c) => (c.id === 'bw-e2' ? { ...c, bar: { ...c.bar, eligible: 0 } } : c));
    assert.deepStrictEqual(filterEpicCards(quiet, 'has-eligible').map((c) => c.id), ['bw-e1']);
  });
});

suite('buildDispatchView: slot planner', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => bead(`bw-p${String(i).padStart(2, '0')}`, { priority: 2 }));
  const big = (n: number, cap: number) =>
    deriveDispatch({ issues: many(n), liveSessions: new Set(), now: NOW }, { ...PREFS, cap });

  test('the suggested batch is the top-ranked eligible beads, as many as there are free slots', () => {
    const m = model();
    const v = buildDispatchView(m, undefined);
    assert.strictEqual(v.slots.free, 1);
    assert.deepStrictEqual(v.planner.batch, m.queue.slice(0, 1));
    const wide = buildDispatchView(model({ cap: 5 }), undefined);
    assert.deepStrictEqual(wide.planner.batch, model({ cap: 5 }).queue.slice(0, 3));
  });

  test('the candidate table is the top 18 eligible beads, in rank order, each with its rank, priority and epic', () => {
    const m = big(25, 3);
    const v = buildDispatchView(m, undefined);
    assert.strictEqual(v.planner.candidates.length, 18);
    assert.deepStrictEqual(v.planner.candidates.map((c) => c.id), m.queue.slice(0, 18));
    assert.deepStrictEqual(v.planner.candidates.map((c) => c.rank), Array.from({ length: 18 }, (_, i) => i + 1));
    const small = buildDispatchView(model(), undefined);
    const first = small.planner.candidates[0];
    assert.deepStrictEqual([first.id, first.rank, first.effectivePriority, first.epicId], [model().queue[0], 1, 1, 'bw-e2']);
  });

  test('the table always holds the whole suggested batch, even when the free slots outnumber 18', () => {
    const m = big(30, 22);
    const v = buildDispatchView(m, undefined);
    assert.strictEqual(v.planner.batch.length, 22);
    assert.deepStrictEqual(v.planner.candidates.map((c) => c.id), m.queue.slice(0, 22));
  });

  test('no free slot means an empty batch; no eligible bead means no candidates', () => {
    const full = buildDispatchView(big(5, 0), undefined);
    assert.deepStrictEqual(full.planner.batch, []);
    assert.strictEqual(full.planner.candidates.length, 5);
    const none = buildDispatchView(deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS), undefined);
    assert.deepStrictEqual(none.planner, { candidates: [], batch: [], valve: [] });
  });
});

suite('editBatch: the planner batch the user adds to and removes from', () => {
  const view = () => buildDispatchView(model({ cap: 5 }), undefined); // 3 free slots, 5 eligible
  const queue = () => view().planner.candidates.map((c) => c.id);

  test('with no edit it is the suggestion', () => {
    assert.deepStrictEqual(editBatch(view(), undefined, {}), view().planner.batch);
  });

  test('adding puts the bead in rank order, and no more than the free slots are taken', () => {
    const q = queue();
    assert.deepStrictEqual(editBatch(view(), [q[2]], { add: q[0] }), [q[0], q[2]]);
    assert.deepStrictEqual(editBatch(view(), [q[0], q[1], q[2]], { add: q[3] }), [q[0], q[1], q[2]]);
  });

  test('removing takes the bead out; removing the last one leaves an empty batch, not the suggestion', () => {
    const q = queue();
    assert.deepStrictEqual(editBatch(view(), undefined, { remove: q[0] }), [q[1], q[2]]);
    assert.deepStrictEqual(editBatch(view(), [q[0]], { remove: q[0] }), []);
  });

  test('a bead that is no longer a candidate drops out of an edited batch', () => {
    const q = queue();
    assert.deepStrictEqual(editBatch(view(), [q[0], 'bw-slung'], {}), [q[0]]);
  });
});

suite('planner: When this batch lands and Your queue is the release valve (bw-1wr.10)', () => {
  const held = (id: string, label: string) => bead(id, { status: 'in_progress', labels: [label] });
  const issues = () => [
    bead('bw-r1'),
    bead('bw-r2'),
    bead('bw-r3', { priority: 3 }),
    bead('bw-w1', { dependencies: blocks('bw-r1') }),
    bead('bw-w2', { dependencies: blocks('bw-r2') }),
    bead('bw-w3', { dependencies: blocks('bw-r3') }),
    bead('bw-w12', { dependencies: blocks('bw-r1', 'bw-r2') }), // in neither member's OPENS on its own
    held('bw-hm', 'dispatch-needs-merge'),
    held('bw-h0', 'dispatch-needs-merge'),
    held('bw-hi', 'dispatch-needs-input'),
    held('bw-hf', 'dispatch-failed'),
    bead('bw-m1', { dependencies: blocks('bw-hm') }),
    bead('bw-m2', { dependencies: blocks('bw-hm') }),
    bead('bw-i1', { dependencies: blocks('bw-hi') }),
    bead('bw-f1', { dependencies: blocks('bw-hf') }),
  ];
  const view = () => buildDispatchView(deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, { ...PREFS, cap: 3 }), undefined);

  test('each candidate carries its OPENS; the batch-lands set is their union over the batch, minus the batch', () => {
    const v = view();
    assert.deepStrictEqual(v.planner.batch, ['bw-r1', 'bw-r2', 'bw-r3']);
    assert.deepStrictEqual(Object.fromEntries(v.planner.candidates.map((c) => [c.id, c.opens])), { 'bw-r1': ['bw-w1'], 'bw-r2': ['bw-w2'], 'bw-r3': ['bw-w3'] });
    assert.deepStrictEqual(batchLands(v, v.planner.batch), [
      { id: 'bw-w1', title: 'T bw-w1', state: 'waiting' },
      { id: 'bw-w2', title: 'T bw-w2', state: 'waiting' },
      { id: 'bw-w3', title: 'T bw-w3', state: 'waiting' },
    ]);
  });

  test('the batch-lands set follows the batch as the user edits it', () => {
    const v = view();
    const edited = editBatch(v, undefined, { remove: 'bw-r2' });
    assert.deepStrictEqual(batchLands(v, edited).map((r) => r.id), ['bw-w1', 'bw-w3']);
    assert.deepStrictEqual(batchLands(v, editBatch(v, edited, { remove: 'bw-r1' })).map((r) => r.id), ['bw-w3']);
    assert.deepStrictEqual(batchLands(v, []), []);
  });

  test('the valve lists the held beads ranked by how many beads finishing each frees; ties keep the held order', () => {
    const v = view();
    assert.deepStrictEqual(v.held.map((h) => h.id), ['bw-hi', 'bw-hf', 'bw-h0', 'bw-hm']);
    assert.deepStrictEqual(
      v.planner.valve.map((e) => [e.id, e.frees]),
      [
        ['bw-hm', 2],
        ['bw-hi', 1],
        ['bw-hf', 1],
        ['bw-h0', 0],
      ],
    );
    const top = v.planner.valve[0];
    assert.deepStrictEqual([top.title, top.state], ['T bw-hm', 'awaiting-merge']);
  });
});

suite('needsAttention: v2 states (bw-dafz)', () => {
  test('only cleanup-pending of the new states needs the user; queued, retrying and merging are quiet', () => {
    assert.strictEqual(needsAttention('cleanup-pending', false), true);
    for (const s of ['queued', 'retrying', 'merging'] as const) {
      assert.strictEqual(needsAttention(s, false), false, s);
    }
  });

  test('a yours bead with a dead session needs attention even when it is not stale (bw-vsnu)', () => {
    assert.strictEqual(needsAttention('yours', false, true), true);
    assert.strictEqual(needsAttention('yours', false, false), false);
    assert.strictEqual(needsAttention('yours', true, false), true);
  });
});

suite('buildDispatchView: what Peek shows for the selected bead (bw-vczt.7, rev-4 §3)', () => {
  test('its attention level and the session it records', () => {
    const issues = [...syntheticIssues(), bead('bw-ses', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: '5e551011-x' } })];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-ses']), now: NOW }, PREFS);
    const c = buildDispatchView(m, 'bw-ses').selected!;
    assert.strictEqual(c.attention, m.items.find((i) => i.id === 'bw-ses')!.attention);
    assert.strictEqual(c.session, '5e551011-x');
    assert.ok(!('session' in buildDispatchView(m, 'bw-r1').selected!), 'a bead with no session has none');
  });

  test('Waiting on: its unmet blockers; Unblocks: what it opens, then what it advances; each with title and state', () => {
    const m = model();
    const waiter = m.items.find((i) => i.state === 'waiting' && i.unmet.length > 0)!;
    const w = buildDispatchView(m, waiter.id).selected!;
    assert.deepStrictEqual(w.waitingOn.map((r) => r.id), waiter.unmet);
    for (const r of w.waitingOn) {
      const it = m.items.find((i) => i.id === r.id)!;
      assert.deepStrictEqual(r, { id: it.id, title: it.title, state: it.state });
    }
    const opener = m.items.find((i) => i.opens.length > 0)!;
    const o = buildDispatchView(m, opener.id).selected!;
    assert.deepStrictEqual(o.unblocks.map((r) => r.id), [...opener.opens, ...opener.advances]);
    assert.ok(o.unblocks.every((r) => r.title !== '' && r.state !== undefined));
  });
});

suite('dispatchPanelModel buildDispatchView: bead mentions in the reason and the epic capstone (bw-suxd.6)', () => {
  const mentions = (segments: TextSegment[]) => segments.filter((s) => s.mention !== undefined).map((s) => s.text);

  test("a needs-input bead's why naming another known bead yields a mention segment for it, none for itself, and the segments rejoin to the reason", () => {
    const why = 'Should bw-r1 land before bw-ask, or wait for bw-nope?';
    const issues = [...syntheticIssues(), bead('bw-ask', { status: 'in_progress', labels: ['dispatch-needs-input'], parent: 'bw-e1', metadata: { verify: JSON.stringify({ reason: why }) } })];
    const c = buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), 'bw-ask').selected!;
    assert.strictEqual(c.state, 'needs-input', 'premise: the bead is needs-input');
    assert.strictEqual(c.reason, why);
    assert.deepStrictEqual(mentions(c.reasonText), ['bw-r1'], 'bw-r1 is known; bw-ask is the bead itself; bw-nope resolves nowhere');
    assert.strictEqual(c.reasonText.map((s) => s.text).join(''), why);
    const r1 = c.reasonText.find((s) => s.text === 'bw-r1')!.mention!;
    assert.deepStrictEqual(r1, { title: 'T bw-r1', state: 'ready', session: false, terminal: false, manual: false, epic: false, held: false });
  });

  test('an epic capstone naming a child yields a segment for it; the epic itself stays plain', () => {
    const issues = [...syntheticIssues(), bead('bw-e3', { issueType: 'epic', title: 'Gamma', description: 'bw-e3 ships when bw-g1 lands.\nMore.' }), bead('bw-g1', { parent: 'bw-e3' })];
    const card = buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), undefined).epicMap.find((x) => x.id === 'bw-e3')!;
    assert.strictEqual(card.capstone, 'bw-e3 ships when bw-g1 lands.');
    assert.deepStrictEqual(mentions(card.capstoneText), ['bw-g1']);
    assert.strictEqual(card.capstoneText.map((s) => s.text).join(''), card.capstone);
  });

  test('a mention of an epic carries the epic flag and no state', () => {
    const issues = [...syntheticIssues(), bead('bw-e3', { issueType: 'epic', title: 'Gamma', description: 'Follows bw-e2.' })];
    const card = buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), undefined).epicMap.find((x) => x.id === 'bw-e3')!;
    assert.deepStrictEqual(card.capstoneText.find((s) => s.text === 'bw-e2')!.mention, { title: 'Beta', session: false, terminal: false, manual: false, epic: true, held: false });
  });
});

suite('a legacy dispatch-submitted bead reads as Verifying until migrated (bw-eptd.6)', () => {
  test('its tile label, reason and actions are Verifying\'s: Show Session (its session lives on through verify, bw-eptd.7), Verify now (bw-eptd.11) and Hold (bw-eptd.5)', () => {
    const issues = [...syntheticIssues(), bead('bw-sub', { status: 'in_progress', labels: ['dispatch-submitted'] })];
    const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
    const c = buildDispatchView(m, 'bw-sub').selected!;
    assert.strictEqual(c.state, 'verifying');
    assert.ok(c.reason.length > 0);
    assert.deepStrictEqual(c.actions.map((a) => a.kind), ['showSession', 'verifyNow', 'hold']);
  });
});

suite('formatPaceDuration (bw-rnhf): <60m plain minutes; <24h hours+minutes, 0m dropped; >=24h days+hours, rounded', () => {
  test('under an hour: plain minutes', () => {
    assert.strictEqual(formatPaceDuration(45 * 60_000), '45m');
    assert.strictEqual(formatPaceDuration(0), '0m');
  });

  test('under a day: hours and minutes, minutes dropped when exactly 0', () => {
    assert.strictEqual(formatPaceDuration((2 * 60 + 10) * 60_000), '2h 10m');
    assert.strictEqual(formatPaceDuration(3 * 60 * 60_000), '3h');
  });

  test('a day or more: rounded to whole hours first, then days and hours, hours dropped when 0', () => {
    // 53h20m -> rounds to the nearest whole hour (53h) before splitting into days+hours.
    assert.strictEqual(formatPaceDuration((2 * 24 + 5) * 60 * 60_000 + 20 * 60_000), '2d 5h');
    assert.strictEqual(formatPaceDuration(4 * 24 * 60 * 60_000), '4d');
    // 24h30m rounds to 25h -> 1d 1h, not 1d 0h.
    assert.strictEqual(formatPaceDuration(24 * 60 * 60_000 + 30 * 60_000), '1d 1h');
  });
});

suite('capacity mini-meters (bw-rnhf, pace-projection redesign of bw-hjrn.2)', () => {
  const windowReading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
  const baseReading = () => ({
    window: windowReading(46, 2.5 * 60 * 60 * 1000), // half the 5h window elapsed
    week: windowReading(62, 3.5 * 24 * 60 * 60 * 1000),
    observedAt: new Date(NOW - 3 * 60 * 1000).toISOString(),
    sessionId: 'probe-1',
  });
  const READING = (over: Partial<ReturnType<typeof baseReading>> = {}) => ({ ...baseReading(), ...over });

  test('values come only from the snapshot\'s capacity reading: window then week, in order', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING() }, PREFS);
    const [windowMeter, weekMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.label, 'Window');
    assert.strictEqual(windowMeter.usedPct, 46);
    assert.strictEqual(windowMeter.usedLabel, '46% used');
    assert.strictEqual(windowMeter.hasReading, true);
    assert.strictEqual(weekMeter.label, 'Week');
    assert.strictEqual(weekMeter.usedPct, 62);
    assert.strictEqual(weekMeter.usedLabel, '62% used');
  });

  test('with no reading, a meter says so in words instead of showing a 0% bar', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    for (const meter of buildDispatchView(m, undefined, undefined, NOW).capacityMeters) {
      assert.strictEqual(meter.hasReading, false);
      assert.strictEqual(meter.usedLabel, 'No reading');
      assert.strictEqual(meter.usedPct, 0);
      assert.strictEqual(meter.projection, undefined);
      assert.match(meter.tooltip, /no capacity reading yet/);
    }
  });

  test('claude not found (bw-hjrn.15): each meter names the reason and the next step, not a bare "No reading"', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacityUnavailable: 'claude-not-found' }, PREFS);
    for (const meter of buildDispatchView(m, undefined, undefined, NOW).capacityMeters) {
      assert.strictEqual(meter.hasReading, false);
      assert.strictEqual(meter.usedLabel, 'claude not found');
      assert.strictEqual(meter.usedPct, 0);
      assert.match(meter.tooltip, /could not find your claude CLI/);
      assert.match(meter.tooltip, /reload the window/i);
    }
  });

  test('a real reading wins over a stale not-found reason', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING(), capacityUnavailable: 'claude-not-found' }, PREFS);
    const [windowMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.usedLabel, '46% used');
  });

  test('a window missing from an otherwise-present reading also says so, not 0%', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: { ...READING(), week: undefined } }, PREFS);
    const [windowMeter, weekMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.hasReading, true);
    assert.strictEqual(weekMeter.hasReading, false);
    assert.strictEqual(weekMeter.usedLabel, 'No reading');
  });

  test('no projection before 5% of the period has elapsed: only the used mark shows', () => {
    const m = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ window: windowReading(3, WINDOW_DURATION_MS * 0.96) }) }, // 4% elapsed
      PREFS,
    );
    const [windowMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.hasReading, true);
    assert.strictEqual(windowMeter.usedPct, 3);
    assert.strictEqual(windowMeter.projection, undefined);
    assert.match(windowMeter.tooltip, /too early to project/);
  });

  test('under pace: p = round(used/elapsed), capped display at 100, label "{p}% at reset" in the blue accent state', () => {
    const m = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ window: windowReading(46, WINDOW_DURATION_MS * 0.5) }) }, // 50% elapsed
      PREFS,
    );
    const [windowMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.projection?.over, false);
    assert.strictEqual(windowMeter.projection?.pct, 92); // round(46 / 0.5) = 92
    assert.strictEqual(windowMeter.projection?.label, '92% at reset');

    const saturated = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ window: windowReading(96, WINDOW_DURATION_MS * 0.5) }) },
      PREFS,
    );
    const [satMeter] = buildDispatchView(saturated, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(satMeter.projection?.over, true, 'round(96 / 0.5) = 192 > 100');
    assert.strictEqual(satMeter.projection?.pct, 100, 'the bar position is capped at 100 even though p is unclamped');
  });

  test('over pace: projected to exceed the cap, label "runs out in {t}" in the over accent state', () => {
    // 80% used at 50% elapsed -> p = round(80/0.5) = 160, over. runsOutIn = (0.5*100/80 - 0.5) * period = 0.125 * period.
    const m = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ window: windowReading(80, WINDOW_DURATION_MS * 0.5) }) },
      PREFS,
    );
    const [windowMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.strictEqual(windowMeter.projection?.over, true);
    assert.strictEqual(windowMeter.projection?.pct, 100);
    assert.strictEqual(windowMeter.projection?.label, `runs out in ${formatPaceDuration(WINDOW_DURATION_MS * 0.125)}`);
  });

  test('tooltip: "{long name} · {u}% used · resets {clock} (in {timeLeft}) · {pace text}"', () => {
    // 46% used, half the 5h window elapsed: p = round(46/0.5) = 92% at reset, 2h30m left.
    const remainingMs = WINDOW_DURATION_MS * 0.5;
    const m = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ window: windowReading(46, remainingMs) }) },
      PREFS,
    );
    const [windowMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    const resetDate = new Date(NOW + remainingMs);
    const clock = `${String(resetDate.getHours()).padStart(2, '0')}:${String(resetDate.getMinutes()).padStart(2, '0')}`;
    assert.strictEqual(windowMeter.tooltip, `5-hour window · 46% used · resets ${clock} (in 2h 30m) · on pace for 92%`);
  });

  test('tooltip over pace names "running out in {t}"; week meter names a "7-day window"', () => {
    const m = deriveDispatch(
      { issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: READING({ week: windowReading(80, WEEK_DURATION_MS * 0.5) }) },
      PREFS,
    );
    const [, weekMeter] = buildDispatchView(m, undefined, undefined, NOW).capacityMeters;
    assert.match(weekMeter.tooltip, /^7-day window · 80% used/);
    assert.match(weekMeter.tooltip, /running out in /);
  });
});

suite('the low-fuel warning and the reserve zone (bw-hjrn.9)', () => {
  const windowReading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
  const reading = (window: number, week: number) => ({
    window: windowReading(window, WINDOW_DURATION_MS / 2),
    week: windowReading(week, WEEK_DURATION_MS / 2),
    observedAt: new Date(NOW).toISOString(),
    sessionId: 'probe-1',
  });
  const viewOf = (capacity: ReturnType<typeof reading> | undefined, over: Partial<DispatchPrefs> = {}) =>
    buildDispatchView(deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity }, { ...PREFS, ...over }), undefined, undefined, NOW);

  // Each outlook state, both at once, and no reading: the row's text in the panel, and that it is needsYouModel's own value.
  for (const [name, capacity, text] of [
    ['window will run out (into the reserve)', reading(50, 40), /^Window reaches your 15% reserve ~\d\d:\d\d at this pace; resets \d\d:\d\d$/],
    ['week will run out (to empty)', reading(40, 80), /^Week runs out ~\w{3} \d\d:\d\d at this pace; resets \w{3} \d\d:\d\d$/],
    ['window in the reserve', reading(90, 40), /^Window: in your 15% reserve, resets \d\d:\d\d$/],
    ['both periods at once', reading(90, 92), /^Window: in your 15% reserve, resets \d\d:\d\d · Week: in your 10% reserve, resets \w{3} \d\d:\d\d$/],
    ['neither running low', reading(40, 40), undefined],
    ['no reading', undefined, undefined],
  ] as const) {
    test(`${name}: ${text ? 'the panel carries the row' : 'no row'}, the same value as needsYouModel's capacityWarning`, () => {
      const view = viewOf(capacity);
      assert.deepStrictEqual(view.capacityWarning, capacityWarning(capacityOutlook(capacity, DEFAULT_CAPACITY_RESERVE, NOW)));
      if (text) {
        assert.match(view.capacityWarning?.text ?? '', text);
      } else {
        assert.strictEqual(view.capacityWarning, undefined);
      }
    });
  }

  test('the warning follows the reserve setting carried on the model', () => {
    const view = viewOf(reading(82, 40), { capacityReserve: { windowPercent: 20, weekPercent: 10 } });
    assert.match(view.capacityWarning?.text ?? '', /^Window: in your 20% reserve, /);
  });

  test('each meter with a reading carries its reserve zone: window from 85%, week from 90% by default', () => {
    const [windowMeter, weekMeter] = viewOf(reading(40, 40)).capacityMeters;
    assert.deepStrictEqual(windowMeter.reserve, { startPct: 85, label: 'Your 15% reserve starts at 85%' });
    assert.deepStrictEqual(weekMeter.reserve, { startPct: 90, label: 'Your 10% reserve starts at 90%' });
  });

  test('the reserve zone follows the settings', () => {
    const [windowMeter, weekMeter] = viewOf(reading(40, 40), { capacityReserve: { windowPercent: 20, weekPercent: 5 } }).capacityMeters;
    assert.strictEqual(windowMeter.reserve?.startPct, 80);
    assert.strictEqual(weekMeter.reserve?.startPct, 95);
  });

  test('no reading, no zone: there is no bar to shade', () => {
    for (const meter of viewOf(undefined).capacityMeters) {
      assert.strictEqual(meter.reserve, undefined);
    }
  });

  test('buildCapacityMeters with no reserve given draws no zone (its existing callers are unchanged)', () => {
    for (const meter of buildCapacityMeters(reading(40, 40), NOW)) {
      assert.strictEqual(meter.reserve, undefined);
    }
  });
});
