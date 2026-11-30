import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { Box, Pt, layoutBeads } from '../../../views/dependencyLayout';
import { OTHER_GROUP_ID, beadLayoutInputs, buildDependencyView } from '../../../views/dependencyViewModel';
import { buildLanesView, cardLook, laneMeta } from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';

const PREFS = { rankMode: 'epic' as const, cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

// Same fixture as dependencyLayout.test.ts's own `issues()`/`scenario()` (bw-uczr.2): a 908-bead-shaped
// scenario with cross-epic chains, built inline here too so this module's own tests stay independent of it.
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js') as {
  complexScenario(): {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
};
const COMPLEX_NOW = Date.parse('2026-10-16T00:00:00Z');
function complexIssues(): Issue[] {
  const { beads, deps } = complexScenario();
  return beads.map(
    (b) =>
      ({
        id: b.id,
        title: b.title,
        status: b.status ?? 'open',
        priority: Number(b.priority),
        issueType: b.type,
        acceptanceCriteria: b.acceptance ?? '',
        createdAt: '2026-10-09T00:00:00Z',
        updatedAt: '2026-10-09T00:00:00Z',
        ...(b.epic ? { parent: b.epic } : {}),
        ...(b.labels ? { labels: b.labels } : {}),
        dependencies: deps.filter((d) => d.id === b.id).map((d) => ({ dependsOnId: d.on, type: d.type })),
      }) as Issue,
  );
}
const complexModel = () => deriveDispatch({ issues: complexIssues(), liveSessions: new Set<string>(), now: COMPLEX_NOW }, PREFS);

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
    const other = groups.find((g) => g.id === OTHER_GROUP_ID)!;
    assert.deepStrictEqual({ id: other.id, title: other.title }, { id: OTHER_GROUP_ID, title: 'Other' });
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

  // bw-uczr.15: the beads level draws each group with the Graph view's own lane header, so for the same epic
  // the meta line must read exactly as the Graph view's does.
  test("each group's header meta matches the Graph view's lane head for the same epic", () => {
    const issues = [...syntheticIssues(), bead('bw-def', { parent: 'bw-e1', status: 'deferred' })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const { groups } = buildDependencyView(m);
    const { lanes } = buildLanesView(m, {});
    const epicGroups = groups.filter((g) => g.id !== OTHER_GROUP_ID);
    assert.ok(epicGroups.length >= 2, 'premise: the fixture has at least two epic groups');
    for (const g of epicGroups) {
      const lane = lanes.find((l) => l.epicId === g.id)!;
      assert.strictEqual(laneMeta(g.head), laneMeta(lane), g.id);
    }
    assert.match(laneMeta(groups.find((g) => g.id === 'bw-e1')!.head), /^bw-e1 · P\d · \d+ open( · \d+ done)? · 1 deferred$/);
  });

  test('the Other group header carries its counts but no ident', () => {
    const { groups } = buildDependencyView(model());
    const other = groups.find((g) => g.id === OTHER_GROUP_ID)!;
    assert.strictEqual(other.head.ident, '');
    assert.match(laneMeta(other.head), /^\d+ open/);
  });
});

suite('dependency view model: epics level (bw-uczr.4)', () => {
  test('one box per group with open or done work: an epic with no children yet gets no box', () => {
    const issues = [bead('bw-e1', { issueType: 'epic' }), bead('bw-empty', { issueType: 'epic' }), bead('bw-r1', { parent: 'bw-e1' })];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    const { groups } = buildDependencyView(m);
    assert.ok(groups.some((g) => g.id === 'bw-e1'), 'bw-e1 has a child, so it is a group');
    assert.ok(!groups.some((g) => g.id === 'bw-empty'), 'bw-empty has no open or done work, so it is not a group');
  });

  test('one box per group with open or done work, on the complex fixture: 10 epics with children, plus Other', () => {
    const { groups } = buildDependencyView(complexModel());
    assert.strictEqual(groups.length, 11, '10 epics (demo-a11y and demo-telem have no children yet; demo-nac has four, bw-bgsv) + Other');
    assert.ok(!groups.some((g) => g.id === 'demo-a11y' || g.id === 'demo-telem'), 'the two childless epics get no box');
  });

  test("each line's count equals the bead dependencies between the two groups (eng to i18n = 2 on the complex fixture)", () => {
    const { groupLines } = buildDependencyView(complexModel());
    const engToI18n = groupLines.find((l) => l.from === 'demo-eng' && l.to === 'demo-i18n');
    assert.strictEqual(engToI18n?.count, 2, 'demo-i18n3 waits on demo-eng4, demo-i18n6 waits on demo-eng5; demo-i18n1 -> demo-eng2 is already met (eng2 is closed)');
  });

  test('a dependency within one group is not a group line', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-e2', { issueType: 'epic' }),
      bead('bw-r1', { parent: 'bw-e1' }),
      bead('bw-r2', { parent: 'bw-e1', dependencies: blocks('bw-r1') }),
      bead('bw-x1', { parent: 'bw-e2' }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    const { groupLines } = buildDependencyView(m);
    assert.ok(!groupLines.some((l) => l.from === 'bw-e1' && l.to === 'bw-e1'), 'bw-r2 waiting on its own epic-mate bw-r1 is not a group line');
    assert.deepStrictEqual(groupLines, [], 'bw-e2 has no epic-level dependency on bw-e1 here');
  });

  test('a whole-epic wait (a bead blocking directly on another open epic, not one of its beads) is not a group line', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-e2', { issueType: 'epic' }),
      bead('bw-r1', { parent: 'bw-e1' }),
      // bw-x1 blocks directly on the epic bw-e1, not on any one of its beads.
      bead('bw-x1', { parent: 'bw-e2', dependencies: blocks('bw-e1') }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.ok(m.items.find((i) => i.id === 'bw-x1')!.epicWaits.includes('bw-e1'), 'premise: bw-x1 has a whole-epic wait on bw-e1');
    const { groupLines } = buildDependencyView(m);
    // Not { from: 'bw-e1', to: 'bw-e2', count: 1 }: no concrete bead of bw-e1 is the blocker, only the epic itself.
    assert.deepStrictEqual(groupLines, []);
  });
});

/** Within 1px: ELK reports integer section points, dependencyLayout.ts rounds, and `w`/`h` are the fixed box size (same helper as dependencyLayout.test.ts's own, duplicated rather than imported across test files). */
function onBox(p: Pt, box: Box): boolean {
  return p.x >= box.x - 2 && p.x <= box.x + box.w + 2 && p.y >= box.y - 2 && p.y <= box.y + box.h + 2;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function assertNoOverlaps(boxes: Box[]) {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.ok(!overlaps(boxes[i], boxes[j]), `${boxes[i].id} and ${boxes[j].id} overlap`);
    }
  }
}

suite('dependency view model: beads level (bw-uczr.5)', () => {
  test('beadLayoutInputs: every open bead appears exactly once, joined to its own group, with every concrete bead-to-bead line forwarded', () => {
    const view = buildDependencyView(complexModel());
    const { groups, beads, edges } = beadLayoutInputs(view);
    assert.deepStrictEqual(groups, view.groups);
    assert.strictEqual(beads.length, view.beads.length, 'one LayoutBead per open bead');
    assert.strictEqual(new Set(beads.map((b) => b.id)).size, beads.length, 'no bead is listed twice');
    const groupOf = new Map(view.beads.map((b) => [b.id, b.groupId]));
    for (const b of beads) {
      assert.strictEqual(b.epic, groupOf.get(b.id), `${b.id} is joined to its own view-model group`);
    }
    const beadIds = new Set(beads.map((b) => b.id));
    assert.ok(view.lines.length > 0, 'premise: the complex fixture has dependency lines');
    assert.deepStrictEqual(edges, view.lines.filter((l) => beadIds.has(l.from) && beadIds.has(l.to)));
  });

  test('beadLayoutInputs: a whole-epic wait is dropped, since its blocker is an epic id layoutBeads never lays out as a node', () => {
    const issues = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-e2', { issueType: 'epic' }),
      bead('bw-r1', { parent: 'bw-e1' }),
      // bw-x1 blocks directly on the epic bw-e1, not on any one of its beads.
      bead('bw-x1', { parent: 'bw-e2', dependencies: blocks('bw-e1') }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set<string>(), now: NOW }, PREFS);
    assert.ok(m.items.find((i) => i.id === 'bw-x1')!.epicWaits.includes('bw-e1'), 'premise: bw-x1 has a whole-epic wait on bw-e1');
    const view = buildDependencyView(m);
    assert.ok(view.lines.some((l) => l.from === 'bw-e1' && l.to === 'bw-x1'), 'premise: the whole-epic wait is still in view.lines (it is only groupLines that drops it)');
    const { edges } = beadLayoutInputs(view);
    assert.ok(!edges.some((l) => l.from === 'bw-e1'), 'bw-e1 is an epic id, not a bead layoutBeads lays out: the edge naming it as a blocker is dropped');
  });

  test('every open bead lands inside its own group box, and every line lands on its two bead boxes, on the complex fixture', async () => {
    const view = buildDependencyView(complexModel());
    const { groups, beads, edges } = beadLayoutInputs(view);
    assert.ok(beads.length > 0 && edges.length > 0, 'premise: the complex fixture has open beads and dependency lines');

    const layout = await layoutBeads(groups, beads, edges);
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    assert.strictEqual(layout.nodes.length, beads.length, 'every open bead got a node, exactly once');

    // A bead in no dependency group has no epic box (bw-tzap.4); every other sits in a box of its own epic.
    const loose = new Set(layout.ungrouped);
    for (const b of beads.filter((x) => !loose.has(x.id))) {
      const node = nodeAt.get(b.id)!;
      assert.ok(
        layout.groups.some((box) => box.id === b.epic && node.x >= box.x && node.x + node.w <= box.x + box.w && node.y >= box.y && node.y + node.h <= box.y + box.h),
        `${b.id} sits outside every ${b.epic} box`,
      );
    }

    let onTarget = 0;
    for (const e of layout.edges) {
      const [from, to] = [nodeAt.get(e.from)!, nodeAt.get(e.to)!];
      if (onBox(e.points[0], from) && onBox(e.points[e.points.length - 1], to)) {
        onTarget++;
      }
    }
    assert.strictEqual(onTarget, layout.edges.length, `expected every line to land on its two bead boxes, got ${onTarget}/${layout.edges.length}`);
    assertNoOverlaps(layout.nodes);
    assertNoOverlaps(layout.groups);
  });
});
