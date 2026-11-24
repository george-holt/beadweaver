import * as assert from 'assert';
import { BeadComment, Issue } from '../../../backend/types';
import { formatEvent, PhaseName } from '../../../dispatch/events';
import { dispatchLabelOf, formatTimelineDuration, readHandoff, timelineEntriesOf } from '../../../views/beadPanelModel';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'T', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

suite('readHandoff', () => {
  test('no handoff metadata: undefined, not an empty object', () => {
    assert.strictEqual(readHandoff(issue()), undefined);
    assert.strictEqual(readHandoff(issue({ metadata: { claude_session_id: 'x' } })), undefined);
  });

  test('reads outcome, summary, handoff text and the JSON-string arrays', () => {
    const h = readHandoff(
      issue({
        metadata: {
          outcome: 'done',
          summary: 'built it',
          handoff: 'nothing left',
          tests_touched: JSON.stringify([{ test: 'a.test', reason: 'renamed' }]),
          ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'npm test: 5 pass' }]),
        },
      }),
    )!;
    assert.strictEqual(h.outcome, 'done');
    assert.strictEqual(h.summary, 'built it');
    assert.strictEqual(h.handoff, 'nothing left');
    assert.deepStrictEqual(h.testsTouched, [{ test: 'a.test', reason: 'renamed' }]);
    assert.deepStrictEqual(h.acEvidence, [{ criterion: 1, met: true, evidence: 'npm test: 5 pass' }]);
    assert.deepStrictEqual(h.problems, []);
  });

  test('already-decoded arrays are accepted too', () => {
    const h = readHandoff(issue({ metadata: { outcome: 'done', ac_evidence: [{ criterion: 2, met: false, evidence: 'x' }] } }))!;
    assert.deepStrictEqual(h.acEvidence, [{ criterion: 2, met: false, evidence: 'x' }]);
  });

  test('the review field of an ac_evidence entry is kept (bw-puwb.2)', () => {
    const h = readHandoff(issue({ metadata: { outcome: 'done', ac_evidence: [{ criterion: 2, met: true, evidence: 'x', review: 'see shot.png' }] } }))!;
    assert.strictEqual(h.acEvidence[0].review, 'see shot.png');
    assert.deepStrictEqual(h.problems, []);
  });

  test('malformed JSON or entries are reported as problems, never thrown', () => {
    const h = readHandoff(issue({ metadata: { outcome: 'done', ac_evidence: '{not json', tests_touched: '[1]' } }))!;
    assert.deepStrictEqual(h.acEvidence, []);
    assert.deepStrictEqual(h.testsTouched, []);
    assert.strictEqual(h.problems.length, 2);
  });
});

suite('dispatchLabelOf', () => {
  test('the dispatch-* label, if any', () => {
    assert.strictEqual(dispatchLabelOf(issue({ labels: ['x', 'dispatch-running'] })), 'dispatch-running');
    assert.strictEqual(dispatchLabelOf(issue({ labels: ['x'] })), undefined);
    assert.strictEqual(dispatchLabelOf(issue()), undefined);
  });
});

function phaseComment(at: string, phase: PhaseName, over: Partial<{ ac: number; behavior: number; name: string }> = {}): BeadComment {
  return { text: formatEvent({ kind: 'phase', phase, ...over }, at) };
}

suite('beadPanel timeline (bw-ajwn.5)', () => {
  test('timelineEntriesOf reads phase/step events out of bw-event comments, via the shared timelineOf model', () => {
    const comments: BeadComment[] = [
      phaseComment('2026-10-19T10:00:00.000Z', 'red', { ac: 3, behavior: 1 }),
      phaseComment('2026-10-19T10:05:00.000Z', 'green', { ac: 3, behavior: 1 }),
      { text: 'a plain human comment, not an event' },
    ];
    const entries = timelineEntriesOf(comments);
    assert.strictEqual(entries.length, 2);
    assert.deepStrictEqual(entries.map((e) => [e.ac, e.behavior]), [[3, 1], [3, 1]]);
    assert.strictEqual(entries[0].durationMs, 5 * 60 * 1000);
  });

  test('timelineEntriesOf is empty for a bead with no phase/step comments', () => {
    assert.deepStrictEqual(timelineEntriesOf([]), []);
    assert.deepStrictEqual(timelineEntriesOf([{ text: 'just a note' }]), []);
  });

  test('timelineEntriesOf joins test runs, when given, alongside the comment events', () => {
    const entries = timelineEntriesOf([], [{ at: '2026-10-19T10:00:02.000Z', durationMs: 2000, tier: 'unit', passed: 9, failed: 0, skipped: 0 }]);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].kind, 'test-run');
    assert.strictEqual(entries[0].outcome, 'passed');
  });

  test('formatTimelineDuration: seconds, minutes+seconds, hours+minutes, days', () => {
    assert.strictEqual(formatTimelineDuration(3000), '3s');
    assert.strictEqual(formatTimelineDuration(65_000), '1m 5s');
    assert.strictEqual(formatTimelineDuration(2 * 3_600_000 + 5 * 60_000), '2h 5m');
    assert.strictEqual(formatTimelineDuration(3 * 86_400_000), '3d');
  });

  test('formatTimelineDuration: under a second reads in tenths, never 0s for something that ran (bw-ntmj)', () => {
    assert.strictEqual(formatTimelineDuration(250), '0.3s');
    assert.strictEqual(formatTimelineDuration(499), '0.5s');
    assert.strictEqual(formatTimelineDuration(20), '0.1s', 'at least a tenth: it ran');
    assert.strictEqual(formatTimelineDuration(960), '1s', 'what rounds to a second reads as one');
    assert.strictEqual(formatTimelineDuration(0), '0s', 'nothing ran');
    assert.strictEqual(formatTimelineDuration(1400), '1s', 'a second or more is unchanged');
  });
});
