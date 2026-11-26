import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { BatchSlingResult } from '../../../dispatch/actions';
import { buildSlingPreview, SlingPreview, SlingPreviewDeps, SlingPreviewPanel } from '../../../views/slingPreview';
import { renderSlingPreview } from '../../../views/slingPreviewHtml';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const epic = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-e', title: 'Epic title', status: 'open', priority: 1, issueType: 'epic', dependencies: [], ...over });
const task = (id: string, over: Partial<Issue> = {}): Issue => ({ id, title: `Title ${id}`, status: 'open', priority: 1, issueType: 'task', parent: 'bw-e', dependencies: [], ...over });

function fixture(): Issue[] {
  return [
    epic(),
    task('bw-a'),
    task('bw-c', { acceptanceCriteria: '1. Does the thing.\n2. [review] Looks right.' }),
    task('bw-b', { dependencies: [{ dependsOnId: 'bw-a', type: 'blocks' }] }),
  ];
}

function harness(issues: Issue[], cap: number, over: Partial<SlingPreviewDeps> = {}) {
  const slingEpicCalls: string[] = [];
  const confirmed: { epicId: string; results: BatchSlingResult[] }[] = [];
  const errors: string[] = [];
  const deps: SlingPreviewDeps = {
    listIssues: async () => issues,
    cap: () => cap,
    slingEpic: async (epicId) => {
      slingEpicCalls.push(epicId);
      return [{ id: 'bw-a', launched: true }, { id: 'bw-c', launched: true }] as BatchSlingResult[];
    },
    showError: (m) => void errors.push(m),
    onConfirmed: (epicId, results) => void confirmed.push({ epicId, results }),
    ...over,
  };
  return { deps, slingEpicCalls, confirmed, errors };
}

suite('SlingPreviewPanel', () => {
  test('lists the children in tier order with the [review] count and the concurrency cap', async () => {
    const h = harness(fixture(), 2);
    const p = await SlingPreviewPanel.open('bw-e', h.deps);
    try {
      const html = p.panel.webview.html;
      const posA = html.indexOf('data-id="bw-a"');
      const posC = html.indexOf('data-id="bw-c"');
      const posB = html.indexOf('data-id="bw-b"');
      assert.ok(posA >= 0 && posC >= 0 && posB >= 0, 'every child is listed');
      assert.ok(posA < posB && posC < posB, 'bw-b (blocked by bw-a) starts after its tier-0 siblings');
      assert.ok(html.includes('data-id="bw-a" data-tier="0"'));
      assert.ok(html.includes('data-id="bw-c" data-tier="0"'));
      assert.ok(html.includes('data-id="bw-b" data-tier="1"'));
      assert.ok(html.includes('data-review-count="1"'), 'bw-c\'s one [review] criterion is counted');
      assert.ok(html.includes('data-cap="2"'));
    } finally {
      p.panel.dispose();
    }
  });

  test('cancel disposes the panel and never calls slingEpic', async () => {
    const h = harness(fixture(), 2);
    const p = await SlingPreviewPanel.open('bw-e', h.deps);
    let disposed = false;
    p.panel.onDidDispose(() => (disposed = true));
    await p.handleMessage({ type: 'cancel' });
    await sleep(10);
    assert.deepStrictEqual(h.slingEpicCalls, []);
    assert.deepStrictEqual(h.confirmed, []);
    assert.ok(disposed);
  });

  test('confirm calls slingEpic exactly once with the epic id, then reports and disposes', async () => {
    const h = harness(fixture(), 2);
    const p = await SlingPreviewPanel.open('bw-e', h.deps);
    let disposed = false;
    p.panel.onDidDispose(() => (disposed = true));
    await p.handleMessage({ type: 'confirm' });
    // A second confirm (e.g. a stray double-click before dispose lands) must not sling twice.
    await p.handleMessage({ type: 'confirm' });
    assert.deepStrictEqual(h.slingEpicCalls, ['bw-e']);
    assert.strictEqual(h.confirmed.length, 1);
    assert.strictEqual(h.confirmed[0]!.epicId, 'bw-e');
    assert.ok(disposed);
  });

  test('an unknown epic id shows a message and carries no actions', async () => {
    const h = harness(fixture(), 2);
    const p = await SlingPreviewPanel.open('bw-missing', h.deps);
    try {
      assert.ok(p.panel.webview.html.includes('bw-missing is not a known epic.'));
      await p.handleMessage({ type: 'confirm' });
      assert.deepStrictEqual(h.slingEpicCalls, []);
    } finally {
      p.panel.dispose();
    }
  });
});

suite('slingPreview expected cost in the billing mode unit (bw-stxq.6)', () => {
  const period = (typicalShare: number | undefined) => ({ basisCount: typicalShare === undefined ? 1 : 5, typicalShare, ownUse: 0, ownUseIntervals: 0 });
  const preview = (over: Partial<SlingPreview> = {}): SlingPreview => ({
    epicId: 'bw-e',
    epicTitle: 'Epic',
    children: [],
    reviewCount: 0,
    cap: 2,
    estimate: { basisCount: 12, medianDollars: 2, medianTokens: 1000, capacity: { window: period(4), week: period(0.4) } },
    ...over,
  });

  test('a plan user sees the expected use as a share of the window and the week, not dollars', () => {
    const html = renderSlingPreview(preview({ billingMode: 'plan' }));
    assert.match(html, /<th>Expected use<\/th><td>about 4% of a window, under 1% of a week<\/td>/);
    assert.ok(!html.includes('$2.00'), 'no dollar figure on the plan');
  });

  test('plan with extra usage keeps the share and says what past the plan costs', () => {
    const html = renderSlingPreview(preview({ billingMode: 'plan+extra' }));
    assert.match(html, /Expected use<\/th><td>about 4% of a window/);
    assert.match(html, /past the plan[^<]*\$2\.00/);
  });

  test('an api user sees the expected charge, at their price multiplier', () => {
    const html = renderSlingPreview(preview({ billingMode: 'api', priceMultiplier: 0.5 }));
    assert.match(html, /<th>Expected charge<\/th><td>\$1\.00 <span class="muted">\(list price \$2\.00 × 0\.5\)<\/span><\/td>/);
    assert.ok(!html.includes('Expected use'));
  });

  test('a plan with no capacity basis yet says so instead of inventing a share', () => {
    const html = renderSlingPreview(preview({ billingMode: 'plan', estimate: { basisCount: 12, medianDollars: 2, capacity: { window: period(undefined), week: period(undefined) } } }));
    assert.match(html, /Expected use<\/th><td>no basis yet/);
  });

  test('buildSlingPreview carries the mode and the multiplier it was given', () => {
    const p = buildSlingPreview([epic(), task('bw-a')], 'bw-e', 2, { billingMode: 'api', priceMultiplier: 0.8 });
    assert.strictEqual(p?.billingMode, 'api');
    assert.strictEqual(p?.priceMultiplier, 0.8);
  });
});
