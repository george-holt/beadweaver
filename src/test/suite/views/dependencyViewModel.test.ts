import * as assert from 'assert';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { OTHER_GROUP_ID, buildDependencyView } from '../../../views/dependencyViewModel';
import { cardLook } from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';

const PREFS = { rankMode: 'epic' as const, cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

suite('dependency view model: beads, groups and lines', () => {
  test('every open bead appears exactly once, with its look and group', () => {
    const m = model();
    const { beads } = buildDependencyView(m);
    assert.strictEqual(beads.length, m.items.length, 'one entry per open bead');
    assert.strictEqual(new Set(beads.map((b) => b.id)).size, beads.length, 'no bead is listed twice');
    for (const b of beads) {
      const item = m.items.find((i) => i.id === b.id)!;
      assert.deepStrictEqual(b.look, cardLook(item), `${b.id}'s look matches cardLook`);
    }
  });

  test('a bead with no epic goes in Other; a bead with an epic goes under that epic', () => {
    const m = model();
    const { beads, groups } = buildDependencyView(m);
    const byId = new Map(beads.map((b) => [b.id, b.groupId]));
    // bw-n1, bw-c1, bw-c2 carry no parent in the fixture.
    for (const id of ['bw-n1', 'bw-c1', 'bw-c2']) {
      assert.strictEqual(byId.get(id), OTHER_GROUP_ID, `${id} has no epic, so it is in Other`);
    }
    // bw-r1 is a direct child of bw-e1; bw-kid's parent (bw-spk) is itself a child of bw-e2 (nested resolution).
    assert.strictEqual(byId.get('bw-r1'), 'bw-e1');
    assert.strictEqual(byId.get('bw-kid'), 'bw-e2');
    const groupIds = groups.map((g) => g.id);
    assert.ok(groupIds.includes('bw-e1') && groupIds.includes('bw-e2'), 'both epics are groups');
    assert.ok(groupIds.includes(OTHER_GROUP_ID), 'Other is a group, since some bead has no epic');
    assert.deepStrictEqual(groups.find((g) => g.id === OTHER_GROUP_ID), { id: OTHER_GROUP_ID, title: 'Other' });
  });

  test('Other is left out when every bead has an epic', () => {
    const issues = [
      bead('e1', { issueType: 'epic' }),
      bead('r1', { parent: 'e1' }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    const { groups } = buildDependencyView(m);
    assert.ok(!groups.some((g) => g.id === OTHER_GROUP_ID), 'no bead lacks an epic, so Other is not a group');
  });

  test('an epic the model does not carry (closed) is treated as no epic: the bead goes in Other', () => {
    const issues = [
      bead('closed-epic', { issueType: 'epic', status: 'closed' }),
      bead('r1', { parent: 'closed-epic' }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.ok(!m.epics.some((e) => e.id === 'closed-epic'), 'a closed epic is not in model.epics');
    const { beads } = buildDependencyView(m);
    assert.strictEqual(beads.find((b) => b.id === 'r1')!.groupId, OTHER_GROUP_ID);
  });

  test('lines run from a blocker to the bead waiting on it, one per unmet blocker', () => {
    const issues = [...syntheticIssues(), bead('bw-two', { dependencies: blocks('bw-r1', 'bw-r2') })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const { lines } = buildDependencyView(m);
    const toTwo = lines.filter((l) => l.to === 'bw-two').map((l) => l.from).sort();
    assert.deepStrictEqual(toTwo, ['bw-r1', 'bw-r2']);
    const crossEpic = lines.filter((l) => l.to === 'bw-xblk');
    assert.deepStrictEqual(crossEpic, [{ from: 'bw-r2', to: 'bw-xblk' }]);
  });

  test('every DispatchItem field is forwarded: a field unknown to this module still arrives on the bead', () => {
    const m = model();
    const { beads } = buildDependencyView(m);
    const item = m.items.find((i) => i.id === 'bw-run')!;
    assert.strictEqual(beads.find((b) => b.id === 'bw-run')!.state, item.state);
    assert.strictEqual(beads.find((b) => b.id === 'bw-run')!.priority, item.priority);
  });
});
