import * as assert from 'assert';
import { CheckResult } from '../../../dispatch/verify';
import { peekVerifySummary } from '../../../views/dispatchPeek';

suite('dispatchPeek: peekVerifySummary (bw-jmqz.2) names which verify checks ran and how they ended', () => {
  const ALL_PASS: CheckResult[] = [
    { name: 'handoff', ok: true, detail: 'outcome done: built it' },
    { name: 'acceptance', ok: true, detail: '2 criteria, all with evidence' },
    { name: 'rerun', ok: true, detail: '`npm test` exit 0 (10 passing)' },
    { name: 'test-integrity', ok: true, detail: 'no deleted tests' },
  ];

  test('every check passed: the Peek line names all four and the count', () => {
    assert.strictEqual(peekVerifySummary(ALL_PASS), 'Verified: handoff, evidence, rerun, integrity (4 of 4)');
  });

  test('a failed check is named with its detail', () => {
    const checks = ALL_PASS.map((c) => (c.name === 'rerun' ? { ...c, ok: false, detail: '`npm test` exit 1 (3 failing)' } : c));
    assert.strictEqual(peekVerifySummary(checks), 'Verified: handoff, evidence, rerun: `npm test` exit 1 (3 failing), integrity (3 of 4)');
  });

  test('no checks recorded, or checks undefined: no line to show', () => {
    assert.strictEqual(peekVerifySummary([]), undefined);
    assert.strictEqual(peekVerifySummary(undefined), undefined);
  });
});
