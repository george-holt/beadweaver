import * as assert from 'assert';
import type { ResolvedBead } from '../../../views/beadMentions';
import { BeadComment, Issue } from '../../../backend/types';
import type { CapacityReading } from '../../../dispatch/capacity';
import type { CapacityCost } from '../../../dispatch/capacityCost';
import { CostTimeline,CostTimelineEntry, SessionAggregates } from '../../../dispatch/costTimeline';
import { formatEvent, PhaseName, StepEdge } from '../../../dispatch/events';
import { DEFAULT_OUTLIER_PREFS, PeerBaseline } from '../../../dispatch/estimate';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { shortTime } from '../../../views/shortTime';
import { EXPLANATION } from './costExplanationFixture';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const render = (i: Issue) => renderBeadPanel({ kind: 'bead', issue: i });

const EVIL = '<img src=x onerror=alert(1)> & "q"';
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;';

suite('renderBeadPanel', () => {
  test('shows id, title, status, priority, type, assignee, description, criteria, notes', () => {
    const html = render(
      issue({ title: 'My title', status: 'in_progress', priority: 1, issueType: 'feature', assignee: 'Ann', description: 'DESC', acceptanceCriteria: 'AC one', notes: 'NOTE' }),
    );
    for (const want of ['bw-1', 'My title', 'in_progress', 'P1', 'feature', 'Ann', 'DESC', 'AC one', 'NOTE']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
  });

  test('every field is HTML-escaped, including handoff, labels, dependencies and metadata', () => {
    const html = render(
      issue({
        id: 'bw-1',
        title: EVIL,
        assignee: EVIL,
        description: EVIL,
        acceptanceCriteria: EVIL,
        notes: EVIL,
        parent: EVIL,
        labels: [EVIL, 'dispatch-running'],
        dependencies: [{ dependsOnId: EVIL, type: EVIL }],
        metadata: {
          outcome: EVIL,
          summary: EVIL,
          question: EVIL,
          handoff: EVIL,
          tests_touched: JSON.stringify([{ test: EVIL, reason: EVIL }]),
          ac_evidence: JSON.stringify([{ criterion: 1, met: false, evidence: EVIL }]),
          verify: EVIL,
          other_key: EVIL,
          [EVIL]: 'v',
        },
      }),
    );
    assert.ok(!html.includes('<img'), 'no raw tag anywhere');
    assert.ok(!html.includes('onerror=alert(1)>'), 'no unescaped handler');
    assert.ok(html.split(ESCAPED).length > 15, 'escaped form appears for each field');
  });

  test('no handoff: no Result group, no empty record rows, and nothing else breaks', () => {
    const html = render(issue());
    assert.ok(!html.includes('data-result=') && !/>Result</.test(html));
    for (const absent of ['row-activity', 'row-cost', 'row-metadata']) {
      assert.ok(!html.includes(`id="${absent}"`), absent);
    }
    for (const present of ['row-comments', 'row-gates']) {
      assert.ok(html.includes(`id="${present}"`), present);
    }
    assert.ok(!html.includes('undefined') && !html.includes('null'));
  });

  test('missing description, criteria and notes render as empty form fields, not "undefined"', () => {
    const html = render(issue());
    assert.ok(!html.includes('undefined'));
    assert.ok(html.includes('id="bf-acceptanceCriteria"'));
  });

  test('handoff: outcome, summary, handoff text, tests touched and per-criterion evidence', () => {
    const html = render(
      issue({
        acceptanceCriteria: 'first\nsecond',
        metadata: {
          outcome: 'done',
          summary: 'SUM',
          handoff: 'HAND',
          tests_touched: JSON.stringify([{ test: 'a.test.ts', reason: 'renamed' }]),
          ac_evidence: JSON.stringify([
            { criterion: 1, met: true, evidence: 'ran npm test' },
            { criterion: 2, met: false, evidence: 'not done' },
          ]),
        },
      }),
    );
    for (const want of ['done', 'SUM', 'HAND', 'a.test.ts', 'renamed', 'ran npm test', 'not done']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
    assert.ok(html.includes('class="status met"') && html.includes('class="status unmet"'), 'met and not-met are distinguishable');
  });

  test('a needs-input handoff shows its question', () => {
    const html = render(issue({ metadata: { outcome: 'needs-input', question: 'Which db?' } }));
    assert.ok(html.includes('Which db?'));
  });

  test('malformed handoff metadata is shown as a problem', () => {
    const html = render(issue({ metadata: { outcome: 'done', ac_evidence: '{oops' } }));
    assert.ok(html.includes('ac_evidence is not valid JSON'));
  });

  test('dispatch label, other labels and dependencies are listed', () => {
    const html = render(issue({ labels: ['dispatch-needs-merge', 'area-ui'], dependencies: [{ dependsOnId: 'bw-0', type: 'blocks' }] }));
    for (const want of ['dispatch-needs-merge', 'area-ui', 'bw-0', 'blocks']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
  });

  test('no footprint section, whatever metadata.footprint holds', () => {
    for (const footprint of [undefined, '["src/views/beadPanel*"]', '["../x"]']) {
      const html = render(issue({ metadata: footprint === undefined ? {} : { footprint } }));
      assert.ok(!/Footprint/.test(html));
      assert.ok(!/Changed files not available/.test(html));
    }
  });

  test('verify results are shown when recorded', () => {
    assert.ok(render(issue({ metadata: { verify: '12 pass, 0 fail' } })).includes('12 pass, 0 fail'));
  });

  test('a passed/failed verify record is shown as a readable line (bw-dwhr)', () => {
    const passed = render(issue({ metadata: { verify: JSON.stringify({ passed: true, at: '2026-10-07T00:00:00Z' }) } }));
    assert.ok(passed.includes(`Verify: passed (${shortTime('2026-10-07T00:00:00Z')})`));
    const failed = render(issue({ metadata: { verify: JSON.stringify({ passed: false, reason: 'tests red' }) } }));
    assert.match(failed, /Verify: FAILED.*tests red/);
  });

  test('verify summary line (bw-jmqz.2): the beadPanel Verify section names each check and how it ended', () => {
    const passing = render(
      issue({
        metadata: {
          verify: JSON.stringify({
            passed: true,
            at: '2026-10-16T00:00:00Z',
            checks: [
              { name: 'handoff', ok: true, detail: 'outcome done: built it' },
              { name: 'acceptance', ok: true, detail: '2 criteria, all with evidence' },
              { name: 'rerun', ok: true, detail: '`npm test` exit 0 (10 passing)' },
              { name: 'test-integrity', ok: true, detail: 'no deleted tests' },
            ],
          }),
        },
      }),
    );
    assert.ok(passing.includes('Verified: handoff, evidence, rerun, integrity (4 of 4)'));

    const failing = render(
      issue({
        metadata: {
          verify: JSON.stringify({
            passed: false,
            reason: 'test-integrity: a.test.ts deleted without a tests_touched entry',
            checks: [
              { name: 'handoff', ok: true, detail: 'outcome done: built it' },
              { name: 'acceptance', ok: true, detail: '2 criteria, all with evidence' },
              { name: 'rerun', ok: true, detail: '`npm test` exit 0 (10 passing)' },
              { name: 'test-integrity', ok: false, detail: 'a.test.ts deleted without a tests_touched entry' },
            ],
          }),
        },
      }),
    );
    assert.ok(failing.includes('Verified: handoff, evidence, rerun, integrity: a.test.ts deleted without a tests_touched entry (3 of 4)'));
  });

  test('verify with no checks recorded (bw-jmqz.2): the passed/failed line still shows, with no summary line added', () => {
    const html = render(issue({ metadata: { verify: JSON.stringify({ passed: true, at: '2026-10-07T00:00:00Z' }) } }));
    assert.ok(html.includes(`Verify: passed (${shortTime('2026-10-07T00:00:00Z')})`));
    assert.ok(!html.includes('Verified:'));
  });

  test('[review] criteria are marked for the user’s review, with each review pointer (bw-dwhr)', () => {
    const html = render(
      issue({
        acceptanceCriteria: '1. It adds the thing.\n2. [review] The badge looks right.',
        metadata: {
          summary: 's',
          ac_evidence: JSON.stringify([
            { criterion: 1, met: true, evidence: 'src/thing.ts:3' },
            { criterion: 2, met: true, evidence: 'screenshot taken', review: 'docs/shot.png: judge the badge colour' },
          ]),
        },
      }),
    );
    assert.match(html, /The badge looks right\.[\s\S]*for the user’s review[\s\S]*docs\/shot\.png: judge the badge colour/);
  });

  test('a [review] pointer naming media that is no longer on this machine says "media no longer kept" beside it (bw-vbsy.2)', () => {
    const pointer = 'judge .beads/bw-media/bw-1/shot.png and .beads/bw-media/bw-1/kept.png';
    const issueWith = issue({
      acceptanceCriteria: '1. [review] The badge looks right.',
      metadata: { summary: 's', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'done', review: pointer }]) },
    });
    const html = renderBeadPanel({ kind: 'bead', issue: issueWith, mediaFor: (rel: string) => (rel.endsWith('kept.png') ? { rel, uri: 'kept-uri', kind: 'image' } : undefined) });
    assert.ok(html.includes(`${pointer}`), 'the pointer text is unchanged');
    assert.strictEqual(html.match(/media no longer kept/g)?.length, 1, 'only the missing file is flagged');
    assert.ok(html.includes('.beads/bw-media/bw-1/shot.png (media no longer kept)'));
    assert.strictEqual(html.match(/<img /g)?.length, 1, 'the kept file is shown');
  });

  test('a [review] criterion with no review pointer is still marked for the user’s review', () => {
    const html = render(
      issue({
        acceptanceCriteria: '1. [review] The badge looks right.',
        metadata: { summary: 's', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'done' }]) },
      }),
    );
    assert.ok(html.includes('class="status review"'));
  });

  test('a bead without [review] criteria marks nothing for the user’s review', () => {
    const html = render(issue({ acceptanceCriteria: '1. It adds the thing.', metadata: { summary: 's' } }));
    assert.ok(!html.includes('class="status review"'));
  });

  test('the Bill section on the beadPanel renders only the fields present (bw-jmqz.3): full metadata shows wall-clock, retries, human interactions, tokens and dollars', () => {
    const html = render(
      issue({
        notes: "Answer to the session's question (from the user):\nUse port 8080\n\nSent back by the user for rework:\nHandle the empty list",
        metadata: {
          dispatch_started_at: '2026-10-16T20:00:00.000Z',
          handoff_at: '2026-10-16T20:30:00.000Z',
          dispatch_retry_count: '1',
          dispatch_usage: JSON.stringify({
            total_cost_usd: 0.42,
            input_tokens: 10,
            output_tokens: 20,
            cache_read_input_tokens: 30,
            cache_creation_input_tokens: 40,
            per_model: {},
          }),
        },
      }),
    );
    assert.ok(html.includes('<h2>Costs</h2>') && !html.includes('<h2>Bill</h2>'), 'Costs heading');
    assert.ok(html.includes('30m'), 'wall-clock');
    assert.ok(html.includes('>1<'), 'retries');
    assert.ok(html.includes('>2<'), 'human interactions');
    assert.ok(html.includes('$0.42'), 'dollars');
    assert.ok(html.includes('<td>100</td>'), 'tokens (10+20+30+40)');
  });

  test('an API-mode Bill labels the figure as a charge and applies the price multiplier, default 1 (bw-stxq.8)', () => {
    const api = issue({ metadata: { billing_mode: 'api', dispatch_usage: JSON.stringify({ total_cost_usd: 2, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }) } });
    const dflt = renderBeadPanel({ kind: 'bead', issue: api });
    assert.ok(dflt.includes('<th>Charge</th><td>$2.00</td>') && !dflt.includes('<th>Cost</th>'), 'a charge at list price by default');
    const scaled = renderBeadPanel({ kind: 'bead', issue: api, priceMultiplier: 0.5 });
    assert.ok(scaled.includes('<th>Charge</th><td>$1.00'), 'the multiplier is applied');
    const bill = (html: string): string => html.slice(html.indexOf('<h2>Costs</h2>'), html.indexOf('<h2>Why</h2>'));
    assert.ok(!bill(dflt).includes('Share of the'), 'an api bead shows no capacity share');
    assert.ok(bill(scaled).includes('<th>Tokens</th>'), 'an api Bill keeps its rows');
  });

  const planCost = (perMillion: number, basisCount = 5): CapacityCost => ({
    window: { basisCount, perMillionTokens: perMillion * 4, typicalShare: 1, ownUse: 0, ownUseIntervals: 0 },
    week: { basisCount, perMillionTokens: perMillion, typicalShare: 1, ownUse: 0, ownUseIntervals: 0 },
  });
  const planUsage = JSON.stringify({ total_cost_usd: 3.27, input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
  const planBead = (over: Partial<Issue> = {}) => issue({ metadata: { billing_mode: 'plan', dispatch_usage: planUsage }, ...over });
  const billOf = (html: string): string => html.slice(html.indexOf('<h2>Costs</h2>'), html.indexOf('<h2>Why</h2>'));

  test('a plan-only Bill shows the share of the week and of the 5-hour window, and no dollar charge (bw-stxq.2)', () => {
    const bill = billOf(renderBeadPanel({ kind: 'bead', issue: planBead(), priceMultiplier: 0.5, capacityCost: planCost(1.5) }));
    assert.ok(bill.includes('<th>Share of the week</th><td>about 3% (based on 5 beads)</td>'), bill);
    assert.ok(bill.includes('<th>Share of the 5-hour window</th><td>about 12% (based on 5 beads)</td>'), bill);
    assert.ok(!bill.includes('$3.27') && !bill.includes('<th>Cost</th>') && !bill.includes('<th>Charge</th>'), 'no dollar figure in the Bill');
  });

  test('a plan bead with a rate learned earlier (few beads lately) shows a percentage, not a gap (bw-erbt)', () => {
    // What WhyHost hands over after keptRate.ts filled the period: a rate, with the basis it was learned from.
    const kept: CapacityCost = { window: { basisCount: 6, perMillionTokens: 2, ownUse: 0, ownUseIntervals: 0 }, week: { basisCount: 6, perMillionTokens: 0.5, ownUse: 0, ownUseIntervals: 0 } };
    const bill = billOf(renderBeadPanel({ kind: 'bead', issue: planBead(), capacityCost: kept }));
    assert.ok(bill.includes('<th>Share of the week</th><td>about 1% (based on 6 beads)</td>'), bill);
    assert.ok(bill.includes('<th>Share of the 5-hour window</th><td>about 4% (based on 6 beads)</td>'), bill);
  });

  test('before any rate is learned both share rows read "calibrating" and the Bill never says "not enough readings" (bw-erbt)', () => {
    const few: CapacityCost = { window: { basisCount: 2, ownUse: 0, ownUseIntervals: 0 }, week: { basisCount: 2, ownUse: 0, ownUseIntervals: 0 } };
    for (const capacityCost of [few, undefined]) {
      const bill = billOf(renderBeadPanel({ kind: 'bead', issue: planBead(), capacityCost }));
      assert.ok(bill.includes('<th>Share of the week</th><td>calibrating</td>'), bill);
      assert.ok(bill.includes('<th>Share of the 5-hour window</th><td>calibrating</td>'), bill);
      assert.ok(!bill.includes('not enough readings'), bill);
    }
  });

  test('a finished bead keeps the share stored at handoff when the rate changes; one with none is computed from the current rate (bw-erbt)', () => {
    const stored = JSON.stringify({ week: { share: 2, basis: 4 }, window: { share: 8, basis: 4 } });
    const finished = planBead({ metadata: { billing_mode: 'plan', dispatch_usage: planUsage, dispatch_plan_share: stored } });
    for (const rate of [1.5, 10]) {
      const bill = billOf(renderBeadPanel({ kind: 'bead', issue: finished, capacityCost: planCost(rate) }));
      assert.ok(bill.includes('<th>Share of the week</th><td>about 2% (based on 4 beads)</td>'), bill);
      assert.ok(bill.includes('<th>Share of the 5-hour window</th><td>about 8% (based on 4 beads)</td>'), bill);
    }
    const older = billOf(renderBeadPanel({ kind: 'bead', issue: planBead(), capacityCost: planCost(10) }));
    assert.ok(older.includes('<th>Share of the week</th><td>about 20% (based on 5 beads)</td>'), older);
  });

  test('an api bead shows the dollar Charge and no share rows, for the mode set on the bead (bw-erbt)', () => {
    const bill = billOf(renderBeadPanel({ kind: 'bead', issue: planBead({ metadata: { billing_mode: 'api', dispatch_usage: planUsage } }), capacityCost: planCost(1.5) }));
    assert.ok(bill.includes('<th>Charge</th><td>$3.27</td>'), bill);
    assert.ok(!bill.includes('Share of the') && !bill.includes('calibrating'), bill);
  });

  // bw-stxq.4: the Bill follows what happened, not the extra-usage setting. Each test sets the readings itself.
  const extraBead = () => issue({ metadata: { billing_mode: 'plan+extra', dispatch_usage: planUsage, dispatch_started_at: '2026-10-20T10:00:00.000Z', handoff_at: '2026-10-20T11:00:00.000Z' } });
  const extraReading = (minute: number, credits: number): CapacityReading => ({
    window: { utilization: 60, resetsAt: '2026-10-20T15:00:00.000Z' },
    week: { utilization: 20, resetsAt: '2026-10-27T00:00:00.000Z' },
    observedAt: new Date(Date.parse('2026-10-20T10:00:00.000Z') + minute * 60_000).toISOString(),
    sessionId: 'probe',
    extraUsage: { isEnabled: true, monthlyLimit: 5000, usedCredits: credits, utilization: undefined, currency: 'USD' },
  });
  const callAt = (minute: number, costUsd: number) => entry({ costUsd, timestamp: new Date(Date.parse('2026-10-20T10:00:00.000Z') + minute * 60_000).toISOString() });

  test('a plan + extra usage bead whose calls crossed into extra usage shows both shares and an Extra usage row (bw-stxq.4)', () => {
    const readings = [extraReading(0, 0), extraReading(20, 0), extraReading(40, 120)];
    const bill = billOf(renderBeadPanel({ kind: 'bead', issue: extraBead(), capacityCost: planCost(1.5), readings, costTimelines: [timeline([callAt(5, 2), callAt(30, 1.2)])] }));
    assert.ok(bill.includes('<th>Share of the week</th><td>about 3% (based on 5 beads)</td>'), bill);
    assert.ok(bill.includes('<th>Share of the 5-hour window</th><td>about 12% (based on 5 beads)</td>'), bill);
    assert.ok(bill.includes('<th>Extra usage</th><td>$1.20 (per the SDK documentation)</td>'), bill);
    assert.ok(!bill.includes('<th>Cost</th>') && !bill.includes('$3.27'), 'the list-price cost of the whole bead is not its charge');
  });

  test('a plan + extra usage bead that never crossed shows the two shares and no dollar figure (bw-stxq.4)', () => {
    const readings = [extraReading(0, 300), extraReading(20, 300), extraReading(40, 300)];
    const bill = billOf(renderBeadPanel({ kind: 'bead', issue: extraBead(), capacityCost: planCost(1.5), readings, costTimelines: [timeline([callAt(5, 2), callAt(30, 1.2)])] }));
    assert.ok(bill.includes('<th>Share of the week</th>') && bill.includes('<th>Share of the 5-hour window</th>'), bill);
    assert.ok(!bill.includes('Extra usage'), bill);
    assert.ok(!bill.includes('$'), bill);
  });

  test('the list-price figure sits only in Why, labelled "at API rates, not what you pay" (bw-stxq.2)', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: planBead(), capacityCost: planCost(1), costTimelines: [timeline([entry({ costUsd: 3.27 })])] });
    const why = html.slice(html.indexOf('<h2>Why</h2>'));
    assert.ok(why.includes('at API rates, not what you pay'), 'labelled');
    assert.ok(why.includes('Cumulative cost at API rates, not what you pay: $'), 'the figure carries the label');
    assert.ok(!html.slice(0, html.indexOf('<h2>Why</h2>')).includes('$3.27'), 'nowhere else');
  });

  const cost = (usd: number) => JSON.stringify({ total_cost_usd: usd, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
  const baseline = (over: Partial<PeerBaseline> = {}): PeerBaseline => ({ issueType: 'task', basisCount: 14, medianUsd: 2, percentileUsd: 5, percentile: 90, judged: true, ...over });
  const withPeers = (usd: number, mode: string, peers: PeerBaseline, multiplier?: number) =>
    renderBeadPanel({ kind: 'bead', issue: issue({ metadata: { billing_mode: mode, dispatch_usage: cost(usd) } }), peers: { baseline: peers, prefs: DEFAULT_OUTLIER_PREFS }, priceMultiplier: multiplier });

  test('the Bill shows the multiple of the expected cost, in the multiple and not in dollars on a plan (bw-stxq.6)', () => {
    const html = withPeers(4, 'plan', baseline());
    assert.match(html, /<th>Against similar beads<\/th><td>2\.0× the usual task \(14 beads\)<\/td>/);
    assert.ok(!html.includes('usually $'), 'no dollar figure for the usual cost on a plan');
    assert.ok(!html.includes('btn-explain-outlier'), '2x is not an outlier: no suggestion');
  });

  test('an api Bill states the usual charge at the price multiplier next to the multiple', () => {
    const html = withPeers(4, 'api', baseline(), 0.5);
    assert.match(html, /2\.0× the usual task \(14 beads, usually \$1\.00\)/);
  });

  test('an outlier gets an Explain the cost suggestion that only posts when the user presses it', () => {
    const html = withPeers(20, 'plan', baseline());
    assert.match(html, /10\.0× the usual task/);
    assert.ok(html.includes('id="btn-explain-outlier"') && html.includes('Explain the cost'), 'a button, not a launch');
    assert.match(html, /far above similar beads/i);
  });

  test('below ten peers the figures are shown without a judgment or a suggestion', () => {
    const html = withPeers(200, 'plan', baseline({ basisCount: 6, judged: false }));
    assert.match(html, /too few similar beads to judge \(6; 10 needed\)/);
    assert.ok(!html.includes('btn-explain-outlier') && !html.includes('far above'));
  });

  test('an outlier that already has an explanation gets no second suggestion', () => {
    const i = issue({ metadata: { billing_mode: 'plan', dispatch_usage: cost(20), cost_explanation: JSON.stringify(EXPLANATION) } });
    const html = renderBeadPanel({ kind: 'bead', issue: i, peers: { baseline: baseline(), prefs: DEFAULT_OUTLIER_PREFS } });
    assert.ok(!html.includes('btn-explain-outlier'));
  });

  test('the beadPanel Bill section with only an interaction recorded shows no unrecorded rows, and never undefined', () => {
    assert.ok(!render(issue()).includes('<h2>Costs</h2>'), 'nothing recorded: no Cost row');
    const html = render(issue({ notes: "Answer to the session's question (from the user):\nUse port 8080" }));
    assert.ok(html.includes('<h2>Costs</h2>') && html.includes('User interactions'));
    assert.ok(!html.includes('Wall-clock'), 'no wall-clock when unrecorded');
    assert.ok(!html.includes('Retries'), 'no retries when unrecorded');
    assert.ok(!html.includes('<th>Cost</th>') && !html.includes('Tokens'), 'no cost or tokens when unrecorded');
    assert.ok(!html.includes('undefined') && !html.includes('null'));
  });

  test('the beadPanel Bill section omits tokens and dollars when dispatch_usage is absent, even with other bill fields present', () => {
    const html = render(issue({ metadata: { dispatch_started_at: '2026-10-16T20:00:00.000Z', handoff_at: '2026-10-16T20:30:00.000Z' } }));
    assert.ok(html.includes('Wall-clock'));
    assert.ok(!html.includes('<th>Cost</th>') && !html.includes('Tokens'));
  });

  test('bill-related metadata keys do not also appear in the generic Metadata section on the beadPanel', () => {
    const html = render(
      issue({
        metadata: {
          dispatch_started_at: '2026-10-16T20:00:00.000Z',
          handoff_at: '2026-10-16T20:30:00.000Z',
          dispatch_retry_count: '0',
          dispatch_usage: JSON.stringify({ total_cost_usd: 0.1, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }),
          other_key: 'kept',
        },
      }),
    );
    assert.ok(html.includes('other_key'), 'an unrelated key still shows in Metadata');
    const metadataTable = html.slice(html.indexOf('id="row-metadata"'), html.indexOf('<div class="savebar">') > 0 ? html.indexOf('<div class="savebar">') : html.indexOf('</form>'));
    assert.ok(!metadataTable.includes('dispatch_started_at') && !metadataTable.includes('dispatch_retry_count') && !metadataTable.includes('dispatch_usage'));
  });

  test('a message state renders only the message, escaped', () => {
    const html = renderBeadPanel({ kind: 'message', text: EVIL });
    assert.ok(html.includes(ESCAPED) && !html.includes('<img'));
  });

  test('CSP allows no script at all and no remote sources', () => {
    const html = render(issue());
    assert.ok(html.includes(`default-src 'none'`));
    assert.ok(!/<script/.test(html));
    assert.ok(!/https?:\/\//.test(html));
  });
});

function entry(over: Partial<CostTimelineEntry> = {}): CostTimelineEntry {
  return {
    timestamp: '2026-10-20T10:00:00.000Z',
    model: 'claude-sonnet-5-5',
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 0,
    toolName: undefined,
    stopReason: undefined,
    isSubagent: false,
    toolResultSize: undefined,
    ...over,
  };
}

function timeline(entries: CostTimelineEntry[], aggregates: Partial<SessionAggregates> = {}): CostTimeline {
  return {
    kind: 'ok',
    entries,
    aggregates: {
      reconstructedTotalUsd: entries.reduce((s, e) => s + (e.costUsd ?? 0), 0),
      reportedTotalUsd: undefined,
      unpricedCallCount: 0,
      idleMs: undefined,
      ...aggregates,
    },
  };
}

suite('beadPanel why section (bw-uzkw.2)', () => {
  test('why section: cumulative cost, model split, top tools, idle time and sessions, each only when readable (AC1)', () => {
    const t = timeline(
      [
        entry({ model: 'claude-opus-5-5', costUsd: 0.01, thinkingTokens: 10, toolName: 'Read', toolResultSize: 42 }),
        entry({ model: 'claude-sonnet-5-5', costUsd: 0.002, toolName: 'Bash', toolResultSize: 7 }),
      ],
      { idleMs: 90_000 },
    );
    const html = renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [t] });
    assert.ok(html.includes('<h2>Why</h2>'), 'a Why section is rendered');
    assert.ok(html.includes('claude-opus-5-5') && html.includes('claude-sonnet-5-5'), 'model split names each model');
    assert.ok(html.includes('Read') && html.includes('42'), 'top tool call by context added');
    assert.ok(html.includes('Sessions: 1'), 'sessions for the bead');
    assert.ok(/Idle time: 1m/.test(html), 'idle time shown when the session reported one');
  });

  test('why section: no cost-state row labels the total "reconstructed from calls" (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.01 })]);
    const html = renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [t] });
    assert.ok(html.includes('reconstructed from calls'), 'a bead with no cost-state row is flagged reconstructed');
  });

  test('why section: reported and reconstructed totals differing by more than 5% are both shown (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.95 })], { reportedTotalUsd: 1.1 });
    const html = renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [t] });
    assert.ok(html.includes('Reported $1.10 vs. reconstructed $0.95'), 'both totals shown on a >5% gap');
  });

  test('why section: every dollar figure carries the list-price-estimate label and names the window as the binding constraint on Pro/Max (AC3)', () => {
    const t = timeline([entry({ costUsd: 0.01 })], { reportedTotalUsd: 0.01 });
    const html = renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [t] });
    assert.ok(html.includes('Dollar figures here are list-price estimates'));
    assert.ok(html.includes('5-hour/7-day window') && html.includes('binding constraint'));
  });

  test('why section: an unreadable transcript version shows the message and no numbers; the Bill section is unchanged (AC4)', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: issue({
        metadata: { dispatch_usage: JSON.stringify({ total_cost_usd: 0.5, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }) },
      }),
      costTimelines: [{ kind: 'unreadable', version: '9.9.9-future' }],
    });
    assert.ok(html.includes('cannot read this transcript version 9.9.9-future'));
    const whyStart = html.indexOf('<h2>Why</h2>');
    const nextHeading = html.indexOf('<h2>', whyStart + 1);
    const whyBody = html.slice(whyStart, nextHeading === -1 ? html.length : nextHeading);
    assert.ok(!whyBody.includes('Cumulative cost') && !whyBody.includes('$'), 'no numbers in the Why section when the transcript is unreadable');
    assert.ok(html.includes('$0.50'), 'the Bill section, reading dispatch_usage, is unaffected');
  });

  test('why section: no per-call data at all renders a readable placeholder, not a crash', () => {
    const html = render(issue({ metadata: { dispatch_retry_count: '1' } }));
    assert.ok(html.includes('<h2>Why</h2>'));
    assert.ok(html.includes('No per-call cost data available.'));
  });
});

const whyBodyOf = (html: string): string => {
  const start = html.indexOf('<h2>Why</h2>');
  const next = html.indexOf('<h2>', start + 1);
  return html.slice(start, next === -1 ? html.length : next);
};

suite('beadPanel why section: explain cost (bw-uzkw.4)', () => {
  const numbers = timeline([entry({ costUsd: 0.01 })], { reportedTotalUsd: 0.01 });

  test('explain cost AC1: with cost_explanation the Why section leads with its text, the opinion label, one View output link per cause and the investigation cost', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: issue({ metadata: { cost_explanation: JSON.stringify(EXPLANATION) } }),
      costTimelines: [numbers],
      explanation: { investigation: timeline([entry({ costUsd: 0.05 })], { reportedTotalUsd: 0.07 }) },
    });
    const why = whyBodyOf(html);
    assert.ok(why.includes('wrong hypothesis about the &lt;cache&gt; layer'), 'text shown, escaped');
    assert.ok(/<span class="badge"[^>]*>opinion<\/span>/.test(why), 'labelled an opinion');
    assert.ok(why.indexOf('opinion') < why.indexOf('Cumulative cost'), 'the explanation leads, the numbers follow');
    assert.strictEqual((why.match(/class="explain-cause"/g) ?? []).length, 2, 'one link per cause');
    assert.ok(why.includes('data-cause="0"') && why.includes('View output at turns 2-5') && why.includes('View output at turns 9-10'));
    assert.ok(why.includes('Investigation cost: $0.07 (list-price estimate)'), 'the investigation cost, from its own cost-state');
    assert.ok(!why.includes('Explain the cost</button>'), 'no button while an explanation exists');
    assert.ok(!/<th>cost_explanation<\/th>/.test(html), 'not repeated raw in the Metadata table');
  });

  test('explain cost AC1: the investigation transcript reconstructed or missing says so instead of a bare number', () => {
    const at = (investigation?: CostTimeline) =>
      whyBodyOf(renderBeadPanel({ kind: 'bead', issue: issue({ metadata: { cost_explanation: JSON.stringify(EXPLANATION) } }), explanation: { investigation } }));
    assert.ok(at(timeline([entry({ costUsd: 0.03 })])).includes('Investigation cost: $0.03 (list-price estimate, reconstructed from calls)'));
    assert.ok(at(undefined).includes('Investigation cost: its transcript was not found'));
  });

  test('explain cost AC2: without an explanation the section offers Explain the cost', () => {
    const why = whyBodyOf(renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [numbers] }));
    assert.ok(why.includes('id="btn-explain-cost"') && why.includes('Explain the cost</button>'));
    assert.strictEqual((why.match(/No explanation/g) ?? []).length, 1);
  });

  test('explain cost AC2: the page script posts explainCost and openCause only with a nonce', () => {
    const withNonce = renderBeadPanel({ kind: 'bead', issue: issue() }, 'n0nce');
    assert.ok(withNonce.includes("type: 'explainCost'") && withNonce.includes("type: 'openCause'"));
    assert.ok(!/<script/.test(renderBeadPanel({ kind: 'bead', issue: issue() })));
  });

  test('explain cost AC3: a missing, malformed or refused explanation leaves the numbers unchanged and shows one "No explanation" line', () => {
    const plain = whyBodyOf(renderBeadPanel({ kind: 'bead', issue: issue(), costTimelines: [numbers] }));
    const numbersOf = (why: string) => why.slice(why.indexOf('<p>Dollar figures'));
    const cases: Array<[string, Partial<Issue>, string | undefined]> = [
      ['missing', {}, undefined],
      ['not JSON', { metadata: { cost_explanation: '{not json' } }, undefined],
      ['turn past rows read', { metadata: { cost_explanation: JSON.stringify({ ...EXPLANATION, causes: [{ ...EXPLANATION.causes[0], turn_range: [2, 11] }] }) } }, undefined],
      ['no causes', { metadata: { cost_explanation: JSON.stringify({ ...EXPLANATION, causes: [] }) } }, undefined],
      ['refused', {}, 'bw-1 has a live session: Explain the cost would start a second process on its transcript. Use View output to watch it'],
    ];
    for (const [name, over, refusal] of cases) {
      const why = whyBodyOf(renderBeadPanel({ kind: 'bead', issue: issue(over), costTimelines: [numbers], explanation: { refusal } }));
      assert.strictEqual((why.match(/No explanation/g) ?? []).length, 1, name);
      assert.ok(!why.includes('opinion'), `${name}: nothing of a bad explanation is shown`);
      assert.strictEqual(numbersOf(why), numbersOf(plain), `${name}: the numbers are unchanged`);
      if (refusal) {
        assert.ok(why.includes(`No explanation: ${refusal}`), 'a refusal says why');
      }
    }
  });
});

suite('renderBeadPanel (beadPanelHtml, bw-yzwf.9): design, assignee, created/updated, comments, children and dependents', () => {
  const fixture = issue({ assignee: 'Ann', design: 'DESIGN TEXT', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-02T00:00:00Z' });

  test('a fixture bead renders design, assignee, created/updated, comments, children and dependents; every value is escaped', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      comments: [{ author: EVIL, text: EVIL, createdAt: '2026-10-03T00:00:00Z' }],
      dependents: [{ id: EVIL, type: 'parent-child' }, { id: 'bw-dep', type: EVIL }],
    });
    for (const want of ['Ann', 'DESIGN TEXT', shortTime('2026-10-01T00:00:00Z'), shortTime('2026-10-02T00:00:00Z'), shortTime('2026-10-03T00:00:00Z'), 'bw-dep']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
    assert.ok(!html.includes('<img'), 'no raw tag anywhere');
    assert.ok(!html.includes('onerror=alert(1)>'), 'no unescaped handler');
  });

  test('no comments or dependents: each section says so rather than breaking', () => {
    const html = render(fixture);
    assert.ok(html.includes('No comments.'));
    assert.ok(!html.includes('undefined') && !html.includes('null'));
  });

  test('Points here lists children and dependents with titles and states, and is absent with neither', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      dependents: [{ id: 'bw-other', type: 'blocks' }, { id: 'bw-child', type: 'parent-child' }],
      lookup: (id: string) => ({ title: `Title of ${id}`, status: 'in_progress' }),
    });
    const row = html.slice(html.indexOf('id="row-points-here"'), html.indexOf('<!-- /row -->', html.indexOf('id="row-points-here"')));
    assert.match(row, /Child<\/td>[\s\S]*bw-child[\s\S]*Title of bw-child[\s\S]*In progress[\s\S]*Waits for this<\/td>[\s\S]*bw-other/);
    assert.ok(!render(fixture).includes('row-points-here'));
  });

  test('the page script still contains no postMessage, for any amount of comments and dependents', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      comments: [{ text: 'c1' }, { text: 'c2' }],
      dependents: [{ id: 'bw-child', type: 'parent-child' }, { id: 'bw-dep', type: 'blocks' }],
    });
    assert.ok(!html.includes('postMessage'));
    assert.ok(!/<script/.test(html));
  });
});

suite('renderBeadPanel: labels (bw-mxvu)', () => {
  test('the card shows the bead\'s user labels as chips; the dispatch state stays a separate badge', () => {
    const html = render(issue({ labels: ['design-review', 'dispatch-running', 'ui'] }));
    const card = html.slice(html.indexOf('class="bead-card"'), html.indexOf('</section>'));
    assert.ok(card.includes('class="chip">design-review<') && card.includes('class="chip">ui<'));
    assert.ok(card.includes('dispatch-running') && !/class="chip">dispatch-running/.test(card), 'dispatch state is a badge, not a label chip');
  });

  test('a bead with only system labels has no label chip', () => {
    assert.ok(!render(issue({ labels: ['hold', 'dispatch-running'] })).includes('class="chip">'));
  });

  test('known labels reach the form as suggestions', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue({ labels: ['ui'] }), knownLabels: ['bug', 'ui'] });
    assert.ok(html.includes('data-add-label="bug"'));
  });
});

suite('renderBeadPanel: comments are added from the panel (bw-yzwf.12)', () => {
  const fixture = issue();

  test('AC1: the Comments section carries an Add comment textarea and button, with or without existing comments', () => {
    for (const comments of [[], [{ text: 'c1' }]]) {
      const html = renderBeadPanel({ kind: 'bead', issue: fixture, comments });
      assert.ok(html.includes('<textarea id="bf-comment"'), 'the draft textarea is rendered');
      assert.ok(html.includes('id="bf-add-comment"') && html.includes('>Add comment</button>'), 'the Add comment button is rendered');
    }
  });

  test('AC2/AC3: no per-comment Edit or Delete control; the panel says comments are append-only in bd', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: fixture, comments: [{ id: '7', text: 'c1' }] });
    assert.ok(html.includes('bd has no command to edit or delete a comment'), 'the limit is stated');
    assert.ok(!/data-comment-(edit|delete)/.test(html));
  });

  test('AC1: with a nonce, the page script posts addComment with the draft and the form-dirty flag', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: fixture }, 'n0nce');
    assert.ok(html.includes("type: 'addComment'"), 'the script posts addComment');
    assert.ok(html.includes('formDirty: dirty'), 'it tells the host whether the fields hold unsaved edits');
  });

  test('the create form has no comment box (there is no bead to comment on yet)', () => {
    const html = renderBeadPanel({ kind: 'create', mode: { kind: 'create' } });
    assert.ok(!html.includes('bf-comment'));
  });
});

function phaseComment(at: string, phase: PhaseName, over: Partial<{ ac: number; behavior: number; name: string }> = {}): BeadComment {
  return { text: formatEvent({ kind: 'phase', phase, ...over }, at) };
}

function stepComment(at: string, step: string, edge: StepEdge, over: Partial<{ outcome: string }> = {}): BeadComment {
  return { text: formatEvent({ kind: 'step', step, edge, ...over }, at) };
}

suite('beadPanel timeline (bw-ajwn.5)', () => {
  const fixture = issue();

  test('from a fixture: rows, order, durations and reported/observed markers are right', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      comments: [
        phaseComment('2026-10-19T10:00:00.000Z', 'red', { ac: 3, behavior: 1 }),
        stepComment('2026-10-19T10:03:00.000Z', 'verify', 'started'),
        stepComment('2026-10-19T10:03:03.000Z', 'verify', 'ended', { outcome: 'passed' }),
        phaseComment('2026-10-19T10:05:00.000Z', 'green', { ac: 3, behavior: 1 }),
      ],
    });
    const timeline = html.slice(html.indexOf('<h2>Timeline</h2>'));
    // order: red (3.1), verify step, green (3.1) -- by startedAt.
    const redAt = timeline.indexOf('3.1 red');
    const verifyAt = timeline.indexOf('Step');
    const greenAt = timeline.indexOf('3.1 green');
    assert.ok(redAt !== -1 && verifyAt !== -1 && greenAt !== -1, 'all three rows render');
    assert.ok(redAt < verifyAt && verifyAt < greenAt, 'rows appear in start order');
    assert.ok(timeline.includes('3m 0s'), 'red\'s duration runs to the next entry (the step) at 10:03:00');
    assert.ok(timeline.includes('3s'), 'the verify step\'s own 3s duration');
    assert.ok(timeline.includes('reported'), 'phase entries are marked reported');
    assert.ok(timeline.includes('observed'), 'the step entry is marked observed');
    assert.ok(timeline.includes('passed'), 'the step\'s outcome');
    assert.ok(timeline.includes('Phase') && timeline.includes('Step'), 'kind words render');
  });

  test('a joined test run renders as its own "Test run" row, with its pass/fail outcome', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      testRuns: [{ at: '2026-10-19T10:00:02.000Z', durationMs: 2000, tier: 'unit', passed: 9, failed: 0, skipped: 0 }],
    });
    const timeline = html.slice(html.indexOf('<h2>Timeline</h2>'));
    assert.ok(timeline.includes('Test run'));
    assert.ok(timeline.includes('unit'));
    assert.ok(timeline.includes('2s'));
    assert.ok(timeline.includes('passed'));
  });

  test('an open entry (nothing after it) shows "in progress", not a blank or a wrong duration', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      comments: [phaseComment('2026-10-19T10:00:00.000Z', 'scope')],
    });
    assert.ok(html.includes('in progress'));
  });

  test('no phase/step comments and no runs: there is no Activity row', () => {
    const noEvents = renderBeadPanel({ kind: 'bead', issue: fixture, comments: [{ text: 'just a human note' }] });
    assert.ok(!noEvents.includes('row-activity'));
    assert.ok(!render(fixture).includes('row-activity'));
  });

  test('a free-text phase name is HTML-escaped in the timeline', () => {
    const html = renderBeadPanel({
      kind: 'bead',
      issue: fixture,
      comments: [phaseComment('2026-10-19T10:00:00.000Z', 'red', { ac: 1, behavior: 1, name: EVIL })],
    });
    const timeline = html.slice(html.indexOf('<h2>Timeline</h2>'));
    assert.ok(!timeline.includes('<img'));
    assert.ok(timeline.includes(ESCAPED));
  });
});

const SELF_IDS = new Set(['bw-1']);
/** A store that knows the self bead and one other open bead with a session and a terminal. */
const MENTIONS = (id: string): ResolvedBead =>
  id === 'bw-other'
    ? { kind: 'open', id, title: 'Other', state: 'in-session', session: true, terminal: true, manual: false, held: false, labelConflict: false, mergedUnverified: false }
    : SELF_IDS.has(id)
      ? { kind: 'open', id, title: 'Self', state: 'needs-input', session: true, terminal: false, manual: false, held: false, labelConflict: false, mergedUnverified: false }
      : { kind: 'unknown', id };

/** bw-suxd.5: every `span.bead-pill` in `html`, with the context its right-click menu gets. */
function pillsIn(html: string): { id: string; context: Record<string, unknown> }[] {
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...html.matchAll(/<span class="bead-pill" tabindex="0" title="[^"]*" data-vscode-context="([^"]*)">([^<]*)<\/span>/g)].map((m) => ({ id: m[2], context: JSON.parse(unescape(m[1])) }));
}

suite('renderBeadPanel: linkify bead ids in the handoff text (bw-suxd.5)', () => {
  const html = renderBeadPanel(
    { kind: 'bead', issue: issue({ metadata: { outcome: 'blocked', summary: 'bw-1 needs bw-other first <script>alert(1)</script>', question: 'Wait on bw-other?', handoff: 'see bw-1' } }) },
    undefined,
    () => undefined,
    MENTIONS,
  );

  test('bead A mentioning A and B: B is a span.bead-pill naming B with explicit flags, A stays plain, markup stays escaped', () => {
    const pills = pillsIn(html);
    assert.deepStrictEqual(pills.map((p) => p.id), ['bw-other', 'bw-other']);
    const { context } = pills[0];
    assert.strictEqual(context.id, 'bw-other');
    assert.deepStrictEqual([context.beadSession, context.beadTerminal, context.beadManual], [true, true, false]);
    assert.ok(html.includes('<p class="note">bw-1 needs <span class="bead-pill"'), 'the panel bead id is plain text');
    assert.ok(html.includes('see bw-1'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !html.includes('<script>alert(1)'));
  });

  test('the panel style carries the pill border', () => {
    assert.match(html, /\.bead-pill \{[^}]*border: 1px solid/);
  });

  test('with no resolver nothing is pilled', () => {
    assert.deepStrictEqual(pillsIn(renderBeadPanel({ kind: 'bead', issue: issue({ metadata: { outcome: 'done', summary: 'bw-other' } }) })), []);
  });
});
