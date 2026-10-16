import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { billOf } from '../../../dispatch/bill';
import { ANSWER_HEADING, SEND_BACK_HEADING } from '../../../views/inboxAnswer';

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
