import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { ActiveBeadsNode, activeBeadsGroupsOf, deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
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

suite('nowModel: buildNowView (docs/design/dispatch-views.md "Now view", bw-vkgh.2)', () => {
  const model = deriveDispatch({ issues: issuesWithEveryState(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const nowView = buildNowView(model, undefined);

  test('AC1/AC2: Needs you lists exactly activeBeadsGroupsOf\'s own needsYou ids -- the same grouping the sidebar\'s Active Beads pane uses', () => {
    const expected = activeBeadsGroupsOf(model.items).find((g) => g.node === 'needsYou')?.ids ?? [];
    const got = nowView.needsYou.flatMap((g) => g.children.map((c) => c.id));
    assert.deepStrictEqual(got.slice().sort(), expected.slice().sort());
    assert.ok(expected.length > 0, 'the fixture exercises Needs you');
  });

  test('AC2: In flight lists exactly the working/verifying/readyToMerge/merging ids from that same grouping', () => {
    const groups = activeBeadsGroupsOf(model.items);
    const expected = (['working', 'verifying', 'readyToMerge', 'merging'] as ActiveBeadsNode[]).flatMap((n) => groups.find((g) => g.node === n)?.ids ?? []);
    const got = nowView.inFlight.flatMap((g) => g.children.map((c) => c.id));
    assert.deepStrictEqual(got.slice().sort(), expected.slice().sort());
    assert.ok(expected.length > 0, 'the fixture exercises In flight');
  });

  test('In flight never includes a Blocked, Queued or Needs you id', () => {
    const got = new Set(nowView.inFlight.flatMap((g) => g.children.map((c) => c.id)));
    const groups = activeBeadsGroupsOf(model.items);
    for (const node of ['blocked', 'queued', 'needsYou'] as ActiveBeadsNode[]) {
      for (const id of groups.find((g) => g.node === node)?.ids ?? []) {
        assert.ok(!got.has(id), `${id} (${node}) leaked into In flight`);
      }
    }
  });

  test('AC1: Landed is the landed model (`model.landed`), newest first', () => {
    assert.deepStrictEqual(nowView.landed.map((l) => l.id), model.landed.map((l) => l.id));
    assert.deepStrictEqual(nowView.landed.map((l) => l.id), ['bw-landed1', 'bw-landed2']);
  });
});

suite('nowModel: pending asks in Needs you (bw-wcyn)', () => {
  const model = deriveDispatch({ issues: issuesWithEveryState(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const groups = activeBeadsGroupsOf(model.items);
  const needsYouIds = groups.find((g) => g.node === 'needsYou')?.ids ?? [];
  // A live, unstalled session reads as Working, not Needs you: its ask is the only thing that brings it forward.
  const working = groups.find((g) => g.node === 'working')?.ids[0];
  const asks: PendingAsk[] = [
    { beadId: working!, sessionId: 's1', toolUseId: 'tu-1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'A' }] }] } },
  ];

  test('each pending ask stands under Answer, the same group (and rows) the sidebar\'s Active Beads pane gives it', () => {
    assert.ok(working, 'the fixture has a Working bead');
    const nowView = buildNowView(model, undefined, undefined, asks);
    const answer = nowView.needsYou.find((g) => g.move === 'answer');
    assert.ok(answer, 'an Answer group');
    const askRows = answer.children.flatMap((c) => ('ask' in c ? [c.treeId] : []));
    assert.deepStrictEqual(askRows, [`needsyou.asking:${working}:tu-1`]);
    assert.deepStrictEqual(nowView.needsYou, activeBeadsNeedsYouChildren(model, needsYouIds, asks));
  });

  test('with no asks, Needs you holds no ask row', () => {
    const nowView = buildNowView(model, undefined);
    assert.ok(nowView.needsYou.every((g) => g.children.every((c) => !('ask' in c))));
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
    assert.ok(nowView.landed.length > 0 && nowView.landed.every((l) => l.isNew === false));
  });

  test('a bead closed after the last look is new; one closed before it is not', () => {
    const nowView = buildNowView(model, NOW - 2 * HOUR);
    const byId = new Map(nowView.landed.map((l) => [l.id, l.isNew]));
    assert.strictEqual(byId.get('bw-fresh'), true);
    assert.strictEqual(byId.get('bw-old'), false);
  });
});
