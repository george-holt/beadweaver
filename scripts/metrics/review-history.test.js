'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { criteriaOf, buildHistory, verdictOf, renderReport, MIN_JUDGMENTS } = require('./review-history.js');

const approval = (criteria, at, extra = {}) => JSON.stringify({ criteria, by: 'H', at, ...extra });
const rejection = (criteria, at, reason) => JSON.stringify({ criteria, reason, by: 'H', at });
const bead = (id, ac, meta) => ({ id, acceptance_criteria: ac, metadata: meta });

const AC = 'AC1: tests pass\n2. [review] Looks right in the screenshot\n[review] The arrows read clearly';

test('criteriaOf splits like src/dispatch/verify.ts criteriaOf: markers stripped, blanks dropped', () => {
  assert.deepEqual(criteriaOf('- a\n\n 2) b\r\n* c\n3. d'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(criteriaOf(undefined), []);
  // bw-xmqt: inline numbering is several criteria; a version number or a plain paragraph is one.
  assert.deepEqual(criteriaOf('1. a 2. b 3. c'), ['a', 'b', 'c']);
  assert.deepEqual(criteriaOf('keep version 1.2 working'), ['keep version 1.2 working']);
});

test('verdictOf: never varied needs n>=3 of one kind, mixed is varied, else too few', () => {
  assert.equal(MIN_JUDGMENTS, 3);
  assert.equal(verdictOf(3, 0), 'never varied (n>=3)');
  assert.equal(verdictOf(0, 4), 'never varied (n>=3)');
  assert.equal(verdictOf(2, 0), 'too few');
  assert.equal(verdictOf(1, 1), 'varied');
  assert.equal(verdictOf(0, 0), 'too few');
});

test('aggregates one criterion text across beads, case-folded and trimmed', () => {
  const beads = [
    bead('a-1', AC, { review_approval: approval([2], '2026-10-11T00:00:00Z') }),
    bead('a-2', 'x\n  [REVIEW] looks right in the screenshot ', { review_approval: approval([2], '2026-10-12T00:00:00Z') }),
    bead('a-3', AC, { review_approval: approval([2], '2026-10-13T00:00:00Z') }),
  ];
  const { rows } = buildHistory(beads);
  const row = rows.find((r) => r.text === '[review] looks right in the screenshot');
  assert.equal(row.judged, 3);
  assert.equal(row.approvals, 3);
  assert.equal(row.rejections, 0);
  assert.equal(row.first, '2026-10-11T00:00:00Z');
  assert.equal(row.last, '2026-10-13T00:00:00Z');
  assert.equal(row.verdict, 'never varied (n>=3)');
});

test('rejections count with their reasons; a rejection and an approval make it varied', () => {
  const beads = [
    bead('b-1', AC, {
      review_rejection: rejection([2, 3], '2026-10-20T00:00:00Z', 'arrows too short'),
      review_approval: approval([2, 3], '2026-10-21T00:00:00Z'),
    }),
  ];
  const { rows } = buildHistory(beads);
  const r2 = rows.find((r) => r.text.includes('screenshot'));
  assert.equal(r2.approvals, 1);
  assert.equal(r2.rejections, 1);
  assert.deepEqual(r2.reasons, ['arrows too short']);
  assert.equal(r2.verdict, 'varied');
});

test('a deferred criterion counts as a rejection, not an approval', () => {
  const beads = [bead('d-1', AC, { review_approval: approval([2, 3], '2026-10-22T00:00:00Z', { deferred: { 3: 'd-2' } }) })];
  const { rows } = buildHistory(beads);
  assert.equal(rows.find((r) => r.text.includes('arrows')).rejections, 1);
  assert.equal(rows.find((r) => r.text.includes('screenshot')).approvals, 1);
});

test('an index past the end and a bead with no acceptance_criteria are skipped and counted, not guessed', () => {
  const beads = [
    bead('e-1', AC, { review_approval: approval([9], '2026-10-23T00:00:00Z') }),
    bead('e-2', undefined, { review_approval: approval([1], '2026-10-23T00:00:00Z') }),
    bead('e-3', AC, { review_approval: 'not json' }),
    bead('e-4', AC, {}),
  ];
  const { rows, unresolved, malformed } = buildHistory(beads);
  assert.equal(rows.length, 0);
  assert.equal(unresolved, 2);
  assert.equal(malformed, 1);
});

test('rows sort by times judged, then text', () => {
  const beads = [
    bead('s-1', AC, { review_approval: approval([2], '2026-10-11T00:00:00Z') }),
    bead('s-2', AC, { review_approval: approval([2, 3], '2026-10-12T00:00:00Z') }),
  ];
  const { rows } = buildHistory(beads);
  assert.deepEqual(rows.map((r) => r.judged), [2, 1]);
});

test('report names candidates with one sentence each, or says none qualifies and what the closest needs', () => {
  const some = buildHistory(
    [1, 2, 3].map((n) => bead(`c-${n}`, AC, { review_approval: approval([2], `2026-10-1${n}T00:00:00Z`) })),
  );
  const md = renderReport(some, { source: 'fixture' });
  assert.match(md, /## Graduation candidates/);
  assert.match(md, /looks right in the screenshot/i);
  assert.match(md, /A deterministic check would/);

  const none = buildHistory([bead('n-1', AC, { review_approval: approval([2], '2026-10-11T00:00:00Z') })]);
  const md2 = renderReport(none, { source: 'fixture' });
  assert.match(md2, /No criterion qualifies yet/);
  assert.match(md2, /needs 2 more/);
});

test('CLI: requires a path, prints the table and writes the report to --out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-history-'));
  try {
    const jsonl = path.join(dir, 'issues.jsonl');
    const out = path.join(dir, 'out', 'report.md');
    fs.writeFileSync(
      jsonl,
      [1, 2, 3].map((n) => JSON.stringify(bead(`c-${n}`, AC, { review_approval: approval([2], `2026-10-1${n}T00:00:00Z`) }))).join('\n') + '\n',
    );
    const script = path.join(__dirname, 'review-history.js');
    const bad = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
    const ok = spawnSync(process.execPath, [script, jsonl, '--out', out], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /never varied \(n>=3\)/);
    assert.match(fs.readFileSync(out, 'utf8'), /Times judged/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
