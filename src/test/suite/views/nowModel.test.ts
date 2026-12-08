import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { buildLanesView } from '../../../views/dispatchGraphModel';
import { queuedNode, workingNode } from '../../../views/dispatchTreeModel';
import { activeBeadsNeedsYouRows } from '../../../views/needsYouModel';
import { buildNowView } from '../../../views/nowModel';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const HOUR = 60 * 60 * 1000;

const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1', ...over });

/** The synthetic fixture (every §4.1 state) plus the held states `activeNodeOf` resolves beyond it
 * (queued, retrying, verifying, merging, submitted -- the same combination `dispatch.test.ts`'s own
 * `activeNodeOf` suite uses), plus two beads closed within the landed window. */
function issuesWithEveryState(): Issue[] {
  return [
    ...syntheticIssues(),
    held('bw-q', 'dispatch-queued'),
    held('bw-rt', 'dispatch-retrying'),
    held('bw-vf', 'dispatch-verifying', { parent: undefined }),
    held('bw-mg', 'dispatch-merging'),
    held('bw-sub', 'dispatch-submitted'),
    bead('bw-landed1', { status: 'closed', closedAt: new Date(NOW - 1 * HOUR).toISOString() }),
    bead('bw-landed2', { status: 'closed', closedAt: new Date(NOW - 2 * HOUR).toISOString() }),
  ];
}

suite('nowModel: the Now tab groups beads as Working / Needs You / Done, the way Active Beads does (bw-rjtj)', () => {
  const cleanup = (id: string, merged: boolean) =>
    bead(id, { status: 'closed', labels: ['dispatch-cleanup-pending'], ...(merged ? { metadata: { merged_commit: 'abc' } } : {}) });
  const issues = [...issuesWithEveryState(), cleanup('bw-cleanretry', true), cleanup('bw-cleanstuck', false)];
  const model = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const asks: PendingAsk[] = [
    { beadId: 'bw-q', sessionId: 's1', toolUseId: 'tu-1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'A' }] }] } },
  ];
  const nowView = buildNowView(model, undefined, undefined, asks);
  const stateOf = (id: string) => model.items.find((i) => i.id === id)?.state;
  const rowId = (r: { id: string }): string => ('treeId' in r ? String((r as { treeId: string }).treeId) : r.id);

  test('AC1/AC2: Needs You is one flat list, identical to Active Beads\' Needs You in ids, order and rows (pending asks first)', () => {
    const sidebar = activeBeadsNeedsYouRows(model, asks);
    assert.deepStrictEqual(nowView.needsYou.map(rowId), sidebar.map(rowId));
    assert.deepStrictEqual(nowView.needsYou, sidebar);
    assert.ok(nowView.needsYou.length > 1 && 'ask' in nowView.needsYou[0], 'the pending ask leads the list');
    assert.ok(nowView.needsYou.every((r) => !('children' in r) && !('move' in r)), 'no sub-group nodes');
    for (const state of ['needs-input', 'failed', 'awaiting-merge']) {
      assert.ok(nowView.needsYou.some((r) => stateOf(r.id) === state), `the fixture has a Needs You ${state} bead`);
    }
  });

  test('AC3: each Needs You card shows the icon its Active Beads row shows', () => {
    const sidebar = new Map(activeBeadsNeedsYouRows(model, asks).map((r) => [rowId(r), r.icon]));
    for (const r of nowView.needsYou) {
      assert.ok(r.icon, `${r.id} has an icon`);
      assert.strictEqual(r.icon, sidebar.get(rowId(r)), r.id);
    }
  });

  test('bw-ecuk AC2: a bead both cleanup-pending and landed is in cleanups, not in done', () => {
    const both = bead('bw-both', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc' }, closedAt: new Date(NOW - HOUR).toISOString() });
    const m = deriveDispatch({ issues: [both, bead('bw-landed1', { status: 'closed', closedAt: new Date(NOW - HOUR).toISOString() })], liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.ok(m.landed.some((l) => l.id === 'bw-both'), 'the bead is in model.landed');
    const v = buildNowView(m, undefined);
    assert.deepStrictEqual(v.cleanups.map((c) => c.id), ['bw-both']);
    assert.deepStrictEqual(v.done.map((l) => l.id), ['bw-landed1']);
  });

  test('AC4: Working is the Active Beads Working group; a retryable cleanup is Done with its warning icon, a stuck one is Needs You', () => {
    assert.deepStrictEqual(nowView.working, workingNode(model, undefined, true));
    assert.deepStrictEqual(nowView.queued, queuedNode(model, undefined, true));
    const working = nowView.working.children.map((c) => c.id);
    assert.ok(!working.includes('bw-cleanretry') && !working.includes('bw-cleanstuck'));
    assert.deepStrictEqual(nowView.cleanups.map((c) => [c.id, c.icon]), [['bw-cleanretry', 'warning']]);
    assert.ok(!nowView.needsYou.some((r) => r.id === 'bw-cleanretry'));
    assert.ok(nowView.needsYou.some((r) => r.id === 'bw-cleanstuck'));
    assert.deepStrictEqual(nowView.done.map((l) => l.id), ['bw-landed1', 'bw-landed2'], 'the landed beads are unchanged');
  });

  test('a parked bead is Working', () => {
    const parked = deriveDispatch({ issues: [held('bw-pk', 'dispatch-parked')], liveSessions: new Set(), now: NOW }, PREFS);
    assert.deepStrictEqual(buildNowView(parked, undefined).working.children.map((c) => c.id), ['bw-pk']);
  });

  test('an eligible, blocked or deferred bead is in none of the three', () => {
    const shown = new Set([...nowView.needsYou.map((r) => r.id), ...nowView.queued.children.map((c) => c.id), ...nowView.working.children.map((c) => c.id)]);
    for (const i of model.items.filter((x) => ['ready', 'waiting', 'deferred'].includes(x.state))) {
      assert.ok(!shown.has(i.id), `${i.id} (${i.state}) is shown`);
    }
  });

  test('with no asks, Needs You holds no ask row', () => {
    assert.ok(buildNowView(model, undefined).needsYou.every((r) => !('ask' in r)));
  });
});

suite('nowModel: every entry has the Graph\'s own card (bw-byxb AC1, AC2)', () => {
  const issues = [...issuesWithEveryState()];
  const model = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const asks: PendingAsk[] = [
    { beadId: 'bw-q', sessionId: 's1', toolUseId: 'tu-1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'A' }] }] } },
  ];
  const nowView = buildNowView(model, NOW - 90 * 60 * 1000, 'bw-mg', asks);
  const graphCards = new Map(buildLanesView(model, {}).lanes.flatMap((l) => [...l.columns.flat(), ...l.plan]).map((c) => [c.id, c]));

  test('every Needs You, Working and Done entry has a card, and nothing else does', () => {
    const want = [
      ...nowView.needsYou.map((r) => ('treeId' in r ? r.treeId : r.id)),
      ...nowView.queued.children.map((c) => c.id),
      ...nowView.working.children.map((c) => c.id),
      ...nowView.cleanups.map((c) => c.id),
      ...nowView.done.map((l) => l.id),
    ];
    assert.deepStrictEqual(Object.keys(nowView.cards).sort(), [...new Set(want)].sort());
  });

  test('a bead\'s Now card is its Graph card (same facts, so the same contextProps), selection aside', () => {
    const working = [...nowView.queued.children, ...nowView.working.children].filter((c) => graphCards.has(c.id));
    assert.ok(working.length > 0);
    for (const n of working) {
      assert.deepStrictEqual({ ...nowView.cards[n.id], selected: false, onPath: false, onDownstream: false, onCriticalPath: false }, { ...graphCards.get(n.id)!, selected: false, onPath: false, onDownstream: false, onCriticalPath: false }, n.id);
    }
  });

  test('a landed bead is a done card whose line is its age and what it unblocked; new ones say so', () => {
    const c = nowView.cards['bw-landed1']!;
    assert.deepStrictEqual([c.kind, c.done, c.word, c.title], ['done', true, 'Done', nowView.done.find((l) => l.id === 'bw-landed1')!.title]);
    assert.match(c.excerpt!, /^New · 1h 0m/);
    assert.ok(!nowView.cards['bw-landed2']!.excerpt!.startsWith('New'));
  });

  test('a pending ask is the bead\'s card worded Asking, a decision card carrying the question', () => {
    const ask = nowView.needsYou.find((r) => 'ask' in r)! as { treeId: string; description: string };
    const c = nowView.cards[ask.treeId]!;
    assert.deepStrictEqual([c.id, c.kind, c.word, c.excerpt], ['bw-q', 'decision', 'Asking', ask.description]);
  });

  test('the selected bead\'s card is marked selected, and only it', () => {
    assert.deepStrictEqual(Object.values(nowView.cards).filter((c) => c.selected).map((c) => c.id), ['bw-mg']);
  });
});

suite('nowModel: the "new" marker (AC3)', () => {
  const issues: Issue[] = [
    bead('bw-old', { status: 'closed', closedAt: new Date(NOW - 3 * HOUR).toISOString() }),
    bead('bw-fresh', { status: 'closed', closedAt: new Date(NOW - 1 * HOUR).toISOString() }),
  ];
  const model = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);

  test('no last-look recorded (the panel\'s first-ever open) marks nothing new -- there is no earlier look for "since" to mean anything against', () => {
    const nowView = buildNowView(model, undefined);
    // Both closed beads listed, neither new (the old check passed with one of them missing).
    assert.deepStrictEqual(nowView.done.map((l) => [l.id, l.isNew]).sort(), [['bw-fresh', false], ['bw-old', false]]);
  });

  test('a bead closed after the last look is new; one closed before it is not', () => {
    const nowView = buildNowView(model, NOW - 2 * HOUR);
    const byId = new Map(nowView.done.map((l) => [l.id, l.isNew]));
    assert.strictEqual(byId.get('bw-fresh'), true);
    assert.strictEqual(byId.get('bw-old'), false);
  });
});
