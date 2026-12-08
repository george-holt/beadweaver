import * as assert from 'assert';
import { deriveDispatch, DispatchModel, DispatchPrefs, DispatchSnapshot } from '../../../dispatch/model/dispatch';
import { activeBeadsTree, ActiveBeadsTreeProvider, WorkingReveal } from '../../../views/dispatchTrees';
import { queuedNode, workingNode } from '../../../views/dispatchTreeModel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { foldQueue, foldRowId, queueList, QUEUE_NEXT_SHOWN } from '../../../views/queueFold';
import { bead, NOW } from '../dispatch/model/fixture';
import type { Issue } from '../../../backend/types';

// bw-szyr.5: the queue reads as a conveyor belt (its own Queued group above Working since bw-hfze.8). Queued beads fold per epic at the top, the next few to start sit above
// the running rows (next starter lowest); one shared function feeds the sidebar and the Dispatch panel.

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 9, gateLabels: ['needs-design'], staleAfterDays: 5 };
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], ...over });

const EPICS = 20;
const PER_EPIC = 25;

/** 500 queued beads across 20 epics, plus one running, one verifying and one merging bead. Within an epic, the bead
 * number is its start order; bead k of the whole run waited (500 - k) minutes, so bw-qa-00-00 starts first. */
function fixture(): { issues: Issue[]; live: Set<string> } {
  const issues: Issue[] = [];
  for (let e = 0; e < EPICS; e++) {
    const epic = `bw-e${String(e).padStart(2, '0')}`;
    issues.push(bead(epic, { issueType: 'epic', title: `Epic ${e}`, createdAt: `2026-10-0${1 + (e % 9)}T00:00:00Z` }));
    for (let n = 0; n < PER_EPIC; n++) {
      const k = e * PER_EPIC + n;
      issues.push(held(`bw-q${String(k).padStart(3, '0')}`, 'dispatch-queued', { parent: epic, metadata: { dispatch_sling: `${minutesAgo(1000 - k)}/r1` } }));
    }
  }
  issues.push(held('bw-run', 'dispatch-running'), held('bw-ver', 'dispatch-verifying'), held('bw-mrg', 'dispatch-merging'));
  return { issues, live: new Set(['bw-run']) };
}

function modelOf(f = fixture()): DispatchModel {
  const snapshot: DispatchSnapshot = { issues: f.issues, liveSessions: f.live, now: NOW };
  return deriveDispatch(snapshot, PREFS);
}

suite('queue fold (bw-szyr.5)', () => {
  test('Queued fold: 500 queued beads across 20 epics fold to one row per epic, then the next starters; Working holds running, verifying, merging', () => {
    const model = modelOf();
    const queued = queuedNode(model, undefined, true);
    const working = workingNode(model, undefined, true);
    const rows = queued.children;
    const folds = rows.filter((r) => r.id.startsWith('fold:'));
    assert.strictEqual(folds.length, EPICS, 'one fold row per epic');
    // The first three beads to start are bw-q000..002, shown, not folded: 497 queued beads fold.
    assert.strictEqual(
      folds.reduce((n, r) => n + Number(/: (\d+) more queued$/.exec(r.label)![1]), 0),
      EPICS * PER_EPIC - QUEUE_NEXT_SHOWN,
    );
    assert.match(folds[0].label, /^bw-e\d\d: \d+ more queued$/);
    assert.ok(rows.slice(0, EPICS).every((r) => r.id.startsWith('fold:')), 'fold rows come first');
    const rest = rows.slice(EPICS).map((r) => r.id);
    // The next starter (bw-q000) is lowest of the queued rows, directly above Working (bw-hfze.8: Queued is its own group).
    assert.deepStrictEqual(rest, ['bw-q002', 'bw-q001', 'bw-q000']);
    assert.deepStrictEqual(working.children.map((r) => r.id), ['bw-run', 'bw-ver', 'bw-mrg']);
    // The epic that starts soonest is the lowest fold row.
    assert.strictEqual(folds[folds.length - 1].label.split(':')[0], 'bw-e00');
    // No row gains an expand arrow: a fold row is a plain leaf, and none carries dependency counts.
    for (const r of rows.filter((x) => x.id.startsWith('fold:'))) {
      assert.strictEqual(r.waitingOnCount ?? 0, 0);
      assert.strictEqual(r.unblocksCount ?? 0, 0);
      assert.strictEqual(r.contextValue, 'queue.fold');
    }
    assert.strictEqual(queued.label, `Queued (${EPICS * PER_EPIC})`, 'the header still counts every queued bead');
    assert.strictEqual(working.label, 'Working (3)');
  });

  test('Queued fold: a short queue folds nothing', () => {
    const model = modelOf({ issues: [held('bw-a', 'dispatch-queued'), held('bw-b', 'dispatch-queued'), held('bw-c', 'dispatch-running')], live: new Set(['bw-c']) });
    const queued = queuedNode(model, undefined, true);
    assert.ok(queued.children.every((r) => !r.id.startsWith('fold:')));
    assert.strictEqual(queued.children.length, 2);
    assert.strictEqual(workingNode(model, undefined, true).children.length, 1);
  });

  test('Queued fold: beads with no epic fold under "No epic"', () => {
    const issues = Array.from({ length: 6 }, (_, n) => held(`bw-n${n}`, 'dispatch-queued', { metadata: { dispatch_sling: `${minutesAgo(100 - n)}/r1` } }));
    const folds = queuedNode(modelOf({ issues, live: new Set() }), undefined, true).children.filter((r) => r.id.startsWith('fold:'));
    assert.deepStrictEqual(folds.map((f) => [f.id, f.label]), [[foldRowId(undefined), 'No epic: 3 more queued']]);
  });

  test('panel queue: the Dispatch panel lists every queued bead grouped by epic, with its wait reason, next starter lowest', () => {
    const model = modelOf();
    const view = buildDispatchView(model, undefined);
    assert.strictEqual(view.queue.total, EPICS * PER_EPIC);
    assert.strictEqual(view.queue.groups.length, EPICS);
    const rows = view.queue.groups.flatMap((g) => g.rows);
    assert.strictEqual(rows.length, EPICS * PER_EPIC, 'every queued bead is listed, none folded away');
    assert.ok(rows.every((r) => r.waitReason.length > 0), 'each carries a wait reason');
    const lastGroup = view.queue.groups[view.queue.groups.length - 1];
    assert.strictEqual(lastGroup.epicId, 'bw-e00', 'the epic starting soonest is the lowest group');
    assert.strictEqual(lastGroup.epicTitle, 'Epic 0');
    assert.deepStrictEqual(lastGroup.rows.map((r) => r.startPosition).slice(-3), [3, 2, 1], 'the next starter is the bottom row');
    assert.strictEqual(rows[rows.length - 1].id, 'bw-q000');
    // A blocked bead says what it waits on.
    const blocked = buildDispatchView(
      modelOf({ issues: [bead('bw-blk'), held('bw-w', 'dispatch-queued', { dependencies: [{ dependsOnId: 'bw-blk', type: 'blocks' }], metadata: { dispatch_wait_reason: 'blocked' } })], live: new Set() }),
      undefined,
    );
    assert.strictEqual(blocked.queue.groups[0].rows[0].waitReason, 'bw-blk to land');
  });

  test('queue fold parity: the sidebar and the panel fold the same beads', () => {
    const model = modelOf();
    const fromSidebar = new Set(
      queuedNode(model, undefined, true).children.filter((r) => !r.id.startsWith('fold:') && model.items.find((i) => i.id === r.id)?.state === 'queued').map((r) => r.id),
    );
    const queued = model.items.filter((i) => i.state === 'queued');
    const fold = foldQueue(queued);
    const folded = new Set(fold.folds.flatMap((f) => f.ids));
    const view = buildDispatchView(model, undefined);
    const panelFolded = new Set(view.queue.groups.flatMap((g) => g.rows).filter((r) => r.folded).map((r) => r.id));
    const panelShown = new Set(view.queue.groups.flatMap((g) => g.rows).filter((r) => !r.folded).map((r) => r.id));
    assert.deepStrictEqual([...panelFolded].sort(), [...folded].sort(), 'the panel marks exactly the beads the sidebar folds');
    assert.deepStrictEqual([...panelShown].sort(), [...fromSidebar].sort(), 'and shows exactly the beads the sidebar shows');
    assert.strictEqual(folded.size + fromSidebar.size, queued.length);
    assert.strictEqual(queueList(queued, new Map()).total, queued.length);
  });

  suite('reveal bottom', () => {
    function harness(visible = true) {
      const model = modelOf();
      const provider: ActiveBeadsTreeProvider = activeBeadsTree({ model, onDidChange: () => ({ dispose() {} }) } as never);
      const calls: { id: string; options: { select?: boolean; focus?: boolean } | undefined }[] = [];
      const view = { visible, reveal: async (el: { id: string }, options?: { select?: boolean; focus?: boolean }) => void calls.push({ id: el.id, options }) };
      return { provider, reveal: new WorkingReveal(view as never, provider), calls };
    }

    test('reveal bottom: opens at the lowest Working row without selecting it, and a refresh does not move it again', async () => {
      const { reveal, calls, provider } = harness();
      await reveal.onShown();
      assert.deepStrictEqual(calls, [{ id: 'bw-mrg', options: { select: false, focus: false } }]);
      provider.getChildren();
      await reveal.onShown();
      await reveal.onShown();
      assert.strictEqual(calls.length, 1, 'a later refresh does not reveal again');
    });

    test('reveal bottom: waits until the view is visible', async () => {
      const { reveal, calls } = harness(false);
      await reveal.onShown();
      assert.strictEqual(calls.length, 0);
    });

    test('reveal bottom: Jump to now brings it back', async () => {
      const { reveal, calls } = harness();
      await reveal.onShown();
      await reveal.jumpToNow();
      assert.deepStrictEqual(calls.map((c) => c.id), ['bw-mrg', 'bw-mrg']);
    });
  });
});
