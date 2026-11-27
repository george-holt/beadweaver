import * as assert from 'assert';
import { deriveDispatch, DispatchPrefs, RANK_WEIGHT_PRESETS, wsjfScore } from '../../../../dispatch/model/dispatch';
import { bead, blocks, NOW } from './fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const derive = (issues: ReturnType<typeof bead>[], prefs: DispatchPrefs = PREFS) => deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, prefs);
const scoreOf = (issues: ReturnType<typeof bead>[], id: string, prefs?: DispatchPrefs) => derive(issues, prefs).items.find((i) => i.id === id)!.score!;
const epic = (meta: Record<string, unknown> = {}) => bead('bw-e', { issueType: 'epic', metadata: meta });
const child = (id: string, meta: Record<string, unknown> = {}, over = {}) => bead(id, { parent: 'bw-e', metadata: meta, ...over });
const near = (actual: number, expected: number): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
};

suite('WSJF score formula (bw-1wr.14)', () => {
  test('WSJF: judged inputs follow (w_v*value + w_f*flywheel + w_u*log2(1+unblocks) + w_e*inflight + w_a*age) / size', () => {
    // Value-first: 2*4 + 1*2 + 1*log2(4) + 1*5 + 0.5*2 = 18, over size 2
    const s = wsjfScore({ value: 4, flywheel: 2, size: 2, unblocks: 3, inflight: true, ageDays: 14 }, RANK_WEIGHT_PRESETS['value-first']);
    near(s.score, 9);
    assert.strictEqual(s.unjudged, false);
  });

  test('WSJF: an unset value or flywheel counts as 3 and is flagged unjudged', () => {
    const s = wsjfScore({ value: undefined, flywheel: 3, size: 1, unblocks: 0, inflight: false, ageDays: 0 });
    near(s.score, 2 * 3 + 1 * 3);
    assert.strictEqual(s.unjudged, true);
    assert.strictEqual(wsjfScore({ value: 3, flywheel: undefined, size: 1, unblocks: 0, inflight: false, ageDays: 0 }).unjudged, true);
  });

  test('WSJF: age is days over 7 and caps at 5; in-flight outweighs the capped age', () => {
    const base = { value: 1, flywheel: 1, size: 1, unblocks: 0, inflight: false };
    const w = RANK_WEIGHT_PRESETS.equal;
    near(wsjfScore({ ...base, ageDays: 7 }, w).score - wsjfScore({ ...base, ageDays: 0 }, w).score, 0.5);
    near(wsjfScore({ ...base, ageDays: 1000 }, w).score, wsjfScore({ ...base, ageDays: 35 }, w).score);
    assert.ok(wsjfScore({ ...base, inflight: true, ageDays: 0 }, w).score > wsjfScore({ ...base, ageDays: 1000 }, w).score);
  });

  test('WSJF: the three presets differ only where decided, and weights change the score', () => {
    assert.deepStrictEqual(RANK_WEIGHT_PRESETS['value-first'], { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 });
    assert.deepStrictEqual(RANK_WEIGHT_PRESETS.equal, { value: 1, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 });
    assert.deepStrictEqual(RANK_WEIGHT_PRESETS['unblock-first'], { value: 1, flywheel: 1, unblocks: 2, inflight: 1, age: 0.5 });
    const i = { value: 5, flywheel: 1, size: 1, unblocks: 7, inflight: false, ageDays: 0 };
    assert.ok(wsjfScore(i, RANK_WEIGHT_PRESETS['value-first']).score > wsjfScore(i, RANK_WEIGHT_PRESETS.equal).score);
    assert.ok(wsjfScore(i, RANK_WEIGHT_PRESETS['unblock-first']).score > wsjfScore(i, RANK_WEIGHT_PRESETS.equal).score - 2);
  });
});

suite('WSJF score on the model (bw-1wr.14)', () => {
  test('WSJF: a bead with its own judgments is scored from them', () => {
    const s = scoreOf([epic(), child('bw-e.1', { rank_value: 5, rank_flywheel: 1, rank_size: 2 })], 'bw-e.1');
    // 2*5 + 1 + 0 + 0 + 0.5*(1/7) over size 2
    near(s.score, (10 + 1 + 0.5 / 7) / 2);
    assert.strictEqual(s.unjudged, false);
  });

  test('WSJF: an unset key inherits the epic, and a per-bead value overrides it', () => {
    const issues = [epic({ rank_value: 4, rank_flywheel: 4, rank_size: 4 }), child('bw-e.1'), child('bw-e.2', { rank_value: 1, rank_size: 1 })];
    near(scoreOf(issues, 'bw-e.1').score, (8 + 4 + 0.5 / 7) / 4);
    near(scoreOf(issues, 'bw-e.2').score, (2 + 4 + 0.5 / 7) / 1);
  });

  test('WSJF: no judgment anywhere is unjudged (3s) with the measured size, 3 with no history', () => {
    const s = scoreOf([epic(), child('bw-e.1')], 'bw-e.1');
    near(s.score, (6 + 3 + 0.5 / 7) / 3);
    assert.strictEqual(s.unjudged, true);
    assert.strictEqual(s.size, 3);
  });

  test('WSJF: unblocks add log2(1+n) and a running sibling makes the epic in flight', () => {
    const issues = [
      epic({ rank_value: 3, rank_flywheel: 3, rank_size: 1 }),
      child('bw-e.1'),
      child('bw-e.2', {}, { dependencies: blocks('bw-e.1') }),
      child('bw-e.3', {}, { dependencies: blocks('bw-e.1') }),
      child('bw-e.4', {}, { labels: ['dispatch-running'] }),
    ];
    near(scoreOf(issues, 'bw-e.1').score, 6 + 3 + 1 * Math.log2(3) + 5 + 0.5 / 7);
  });

  test('WSJF: beadweaver weights from the preferences are used', () => {
    const issues = [epic({ rank_value: 5, rank_flywheel: 1, rank_size: 1 }), child('bw-e.1')];
    near(scoreOf(issues, 'bw-e.1', { ...PREFS, rankWeights: RANK_WEIGHT_PRESETS.equal }).score, 5 + 1 + 0.5 / 7);
  });
});
