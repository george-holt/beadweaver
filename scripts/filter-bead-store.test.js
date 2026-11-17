'use strict';

// Tests for scripts/filter-bead-store.js (bw-dqvz) on tiny Dolt repos in the OS temp directory. They need the `dolt`
// binary and `npm run compile:tests` (the script loads out/backend/localEvents).
//   node --test scripts/filter-bead-store.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const have = spawnSync('dolt', ['version']).status === 0;
const compiled = fs.existsSync(path.join(__dirname, '..', 'out', 'backend', 'localEvents.js'));
const skip = !have ? 'dolt is not installed' : !compiled ? 'run npm run compile:tests first' : false;

const lib = skip ? null : require('./filter-bead-store');
const { isLocalEvent, localEventSqlCondition } = skip ? {} : require('../out/backend/localEvents');

const ev = (o) => `bw-event ${JSON.stringify({ v: 1, at: '2026-11-01T00:00:00.000Z', ...o })}`;

/** Samples chosen to hit every branch of isLocalEvent. */
const SAMPLES = [
  ev({ kind: 'step', step: 'x', edge: 'started' }),
  ev({ kind: 'phase', phase: 'red' }),
  ev({ kind: 'session', edge: 'started' }),
  ev({ kind: 'state', to: 'running' }),
  ev({ kind: 'state', to: 'waiting' }),
  ev({ kind: 'state', to: 'needs-merge' }),
  ev({ kind: 'state', to: 'failed' }),
  ev({ kind: 'state', to: 'merged' }),
  ev({ kind: 'state', to: 'parked' }),
  ev({ kind: 'state', to: 'needs-input' }),
  ev({ kind: 'state' }),
  ev({ kind: 'state', to: 7 }),
  ev({ kind: 'verify', ok: true }),
  ev({ kind: 'conflict' }),
  ev({ kind: 'conflict-resolved' }),
  ev({ kind: 5 }),
  ev({ at: 12, kind: 'step' }),
  'bw-event {"kind":"step"}',
  'bw-event [1,2]',
  'bw-event not json',
  'bw-event ',
  'bw-eventx {"kind":"step","at":"x"}',
  'a user comment that mentions bw-event',
  'Bw-Event {"kind":"step","at":"x"}',
  "it's a 'quoted' \\ comment",
];

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `bw-dqvz-${name}-`));
}

function sh(cwd, ...args) {
  return lib.dolt(cwd, args);
}

/** A repo shaped like the real store in miniature: a root, a side lineage merged back, and the three kinds of change. */
function fixture() {
  const dir = tmp('src');
  const repo = path.join(dir, 'db');
  fs.mkdirSync(repo);
  sh(repo, 'init', '--name', 'Fix', '--email', 'fix@example.com');
  sh(repo, 'sql', '-q', 'CREATE TABLE issues (id VARCHAR(20) PRIMARY KEY, title VARCHAR(100)); CREATE TABLE comments (id VARCHAR(40) PRIMARY KEY, issue_id VARCHAR(20), text TEXT, created_at DATETIME)');
  let n = 0;
  const commit = (message, date, sql, author = 'Alice <alice@example.com>') => {
    if (sql) {
      sh(repo, 'sql', '-q', sql);
    }
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-m', message, '--date', date, '--author', author);
  };
  const comment = (text) => `INSERT INTO comments VALUES ('c${++n}', 'bw-1', ${lib.lit(text)}, '2026-11-01 00:00:00')`;
  commit('init', '2026-10-01T00:00:00');
  commit('issue', '2026-10-02T00:00:00.250', "INSERT INTO issues VALUES ('bw-1', 'one')");
  commit('local only', '2026-10-03T00:00:00', comment(SAMPLES[0]));
  commit('user comment', '2026-10-04T00:00:00', comment('hello'), 'Bob <bob@example.com>');
  sh(repo, 'checkout', '-b', 'side');
  commit('side issue', '2026-10-05T00:00:00', "INSERT INTO issues VALUES ('bw-2', 'two')", 'Carol <carol@example.com>');
  commit('side local only', '2026-10-05T12:00:00', comment(SAMPLES[3]));
  sh(repo, 'checkout', 'main');
  commit('verify', '2026-10-06T00:00:00', comment(ev({ kind: 'verify', ok: true })));
  commit('local and issue', '2026-10-07T00:00:00', `${comment(SAMPLES[1])}; UPDATE issues SET title = 'uno' WHERE id = 'bw-1'`);
  sh(repo, 'merge', '--no-ff', 'side', '-m', 'merge side');
  sh(repo, 'branch', '-D', 'side'); // the real store has only main
  commit('local only again', '2026-10-09T00:00:00', comment(SAMPLES[2]));
  commit('migration delete', '2026-10-10T00:00:00', `DELETE FROM comments WHERE text LIKE '%"kind":"step"%' OR text LIKE '%"kind":"phase"%' OR text LIKE '%"kind":"session"%' OR text LIKE '%"kind":"state"%'`);
  commit('user comment 2', '2026-10-11T00:00:00', comment('bye'));
  return repo;
}

function commitsOf(repo) {
  return lib.rows(repo, 'SELECT commit_hash, committer, email, date, message FROM dolt_log ORDER BY date DESC');
}

test('the SQL filter condition agrees with isLocalEvent on every sample', { skip }, () => {
  const repo = tmp('cond');
  sh(repo, 'init', '--name', 't', '--email', 't@example.com');
  sh(repo, 'sql', '-q', 'CREATE TABLE comments (id INT PRIMARY KEY, text TEXT)');
  sh(repo, 'sql', '-q', SAMPLES.map((s, i) => `INSERT INTO comments VALUES (${i}, ${lib.lit(s)})`).join(';'));
  const deleted = new Set(lib.rows(repo, `SELECT id FROM comments WHERE ${localEventSqlCondition('text')}`).map((r) => Number(r.id)));
  SAMPLES.forEach((s, i) => assert.strictEqual(deleted.has(i), isLocalEvent(s), `sample ${i}: ${s}`));
  assert.ok(deleted.size > 5 && deleted.size < SAMPLES.length - 5, 'the samples cover both outcomes');
});

test('the script refuses the live store and a store with a server beside it', { skip }, () => {
  assert.throws(() => lib.assertCopy(path.join('Z:', 'beadweaver', '.beads', 'dolt', 'beadweaver'), '--source'), /never on the live store/);
  const beside = tmp('server');
  fs.writeFileSync(path.join(beside, 'dolt-server.pid'), '1');
  fs.mkdirSync(path.join(beside, 'db'));
  assert.throws(() => lib.assertCopy(path.join(beside, 'db'), '--source'), /not a copy/);
  assert.doesNotThrow(() => lib.assertCopy(tmp('fine'), '--source'));
});

test('the script never pushes, fetches or pulls', { skip }, () => {
  const src = fs.readFileSync(path.join(__dirname, 'filter-bead-store.js'), 'utf8');
  assert.ok(!/['"](push|fetch|pull|clone)['"]/.test(src));
});

test('a dry run reports the commits and comments it would remove and writes nothing', { skip }, () => {
  const repo = fixture();
  const before = lib.fingerprint(repo);
  const r = lib.dryRun(repo);
  assert.strictEqual(lib.fingerprint(repo), before, 'a dry run changes no file of the source');
  assert.strictEqual(r.commits, commitsOf(repo).length);
  // 'local only', 'side local only', 'local only again', 'migration delete' leave nothing; 'local and issue' keeps the issue.
  assert.strictEqual(r.commitsRemoved, 4);
  assert.deepStrictEqual(Object.fromEntries(r.commentsPerKind.map((k) => [k.kind, k.comments])), { step: 1, state: 1, phase: 1, session: 1 });
  assert.match(lib.formatDryRun(r), /commits left empty, to be removed: 4/);
});

test('a run removes the emptied commits, keeps every other commit as it was, keeps the merge, and verifies', { skip }, () => {
  const source = fixture();
  const sourceBefore = lib.fingerprint(source);
  const original = commitsOf(source);
  const out = path.join(tmp('out'), 'db');
  const stats = lib.run(source, out, { log: () => {}, batchSize: 2 });

  assert.strictEqual(lib.fingerprint(source), sourceBefore, 'the source copy is untouched');
  assert.strictEqual(stats.sourceUntouched, true);
  assert.strictEqual(stats.commitsRemoved, 4);
  const result = commitsOf(out);
  assert.strictEqual(result.length, original.length - 4);

  // Every remaining commit keeps its date, author and message.
  const key = (c) => `${c.date}|${c.committer}|${c.email}|${c.message}`;
  const gone = new Set(['local only', 'side local only', 'local only again', 'migration delete']);
  assert.deepStrictEqual(result.map(key).sort(), original.filter((c) => !gone.has(c.message)).map(key).sort());
  assert.ok(result.some((c) => c.date.endsWith('.250')), 'millisecond dates survive');

  // The merge is still a merge of the replayed side lineage.
  const parents = lib.rows(out, "SELECT COUNT(*) AS n FROM dolt_commit_ancestors a JOIN dolt_log l ON l.commit_hash = a.commit_hash WHERE l.message = 'merge side'")[0].n;
  assert.strictEqual(Number(parents), 2);
  assert.strictEqual(Number(lib.rows(out, "SELECT COUNT(*) AS n FROM dolt_log WHERE message = 'side issue'")[0].n), 1);

  // No remote, no leftover branches, and the content outside comments is identical.
  assert.strictEqual(sh(out, 'branch').trim().replace('* ', ''), 'main');
  assert.strictEqual(sh(out, 'remote', '-v').trim(), '');
  const v = lib.verify(source, out);
  assert.deepStrictEqual(v.problems, []);
  assert.ok(v.ok);
  assert.strictEqual(Number(lib.rows(out, "SELECT COUNT(*) AS n FROM comments WHERE text LIKE 'bw-event %'")[0].n), 1, 'only the shared verify event is left');
});

test('a run refuses a store with another branch, whose history it would leave unfiltered', { skip }, () => {
  const source = fixture();
  sh(source, 'branch', 'other');
  assert.throws(() => lib.run(source, path.join(tmp('multi'), 'db'), { log: () => {} }), /branches or tags besides main \(other\)/);
});

test('verify reports a migrated-kind comment left in the copy', { skip }, () => {
  const source = fixture();
  const out = path.join(tmp('bad'), 'db');
  lib.run(source, out, { log: () => {} });
  sh(out, 'sql', '-q', `INSERT INTO comments VALUES ('zz', 'bw-1', ${lib.lit(SAMPLES[0])}, '2026-11-02 00:00:00')`);
  sh(out, 'add', '.');
  sh(out, 'commit', '-m', 'sneaky');
  const v = lib.verify(source, out);
  assert.strictEqual(v.ok, false);
  assert.ok(v.problems.some((p) => /migrated-kind comments at HEAD/.test(p)));
});
