import * as assert from 'assert';
import { ToolGapNotifier, toolGapEscalation, ToolVersionGap, toolVersionText, toolVersionTooltip } from '../../../dispatch/toolVersion';

const COMMIT = 'abc1234def5678901234567890123456789abcd';
const VERSION = '0.1.538';

function gap(aheadCount: number, guardrailCount: number): ToolVersionGap {
  return { commit: COMMIT, version: VERSION, aheadCount, guardrailCount };
}

/** A `ToolVersionGap` as read from a tool.json written before bw-tmhq stamped a `version` -- no `version` field. */
function gapWithoutVersion(aheadCount: number, guardrailCount: number): ToolVersionGap {
  return { commit: COMMIT, aheadCount, guardrailCount };
}

function escalating(dispatchCount: number, subjects: string[], head = 'head1'): ToolVersionGap {
  return { ...gap(subjects.length, 0), dispatchCount, subjects, head };
}

suite('tool version escalation (bw-yxvt)', () => {
  test('a gap whose commits touch src/dispatch/ escalates; a docs-only gap does not', () => {
    assert.ok(toolGapEscalation(escalating(2, ['Fix verify (bw-eptd.6)', 'Docs (bw-aaaa)'])));
    assert.strictEqual(toolGapEscalation(escalating(0, ['Docs only (bw-aaaa)'])), undefined);
    assert.strictEqual(toolGapEscalation(gap(0, 0)), undefined);
    assert.strictEqual(toolGapEscalation(undefined), undefined);
  });

  test('the message names the commit count and a bead id, and offers Promote', () => {
    const e = toolGapEscalation(escalating(2, ['Fix verify (bw-eptd.6)', 'Other']))!;
    assert.match(e.message, /2 dispatcher commits/);
    assert.match(e.message, /bw-eptd\.6/);
    assert.strictEqual(e.action, 'Promote');
  });

  test('fires once per distinct gap, again when the gap changes', () => {
    const seen = new ToolGapNotifier();
    assert.ok(seen.next(escalating(1, ['A (bw-aaaa)'], 'h1')));
    assert.strictEqual(seen.next(escalating(1, ['A (bw-aaaa)'], 'h1')), undefined);
    assert.ok(seen.next(escalating(2, ['A (bw-aaaa)', 'B (bw-bbbb)'], 'h2')));
  });
});

suite('tool version', () => {
  test('never promoted: no status text, and a tooltip that says so', () => {
    assert.strictEqual(toolVersionText(undefined), '');
    assert.match(toolVersionTooltip(undefined), /not promoted/);
  });

  test('up to date: names the version, not the commit, no ahead count', () => {
    assert.strictEqual(toolVersionText(gap(0, 0)), 'Tool 0.1.538 up to date');
    const tooltip = toolVersionTooltip(gap(0, 0));
    assert.match(tooltip, /0\.1\.538 \(commit abc1234def5678901234567890123456789abcd\)/);
    assert.match(tooltip, /same commit as origin\/main/);
  });

  test('behind: names how many commits main is ahead, no guardrail mention', () => {
    assert.strictEqual(toolVersionText(gap(3, 0)), 'Tool 0.1.538, main 3 ahead');
    const tooltip = toolVersionTooltip(gap(3, 0));
    assert.match(tooltip, /3 commits ahead/);
    assert.doesNotMatch(tooltip, /guardrail/);
  });

  test('behind with kit/ or pack/ changes: both counts, the guardrail one called out', () => {
    assert.strictEqual(toolVersionText(gap(5, 2)), 'Tool 0.1.538, main 5 ahead (2 guardrail)');
    assert.match(toolVersionTooltip(gap(5, 2)), /2 of them touch kit\/ or pack\//);
  });

  test('singular commit reads as "1 ahead" and "1 commit ahead", not "1 commits"', () => {
    assert.strictEqual(toolVersionText(gap(1, 0)), 'Tool 0.1.538, main 1 ahead');
    assert.match(toolVersionTooltip(gap(1, 0)), /1 commit ahead/);
  });

  test('a tool.json with no recorded version (written before bw-tmhq) falls back to the short sha', () => {
    assert.strictEqual(toolVersionText(gapWithoutVersion(0, 0)), 'Tool abc1234 up to date');
    assert.match(toolVersionTooltip(gapWithoutVersion(0, 0)), /Tool is at abc1234def5678901234567890123456789abcd,/);
  });
});
