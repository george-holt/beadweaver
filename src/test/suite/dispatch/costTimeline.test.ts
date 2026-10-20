import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CostTimeline, readCostTimeline, UnreadableCostTimeline } from '../../../dispatch/costTimeline';

// Compiled to out/test/suite/dispatch; the fixture files stay under src/ (tsc does not copy them).
const FIXTURES_DIR = path.resolve(__dirname, '../../../../src/test/fixtures/transcripts');

function fixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

const EPS = 1e-9;
function assertClose(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${message}: expected ${expected}, got ${actual}`);
}

suite('cost timeline (bw-uzkw.1)', () => {
  test('a fixture with per-call rows and no cost-state row yields one entry per API call, summing to a reconstructed total (AC1); an unpriced model is flagged and excluded (AC2)', () => {
    const result = readCostTimeline(fixture('basic.jsonl'));
    assert.strictEqual(result.kind, 'ok');
    const ok = result as CostTimeline;
    assert.strictEqual(ok.entries.length, 3);

    const [e1, e2, e3] = ok.entries;

    assert.strictEqual(e1.model, 'claude-opus-5-5');
    assert.strictEqual(e1.timestamp, '2026-10-20T10:00:05.000Z');
    assert.strictEqual(e1.inputTokens, 100);
    assert.strictEqual(e1.outputTokens, 50);
    assert.strictEqual(e1.thinkingTokens, 15);
    assert.strictEqual(e1.cacheReadTokens, 0);
    assert.strictEqual(e1.cacheCreationTokens, 500);
    assert.strictEqual(e1.toolName, 'Read');
    assert.strictEqual(e1.stopReason, 'tool_use');
    assert.strictEqual(e1.isSubagent, false);
    assert.strictEqual(e1.toolResultSize, 'line1\nline2'.length);
    assert.ok(e1.costUsd !== undefined);
    // 100/1e6*4 (input) + 50/1e6*20 (output) + 500/1e6*8 (1h cache write) = 0.0054
    assertClose(e1.costUsd as number, 0.0054, 'entry 1 cost');

    // claude-opus-4-1 has no price-table entry (bw-uzkw.1 AC2's deliberately unpriced fixture model).
    assert.strictEqual(e2.model, 'claude-opus-4-1');
    assert.strictEqual(e2.toolName, 'Bash');
    assert.strictEqual(e2.isSubagent, true, 'isSidechain: true on every row of the call means a subagent call');
    assert.strictEqual(e2.toolResultSize, 'a\nb\nc'.length);
    assert.strictEqual(e2.costUsd, undefined, 'a call on an unpriced model must be flagged, never $0');

    assert.strictEqual(e3.model, 'claude-sonnet-5-5');
    assert.strictEqual(e3.toolName, undefined, 'the final text-only turn issues no tool');
    assert.strictEqual(e3.stopReason, 'end_turn');
    assertClose(e3.costUsd as number, 0.0003, 'entry 3 cost');

    assertClose(ok.aggregates.reconstructedTotalUsd, 0.0054 + 0.0003, 'reconstructed total is the sum of the priced entries only');
    assert.strictEqual(ok.aggregates.unpricedCallCount, 1, 'the exclusion count names how many calls were excluded');
    assert.strictEqual(ok.aggregates.reportedTotalUsd, undefined, 'no cost-state row in this fixture');
    assert.strictEqual(ok.aggregates.idleMs, undefined, 'idle time is only computed once a cost-state row closes the session out');
  });

  test('with a cost-state row present, aggregates include idle time and the reported total alongside the reconstructed one (AC3)', () => {
    const result = readCostTimeline(fixture('with-cost-state.jsonl'));
    assert.strictEqual(result.kind, 'ok');
    const ok = result as CostTimeline;
    assert.strictEqual(ok.entries.length, 3, 'two rows sharing one message.id count as one API call');

    const [a, b, c] = ok.entries;
    assert.strictEqual(a.model, 'claude-opus-5-5');
    assert.strictEqual(a.inputTokens, 1000);
    assert.strictEqual(a.outputTokens, 300);
    assert.strictEqual(a.thinkingTokens, 100);
    assert.strictEqual(a.toolName, 'PowerShell', "the tool_use block lives on the call's second row, not its first");
    assert.strictEqual(a.toolResultSize, 'result-A'.length);
    assertClose(a.costUsd as number, 0.01, 'call A cost');

    assert.strictEqual(b.model, 'claude-sonnet-5-5');
    assert.strictEqual(b.cacheReadTokens, 50);
    assert.strictEqual(b.toolResultSize, undefined);
    assertClose(b.costUsd as number, 0.00141, 'call B cost');

    assert.strictEqual(c.model, 'claude-opus-5-5');
    assertClose(c.costUsd as number, 0.00014, 'call C cost');

    assertClose(ok.aggregates.reconstructedTotalUsd, 0.01 + 0.00141 + 0.00014, 'reconstructed total');
    assert.strictEqual(ok.aggregates.reportedTotalUsd, 0.0123, "the cost-state row's own total, independent of the reconstruction");
    assert.strictEqual(ok.aggregates.unpricedCallCount, 0);

    // Session span 42s; call A's own tool ran 5s (11:00:03 -> 11:00:08); the 30s human-reply gap between
    // call B ending (11:00:10) and the next user message (11:00:40) is neither API nor tool time, so it is
    // exactly the idle time this fixture was built to isolate.
    assert.strictEqual(ok.aggregates.idleMs, 30_000);
  });

  test('a fixture with an unknown assistant row shape yields "unreadable" with the version string (AC4)', () => {
    const result = readCostTimeline(fixture('unreadable-row-shape.jsonl'));
    assert.strictEqual(result.kind, 'unreadable');
    assert.strictEqual((result as UnreadableCostTimeline).version, '0.9.1-unknown-format');
  });

  test('an unknown-shape row with no version string falls back to "unknown" (AC4)', () => {
    const result = readCostTimeline(fixture('unreadable-no-version.jsonl'));
    assert.strictEqual(result.kind, 'unreadable');
    assert.strictEqual((result as UnreadableCostTimeline).version, 'unknown');
  });

  test('a blank line and a trailing line still being written are skipped, not treated as unreadable', () => {
    const text = `${fixture('basic.jsonl')}\n\n{"type":"assistant","message":{"id":"partial`;
    const result = readCostTimeline(text);
    assert.strictEqual(result.kind, 'ok');
  });

  test('reads fixtures only from src/test/fixtures/transcripts, never a real transcript path', () => {
    // docs/testing.md: tests never read ~/.claude or a live bead store. Asserting the directory this suite
    // actually reads from is under the repo's own fixtures tree is the regression guard for that rule.
    assert.ok(FIXTURES_DIR.replace(/\\/g, '/').includes('/src/test/fixtures/transcripts'));
  });
});
