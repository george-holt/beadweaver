'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildPublicHistory } = require('./public-history');

const hasFilterRepo = spawnSync('git', ['filter-repo', '--version'], { encoding: 'utf8' }).status === 0;
const SECRET_EMAIL = 'fixture.person@example.invalid';
// No user git config (hooks path, signing) reaches the fixture or the script's own git calls.
const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ph-cfg-')), 'gitconfig');
fs.writeFileSync(emptyConfig, '');
process.env.GIT_CONFIG_GLOBAL = emptyConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
// A sealed test environment (verify) sets its own identity in the environment, which beats config: set ours.
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Fixture Person';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'fixture.person@example.invalid';
const PRIV = { homeUser: 'Fixtureuser', emails: [SECRET_EMAIL], replacementEmail: 'noreply@example.invalid' };

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

function write(dir, rel, content) {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

/** A small repo with the things the script must remove, replace and keep, and a bead branch and a dolt ref. */
function makeSource(root) {
  const src = path.join(root, 'source');
  fs.mkdirSync(src);
  git(src, 'init', '-q', '-b', 'main');
  git(src, 'config', 'user.name', 'Fixture Person');
  git(src, 'config', 'user.email', SECRET_EMAIL);
  const commit = (msg, date) => {
    git(src, 'add', '-A');
    const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    const r = spawnSync('git', ['commit', '-q', '-m', msg], { cwd: src, encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  write(src, 'src/a.ts', 'export const a = 1;\n');
  write(src, 'docs/demos/bw-xxxx/shot.png', 'png-bytes-1');
  write(src, 'docs/images/kept.png', 'png-bytes-2');
  write(src, 'src/test/fixtures/clip.wav', 'wav-bytes');
  write(src, '.beads/config.yaml', 'x: 1\n');
  write(src, '.beads/README.md', 'readme\n');
  commit('first', '2026-01-01T00:00:00Z');
  write(src, 'docs/notes.md', 'opened C:\\Users\\Fixtureuser\\proj and /c/Users/fixtureuser/x\nmail ' + SECRET_EMAIL + '\n');
  write(src, 'docs/demos/bw-xxxx/clip.mp4', 'mp4-bytes');
  commit(`second by ${SECRET_EMAIL}`, '2026-01-02T00:00:00Z');
  write(src, 'src/a.ts', 'export const a = 2;\n');
  commit('third', '2026-01-03T00:00:00Z');
  git(src, 'branch', 'bead/bw-xxxx');
  git(src, 'update-ref', 'refs/dolt/data', 'HEAD');
  return src;
}

test('public history: two runs from a fresh clone give identical commit ids, and report size and the old-to-new table', { skip: !hasFilterRepo && 'git filter-repo is not installed' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-public-history-'));
  try {
    const src = makeSource(root);
    const headBefore = git(src, 'rev-parse', 'main').trim();
    const statusBefore = git(src, 'status', '--porcelain');

    const one = buildPublicHistory({ source: src, out: path.join(root, 'one'), priv: PRIV });
    const two = buildPublicHistory({ source: src, out: path.join(root, 'two'), priv: PRIV });

    const ids = (r) => git(r.outDir, 'rev-list', '--reverse', 'main').trim().split('\n');
    assert.deepStrictEqual(ids(one), ids(two), 'same commit ids on both runs');
    assert.ok(ids(one).length >= 3);
    assert.notStrictEqual(ids(one)[2], headBefore, 'history was rewritten');

    // reports: table, size, removed list
    const map = fs.readFileSync(path.join(one.reportDir, 'commit-map.txt'), 'utf8').trim().split('\n');
    assert.ok(map.includes(`${headBefore} ${ids(one)[2]}`), 'old-to-new table maps the old tip to the new tip');
    assert.strictEqual(fs.readFileSync(path.join(one.reportDir, 'commit-map.txt'), 'utf8'), fs.readFileSync(path.join(two.reportDir, 'commit-map.txt'), 'utf8'));
    const size = fs.readFileSync(path.join(one.reportDir, 'size.txt'), 'utf8');
    assert.match(size, /commits before: 3/);
    assert.match(size, /commits after:  3/);
    assert.match(size, /pack before:\s+\d+ KiB/);
    assert.match(size, /pack after:\s+\d+ KiB/);
    const removed = fs.readFileSync(path.join(one.reportDir, 'removed.txt'), 'utf8').trim().split('\n');
    assert.deepStrictEqual(removed, ['.beads/config.yaml', 'docs/demos/bw-xxxx/clip.mp4', 'docs/demos/bw-xxxx/shot.png']);

    // what stays, what goes, what is replaced
    const files = git(one.outDir, 'ls-tree', '-r', '--name-only', 'main').trim().split('\n');
    assert.deepStrictEqual(files, ['.beads/README.md', 'docs/images/kept.png', 'docs/notes.md', 'src/a.ts', 'src/test/fixtures/clip.wav']);
    const notes = git(one.outDir, 'show', 'main~1:docs/notes.md');
    assert.ok(!/Fixtureuser/i.test(notes) && !notes.includes(SECRET_EMAIL), notes);
    assert.match(notes, /opened ~\\proj and ~\/x/);
    const meta = git(one.outDir, 'log', '--format=%an|%ae|%ce|%s', 'main');
    assert.ok(!meta.includes(SECRET_EMAIL), meta);
    assert.match(meta, /Fixture Person\|noreply@example\.invalid\|noreply@example\.invalid\|third/);

    // no bead branch, no dolt ref, no remote in the result
    assert.strictEqual(git(one.outDir, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/main');
    assert.strictEqual(git(one.outDir, 'remote').trim(), '');
    // the source is untouched
    assert.strictEqual(git(src, 'rev-parse', 'main').trim(), headBefore);
    assert.strictEqual(git(src, 'status', '--porcelain'), statusBefore);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('public history: refuses a non-empty output directory and a private file without the strings to replace', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-public-history-'));
  try {
    fs.writeFileSync(path.join(root, 'occupied'), 'x');
    assert.throws(() => buildPublicHistory({ source: root, out: root, priv: PRIV }), /not empty/);
    assert.throws(() => buildPublicHistory({ source: root, out: path.join(root, 'o'), priv: { homeUser: 'u', emails: [], replacementEmail: 'x@y' } }), /emails/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
