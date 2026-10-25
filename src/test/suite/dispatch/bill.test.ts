import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { billOf, Why, whyOf } from '../../../dispatch/bill';
import { CostTimelineResult, readCostTimeline } from '../../../dispatch/costTimeline';
import { ANSWER_HEADING, SEND_BACK_HEADING } from '../../../dispatch/humanNotes';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const USAGE = {
  total_cost_usd: 0.42,
  input_tokens: 10,
  output_tokens: 20,
  cache_read_input_tokens: 30,
  cache_creation_input_tokens: 40,
  per_model: { 'claude-sonnet-5': { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40, cost_usd: 0.42 } },
};

suite('billOf', () => {
  test('full metadata: wall-clock, retries, human interactions and usage all present', () => {
    const notes = `${ANSWER_HEADING}\nUse port 8080\n\n${SEND_BACK_HEADING}\nHandle the empty list`;
    const bill = billOf(
      issue({
        notes,
        metadata: {
          dispatch_started_at: '2026-10-16T20:00:00.000Z',
          handoff_at: '2026-10-16T20:30:00.000Z',
          dispatch_retry_count: '1',
          dispatch_usage: JSON.stringify(USAGE),
        },
      }),
    );
    assert.deepStrictEqual(bill, {
      wallClockMs: 30 * 60 * 1000,
      retries: 1,
      humanInteractions: 2,
      usage: USAGE,
    });
  });

  test('missing dispatch_usage: usage is undefined, other fields unaffected', () => {
    const bill = billOf(
      issue({
        metadata: {
          dispatch_started_at: '2026-10-16T20:00:00.000Z',
          handoff_at: '2026-10-16T20:30:00.000Z',
          dispatch_retry_count: '0',
        },
      }),
    );
    assert.strictEqual(bill.usage, undefined);
    assert.strictEqual(bill.wallClockMs, 30 * 60 * 1000);
    assert.strictEqual(bill.retries, 0);
  });

  test('missing handoff_at: no wall-clock, even with dispatch_started_at present', () => {
    const bill = billOf(issue({ metadata: { dispatch_started_at: '2026-10-16T20:00:00.000Z' } }));
    assert.strictEqual(bill.wallClockMs, undefined);
  });

  test('missing dispatch_started_at: no wall-clock, even with handoff_at present', () => {
    const bill = billOf(issue({ metadata: { handoff_at: '2026-10-16T20:30:00.000Z' } }));
    assert.strictEqual(bill.wallClockMs, undefined);
  });

  test('zero human interactions: no notes at all is 0, not absent', () => {
    const bill = billOf(issue());
    assert.strictEqual(bill.humanInteractions, 0);
  });

  test('zero human interactions: notes present but with neither heading is still 0', () => {
    const bill = billOf(issue({ notes: 'Reconciler 2026-10-16T20:00:00.000Z: relabel - stale label' }));
    assert.strictEqual(bill.humanInteractions, 0);
  });

  test('no metadata at all: retries and usage absent, humanInteractions still 0', () => {
    const bill = billOf(issue());
    assert.deepStrictEqual(bill, { wallClockMs: undefined, retries: undefined, humanInteractions: 0, usage: undefined });
  });

  test('unparsable dispatch_usage (not JSON) is undefined, not a throw', () => {
    assert.strictEqual(billOf(issue({ metadata: { dispatch_usage: '{oops' } })).usage, undefined);
  });

  test('a dispatch_retry_count that is not a number is undefined', () => {
    assert.strictEqual(billOf(issue({ metadata: { dispatch_retry_count: 'not-a-number' } })).retries, undefined);
  });

  test('several answers and send-backs each count toward humanInteractions', () => {
    const notes = [ANSWER_HEADING, 'a', SEND_BACK_HEADING, 'b', ANSWER_HEADING, 'c'].join('\n');
    assert.strictEqual(billOf(issue({ notes })).humanInteractions, 3);
  });
});

// Compiled to out/test/suite/dispatch; the fixture files stay under src/ (tsc does not copy them).
const FIXTURES_DIR = path.resolve(__dirname, '../../../../src/test/fixtures/transcripts');
function fixtureTimeline(name: string): CostTimelineResult {
  return readCostTimeline(fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8'));
}

const EPS = 1e-9;
function assertClose(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${message}: expected ${expected}, got ${actual}`);
}

suite('whyOf (bw-uzkw.2): why section numbers', () => {
  test('why section: no timelines at all is "none", not a crash or a wrong zero', () => {
    assert.deepStrictEqual(whyOf(undefined), { kind: 'none' });
    assert.deepStrictEqual(whyOf([]), { kind: 'none' });
  });

  test('why section: one unreadable session makes the whole result unreadable, never a partial breakdown (AC4)', () => {
    const unreadable = fixtureTimeline('unreadable-row-shape.jsonl');
    assert.deepStrictEqual(whyOf([unreadable]), { kind: 'unreadable', version: '0.9.1-unknown-format' });
    // One readable session alongside the unreadable one still reports unreadable, not a partial result (AC4).
    const basic = fixtureTimeline('basic.jsonl');
    assert.deepStrictEqual(whyOf([basic, unreadable]), { kind: 'unreadable', version: '0.9.1-unknown-format' });
  });

  test('why section: a session with no cost-state row reports the reconstructed total, labeled as such (AC2)', () => {
    const w = whyOf([fixtureTimeline('basic.jsonl')]) as Why & { kind: 'ok' };
    assert.strictEqual(w.kind, 'ok');
    assert.strictEqual(w.reportedUsd, undefined);
    assert.strictEqual(w.reconstructed, true, 'no cost-state row: the total shown must be flagged reconstructed');
    assertClose(w.reconstructedUsd, 0.0054 + 0.0003, 'reconstructed total excludes the unpriced call');
    assertClose(w.totalUsd as number, 0.0054 + 0.0003, 'totalUsd falls back to the reconstructed total');
    assert.strictEqual(w.totalsDiffer, false, 'nothing to differ against with no reported total');
    assert.strictEqual(w.sessionsCount, 1);
    assert.strictEqual(w.idleMs, undefined, 'no cost-state row means no idle time either');
  });

  test('why section: model and thinking split, top tools by context added, turns per tool (AC1)', () => {
    const w = whyOf([fixtureTimeline('basic.jsonl')]) as Why & { kind: 'ok' };
    assert.deepStrictEqual(
      w.modelSplit.map((m) => [m.model, m.calls, m.thinkingTokens]),
      [
        ['claude-opus-5-5', 1, 15],
        ['claude-opus-4-1', 1, 0],
        ['claude-sonnet-5-5', 1, 0],
      ],
    );
    assert.strictEqual(w.modelSplit.find((m) => m.model === 'claude-opus-4-1')?.costUsd, undefined, 'an unpriced model shows no cost, never $0');
    assert.strictEqual(w.totalThinkingTokens, 15);
    assert.strictEqual(w.totalOutputTokens, 50 + 80 + 20);
    assert.deepStrictEqual(
      w.topTools.map((t) => [t.tool, t.contextAdded]),
      [
        ['Read', 'line1\nline2'.length],
        ['Bash', 'a\nb\nc'.length],
      ],
    );
    assert.deepStrictEqual(
      w.turnsPerTool.map((t) => [t.tool, t.turns]),
      [
        ['Read', 1],
        ['Bash', 1],
      ],
    );
  });

  test('why section: reported and reconstructed totals differing by more than 5% are both shown (AC2)', () => {
    // with-cost-state.jsonl's own cost-state total (0.0123) is about 6.1% above the reconstruction
    // from its per-call entries (0.01 + 0.00141 + 0.00014 = 0.01155) -- a real drift, not a contrived one.
    const w = whyOf([fixtureTimeline('with-cost-state.jsonl')]) as Why & { kind: 'ok' };
    assert.strictEqual(w.reportedUsd, 0.0123);
    assertClose(w.reconstructedUsd, 0.01 + 0.00141 + 0.00014, 'reconstructed total');
    assert.strictEqual(w.totalsDiffer, true, 'a >5% gap between reported and reconstructed must be flagged');
    assert.strictEqual(w.reconstructed, false, 'a cost-state row is present: the authoritative total is the reported one');
    assert.strictEqual(w.totalUsd, 0.0123);
    assert.strictEqual(w.idleMs, 30_000);
  });

  test('why section: sessions and retries -- several sessions aggregate, and any one missing a cost-state row falls the bead back to reconstructed (AC1, AC2)', () => {
    const w = whyOf([fixtureTimeline('basic.jsonl'), fixtureTimeline('with-cost-state.jsonl')]) as Why & { kind: 'ok' };
    assert.strictEqual(w.sessionsCount, 2);
    assert.strictEqual(w.reportedUsd, undefined, 'basic.jsonl has no cost-state row, so the bead-wide reported total is not whole');
    assert.strictEqual(w.reconstructed, true);
    assertClose(w.reconstructedUsd, 0.0054 + 0.0003 + 0.01 + 0.00141 + 0.00014, 'reconstructed totals sum across every session');
    assert.strictEqual(w.idleMs, 30_000, 'idle time sums only the sessions that could compute one');
  });

  test('why section: spend before the first branch commit, against call timestamps (AC1)', () => {
    const noCommit = whyOf([fixtureTimeline('basic.jsonl')]) as Why & { kind: 'ok' };
    assert.strictEqual(noCommit.spendBeforeFirstCommitUsd, undefined, 'no firstCommitAt given: the row is not computed');

    const beforeAll = whyOf([fixtureTimeline('basic.jsonl')], '2026-10-20T10:01:00.000Z') as Why & { kind: 'ok' };
    assertClose(beforeAll.spendBeforeFirstCommitUsd as number, 0.0054 + 0.0003, 'every priced call landed before the commit');

    const betweenCalls = whyOf([fixtureTimeline('basic.jsonl')], '2026-10-20T10:00:08.000Z') as Why & { kind: 'ok' };
    assertClose(betweenCalls.spendBeforeFirstCommitUsd as number, 0.0054, 'only the first priced call landed before the commit');
  });
});
