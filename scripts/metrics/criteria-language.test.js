'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { criteriaOf, measureCriterion, selectLast, summarize, render } = require('./criteria-language.js');

// bw-cwtp.1: the measurable half of the readable-criteria rubric (docs/design/criteria-language.md).

test('measureCriterion: words, file paths, code identifiers, user-facing claim', () => {
  const plain = measureCriterion('The user sees a banner when the merge is parked.');
  assert.deepEqual(plain, { words: 10, paths: 0, identifiers: 0, userFacing: true });

  const code = measureCriterion('criteriaOf in src/dispatch/verify.ts counts `splitInline` lines');
  assert.equal(code.paths, 1);
  assert.equal(code.identifiers, 2); // criteriaOf (camelCase) and splitInline (backticked)
  assert.equal(code.userFacing, false);
});

test('measureCriterion: a bare file name is a path, a version number is not', () => {
  assert.equal(measureCriterion('Edit package.json and docs/testing.md').paths, 2);
  assert.equal(measureCriterion('keep version 1.2 working').paths, 0);
});

test('measureCriterion: the same path or identifier twice counts once', () => {
  const m = measureCriterion('src/a.ts calls fooBar, then src/a.ts calls fooBar again');
  assert.equal(m.paths, 1);
  assert.equal(m.identifiers, 1);
});

test('rewrite format (one line, " Checked by: <test>", [review] as a yes/no question) counts as one criterion each', () => {
  const rewritten = [
    'A merged bead shows its demo link on the decision page. Checked by: decisionHtml.test.ts "demo link".',
    '[review] Does the banner read as a warning? Yes if the text says what happened and what to do. No if it only names an error code.',
  ].join('\n');
  assert.equal(criteriaOf(rewritten).length, 2);
  assert.equal(criteriaOf(rewritten.split('\n')[0]).length, 1);
});

test('selectLast: newest N by created_at, ties broken by id, optional --until cut-off', () => {
  const beads = [
    { id: 'b', created_at: '2026-11-02T00:00:00Z' },
    { id: 'a', created_at: '2026-11-02T00:00:00Z' },
    { id: 'c', created_at: '2026-11-01T00:00:00Z' },
    { id: 'd', created_at: '2026-11-09T00:00:00Z' },
  ];
  assert.deepEqual(selectLast(beads, 3).map((b) => b.id), ['d', 'a', 'b']);
  assert.deepEqual(selectLast(beads, 2, '2026-11-02').map((b) => b.id), ['a', 'b']);
  // Input order does not matter: the same beads give the same answer.
  assert.deepEqual(selectLast([...beads].reverse(), 3).map((b) => b.id), ['d', 'a', 'b']);
});

test('summarize + render on a fixture of known criteria are deterministic', () => {
  const beads = [
    { id: 'x-1', created_at: '2026-11-01T00:00:00Z', acceptance_criteria: 'one two three\nThe user sees `fooBar` in src/x.ts here' },
    { id: 'x-2', created_at: '2026-11-02T00:00:00Z', acceptance_criteria: '' },
    { id: 'x-3', created_at: '2026-11-03T00:00:00Z', acceptance_criteria: 'a b c d e f' },
  ];
  const s = summarize(beads);
  assert.deepEqual(s, { beads: 3, criteria: 3, medianWords: 6, withPath: 1, withIdentifier: 1, userFacing: 1 });
  assert.equal(render(s), render(summarize([...beads].reverse())));
  assert.match(render(s), /3 criteria/);
  assert.match(render(s), /median 6 words/);
});

test('summarize: median of an even count is the mean of the middle two, rounded down', () => {
  const beads = [{ id: 'm', created_at: '2026-11-01T00:00:00Z', acceptance_criteria: 'a b\na b c d' }];
  assert.equal(summarize(beads).medianWords, 3);
});

test('summarize: no criteria gives zeros, not NaN', () => {
  assert.deepEqual(summarize([]), { beads: 0, criteria: 0, medianWords: 0, withPath: 0, withIdentifier: 0, userFacing: 0 });
});
