'use strict';
// Run: node --test scripts/metrics/backfill/deploys.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readSession, readFiles, toEntries, counts, stripNonCommandText } = require('./deploys.js');

const fx = (n) => path.join(__dirname, 'fixtures', n);

test('promote: the run becomes a reconstructed entry carrying the recovered commit', () => {
  const runs = readSession(fx('promote.jsonl'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, 'promote');
  assert.equal(runs[0].commit, 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0');
  assert.equal(runs[0].at, '2026-10-02T09:00:10.000Z');
  const [entry] = toEntries(runs);
  assert.deepEqual(entry, { at: '2026-10-02T09:00:10.000Z', commit: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0', source: 'reconstructed' });
});

test('rollback: the --rollback flag is recognised and the run still carries its recovered commit', () => {
  const runs = readSession(fx('rollback.jsonl'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, 'rollback');
  assert.equal(runs[0].commit, '0000000000000000000000000000000000000000');
});

test('a bare code --install-extension run has no commit to recover: a gap', () => {
  const runs = readSession(fx('install.jsonl'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, 'install-extension');
  assert.equal(runs[0].commit, null);
});

test('a failed promote run has no "tool install now at" line: commit is null, a gap', () => {
  const runs = readSession(fx('failed-promote.jsonl'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].commit, null);
});

test('non-deploy commands (git status, Read) produce no entries at all, not gaps', () => {
  const runs = readSession(fx('mixed.jsonl'));
  assert.equal(runs.length, 2);
  assert.ok(runs.every((r) => r.kind !== undefined));
});

test('a command that only mentions --install-extension in a comment on an npm run promote line counts once, as a promote', () => {
  const runs = readSession(fx('mixed.jsonl'));
  const kinds = runs.map((r) => r.kind).sort();
  assert.deepEqual(kinds, ['install-extension', 'promote']);
});

test('readFiles orders runs across files and within a file by timestamp, not file order', () => {
  const runs = readFiles([fx('mixed.jsonl')]);
  assert.deepEqual(runs.map((r) => r.kind), ['install-extension', 'promote']); // 09:30 before 10:00, reversed from file order
  const all = readFiles([fx('rollback.jsonl'), fx('promote.jsonl'), fx('install.jsonl'), fx('failed-promote.jsonl')]);
  assert.deepEqual(
    all.map((r) => r.at),
    all.map((r) => r.at).slice().sort(),
  );
});

test('counts: runs found, with commit, without commit (gap)', () => {
  const runs = readFiles([fx('promote.jsonl'), fx('rollback.jsonl'), fx('install.jsonl'), fx('failed-promote.jsonl')]);
  assert.deepEqual(counts(runs), { total: 4, withCommit: 2, withoutCommit: 2 });
});

test('the output carries no transcript text other than timestamps, commits and the fixed source string', () => {
  const runs = readFiles([fx('promote.jsonl'), fx('rollback.jsonl'), fx('install.jsonl'), fx('failed-promote.jsonl'), fx('mixed.jsonl'), fx('false-positives.jsonl')]);
  const out = JSON.stringify(toEntries(runs));
  assert.ok(!/SECRET/.test(out), 'fixture message text leaked into output');
});

test('unparseable lines are skipped, not fatal', () => {
  const runs = readSession(fx('mixed.jsonl')); // the fixture ends with a garbage line
  assert.equal(runs.length, 2);
});

test('false positives: a quoted bug title, a quoted grep pattern and heredoc prose never look like a real run', () => {
  const runs = readSession(fx('false-positives.jsonl'));
  // only the temp-profile install-extension command matched at all, and it is excluded below
  assert.equal(runs.length, 0);
});

test('stripNonCommandText blanks quoted strings and heredoc bodies, leaving bare command text untouched', () => {
  assert.equal(stripNonCommandText('bd create --title "npm run promote records a commit"').includes('npm run promote'), false);
  assert.equal(stripNonCommandText('grep -E "a|--install-extension|b" file').includes('--install-extension'), false);
  assert.equal(stripNonCommandText("cat > f.md <<'EOF'\nnpm run promote in prose\nEOF").includes('npm run promote'), false);
  assert.equal(stripNonCommandText('code --install-extension ./x.vsix --force').includes('--install-extension'), true);
});

test('an --install-extension run into a throwaway --user-data-dir/--extensions-dir profile is a smoke test, not a deploy: no entry', () => {
  const runs = readSession(fx('false-positives.jsonl'));
  assert.ok(!runs.some((r) => r.kind === 'install-extension'));
});
