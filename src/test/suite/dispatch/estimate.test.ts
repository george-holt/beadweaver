import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DEFAULT_OUTLIER_PREFS, MIN_PEERS, estimateBasisText, estimateOf, measuredSizeOf, outlierOf, peerBaselineOf, sizeOfCost } from '../../../dispatch/estimate';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'closed', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const usage = (totalCostUsd: number, inputTokens: number, outputTokens: number) => ({
  total_cost_usd: totalCostUsd,
  input_tokens: inputTokens,
  output_tokens: outputTokens,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  per_model: {},
});

const merged = (id: string, wallClockMinutes: number, retries: number, dollars: number, tokens: number): Issue =>
  issue({
    id,
    metadata: {
      merged_commit: `${id}abc123`,
      dispatch_started_at: '2026-10-16T20:00:00.000Z',
      handoff_at: `2026-10-16T20:${String(wallClockMinutes).padStart(2, '0')}:00.000Z`,
      dispatch_retry_count: String(retries),
      dispatch_usage: JSON.stringify(usage(dollars, tokens / 2, tokens / 2)),
    },
  });

suite('estimateOf', () => {
  test('over a fixture of merged beads: reports medians and the bead count', () => {
    const issues = [merged('bw-a', 10, 0, 1.0, 100), merged('bw-b', 20, 1, 2.0, 200), merged('bw-c', 30, 2, 3.0, 300)];
    const e = estimateOf(issues);
    assert.strictEqual(e.basisCount, 3);
    assert.strictEqual(e.medianWallClockMs, 20 * 60 * 1000);
    assert.strictEqual(e.medianRetries, 1);
    assert.strictEqual(e.medianDollars, 2.0);
    assert.strictEqual(e.medianTokens, 200);
  });

  test('zero history: no merged beads reports basisCount 0 and no numbers', () => {
    const e = estimateOf([issue({ status: 'open' }), issue({ status: 'closed' })]);
    assert.deepStrictEqual(e, { basisCount: 0, medianWallClockMs: undefined, medianRetries: undefined, medianTokens: undefined, medianDollars: undefined });
  });

  test('a closed bead with no merged_commit, or an empty one, does not count toward the basis', () => {
    const notMerged = issue({ metadata: { merged_commit: '' } });
    const e = estimateOf([notMerged, merged('bw-a', 10, 0, 1.0, 100)]);
    assert.strictEqual(e.basisCount, 1);
  });

  test('a merged bead missing a field (e.g. no usage) is skipped only for that median', () => {
    const noUsage = issue({ metadata: { merged_commit: 'bw-xabc', dispatch_started_at: '2026-10-16T20:00:00.000Z', handoff_at: '2026-10-16T20:10:00.000Z' } });
    const e = estimateOf([noUsage]);
    assert.strictEqual(e.basisCount, 1);
    assert.strictEqual(e.medianWallClockMs, 10 * 60 * 1000);
    assert.strictEqual(e.medianDollars, undefined);
    assert.strictEqual(e.medianTokens, undefined);
  });
});

suite('estimate: measured size default (bw-1wr.14)', () => {
  const inEpic = (epicId: string, i: Issue): Issue => ({ ...i, parent: epicId });
  const epicOf = (i: Issue): string | undefined => i.parent;

  test('estimate: cost bands are fixed doubling bands, 1 under $1.50 to 5 from $12', () => {
    const sizes = [0, 1.49, 1.5, 2.99, 3, 5.99, 6, 11.99, 12, 40].map(sizeOfCost);
    assert.deepStrictEqual(sizes, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });

  test('estimate: the size is the band of the median cost of the epic\'s merged children', () => {
    const issues = [
      inEpic('bw-e', merged('bw-a', 10, 0, 1.0, 100)),
      inEpic('bw-e', merged('bw-b', 10, 0, 7.0, 100)),
      inEpic('bw-e', merged('bw-c', 10, 0, 8.0, 100)),
      inEpic('bw-other', merged('bw-d', 10, 0, 0.5, 100)),
    ];
    assert.strictEqual(measuredSizeOf(issues, 'bw-e', epicOf), 4);
  });

  test('estimate: an epic with no merged children takes the project median; no history at all is 3', () => {
    const issues = [inEpic('bw-other', merged('bw-a', 10, 0, 2.0, 100)), inEpic('bw-other', merged('bw-b', 10, 0, 2.5, 100)), issue({ id: 'bw-open', status: 'open', parent: 'bw-e' })];
    assert.strictEqual(measuredSizeOf(issues, 'bw-e', epicOf), 2);
    assert.strictEqual(measuredSizeOf(issues, undefined, epicOf), 2);
    assert.strictEqual(measuredSizeOf([issue({ status: 'open' })], 'bw-e', epicOf), 3);
  });
});

suite('estimateBasisText', () => {
  test('states the exact basis, singular and plural, and "no history yet" with none', () => {
    assert.strictEqual(estimateBasisText({ basisCount: 0 }), 'no history yet');
    assert.strictEqual(estimateBasisText({ basisCount: 1 }), 'based on 1 merged bead');
    assert.strictEqual(estimateBasisText({ basisCount: 12 }), 'based on 12 merged beads');
  });
});

const peer = (id: string, dollars: number, issueType = 'task'): Issue => ({ ...merged(id, 10, 0, dollars, 100), issueType });
const peers = (costs: number[], issueType = 'task'): Issue[] => costs.map((c, i) => peer(`bw-p${i}`, c, issueType));

suite('estimate: peer baseline by issue type (bw-stxq.6)', () => {
  test('median, p90 and basis count over merged beads of the one issue type', () => {
    const issues = [...peers([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), ...peers([500, 600], 'bug').map((p, i) => ({ ...p, id: `bw-b${i}` }))];
    const b = peerBaselineOf(issues, 'task', 90);
    assert.strictEqual(b.issueType, 'task');
    assert.strictEqual(b.basisCount, 10);
    assert.strictEqual(b.medianUsd, 5.5);
    assert.strictEqual(b.percentileUsd, 9);
    assert.strictEqual(b.judged, true);
  });

  test('below 10 peers the figures are shown but nothing is judged', () => {
    assert.strictEqual(MIN_PEERS, 10);
    const b = peerBaselineOf(peers([1, 2, 3, 4, 5, 6, 7, 8, 9]), 'task', 90);
    assert.strictEqual(b.basisCount, 9);
    assert.strictEqual(b.medianUsd, 5);
    assert.strictEqual(b.judged, false);
    assert.strictEqual(outlierOf(1000, b, DEFAULT_OUTLIER_PREFS), undefined, 'no verdict at all, not "not an outlier"');
  });

  test('a merged bead without a recorded cost, an unmerged bead and the bead itself are not peers', () => {
    const noCost = issue({ id: 'bw-nc', metadata: { merged_commit: 'x' } });
    const open = { ...peer('bw-open', 50), metadata: { dispatch_usage: JSON.stringify(usage(50, 1, 1)) } };
    const b = peerBaselineOf([...peers([1, 2, 3]), noCost, open], 'task', 90, 'bw-p0');
    assert.strictEqual(b.basisCount, 2);
    assert.strictEqual(b.medianUsd, 2.5);
  });

  test('no peers: no figures', () => {
    const b = peerBaselineOf([], 'epic', 90);
    assert.deepStrictEqual(b, { issueType: 'epic', basisCount: 0, medianUsd: undefined, percentileUsd: undefined, percentile: 90, judged: false });
  });
});

suite('estimate: outlier (bw-stxq.6)', () => {
  test('an outlier only when above both the median multiple and the percentile', () => {
    const b = peerBaselineOf(peers([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'task', 90);
    assert.strictEqual(DEFAULT_OUTLIER_PREFS.medianMultiple, 3);
    assert.deepStrictEqual(outlierOf(16.5, b, DEFAULT_OUTLIER_PREFS), { multiple: 3, outlier: false }, 'exactly 3x is not above it');
    assert.deepStrictEqual(outlierOf(17.5, b, DEFAULT_OUTLIER_PREFS), { multiple: 17.5 / 5.5, outlier: true });
  });

  test('above 3x the median but not above the p90 is not an outlier (a heavy-tailed type)', () => {
    const b = peerBaselineOf(peers([1, 1, 1, 1, 1, 1, 1, 20, 20, 20]), 'task', 90);
    assert.strictEqual(b.medianUsd, 1);
    assert.strictEqual(b.percentileUsd, 20);
    assert.strictEqual(outlierOf(5, b, DEFAULT_OUTLIER_PREFS)?.outlier, false);
    assert.strictEqual(outlierOf(21, b, DEFAULT_OUTLIER_PREFS)?.outlier, true);
  });

  test('both thresholds come from the prefs passed (the settings)', () => {
    const costs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const strict = outlierOf(12, peerBaselineOf(peers(costs), 'task', 90), { medianMultiple: 2, percentile: 90 });
    assert.strictEqual(strict?.outlier, true, '12 > 2x5.5 and > p90 9');
    const loose = outlierOf(12, peerBaselineOf(peers(costs), 'task', 99), { medianMultiple: 2, percentile: 99 });
    assert.strictEqual(loose?.outlier, true, 'p99 is 10, 12 is above it');
    const higherMultiple = outlierOf(12, peerBaselineOf(peers(costs), 'task', 90), { medianMultiple: 4, percentile: 90 });
    assert.strictEqual(higherMultiple?.outlier, false, '12 is not above 4x5.5');
  });
});
