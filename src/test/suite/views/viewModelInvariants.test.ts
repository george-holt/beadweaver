import * as assert from 'assert';
import { activeBeadsGroupOf, activeBeadsGroupsOf, activeNodeOf, DispatchItem, DispatchModel, Group, visibleGroupOf } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { workingNode, doneNode } from '../../../views/dispatchTreeModel';
import { activeBeadsNeedsYouCount, activeBeadsNeedsYouRows, needsYouNodes, statusBarState } from '../../../views/needsYouModel';
import { combos, enumerate, MU_SUFFIX, Run } from '../dispatch/model/dispatchCases';
import { NOW } from '../dispatch/model/fixture';

/**
 * Invariants of what the cockpit shows for a bead, over bw-yyqq's generated items (bw-jztx.8). Each rule cites the code
 * comment or doc line it comes from; a failure names every offending combination at once.
 */

const SEVEN_GROUPS: readonly Group[] = ['you', 'system', 'queue', 'yours', 'ready', 'blocked', 'plan'];

suite('view-model invariants over every generated dispatch item (bw-jztx.8)', () => {
  const started = performance.now();
  const { runs } = enumerate();
  const name = (r: Run): string => Object.entries(r.combo).filter(([, on]) => on).map(([k]) => k).join('+') || 'no flags';
  /** Every run breaking `holds`, with the offending ids it names. */
  const violations = (holds: (r: Run) => string[]): string[] => runs.flatMap((r) => holds(r).map((v) => `${v} [${name(r)}]`));
  const idsOf = (m: DispatchModel, pick: (i: DispatchItem) => boolean): string[] => m.items.filter(pick).map((i) => i.id);

  // Computed once for the whole file, timed below: the view builders over all 32 models.
  const views = runs.map((r) => ({ run: r, panel: buildDispatchView(r.model, undefined, undefined, NOW) }));

  const setupMs = performance.now() - started;

  test('all 32 combinations are enumerated', () => {
    assert.strictEqual(runs.length, combos().length);
    assert.ok(runs.every((r) => r.model.items.length > 0));
  });

  // dispatchPanelModel.ts:399-409 "The bar's seven segments, in the stated order"; dispatch.ts:308-309 gives every state
  // exactly one `Group`, so every bead lands in exactly one segment: the counts add up to the beads.
  test('every bead lands in exactly one of the 7 state-bar segments (bar counts sum to the bead count)', () => {
    assert.deepStrictEqual(
      views.flatMap(({ run, panel }) => {
        const sum = panel.stateBar.reduce((n, s) => n + s.count, 0);
        const order = panel.stateBar.map((s) => s.group);
        return sum === run.model.items.length && JSON.stringify(order) === JSON.stringify(['you', 'system', 'queue', 'yours', 'ready', 'blocked', 'plan'])
          ? []
          : [`sum ${sum} vs ${run.model.items.length} items, order ${order.join(',')} [${name(run)}]`];
      }),
      [],
    );
    assert.deepStrictEqual(
      violations((r) => idsOf(r.model, (i) => !SEVEN_GROUPS.includes(i.group))),
      [],
    );
  });

  // dispatchPanelModel.ts:158 "counts scoped to this epic": an epic card's bar sums to the beads whose epicId is that epic.
  test("an epic card's own bar counts exactly the beads of that epic", () => {
    assert.deepStrictEqual(
      views.flatMap(({ run, panel }) =>
        panel.epics.flatMap((e) => {
          const mine = run.model.items.filter((i) => i.epicId === e.id).length;
          const sum = e.stateBar.reduce((n, s) => n + s.count, 0);
          return sum === mine ? [] : [`${e.id}: ${sum} vs ${mine} [${name(run)}]`];
        }),
      ),
      [],
    );
  });

  // dispatch.ts:1368 (ledger.needsYou) is the number of needs-you entries; needsYouModel.ts:180 groups exactly those entries.
  test('the ledger count, the entry list and the grouped Needs-you tree all count the same entries', () => {
    assert.deepStrictEqual(
      violations((r) => {
        const grouped = needsYouNodes(r.model).flatMap((n) => (n.kind === 'group' ? n.children : []));
        return r.model.ledger.needsYou === r.model.needsYou.length && grouped.length === r.model.needsYou.length ? [] : [`ledger ${r.model.ledger.needsYou}, entries ${r.model.needsYou.length}, tree ${grouped.length}`];
      }),
      [],
    );
  });

  // needsYouModel.ts:371-376: the group is "every bead `activeBeadsGroupOf` puts in Needs You", one row each, pending asks aside.
  test('every bead activeBeadsGroupOf puts in Needs you has exactly one row there, and no other bead does', () => {
    assert.deepStrictEqual(
      violations((r) => {
        const want = idsOf(r.model, (i) => activeBeadsGroupOf(i) === 'needsYou').sort();
        const got = activeBeadsNeedsYouRows(r.model).map((n) => n.id).sort();
        return JSON.stringify(want) === JSON.stringify(got) ? [] : [`want ${want.length}, got ${got.length}: missing ${want.filter((x) => !got.includes(x)).join(',')} extra ${got.filter((x) => !want.includes(x)).join(',')}`];
      }),
      [],
    );
  });

  // needsYouModel.ts:399-402 "THE 'need you' count: exactly the rows under the sidebar's Needs You group. The status bar ...
  // show this one number, so they cannot disagree."
  test('the status bar and the count both equal the Needs-you row count, asks included', () => {
    assert.deepStrictEqual(
      violations((r) => {
        const rows = activeBeadsNeedsYouRows(r.model).length;
        const text = statusBarState(r.model, 0, NOW).text;
        const withAsks = statusBarState(r.model, 3, NOW).text;
        return activeBeadsNeedsYouCount(r.model) === rows && text.startsWith(`$(pulse) ${rows} need you`) && withAsks.startsWith(`$(pulse) ${rows + 3} need you (3 asking)`)
          ? []
          : [`rows ${rows}, text "${text}", with asks "${withAsks}"`];
      }),
      [],
    );
  });

  // dispatch.ts:540-546: Working and Waiting-on-you are the groups of the beads in flight; Done is never an item.
  // dispatchTreeModel.ts:239-243: the Working node holds every bead `visibleGroupOf` calls working (the Now tab's read);
  // its label count is its row count.
  test("the Working group's count equals the beads visibleGroupOf calls working, and its label says so", () => {
    assert.deepStrictEqual(
      violations((r) => {
        const node = workingNode(r.model);
        const want = idsOf(r.model, (i) => visibleGroupOf(i) === 'working').length;
        return node.children.length === want && node.label.endsWith(`(${want})`) ? [] : [`children ${node.children.length}, want ${want}, label ${node.label}`];
      }),
      [],
    );
  });

  // dispatch.ts:604-617: the three Active Beads groups partition what the pane shows: a bead is in at most one, and one
  // visibleGroupOf puts in Working or Waiting-on-you is never left out of the pane.
  test('every bead visibleGroupOf places in flight lands in one Active Beads group, and the Done node holds only retryable cleanups plus landed', () => {
    assert.deepStrictEqual(
      violations((r) =>
        idsOf(r.model, (i) => visibleGroupOf(i) !== undefined && activeBeadsGroupOf(i) === undefined).map((id) => `${id} in flight but in no Active Beads group`),
      ),
      [],
    );
    assert.deepStrictEqual(
      violations((r) => {
        const retryable = idsOf(r.model, (i) => activeBeadsGroupOf(i) === 'done').length;
        const done = doneNode(r.model);
        return done.children.length === retryable + r.model.landed.length ? [] : [`done ${done.children.length} vs ${retryable} + ${r.model.landed.length} landed`];
      }),
      [],
    );
  });

  // dispatch.ts:522-526: "every item bucketed by activeNodeOf": a bead appears in at most one node, a `waiting` bead only
  // in Blocked, and the others exactly where activeNodeOf puts them.
  test('activeBeadsGroupsOf buckets each bead once, in the node activeNodeOf names', () => {
    assert.deepStrictEqual(
      violations((r) => {
        const seen = new Map<string, string[]>();
        for (const g of activeBeadsGroupsOf(r.model.items)) {
          for (const id of g.ids) {
            seen.set(id, [...(seen.get(id) ?? []), g.node]);
          }
        }
        return r.model.items.flatMap((i) => {
          const nodes = seen.get(i.id) ?? [];
          const want = i.state === 'waiting' ? (nodes.length === 0 ? [] : ['blocked']) : activeNodeOf(i) === undefined ? [] : [activeNodeOf(i)];
          return JSON.stringify(nodes) === JSON.stringify(want) ? [] : [`${i.id}: in ${nodes.join(',') || 'none'}, want ${want.join(',') || 'none'}`];
        });
      }),
      [],
    );
  });

  // dispatch.ts:343-349, :462: a merged-unverified bead moves into Needs you "regardless of its state", in both the graph
  // group and the Active Beads node.
  // Not asserted for a parked one: that case is false today, bw-zxzt, pinned by the test below.
  test('a merged-unverified bead is in the Needs-you group and the Needs-you rows', () => {
    assert.deepStrictEqual(
      violations((r) =>
        idsOf(r.model, (i) => i.mergedUnverified && i.state !== 'parked' && (i.group !== 'you' || activeNodeOf(i) !== 'needsYou' || !activeBeadsNeedsYouRows(r.model).some((n) => n.id === i.id))),
      ),
      [],
    );
    assert.ok(runs.some((r) => r.model.items.some((i) => i.mergedUnverified && i.id.endsWith(MU_SUFFIX))), 'the merged-unverified variants are present');
  });

  // Known false (bw-zxzt, filed from this bead): visibleGroupOf (dispatch.ts:557-560) answers 'working' for a parked bead before
  // activeNodeOf's merged-unverified override (dispatch.ts:462) is consulted, so a parked merged-unverified bead is Needs you in
  // the graph group, the ledger and model.needsYou but Working in Active Beads, and the need-you count leaves it out. Recorded,
  // not asserted, by the human's decision; this pins exactly where it is false so bw-zxzt's fix shows up here (then delete it
  // and drop the `parked` exclusions above and below).
  test('known false (bw-zxzt): a parked merged-unverified bead is Needs you in the graph and ledger but Working in Active Beads', () => {
    const split = new Set(
      runs.flatMap((r) =>
        r.model.items
          .filter((i) => i.mergedUnverified && i.group === 'you' && !activeBeadsNeedsYouRows(r.model).some((n) => n.id === i.id))
          .map((i) => `${i.state} ${activeBeadsGroupOf(i)} ${r.model.needsYou.some((e) => e.id === i.id)}`),
      ),
    );
    assert.deepStrictEqual([...split], ['parked working true']);
  });

  // dispatch.ts:354-360 (attentionGroupOf): the beads with group `you` are the ones that need a human; each is a Needs-you
  // row, except a cleanup the reconciler retries itself, which the pane files under Done (dispatch.ts:598-603).
  test('a bead in the graph group `you` is a Needs-you row, unless it is a retryable cleanup (or a parked merged-unverified one, bw-zxzt)', () => {
    assert.deepStrictEqual(
      violations((r) => {
        const rows = new Set(activeBeadsNeedsYouRows(r.model).map((n) => n.id));
        return idsOf(r.model, (i) => i.group === 'you' && !rows.has(i.id) && !(i.state === 'cleanup-pending' && i.cleanupRetryable) && !(i.state === 'parked' && i.mergedUnverified));
      }),
      [],
    );
  });

  test('building every view over all 32 models takes well under a second, so it runs on every npm test', () => {
    assert.ok(setupMs < 1000, `${Math.round(setupMs)} ms`);
  });
});
