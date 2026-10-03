'use strict';
// Run: node --test scripts/dispatch/handoff.test.js
const test = require('node:test');
const assert = require('node:assert');
const { criteriaOf, validateHandoff, metadataArgs } = require('./handoff.js');

const AC = '1. rejects malformed handoff\n2. rejects missing ac_evidence entry';

function good(over = {}) {
  return {
    outcome: 'done',
    summary: 'Built it.',
    tests_touched: [],
    handoff: 'Nothing stuck; next is merge.',
    ac_evidence: [
      { criterion: 1, met: true, evidence: 'node --test: handoff.test.js "malformed" pass' },
      { criterion: 2, met: true, evidence: 'node --test: "missing entry" pass' },
    ],
    ...over,
  };
}

test('criteriaOf splits non-blank lines and strips list markers', () => {
  assert.deepStrictEqual(criteriaOf(AC), ['rejects malformed handoff', 'rejects missing ac_evidence entry']);
  assert.deepStrictEqual(criteriaOf('- a\n\n* b\n'), ['a', 'b']);
  assert.deepStrictEqual(criteriaOf('one paragraph; two clauses'), ['one paragraph; two clauses']);
  assert.deepStrictEqual(criteriaOf(''), []);
  assert.deepStrictEqual(criteriaOf(undefined), []);
});

test('a well-formed handoff is accepted', () => {
  assert.deepStrictEqual(validateHandoff(good(), AC), []);
});

test('malformed handoff is rejected', () => {
  const bad = (h) => validateHandoff(h, AC);
  assert.ok(bad(null).length > 0);
  assert.ok(bad([]).length > 0);
  assert.ok(bad(good({ outcome: 'finished' })).some((e) => /outcome/.test(e)));
  assert.ok(bad(good({ summary: '  ' })).some((e) => /summary/.test(e)));
  assert.ok(bad(good({ handoff: undefined })).some((e) => /handoff/.test(e)));
  assert.ok(bad(good({ tests_touched: 'none' })).some((e) => /tests_touched/.test(e)));
  assert.ok(bad(good({ tests_touched: [{ test: 'a.test.ts', reason: '' }] })).some((e) => /tests_touched\[0\]/.test(e)));
  assert.ok(bad(good({ ac_evidence: 'ok' })).some((e) => /ac_evidence/.test(e)));
});

test('unknown keys are rejected', () => {
  assert.ok(validateHandoff(good({ extra: 1 }), AC).some((e) => /extra/.test(e)));
});

test('needs-input requires a question, other outcomes do not', () => {
  assert.ok(validateHandoff(good({ outcome: 'needs-input' }), AC).some((e) => /question/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', question: 'Which dir?' }), AC), []);
});

test('missing per-criterion ac_evidence entry is rejected', () => {
  const errs = validateHandoff(good({ ac_evidence: [good().ac_evidence[0]] }), AC);
  assert.ok(errs.some((e) => /criterion 2/.test(e)), errs.join('; '));
});

test('ac_evidence entries: duplicate, out of range, empty evidence are rejected', () => {
  const e1 = good().ac_evidence[0];
  assert.ok(validateHandoff(good({ ac_evidence: [e1, e1] }), AC).some((e) => /duplicate/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { ...e1, criterion: 3 }] }), AC).some((e) => /no such criterion/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { criterion: 2, met: true, evidence: '' }] }), AC).some((e) => /evidence/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { criterion: 2, evidence: 'x' }] }), AC).some((e) => /met/.test(e)));
});

test('done with a not-met criterion is rejected; blocked may record it', () => {
  const ev = [good().ac_evidence[0], { criterion: 2, met: false, evidence: 'could not do it: X' }];
  assert.ok(validateHandoff(good({ ac_evidence: ev }), AC).some((e) => /not met/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', ac_evidence: ev }), AC), []);
});

test('a bead with no acceptance criteria cannot be handed off', () => {
  assert.ok(validateHandoff(good({ ac_evidence: [] }), '').some((e) => /acceptance criteria/.test(e)));
});

test('metadataArgs emits one --set-metadata per present key, structured values as JSON', () => {
  const args = metadataArgs(good());
  assert.deepStrictEqual(args.filter((a) => a !== '--set-metadata').map((a) => a.split('=')[0]),
    ['outcome', 'summary', 'tests_touched', 'handoff', 'ac_evidence']);
  const ev = args.find((a) => a.startsWith('ac_evidence='));
  assert.deepStrictEqual(JSON.parse(ev.slice('ac_evidence='.length)), good().ac_evidence);
  assert.ok(args.includes('outcome=done'));
});
