'use strict';
// Run: node --test scripts/metrics/backfill/check-attribution.test.js
const test = require('node:test');
const assert = require('node:assert');
const { parseRows, validateSchema, checkCoverage, checkCausedByExists } = require('./check-attribution.js');

const row = (over) => ({ bug: 'bw-aaaa', caused_by: 'bw-bbbb', confidence: 'medium', found_after_landing: true, reason: 'because', ...over });

test('parseRows: skips blank lines, throws with the line number on invalid JSON', () => {
  assert.deepEqual(parseRows('{"a":1}\n\n{"a":2}\n'), [{ a: 1 }, { a: 2 }]);
  assert.throws(() => parseRows('{"a":1}\nnot json\n'), /line 2/);
});

test('validateSchema: a well-formed row and a gap row both pass', () => {
  assert.deepEqual(validateSchema([row(), row({ caused_by: null, confidence: 'none', found_after_landing: null })]), []);
});

test('validateSchema: rejects a bad bug id, bad caused_by, bad confidence, bad found_after_landing, empty reason', () => {
  const errs = validateSchema([row({ bug: 'not-an-id' })]);
  assert.ok(errs.some((e) => e.includes('"bug"')));
  assert.ok(validateSchema([row({ caused_by: 'nope' })]).some((e) => e.includes('"caused_by"')));
  assert.ok(validateSchema([row({ confidence: 'certain' })]).some((e) => e.includes('"confidence"')));
  assert.ok(validateSchema([row({ found_after_landing: 'yes' })]).some((e) => e.includes('"found_after_landing"')));
  assert.ok(validateSchema([row({ reason: '' })]).some((e) => e.includes('"reason"')));
});

test('checkCoverage: every store bug must have exactly one row', () => {
  assert.deepEqual(checkCoverage([row()], ['bw-aaaa']), []);
  assert.deepEqual(checkCoverage([], ['bw-aaaa']), ['missing row for bug bw-aaaa']);
  assert.deepEqual(checkCoverage([row(), row()], ['bw-aaaa']), ['bug bw-aaaa has 2 rows, expected 1']);
});

test('checkCoverage: a row for a bug no longer in the store is flagged', () => {
  assert.deepEqual(checkCoverage([row({ bug: 'bw-zzzz' })], []), ['row for bw-zzzz does not name a bug currently in the store']);
});

test('checkCausedByExists: a caused_by that names no real bead is flagged; null is always fine', () => {
  assert.deepEqual(checkCausedByExists([row()], ['bw-bbbb']), []);
  assert.deepEqual(checkCausedByExists([row()], []), ['bw-aaaa: caused_by bw-bbbb is not an existing bead']);
  assert.deepEqual(checkCausedByExists([row({ caused_by: null, confidence: 'none', found_after_landing: null })], []), []);
});
