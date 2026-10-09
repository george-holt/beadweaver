import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { dispatchLabelOf, readHandoff } from '../../../views/beadPanelModel';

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
