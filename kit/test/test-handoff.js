#!/usr/bin/env node
'use strict';

/*
 * Tests for lib/handoff.js's shared validator (bw-rdcs.20: one implementation for
 * scripts/dispatch/handoff.js and bd-submit.js). scripts/dispatch/handoff.test.js carries the
 * full suite (it ships with the extension); this file exists so the kit -- installed standalone
 * into other repos, where scripts/dispatch/ does not exist -- has its own run of the same rules.
 *
 *   node kit/test/test-handoff.js
 */

const assert = require('assert');
const path = require('path');

const { validateHandoff } = require(path.join(__dirname, '..', 'hooks', 'lib', 'handoff'));

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

const AC = '1. rejects malformed handoff\n2. rejects missing ac_evidence entry';

const DECISION = {
  ask: 'Folding cuts the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn\'t reached because the rest is real cross-epic structure, not noise.',
  options: [
    { label: 'Lower AC2 to <2,500px', consequence: 'Ships today; the graph reads clearly, just not as narrow as first asked.' },
    { label: 'Tighten ELK spacing further', consequence: 'Closes the gap, but makes every dependency graph in the app denser and harder to scan.' },
  ],
  recommendation: { option: 'Lower AC2 to <2,500px', why: 'Ships a working improvement today without a readability regression elsewhere.' },
};

function good(over = {}) {
  return {
    outcome: 'done',
    summary: 'Built it.',
    tests_touched: [],
    handoff: 'Nothing stuck; next is merge.',
    ac_evidence: [
      { criterion: 1, met: true, evidence: 'ran it' },
      { criterion: 2, met: true, evidence: 'ran it' },
    ],
    ...over,
  };
}

test('decision is required when outcome is blocked or needs-input (contract 6, bw-bmtp.1)', () => {
  assert.ok(validateHandoff(good({ outcome: 'blocked' }), AC).some((e) => /decision is required/.test(e)));
  assert.ok(validateHandoff(good({ outcome: 'needs-input' }), AC).some((e) => /decision is required/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION }), AC), []);
});

test('decision may not be present when outcome is done', () => {
  assert.ok(validateHandoff(good({ decision: DECISION }), AC).some((e) => /decision may not be present/.test(e)));
});

test('a legacy question-only handoff (no decision) is still an accepted shape to have stored; a new one needs decision', () => {
  // validateHandoff only judges a handoff being submitted now -- it never re-validates a bead's
  // already-stored metadata, so a bead whose metadata still has only `question` from before
  // this contract is untouched; this just pins that `question` alone is still a legal field.
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', decision: DECISION, question: 'Which dir?' }), AC), []);
  assert.ok(validateHandoff(good({ outcome: 'needs-input', question: 'Which dir?' }), AC).some((e) => /decision is required/.test(e)), 'question alone no longer suffices');
});

test('decision.ask: non-empty string, at most 30 words', () => {
  const bad = (ask) => validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, ask } }), AC);
  assert.ok(bad('').some((e) => /decision\.ask/.test(e)));
  assert.ok(bad(Array(31).fill('w').join(' ')).some((e) => /decision\.ask/.test(e)));
  assert.deepStrictEqual(bad(Array(30).fill('w').join(' ')), []);
});

test('decision.options: 2-4 options, each {label <=6 words, consequence <=25 words}', () => {
  const withOptions = (options, recommendation) => good({ outcome: 'blocked', decision: { ...DECISION, options, recommendation: recommendation || DECISION.recommendation } });
  assert.ok(validateHandoff(withOptions([DECISION.options[0]]), AC).some((e) => /decision\.options/.test(e)), 'only 1');
  assert.ok(validateHandoff(withOptions(Array(5).fill(DECISION.options[0])), AC).some((e) => /decision\.options/.test(e)), '5 options');
  const longLabel = { label: Array(7).fill('w').join(' '), consequence: 'x' };
  assert.ok(validateHandoff(withOptions([longLabel, DECISION.options[1]], { option: DECISION.options[1].label, why: 'x' }), AC).some((e) => /options\[0\]\.label/.test(e)));
  const longConsequence = { label: 'ok', consequence: Array(26).fill('w').join(' ') };
  assert.ok(validateHandoff(withOptions([longConsequence, DECISION.options[1]], { option: DECISION.options[1].label, why: 'x' }), AC).some((e) => /options\[0\]\.consequence/.test(e)));
});

test('decision.recommendation.option must name one of the options\' labels; why is at most 25 words', () => {
  const withRecommendation = (recommendation) => good({ outcome: 'blocked', decision: { ...DECISION, recommendation } });
  assert.ok(validateHandoff(withRecommendation({ option: 'not a label', why: 'x' }), AC).some((e) => /recommendation\.option/.test(e)));
  assert.ok(validateHandoff(withRecommendation({ option: DECISION.options[0].label, why: Array(26).fill('w').join(' ') }), AC).some((e) => /recommendation\.why/.test(e)));
  assert.deepStrictEqual(validateHandoff(withRecommendation({ option: DECISION.options[0].label, why: 'fine' }), AC), []);
});

test('decision.if_unanswered is optional, non-empty when present', () => {
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION }), AC), []);
  assert.ok(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, if_unanswered: '  ' } }), AC).some((e) => /if_unanswered/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, if_unanswered: 'Ship it.' } }), AC), []);
});

test('decision and its sub-objects reject unknown keys', () => {
  assert.ok(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, extra: 1 } }), AC).some((e) => /decision.*unknown key "extra"/.test(e)));
  const withOption = (o) => good({ outcome: 'blocked', decision: { ...DECISION, options: [o, DECISION.options[1]], recommendation: { option: o.label, why: 'x' } } });
  assert.ok(validateHandoff(withOption({ label: 'ok', consequence: 'x', extra: 1 }), AC).some((e) => /options\[0\].*unknown key "extra"/.test(e)));
  assert.ok(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, recommendation: { ...DECISION.recommendation, extra: 1 } } }), AC).some((e) => /recommendation.*unknown key "extra"/.test(e)));
});

test('a well-formed decision on blocked or needs-input is accepted outright', () => {
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION }), AC), []);
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', decision: DECISION }), AC), []);
});

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
