import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { dispatchLabelOf, footprintStatus, readHandoff } from '../../../views/beadPanelModel';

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

  test('malformed JSON or entries are reported as problems, never thrown', () => {
    const h = readHandoff(issue({ metadata: { outcome: 'done', ac_evidence: '{not json', tests_touched: '[1]' } }))!;
    assert.deepStrictEqual(h.acEvidence, []);
    assert.deepStrictEqual(h.testsTouched, []);
    assert.strictEqual(h.problems.length, 2);
  });
});

suite('footprintStatus', () => {
  test('no footprint declared', () => {
    const f = footprintStatus(issue(), undefined);
    assert.strictEqual(f.kind, 'none');
  });

  test('an invalid footprint carries the parser reason', () => {
    const f = footprintStatus(issue({ metadata: { footprint: '["../x"]' } }), undefined);
    assert.strictEqual(f.kind, 'invalid');
    assert.ok(f.kind === 'invalid' && f.reason.includes('relative'));
  });

  test('declared but changed files unknown', () => {
    const f = footprintStatus(issue({ metadata: { footprint: '["src/views/beadPanel*"]' } }), undefined);
    assert.deepStrictEqual(f, { kind: 'declared', globs: ['src/views/beadPanel*'], changed: undefined });
  });

  test('splits changed files into inside and outside the footprint', () => {
    const f = footprintStatus(
      issue({ metadata: { footprint: '["src/views/beadPanel*", "docs/design"]' } }),
      ['src/views/beadPanelHtml.ts', 'docs/design/lite-v0.md', 'src/extension.ts', 'src\\views\\beadPanel.ts'],
    );
    assert.deepStrictEqual(f, {
      kind: 'declared',
      globs: ['src/views/beadPanel*', 'docs/design'],
      changed: { inside: ['src/views/beadPanelHtml.ts', 'docs/design/lite-v0.md', 'src\\views\\beadPanel.ts'], outside: ['src/extension.ts'] },
    });
  });
});

suite('dispatchLabelOf', () => {
  test('the dispatch-* label, if any', () => {
    assert.strictEqual(dispatchLabelOf(issue({ labels: ['x', 'dispatch-running'] })), 'dispatch-running');
    assert.strictEqual(dispatchLabelOf(issue({ labels: ['x'] })), undefined);
    assert.strictEqual(dispatchLabelOf(issue()), undefined);
  });
});
