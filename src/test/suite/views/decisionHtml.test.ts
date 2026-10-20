import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CostTimeline, CostTimelineEntry, SessionAggregates } from '../../../dispatch/costTimeline';
import { DecisionPanelState, renderDecisionPanel } from '../../../views/decisionHtml';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], ...over };
}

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

const buttonTags = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

suite('decisionHtml (bw-ypkh.2): Merge as the primary action, state words instead of label ids', () => {
  test('Ready to merge: Merge is the one primary button, every button carries a token class, and no raw status or dispatch label leaks through', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-m', { labels: ['dispatch-needs-merge', 'user-facing'], acceptanceCriteria: '1. it works\n2. [review] looks right' }),
      demoMedia: [],
    };
    const html = renderDecisionPanel(state, 'ships the thing');

    const buttons = buttonTags(html);
    assert.ok(buttons.length > 0, 'at least one button rendered');
    for (const tag of buttons) {
      assert.ok(/class="btn-(primary|secondary)"/.test(tag), `button carries a token class: ${tag}`);
    }
    const primaries = buttons.filter((b) => b.includes('btn-primary'));
    assert.strictEqual(primaries.length, 1, 'exactly one primary button');
    assert.ok(primaries[0].includes('id="btn-merge"'), 'the primary button is Merge');

    assert.ok(!html.includes('in_progress'), 'no raw status id');
    assert.ok(!html.includes('dispatch-needs-merge'), 'no raw dispatch label');
    assert.ok(!/dispatch-/.test(html), 'no dispatch- prefixed text anywhere');
    assert.ok(html.includes('Ready to merge'), 'the rev-4 state word is shown instead');
    assert.ok(html.includes('user-facing'), 'a non-dispatch label still shows');
  });

  test('Stuck: no primary button, every button still carries a token class, and no raw status or dispatch label leaks through', () => {
    const state: DecisionPanelState = { kind: 'failed', issue: issue('bw-f', { labels: ['dispatch-failed'] }), demoMedia: [] };
    const html = renderDecisionPanel(state, undefined);

    const buttons = buttonTags(html);
    assert.ok(buttons.length > 0, 'at least one button rendered');
    for (const tag of buttons) {
      assert.ok(/class="btn-(primary|secondary)"/.test(tag), `button carries a token class: ${tag}`);
    }
    assert.strictEqual(buttons.filter((b) => b.includes('btn-primary')).length, 0, 'no primary button on the Stuck screen');

    assert.ok(!html.includes('in_progress'), 'no raw status id');
    assert.ok(!html.includes('dispatch-failed'), 'no raw dispatch label');
    assert.ok(!/dispatch-/.test(html), 'no dispatch- prefixed text anywhere');
    assert.ok(html.includes('Stuck'), 'the rev-4 state word is shown instead');
  });

  test('Bill renders as aligned label-value pairs, not a full-width table', () => {
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-b'), demoMedia: [] };
    const html = renderDecisionPanel(state, undefined);
    const billStart = html.indexOf('<div class="bill">');
    assert.ok(billStart >= 0, 'bill is a label-value pair container, not a table');
    assert.ok(html.includes('bill-label') && html.includes('bill-value'), 'bill rows carry label/value roles');
  });
});

suite('decisionHtml why section (bw-uzkw.2)', () => {
  test('why section: cumulative cost, model split, top tools, idle time and sessions, each only when readable (AC1)', () => {
    const t = timeline(
      [
        entry({ model: 'claude-opus-5-5', costUsd: 0.01, thinkingTokens: 10, toolName: 'Read', toolResultSize: 42 }),
        entry({ model: 'claude-sonnet-5-5', costUsd: 0.002, toolName: 'Bash', toolResultSize: 7 }),
      ],
      { idleMs: 90_000 },
    );
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('<h2>Why</h2>'), 'a Why section is rendered');
    assert.ok(html.includes('claude-opus-5-5') && html.includes('claude-sonnet-5-5'), 'model split names each model');
    assert.ok(html.includes('Read') && html.includes('42'), 'top tool call by context added');
    assert.ok(html.includes('Sessions: 1'), 'sessions for the bead');
    assert.ok(/Idle time: 1m/.test(html), 'idle time shown when the session reported one');
  });

  test('why section: no cost-state row labels the total "reconstructed from calls" (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.01 })]); // no reportedTotalUsd
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w2'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('reconstructed from calls'), 'a bead with no cost-state row is flagged reconstructed');
  });

  test('why section: reported and reconstructed totals differing by more than 5% are both shown (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.0095 })], { reportedTotalUsd: 0.011 }); // ~13.6% apart
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w3'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('Reported $0.0110 vs. reconstructed $0.0095'), 'both totals shown on a >5% gap');
  });

  test('why section: every dollar figure carries the list-price-estimate label and names the window as the binding constraint on Pro/Max (AC3)', () => {
    const t = timeline([entry({ costUsd: 0.01 })], { reportedTotalUsd: 0.01 });
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w4'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('Dollar figures here are list-price estimates'), 'the list-price-estimate label is present');
    assert.ok(html.includes('5-hour/7-day window') && html.includes('binding constraint'), 'the window is named as the binding constraint on Pro/Max');
  });

  test('why section: an unreadable transcript version shows the message and no numbers; the Bill section is unchanged (AC4)', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-w5', { metadata: { dispatch_usage: JSON.stringify({ total_cost_usd: 0.5, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }) } }),
      demoMedia: [],
      costTimelines: [{ kind: 'unreadable', version: '9.9.9-future' }],
    };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('cannot read this transcript version 9.9.9-future'));
    const whyStart = html.indexOf('<h2>Why</h2>');
    const nextHeading = html.indexOf('<h2>', whyStart + 1);
    const whyBody = html.slice(whyStart, nextHeading === -1 ? html.length : nextHeading);
    assert.ok(!whyBody.includes('Cumulative cost') && !whyBody.includes('$'), 'no numbers in the Why section when the transcript is unreadable');
    assert.ok(html.includes('$0.50'), 'the Bill section, reading dispatch_usage, is unaffected');
  });
});
