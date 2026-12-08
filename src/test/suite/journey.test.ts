import * as assert from 'assert';
import { StoredEvent } from '../../dispatch/events';
import { STATE_EVENT_WORD, journeyOf } from '../../dispatch/model/journey';

function state(at: string, to: string, over: Record<string, unknown> = {}): StoredEvent {
  return { v: 1, at, kind: 'state', to, ...over } as StoredEvent;
}
function verify(at: string, attempt: number, passed: boolean): StoredEvent {
  return { v: 1, at, kind: 'verify', attempt, passed, failed: passed ? [] : ['tests'] } as StoredEvent;
}

suite('journeyOf (bw-aftb.3)', () => {
  test('journeyOf gives ordered states with durations, causes, provenance and attached events', () => {
    const j = journeyOf([
      state('2026-11-01T10:00:00.000Z', 'queued', { source: 'observed', cause: 'sling' }),
      state('2026-11-01T10:01:00.000Z', 'running', { source: 'observed', cause: 'queue-start' }),
      verify('2026-11-01T10:05:00.000Z', 1, true),
      state('2026-11-01T10:06:00.000Z', 'verifying', { source: 'observed' }),
      state('2026-11-01T10:08:00.000Z', 'needs-merge'),
    ]);
    assert.deepStrictEqual(j.states.map((s) => s.state), ['queued', 'running', 'verifying', 'needs-merge']);
    assert.deepStrictEqual(j.states.map((s) => s.durationMs), [60000, 300000, 120000, undefined]);
    assert.strictEqual(j.states[0].cause, 'sling');
    assert.strictEqual(j.states[0].source, 'observed');
    assert.strictEqual(j.states[3].source, 'unknown');
    assert.strictEqual(j.states[1].attached[0].kind, 'verify');
    assert.strictEqual(j.skipped, undefined);
    assert.strictEqual(j.incomplete, false);
  });

  test('journeyOf counts Running<->Verifying loops, flags a skipped Verifying and a log with no state events', () => {
    const loop = journeyOf([
      state('2026-11-01T10:00:00.000Z', 'running'),
      state('2026-11-01T10:01:00.000Z', 'verifying'),
      state('2026-11-01T10:02:00.000Z', 'running'),
      state('2026-11-01T10:03:00.000Z', 'verifying'),
      state('2026-11-01T10:04:00.000Z', 'running'),
    ]);
    assert.strictEqual(loop.loops, 2);

    const skipped = journeyOf([state('2026-11-01T10:00:00.000Z', 'running'), state('2026-11-01T10:01:00.000Z', 'needs-merge')]);
    assert.strictEqual(skipped.skipped, 'verifying');

    const none = journeyOf([{ v: 1, at: '2026-11-01T10:00:00.000Z', kind: 'sling' } as StoredEvent]);
    assert.strictEqual(none.incomplete, true);
    assert.strictEqual(none.states.length, 0);
  });

  test('journeyOf names each state with the conventions.md table\'s word, not the log\'s internal name (bw-hfze.9)', () => {
    const j = journeyOf([
      state('2026-11-01T10:00:00.000Z', 'queued'),
      state('2026-11-01T10:01:00.000Z', 'running'),
      state('2026-11-01T10:02:00.000Z', 'verifying'),
      state('2026-11-01T10:03:00.000Z', 'needs-merge'),
      state('2026-11-01T10:04:00.000Z', 'merged'),
    ]);
    assert.deepStrictEqual(j.states.map((s) => s.word), ['Queued', 'Working', 'Verifying', 'Ready to merge', 'Done']);
    for (const [to, word] of Object.entries(STATE_EVENT_WORD)) {
      assert.ok(!/needs-|^running$|^merged$|^parked$/.test(word), `${to} -> ${word}`);
    }
    assert.strictEqual(STATE_EVENT_WORD.parked, 'Merging');
  });

  test('journeyOf flags a reported cause that a later observed event contradicts', () => {
    const j = journeyOf([
      state('2026-11-01T10:00:00.000Z', 'running', { source: 'observed' }),
      state('2026-11-01T10:01:00.000Z', 'verifying', { source: 'reported', cause: 'tests green' }),
      verify('2026-11-01T10:02:00.000Z', 1, false),
    ]);
    assert.strictEqual(j.states[1].contradicted?.at, '2026-11-01T10:02:00.000Z');
    assert.strictEqual(j.states[0].contradicted, undefined);
  });
});
