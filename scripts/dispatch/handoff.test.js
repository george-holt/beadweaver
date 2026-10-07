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

const { branchErrors } = require('./handoff.js');

test('done is refused when the worktree is dirty, naming the files', () => {
  const errs = branchErrors('done', { porcelain: ' M src/a.ts\n?? notes.txt\n', ahead: 2 });
  assert.ok(errs.some((e) => /src\/a\.ts/.test(e) && /notes\.txt/.test(e)), errs.join('; '));
});

test('done is refused when the branch has no commits beyond main', () => {
  const errs = branchErrors('done', { porcelain: '', ahead: 0 });
  assert.ok(errs.some((e) => /no commits/.test(e)), errs.join('; '));
});

test('done with a clean branch ahead of main is accepted', () => {
  assert.deepStrictEqual(branchErrors('done', { porcelain: '', ahead: 1 }), []);
});

test('blocked and needs-input handoffs ignore branch state', () => {
  for (const o of ['blocked', 'needs-input']) {
    assert.deepStrictEqual(branchErrors(o, { porcelain: ' M x\n', ahead: 0 }), []);
  }
});

test('inspectBranch reads a real worktree: dirty, untracked, ahead count', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { inspectBranch } = require('./handoff.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '1');
  git('add', '.'); git('commit', '-m', 'base');
  git('checkout', '-b', 'bead/x');
  let s = inspectBranch(dir, 'main');
  assert.strictEqual(s.ahead, 0);
  assert.strictEqual(s.porcelain, '');
  fs.writeFileSync(path.join(dir, 'b'), '2');
  assert.match(inspectBranch(dir, 'main').porcelain, /\?\? b/);
  git('add', '.'); git('commit', '-m', 'work');
  s = inspectBranch(dir, 'main');
  assert.strictEqual(s.ahead, 1);
  assert.strictEqual(s.porcelain, '');
  fs.rmSync(dir, { recursive: true, force: true });
});
