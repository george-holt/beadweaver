import * as assert from 'assert';
import { StoredEvent } from '../../dispatch/events';
import { TestRunRecord, timelineOf } from '../../dispatch/model/timeline';

function phase(at: string, phase: string, over: Partial<StoredEvent> = {}): StoredEvent {
  return { v: 1, at, kind: 'phase', phase, ...over } as StoredEvent;
}

function step(at: string, step: string, edge: 'started' | 'ended', over: Partial<StoredEvent> = {}): StoredEvent {
  return { v: 1, at, kind: 'step', step, edge, ...over } as StoredEvent;
}

suite('timeline (bw-ajwn.1)', () => {
  test('phase entries for 3.1 then 3.2 order correctly and the first one\'s duration runs to the second\'s start', () => {
    const events = [
      phase('2026-10-18T10:00:00.000Z', 'red', { ac: 3, behavior: 1 }),
      phase('2026-10-18T10:05:00.000Z', 'green', { ac: 3, behavior: 2 }),
    ];
    const { entries } = timelineOf(events);
    assert.strictEqual(entries.length, 2);
    assert.deepStrictEqual(
      entries.map((e) => [e.ac, e.behavior]),
      [[3, 1], [3, 2]],
    );
    assert.strictEqual(entries[0].durationMs, 5 * 60 * 1000);
  });

  test('an open entry (nothing after it) has no duration, and is the current entry', () => {
    const events = [phase('2026-10-18T10:00:00.000Z', 'red', { ac: 3, behavior: 1 })];
    const { entries, current } = timelineOf(events);
    assert.strictEqual(entries[0].durationMs, undefined);
    assert.strictEqual(current, entries[0]);
  });

  test('a test run joins the timeline as an observed entry, with its own duration, between the phases it falls among', () => {
    const events = [
      phase('2026-10-18T10:00:00.000Z', 'red', { ac: 3, behavior: 1 }),
      phase('2026-10-18T10:10:00.000Z', 'green', { ac: 3, behavior: 1 }),
    ];
    const testRuns: TestRunRecord[] = [{ at: '2026-10-18T10:05:00.000Z', durationMs: 2000, tier: 'unit', passed: 9, failed: 0, skipped: 0 }];
    const { entries } = timelineOf(events, testRuns);
    assert.strictEqual(entries.length, 3);
    assert.strictEqual(entries[1].kind, 'test-run');
    assert.strictEqual(entries[1].source, 'observed');
    assert.strictEqual(entries[1].durationMs, 2000);
    assert.strictEqual(entries[1].outcome, 'passed');
    // the test run interleaves between red and green, so red's reported duration now runs only to the run's own start, not green's.
    assert.strictEqual(entries[0].durationMs, 298000);
  });

  test('a failing test run is an observed entry with outcome "failed"', () => {
    const testRuns: TestRunRecord[] = [{ at: '2026-10-18T10:05:00.000Z', durationMs: 1000, tier: 'unit', passed: 8, failed: 1, skipped: 0 }];
    const { entries } = timelineOf([], testRuns);
    assert.strictEqual(entries[0].outcome, 'failed');
    assert.strictEqual(entries[0].durationMs, 1000, 'a run is never open: its duration is known up front');
  });

  test('a step pairs its started and ended edges into one observed entry with the step\'s own duration', () => {
    const events = [step('2026-10-18T10:00:00.000Z', 'verify', 'started'), step('2026-10-18T10:00:03.000Z', 'verify', 'ended', { outcome: 'passed' })];
    const { entries, current } = timelineOf(events);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].kind, 'step');
    assert.strictEqual(entries[0].source, 'observed');
    assert.strictEqual(entries[0].durationMs, 3000);
    assert.strictEqual(entries[0].outcome, 'passed');
    assert.strictEqual(current, undefined);
  });

  test('a step started but never ended stays open on its own (no duration), independent of what else is happening', () => {
    const events = [step('2026-10-18T10:00:00.000Z', 'verify', 'started'), phase('2026-10-18T10:01:00.000Z', 'red', { ac: 1, behavior: 1 })];
    const { entries, current } = timelineOf(events);
    const stepEntry = entries.find((e) => e.kind === 'step');
    const phaseEntry = entries.find((e) => e.kind === 'phase');
    assert.strictEqual(stepEntry?.durationMs, undefined);
    // both are open (nothing closed the step; nothing followed the phase) -- the current entry is whichever
    // started most recently, since that is what is actually happening right now.
    assert.strictEqual(current, phaseEntry);
  });

  test('repeated steps of the same name pair FIFO, each with its own duration', () => {
    const events = [
      step('2026-10-18T10:00:00.000Z', 'verify', 'started'),
      step('2026-10-18T10:00:01.000Z', 'verify', 'ended'),
      step('2026-10-18T10:01:00.000Z', 'verify', 'started'),
      step('2026-10-18T10:01:02.000Z', 'verify', 'ended'),
    ];
    const { entries } = timelineOf(events);
    assert.deepStrictEqual(entries.map((e) => e.durationMs), [1000, 2000]);
  });

  test('no events, no test runs: an empty timeline, no current entry', () => {
    const { entries, current } = timelineOf([]);
    assert.deepStrictEqual(entries, []);
    assert.strictEqual(current, undefined);
  });
});

suite('timeline retry (bw-ajwn.7): the current entry\'s own retry context, read off an earlier same-named step\'s "attempt N of M" detail', () => {
  test('a push race\'s second attempt reads "attempt 1 of 3" off the first and reports itself as attempt 2 of 3', () => {
    const events = [
      step('2026-10-19T10:00:00.000Z', 'push', 'started'),
      step('2026-10-19T10:00:05.000Z', 'push', 'ended', { outcome: 'failed', detail: 'attempt 1 of 3' }),
      step('2026-10-19T10:00:06.000Z', 'push', 'started'),
    ];
    const { current } = timelineOf(events);
    assert.strictEqual(current?.label, 'push');
    assert.deepStrictEqual(current?.retry, { attempt: 2, cap: 3 });
  });

  test('a first attempt (no earlier same-named step) carries no retry field', () => {
    const events = [step('2026-10-19T10:00:00.000Z', 'push', 'started')];
    const { current } = timelineOf(events);
    assert.strictEqual(current?.retry, undefined);
  });

  test('a step interleaved between two push attempts (squash) is skipped: only a same-named predecessor counts', () => {
    const events = [
      step('2026-10-19T10:00:00.000Z', 'push', 'started'),
      step('2026-10-19T10:00:05.000Z', 'push', 'ended', { outcome: 'failed', detail: 'attempt 1 of 3' }),
      step('2026-10-19T10:00:06.000Z', 'squash', 'started'),
      step('2026-10-19T10:00:07.000Z', 'squash', 'ended', { outcome: 'passed' }),
      step('2026-10-19T10:00:08.000Z', 'push', 'started'),
    ];
    const { current } = timelineOf(events);
    assert.strictEqual(current?.label, 'push');
    assert.deepStrictEqual(current?.retry, { attempt: 2, cap: 3 });
  });

  test('a closed step\'s own detail is carried onto its entry, but never onto an open one', () => {
    const events = [step('2026-10-19T10:00:00.000Z', 'push', 'started'), step('2026-10-19T10:00:05.000Z', 'push', 'ended', { outcome: 'failed', detail: 'attempt 1 of 3' })];
    const { entries } = timelineOf(events);
    assert.strictEqual(entries[0].detail, 'attempt 1 of 3');
  });

  test('a failed step whose detail is not the "attempt N of M" shape (an unrelated reason) carries no retry', () => {
    const events = [
      step('2026-10-19T10:00:00.000Z', 'squash', 'started'),
      step('2026-10-19T10:00:05.000Z', 'squash', 'ended', { outcome: 'failed', detail: 'rebase onto main conflicts in: root' }),
      step('2026-10-19T10:00:06.000Z', 'squash', 'started'),
    ];
    const { current } = timelineOf(events);
    assert.strictEqual(current?.retry, undefined);
  });
});
