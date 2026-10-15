import * as assert from 'assert';
import { ToolVersionGap, toolVersionText, toolVersionTooltip } from '../../../dispatch/toolVersion';

const COMMIT = 'abc1234def5678901234567890123456789abcd';

function gap(aheadCount: number, guardrailCount: number): ToolVersionGap {
  return { commit: COMMIT, aheadCount, guardrailCount };
}

suite('tool version', () => {
  test('never promoted: no status text, and a tooltip that says so', () => {
    assert.strictEqual(toolVersionText(undefined), '');
    assert.match(toolVersionTooltip(undefined), /not promoted/);
  });

  test('up to date: names the short sha, no ahead count', () => {
    assert.strictEqual(toolVersionText(gap(0, 0)), 'Tool abc1234 up to date');
    assert.match(toolVersionTooltip(gap(0, 0)), /same commit as origin\/main/);
  });

  test('behind: names how many commits main is ahead, no guardrail mention', () => {
    assert.strictEqual(toolVersionText(gap(3, 0)), 'Tool abc1234, main 3 ahead');
    const tooltip = toolVersionTooltip(gap(3, 0));
    assert.match(tooltip, /3 commits ahead/);
    assert.doesNotMatch(tooltip, /guardrail/);
  });

  test('behind with kit/ or pack/ changes: both counts, the guardrail one called out', () => {
    assert.strictEqual(toolVersionText(gap(5, 2)), 'Tool abc1234, main 5 ahead (2 guardrail)');
    assert.match(toolVersionTooltip(gap(5, 2)), /2 of them touch kit\/ or pack\//);
  });

  test('singular commit reads as "1 ahead" and "1 commit ahead", not "1 commits"', () => {
    assert.strictEqual(toolVersionText(gap(1, 0)), 'Tool abc1234, main 1 ahead');
    assert.match(toolVersionTooltip(gap(1, 0)), /1 commit ahead/);
  });
});
