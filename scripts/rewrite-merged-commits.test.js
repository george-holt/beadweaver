'use strict';
// Run: node --test scripts/rewrite-merged-commits.test.js
// A fixture store and commit table, per docs/testing.md: a throwaway git+bd repo, never the live store. The "old"
// history is on branch `old`; the "public" history on `main` is the same changes re-committed with other messages
// (so every id differs), and the table maps one to the other.

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runBd } = require('../kit/hooks/lib/bd-common');
const { initStore } = require('../kit/test/prepared-store');
const { parseCommitMap, plan, rewriteMergedCommits, OLD_KEY } = require('./rewrite-merged-commits.js');

const SCRIPT = path.join(__dirname, 'rewrite-merged-commits.js');
const CHECK = path.join(__dirname, 'dispatch', 'check-merged-commits.js');
const ZEROS = '0'.repeat(40);

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

function create(cwd, title) {
  const out = runBd(['create', title, '--type', 'task', '--acceptance', 'x', '--json', '-C', cwd], { cwd }).out;
  const parsed = JSON.parse(out);
  return (Array.isArray(parsed) ? parsed[0] : parsed).id;
}

const meta = (cwd, id) => {
  const parsed = JSON.parse(runBd(['show', id, '--json', '-C', cwd], { cwd }).out);
  return (Array.isArray(parsed) ? parsed[0] : parsed).metadata || {};
};

/** Store + history. Returns the repo, the table text, and the beads. */
function fixture() {
  if (!process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = `rewrite-merged-commits-test-${process.pid}`;
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-rmc-test-')).replace(/\\/g, '/');
  git(dir, 'init', '-q', '-b', 'old');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'beads.role', 'contributor');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'root');
  const olds = [];
  for (const n of ['a', 'b', 'c']) {
    fs.writeFileSync(path.join(dir, `${n}.txt`), n);
    git(dir, 'add', `${n}.txt`);
    git(dir, 'commit', '-q', '-m', `old ${n}`);
    olds.push(git(dir, 'rev-parse', 'HEAD'));
  }
  const dropped = git(dir, 'rev-parse', 'HEAD~3'); // the root, which the "rewrite" drops
  // the public history: same trees on an orphan branch, different messages, so different ids
  git(dir, 'checkout', '-q', '--orphan', 'main');
  git(dir, 'reset', '-q', '--hard');
  const news = [];
  for (const [i, n] of ['a', 'b', 'c'].entries()) {
    fs.writeFileSync(path.join(dir, `${n}.txt`), n);
    git(dir, 'add', `${n}.txt`);
    git(dir, 'commit', '-q', '-m', `public ${n}`);
    news.push(git(dir, 'rev-parse', 'HEAD'));
    assert.notStrictEqual(news[i], olds[i]);
  }
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: dir });
  const table = ['old                                      new', ...olds.map((o, i) => `${o} ${news[i]}`), `${dropped} ${ZEROS}`].join('\n') + '\n';
  const beads = {};
  for (const [name, commit] of [['a', olds[0]], ['b', olds[1]], ['dropped', dropped], ['unknown', 'f'.repeat(40)]]) {
    const id = create(dir, `bead ${name}`);
    runBd(['update', id, '--set-metadata', `merged_commit=${commit}`, '-C', dir], { cwd: dir });
    runBd(['close', id, '--reason', 'fixture', '-C', dir], { cwd: dir });
    beads[name] = id;
  }
  const noCommit = create(dir, 'bead with no commit'); // not a merged bead: untouched
  return { dir, table, olds, news, beads, noCommit };
}

function teardown(dir) {
  try {
    runBd(['dolt', 'stop'], { cwd: dir });
  } catch {
    /* best effort */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* a just-exited dolt server can briefly hold a lock on Windows */
  }
}

test('parseCommitMap reads filter-repo\'s table, header included', () => {
  const m = parseCommitMap(`old new\n${'a'.repeat(40)} ${'b'.repeat(40)}\n\n${'c'.repeat(40)} ${ZEROS}\n`);
  assert.strictEqual(m.size, 2);
  assert.strictEqual(m.get('a'.repeat(40)), 'b'.repeat(40));
});

test('plan: rewrites mapped beads, lists unmapped and dropped ones, recognises a rerun', () => {
  const map = parseCommitMap(`${'a'.repeat(40)} ${'1'.repeat(40)}\n${'b'.repeat(40)} ${ZEROS}\n`);
  const p = plan(
    [
      { id: 'x', commit: 'a'.repeat(40) },
      { id: 'abbrev', commit: 'aaaaaaa' },
      { id: 'dropped', commit: 'b'.repeat(40) },
      { id: 'nope', commit: 'e'.repeat(40) },
      { id: 'again', commit: '1'.repeat(40), old: 'a'.repeat(40) },
    ],
    map,
  );
  assert.deepStrictEqual(p.rewrite.map((r) => [r.id, r.newId]), [['x', '1'.repeat(40)], ['abbrev', '1'.repeat(40)]]);
  assert.deepStrictEqual(p.listed.map((l) => [l.id, l.why]), [['dropped', 'commit dropped by the rewrite'], ['nope', 'commit not in the table']]);
  assert.deepStrictEqual(p.done.map((d) => d.id), ['again']);
});

test('AC: merged beads point at their public commit and keep the old id; unmapped ones are listed; check-merged-commits finds none missing', () => {
  const f = fixture();
  try {
    const mapFile = path.join(f.dir, '..', `${path.basename(f.dir)}-commit-map.txt`);
    fs.writeFileSync(mapFile, f.table);
    const run = (...extra) => spawnSync(process.execPath, [SCRIPT, '--repo', f.dir, '--map', mapFile, ...extra], { encoding: 'utf8', cwd: f.dir });

    // dry run: reports counts, writes nothing
    const dry = run();
    assert.match(dry.stdout, /4 bead\(s\) with a merged_commit: 2 would be rewritten \(dry run, nothing written\), 0 already rewritten, 2 listed/);
    assert.strictEqual(meta(f.dir, f.beads.a).merged_commit, f.olds[0]);
    assert.strictEqual(meta(f.dir, f.beads.a)[OLD_KEY], undefined);

    // apply: the two mapped beads move, the other two are listed and untouched
    const applied = run('--apply');
    assert.strictEqual(applied.status, 1, applied.stdout + applied.stderr);
    assert.match(applied.stdout, /2 rewritten, 0 already rewritten, 2 listed/);
    assert.match(applied.stdout, new RegExp(`${f.beads.unknown} ${'f'.repeat(40)} commit not in the table`));
    assert.match(applied.stdout, new RegExp(`${f.beads.dropped} .* commit dropped by the rewrite`));
    for (const [name, i] of [['a', 0], ['b', 1]]) {
      const m = meta(f.dir, f.beads[name]);
      assert.strictEqual(m.merged_commit, f.news[i]);
      assert.strictEqual(m[OLD_KEY], f.olds[i]);
    }
    assert.strictEqual(meta(f.dir, f.beads.unknown).merged_commit, 'f'.repeat(40));
    assert.strictEqual(meta(f.dir, f.beads.unknown)[OLD_KEY], undefined);
    assert.strictEqual(meta(f.dir, f.noCommit).merged_commit, undefined);

    // rerun is safe: nothing rewritten twice, old id still the original
    const again = run('--apply');
    assert.match(again.stdout, /0 rewritten, 2 already rewritten, 2 listed/);
    assert.strictEqual(meta(f.dir, f.beads.a)[OLD_KEY], f.olds[0]);

    // the reader: the two rewritten beads are on the public history; the old ids were not
    const check = spawnSync(process.execPath, [CHECK, '--repo', f.dir, '--main', 'main', '--bootstrap'], { encoding: 'utf8', cwd: f.dir });
    assert.match(check.stdout, /2 on the ref/);
    assert.doesNotMatch(check.stdout, new RegExp(`${f.beads.a} |${f.beads.b} `));
  } finally {
    teardown(f.dir);
  }
});

test('rewriteMergedCommits with every commit mapped leaves check-merged-commits with none missing', () => {
  const f = fixture();
  try {
    const map = parseCommitMap(f.table);
    // make the unmapped and dropped beads mappable the way the real cut has them: every merged commit is in the table
    for (const name of ['dropped', 'unknown']) runBd(['update', f.beads[name], '--set-metadata', `merged_commit=${f.olds[2]}`, '-C', f.dir], { cwd: f.dir });
    const r = rewriteMergedCommits({ repo: f.dir, map, apply: true });
    assert.deepStrictEqual({ total: r.total, rewritten: r.rewritten, listed: r.listed.length }, { total: 4, rewritten: 4, listed: 0 });
    const check = spawnSync(process.execPath, [CHECK, '--repo', f.dir, '--main', 'main', '--bootstrap'], { encoding: 'utf8', cwd: f.dir });
    assert.strictEqual(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, /4 closed bead\(s\) with a merged_commit, 4 on the ref, 0 not/);
  } finally {
    teardown(f.dir);
  }
});
