import * as assert from 'assert';
import { deriveDispatch, DispatchPrefs, DispatchItem } from '../../../../dispatch/model/dispatch';
import { judgmentStale, whyBarLines } from '../../../../dispatch/model/whyBar';
import { buildDispatchView } from '../../../../views/dispatchPanelModel';
import { queueNodes } from '../../../../views/dispatchTreeModel';
import { bead } from './fixture';
import { NOW } from './fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const derive = (issues: ReturnType<typeof bead>[], rankSeen?: ReadonlyMap<string, number>) => deriveDispatch({ issues, liveSessions: new Set(), now: NOW, ...(rankSeen ? { rankSeen } : {}) }, PREFS);
const epic = (meta: Record<string, unknown> = {}) => bead('bw-e', { issueType: 'epic', metadata: meta });
const child = (id: string, meta: Record<string, unknown> = {}) => bead(id, { parent: 'bw-e', metadata: meta });
const itemOf = (issues: ReturnType<typeof bead>[], id: string, rankSeen?: ReadonlyMap<string, number>): DispatchItem => derive(issues, rankSeen).items.find((i) => i.id === id)!;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

suite('why-bar segments (bw-1wr.15)', () => {
  test('why-bar: one segment per term, and the widths sum to the score', () => {
    const i = itemOf([epic({ rank_value: 4, rank_flywheel: 2, rank_size: 2 }), child('bw-e.1')], 'bw-e.1');
    assert.deepStrictEqual(i.whyBar!.segments.map((s) => s.term), ['value', 'flywheel', 'unblocks', 'inflight', 'age']);
    near(i.whyBar!.segments.reduce((n, s) => n + s.width, 0), i.score!.score);
    near(i.whyBar!.score, i.score!.score);
    near(i.whyBar!.segments[0].width, (2 * 4) / 2);
  });

  test('why-bar: an unset value or flywheel hatches exactly its own segment', () => {
    const i = itemOf([epic({ rank_value: 4 }), child('bw-e.1')], 'bw-e.1');
    assert.deepStrictEqual(i.whyBar!.segments.filter((s) => s.hatched).map((s) => s.term), ['flywheel']);
    assert.strictEqual(i.whyBar!.unjudged, true);
  });
});

suite('why-bar marks (bw-1wr.15)', () => {
  test('why-bar: a fully judged bead has no unjudged mark and none hatched', () => {
    const i = itemOf([epic({ rank_value: 4, rank_flywheel: 2 }), child('bw-e.1')], 'bw-e.1');
    assert.strictEqual(i.whyBar!.unjudged, false);
    assert.strictEqual(i.whyBar!.segments.some((s) => s.hatched), false);
  });

  test('why-bar: human-set is on for a judgment on the bead itself, off when only inherited', () => {
    const issues = [epic({ rank_value: 4, rank_flywheel: 2 }), child('bw-e.1', { rank_value: 5 }), child('bw-e.2')];
    assert.strictEqual(itemOf(issues, 'bw-e.1').whyBar!.humanSet, true);
    assert.strictEqual(itemOf(issues, 'bw-e.2').whyBar!.humanSet, false);
  });

  test('why-bar: stale when the judged epic gained a child since judged_children, not when it matches', () => {
    const judged = { rank_value: 3, rank_flywheel: 3 };
    assert.strictEqual(itemOf([epic({ ...judged, judged_children: 'bw-e.1' }), child('bw-e.1')], 'bw-e.1').whyBar!.stale, false);
    assert.strictEqual(itemOf([epic({ ...judged, judged_children: 'bw-e.1' }), child('bw-e.1'), child('bw-e.2')], 'bw-e.1').whyBar!.stale, true);
    assert.strictEqual(itemOf([epic(judged), child('bw-e.1')], 'bw-e.1').whyBar!.stale, false);
    assert.strictEqual(judgmentStale('a,b', ['b', 'a']), false);
    assert.strictEqual(judgmentStale('a', ['b', 'a']), true);
    assert.strictEqual(judgmentStale(undefined, ['a']), false);
  });

  test('why-bar: moved only when the queue position differs from the one last seen', () => {
    const issues = [epic({ rank_value: 3, rank_flywheel: 3 }), child('bw-e.1')];
    const at = itemOf(issues, 'bw-e.1').rank!.epic;
    assert.strictEqual(itemOf(issues, 'bw-e.1').whyBar!.moved, false);
    assert.strictEqual(itemOf(issues, 'bw-e.1', new Map([['bw-e.1', at]])).whyBar!.moved, false);
    assert.strictEqual(itemOf(issues, 'bw-e.1', new Map([['bw-e.1', at + 3]])).whyBar!.moved, true);
  });
});

suite('why-bar: Queue tooltip and panel share one model (bw-1wr.15)', () => {
  test('why-bar: the Queue node and the panel column carry equal segments, and the tooltip prints them', () => {
    const m = derive([epic({ rank_value: 5, rank_flywheel: 1, rank_size: 1 }), child('bw-e.1', { rank_value: 2 })]);
    const node = queueNodes(m).find((n) => n.id === 'bw-e.1')!;
    const column = buildDispatchView(m, 'bw-e.1').selected!;
    assert.ok(node.whyBar && column.whyBar);
    assert.deepStrictEqual(node.whyBar!.segments, column.whyBar!.segments);
    assert.deepStrictEqual(node.whyBar, m.items.find((i) => i.id === 'bw-e.1')!.whyBar);
    assert.ok(node.tooltip.includes(whyBarLines(column.whyBar!).join('\n')));
  });
});
