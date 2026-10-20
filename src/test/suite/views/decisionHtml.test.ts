import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DecisionPanelState, renderDecisionPanel } from '../../../views/decisionHtml';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], ...over };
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
