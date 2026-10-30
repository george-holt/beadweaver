import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { activeBeadsGroupsOf, deriveDispatch, DispatchPrefs, visibleGroupsOf } from '../../../dispatch/model/dispatch';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { activeBeadsNeedsYouChildren } from '../../../views/needsYouModel';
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

suite('nowModel: the Dispatch panel\'s Now tab groups beads as Working / Waiting on you / Done (bw-eptd.7 AC7)', () => {
  const model = deriveDispatch({ issues: issuesWithEveryState(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const nowView = buildNowView(model, undefined);
  const groups = visibleGroupsOf(model.items);
  const stateOf = (id: string) => model.items.find((i) => i.id === id)?.state;

  test('Waiting on you lists exactly the waiting-on-you ids, Ready to merge among them under its own sub-group', () => {
    const got = nowView.waitingOnYou.flatMap((g) => g.children.map((c) => c.id));
    assert.deepStrictEqual(got.slice().sort(), groups.waitingOnYou.slice().sort());
    const merge = nowView.waitingOnYou.find((g) => g.move === 'merge');
    assert.ok(merge && merge.children.length > 0 && merge.children.every((c) => stateOf(c.id) === 'awaiting-merge'), 'a Ready to merge sub-group of awaiting-merge beads');
    for (const state of ['needs-input', 'failed', 'awaiting-merge']) {
      assert.ok(got.some((id) => stateOf(id) === state), `the fixture has a waiting ${state} bead`);
    }
  });

  test('Working lists exactly the working ids: queued, running, retrying, verifying, merging (parked too), and no waiting one', () => {
    const got = nowView.working.children.map((c) => c.id);
    assert.deepStrictEqual(got.slice().sort(), groups.working.slice().sort());
    assert.strictEqual(nowView.working.label, `Working (${got.length})`);
    for (const state of ['queued', 'in-session', 'retrying', 'verifying', 'merging']) {
      assert.ok(got.some((id) => stateOf(id) === state), `the fixture has a working ${state} bead`);
    }
    assert.ok(!got.some((id) => groups.waitingOnYou.includes(id)));
  });

  test('a parked bead is Working', () => {
    const parked = deriveDispatch({ issues: [held('bw-pk', 'dispatch-parked')], liveSessions: new Set(), now: NOW }, PREFS);
    assert.deepStrictEqual(buildNowView(parked, undefined).working.children.map((c) => c.id), ['bw-pk']);
  });

  test('Done is the landed model (`model.landed`), newest first', () => {
    assert.deepStrictEqual(nowView.done.map((l) => l.id), model.landed.map((l) => l.id));
    assert.deepStrictEqual(nowView.done.map((l) => l.id), ['bw-landed1', 'bw-landed2']);
  });

  test('an eligible, blocked, gated or draft bead is in none of the three', () => {
    const shown = new Set([...nowView.waitingOnYou.flatMap((g) => g.children.map((c) => c.id)), ...nowView.working.children.map((c) => c.id)]);
    for (const i of model.items.filter((x) => ['ready', 'waiting', 'gated', 'draft', 'deferred'].includes(x.state))) {
      assert.ok(!shown.has(i.id), `${i.id} (${i.state}) is shown`);
    }
  });
});

suite('nowModel: pending asks in Waiting on you (bw-wcyn)', () => {
  const model = deriveDispatch({ issues: issuesWithEveryState(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const groups = activeBeadsGroupsOf(model.items);
  const waitingIds = visibleGroupsOf(model.items).waitingOnYou;
  // A live, unstalled session reads as Working, not Waiting on you: its ask is the only thing that brings it forward.
  const working = groups.find((g) => g.node === 'working')?.ids[0];
  const asks: PendingAsk[] = [
    { beadId: working!, sessionId: 's1', toolUseId: 'tu-1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'A' }] }] } },
  ];

  test('each pending ask stands under Answer, the same group (and rows) the sidebar\'s Active Beads pane gives it', () => {
    assert.ok(working, 'the fixture has a Working bead');
    const nowView = buildNowView(model, undefined, undefined, asks);
    const answer = nowView.waitingOnYou.find((g) => g.move === 'answer');
    assert.ok(answer, 'an Answer group');
    const askRows = answer.children.flatMap((c) => ('ask' in c ? [c.treeId] : []));
    assert.deepStrictEqual(askRows, [`needsyou.asking:${working}:tu-1`]);
    assert.deepStrictEqual(nowView.waitingOnYou, activeBeadsNeedsYouChildren(model, waitingIds, asks));
  });

  test('with no asks, Waiting on you holds no ask row', () => {
    const nowView = buildNowView(model, undefined);
    assert.ok(nowView.waitingOnYou.every((g) => g.children.every((c) => !('ask' in c))));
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
