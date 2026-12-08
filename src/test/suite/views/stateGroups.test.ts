import * as assert from 'assert';
import { META_DISPATCH_BACKEND } from '../../../backend/backendSelection';
import {
  activeBeadsGroupOf,
  deriveDispatch,
  DispatchItem,
  DispatchModel,
  DispatchPrefs,
  sidebarGroupOf,
  STATE_GROUP_ORDER,
  STATE_GROUP_WORD,
  STATE_TABLE,
  StateGroup,
  STATES,
  STRIP_STATE_GROUP,
  VISIBLE_GROUP_LABEL,
} from '../../../dispatch/model/dispatch';
import { cardKindOf } from '../../../views/cardAnatomy';
import { laneCardOf } from '../../../views/dispatchGraphModel';
import { buildNowView } from '../../../views/nowModel';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const MARKS = { onPath: false, onDownstream: false, selected: false };
const held = (id: string, label: string) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1' });

/** Every `DispatchState`, each in at least one bead: the synthetic fixture (every §4.1 state) plus the held ones it does not carry. */
const issues = [
  ...syntheticIssues(),
  held('bw-q', 'dispatch-queued'),
  held('bw-rt', 'dispatch-retrying'),
  held('bw-vf', 'dispatch-verifying'),
  held('bw-mg', 'dispatch-merging'),
  held('bw-pr', 'dispatch-pr-open'),
  held('bw-park', 'dispatch-parked'),
  held('bw-rev', 'dispatch-review'),
  bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
  bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
];
const model: DispatchModel = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, unreachableBackends: new Set(['gasCity']), now: NOW }, PREFS);

/** The group the Now tab puts an item in: the column it is drawn in, none for the Backlog. */
function nowGroupOf(id: string): StateGroup {
  const view = buildNowView(model, undefined);
  const inColumn = (rows: readonly { id: string }[]) => rows.some((r) => r.id === id);
  if (inColumn(view.queued.children)) return 'queued';
  if (inColumn(view.working.children)) return 'working';
  if (inColumn(view.needsYou)) return 'needsYou';
  if (inColumn(view.cleanups)) return 'done';
  return 'backlog';
}

/** The group the graph card says it is in (`LaneCard.visibleGroup`). */
function cardGroupOf(i: DispatchItem): StateGroup {
  const v = laneCardOf(i, MARKS).visibleGroup;
  return v === 'waitingOnYou' ? 'needsYou' : v ?? 'backlog';
}

suite('state groups (bw-hfze.8): one state-to-group table, read by every view', () => {
  test('AC1: the table gives every DispatchState exactly one of the five groups', () => {
    for (const s of STATES) {
      assert.ok(STATE_GROUP_ORDER.includes(STATE_TABLE[s].group), s);
    }
    assert.deepStrictEqual(Object.keys(STATE_TABLE).sort(), [...STATES].sort());
  });

  test('AC2: every state is in the same group in the sidebar, the Now tab, the ledger/strip and the graph card', () => {
    const seen = new Set<string>();
    for (const i of model.items) {
      seen.add(i.state);
      const expected = STATE_TABLE[i.state].group;
      const where = `${i.id} (${i.state})`;
      assert.strictEqual(sidebarGroupOf(i), expected, `${where}: sidebar`);
      assert.strictEqual(STRIP_STATE_GROUP[i.group], expected, `${where}: ledger/strip`);
      assert.strictEqual(nowGroupOf(i.id), expected, `${where}: Now`);
      assert.strictEqual(cardGroupOf(i), expected, `${where}: graph card`);
      assert.strictEqual(activeBeadsGroupOf(i) ?? 'backlog', expected, `${where}: Active Beads`);
    }
    assert.deepStrictEqual([...STATES].filter((s) => !seen.has(s)), [], 'the fixture covers every state');
  });

  test('AC1: the view group words are the table\'s words', () => {
    assert.deepStrictEqual([VISIBLE_GROUP_LABEL.queued, VISIBLE_GROUP_LABEL.working, VISIBLE_GROUP_LABEL.done], [STATE_GROUP_WORD.queued, STATE_GROUP_WORD.working, STATE_GROUP_WORD.done]);
  });

  test('AC2: parked is Working on every surface, and no longer a Failed card', () => {
    const parked = model.items.find((i) => i.state === 'parked')!;
    assert.strictEqual(nowGroupOf(parked.id), 'working');
    assert.strictEqual(cardKindOf({ state: 'parked' }), 'running');
  });

  test('AC3: Queued is its own group, not under Working', () => {
    const view = buildNowView(model, undefined);
    assert.ok(view.queued.children.some((c) => c.id === 'bw-q'));
    assert.ok(!view.working.children.some((c) => c.id === 'bw-q'));
    assert.strictEqual(view.queued.label, `Queued (${view.queued.children.length})`);
  });

  test('AC3: a queued bead waiting on other beads is Queued; an un-enqueued waiting, gated or deferred bead is Backlog and in no active view', () => {
    const m = deriveDispatch(
      {
        issues: [bead('bw-dep'), held('bw-qb', 'dispatch-queued'), bead('bw-wait', { dependencies: [{ issueId: 'bw-wait', dependsOnId: 'bw-dep', type: 'blocks' }] } as never), bead('bw-gt', { labels: ['needs-design'] }), bead('bw-df', { status: 'deferred' })],
        liveSessions: new Set(),
        now: NOW,
      },
      PREFS,
    );
    const byId = new Map(m.items.map((i) => [i.id, i]));
    const queuedWaiting = deriveDispatch({ issues: [bead('bw-dep'), bead('bw-qw', { status: 'in_progress', labels: ['dispatch-queued'], dependencies: [{ issueId: 'bw-qw', dependsOnId: 'bw-dep', type: 'blocks' }] } as never)], liveSessions: new Set(), now: NOW }, PREFS);
    const qw = queuedWaiting.items.find((i) => i.id === 'bw-qw')!;
    assert.strictEqual(qw.state, 'queued');
    assert.strictEqual(cardGroupOf(qw), 'queued', 'a queued bead waiting on other beads is Queued');
    for (const id of ['bw-wait', 'bw-gt', 'bw-df']) {
      const i = byId.get(id)!;
      assert.ok(['waiting', 'gated', 'deferred'].includes(i.state), `${id} is ${i.state}`);
      assert.strictEqual(activeBeadsGroupOf(i), undefined, `${id}: not in the active views`);
      assert.strictEqual(cardGroupOf(i), 'backlog', id);
    }
  });
});
