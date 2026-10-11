'use strict';
// Run: node --test scripts/clean-install/matrix.test.js
// Harness logic for the session-runner comparison (bw-ucdc): assembling adapters into a matrix, rendering it, and
// the control check that proves the harness can fail. No live runs here; see runners/*.js and compare.js for those.
const test = require('node:test');
const assert = require('node:assert');
const { measured, notMeasured } = require('./cell');
const matrix = require('./matrix');

const DIMS = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
const adapter = (id, cells) => ({ id, label: `Runner ${id}`, cells });

test('validateRunnerAdapter accepts an adapter with a measured or not-measured cell for every dimension', () => {
  const a = adapter('x', { a: measured('yes', ['src/x.ts:1']), b: notMeasured('out of scope') });
  assert.deepStrictEqual(matrix.validateRunnerAdapter(a, DIMS), []);
});

test('validateRunnerAdapter flags a missing cell by dimension id', () => {
  const a = adapter('x', { a: measured('yes', ['src/x.ts:1']) });
  const problems = matrix.validateRunnerAdapter(a, DIMS);
  assert.ok(problems.some((p) => p.includes('x') && p.includes('b')), problems.join('; '));
});

test('validateRunnerAdapter flags a measured cell with no evidence', () => {
  const a = adapter('x', { a: { status: 'measured', value: 'yes', evidence: [] }, b: notMeasured('n/a') });
  const problems = matrix.validateRunnerAdapter(a, DIMS);
  assert.ok(problems.some((p) => p.includes('evidence')), problems.join('; '));
});

test('validateRunnerAdapter flags a not-measured cell with no reason', () => {
  const a = adapter('x', { a: measured('yes', ['e']), b: { status: 'not-measured' } });
  const problems = matrix.validateRunnerAdapter(a, DIMS);
  assert.ok(problems.some((p) => p.includes('reason')), problems.join('; '));
});

test('assemble throws, naming every problem, when any adapter is invalid', () => {
  const bad = adapter('x', { a: measured('yes', ['e']) }); // missing b
  assert.throws(() => matrix.assemble([bad], DIMS), /x.*b/s);
});

test('assemble builds one row per runner, in the given dimension order', () => {
  const a = adapter('term', { a: measured('visible', ['e1']), b: notMeasured('r1') });
  const b = adapter('bg-p', { a: notMeasured('r2'), b: measured('hidden', ['e2']) });
  const m = matrix.assemble([a, b], DIMS);
  assert.deepStrictEqual(m.dimensions, DIMS);
  assert.deepStrictEqual(m.runners.map((r) => r.id), ['term', 'bg-p']);
  assert.deepStrictEqual(m.runners[0].cells.a, { status: 'measured', value: 'visible', evidence: ['e1'] });
});

test('toMarkdown renders one table row per runner with every dimension as a column, escaping pipes', () => {
  const a = adapter('term', { a: measured('a | b', ['e1']), b: notMeasured('r1') });
  const m = matrix.assemble([a], DIMS);
  const md = matrix.toMarkdown(m, { claudeVersion: '2.1.296', date: '2026-10-11' });
  assert.ok(md.includes('2.1.296'));
  assert.ok(md.includes('| Runner term | a \\| b | not measured: r1 |'), md);
});

test('toJSON round-trips the matrix with dimension ids and cell data', () => {
  const a = adapter('term', { a: measured('v', ['e1']), b: notMeasured('r') });
  const m = matrix.assemble([a], DIMS);
  const parsed = JSON.parse(matrix.toJSON(m, { claudeVersion: '2.1.296' }));
  assert.deepStrictEqual(parsed.dimensions, ['a', 'b']);
  assert.strictEqual(parsed.claudeVersion, '2.1.296');
  assert.strictEqual(parsed.runners[0].cells.a.value, 'v');
});

test('classifyIsolationDiff: identical runs (no diff) classify ok', () => {
  assert.deepStrictEqual(matrix.classifyIsolationDiff([]), { ok: true });
});

test('classifyIsolationDiff: a known difference (the --control-no-isolation shape) classifies as a failure, not a pass', () => {
  const diff = ['SessionStart hook_started: 1 in run A over 1 tool calls, 2 in run B over 1', 'agent only in run B: independent-check'];
  const verdict = matrix.classifyIsolationDiff(diff);
  assert.strictEqual(verdict.ok, false);
  assert.ok(verdict.reason.includes('independent-check'));
});
