'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('./lib.js');

const { tempWorkspace } = require('../temp-workspace.js');
const tmp = () => tempWorkspace('bw-backup-test-');
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

/** A repo with a tracked, an untracked and an ignored file, a bead branch, a refs/dolt/data ref and rebuildable dirs. */
function makeRepo() {
  const repo = tmp();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'user.name', 't');
  put(repo, '.gitignore', 'ignored.txt\nnode_modules/\ndist/\n');
  put(repo, 'tracked.txt', 'tracked');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'one');
  git(repo, 'branch', 'bead/bw-xxxx');
  git(repo, 'update-ref', 'refs/dolt/data', 'HEAD');
  put(repo, 'untracked.txt', 'only on this disk');
  put(repo, 'ignored.txt', 'ignored but precious');
  put(repo, 'docs/drafts/a.md', 'draft');
  put(repo, 'node_modules/pkg/index.js', 'rebuildable');
  put(repo, 'dist/extension.js', 'rebuildable');
  put(repo, 'kit/node_modules/x.js', 'rebuildable');
  put(repo, '.beads/worktrees/bw-1/file.txt', 'worktree');
  put(repo, '.beads/bw-events/e1.json', '{}');
  return repo;
}

/** A fake bd: records its calls and restores "issues" from the folder it was asked to sync to. */
function fakeBd(repo, { issues = 3 } = {}) {
  const calls = [];
  const bd = (args, opts = {}) => {
    calls.push({ args, cwd: opts.cwd });
    if (args[0] === 'backup' && args[1] === 'sync') {
      const dest = calls.filter((c) => c.args[1] === 'init').pop().args[2];
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(path.join(dest, 'manifest'), 'x');
    }
    if (args[0] === 'list') return { status: 0, stdout: JSON.stringify(Array.from({ length: issues }, (_, i) => ({ id: `bw-${i}` }))), stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { bd, calls };
}

test('the copy holds tracked, untracked and ignored files and leaves out only what can be rebuilt', async () => {
  const repo = makeRepo();
  const dst = path.join(tmp(), 'copy');
  const res = await lib.copyTree(repo, dst, lib.excluder(lib.REPO_EXCLUDES, ['node_modules']));
  const have = new Set(res.files.map((f) => f.path));
  for (const p of ['tracked.txt', 'untracked.txt', 'ignored.txt', 'docs/drafts/a.md', '.beads/bw-events/e1.json']) assert.ok(have.has(p), p);
  assert.ok([...have].some((p) => p.startsWith('.git/')), '.git is copied too');
  for (const p of ['node_modules/pkg/index.js', 'dist/extension.js', 'kit/node_modules/x.js', '.beads/worktrees/bw-1/file.txt']) assert.ok(!have.has(p), p);
  assert.equal(fs.readFileSync(path.join(dst, 'ignored.txt'), 'utf8'), 'ignored but precious');
  assert.deepEqual(res.failures, []);
});

test('verifyTree passes a good copy and names a missing, a changed and an extra file', async () => {
  const src = tmp();
  put(src, 'a.txt', 'aaa');
  put(src, 'b/c.txt', 'ccc');
  put(src, 'd.txt', 'ddd');
  const dst = path.join(tmp(), 'copy');
  const res = await lib.copyTree(src, dst, () => false);
  const ok = await lib.verifyTree(res.files, dst);
  assert.deepEqual([ok.checked, ok.missing, ok.mismatched, ok.extra], [3, [], [], []]);
  fs.rmSync(path.join(dst, 'a.txt'));
  fs.writeFileSync(path.join(dst, 'b/c.txt'), 'CCC');
  fs.writeFileSync(path.join(dst, 'new.txt'), 'n');
  const bad = await lib.verifyTree(res.files, dst);
  assert.deepEqual(bad.missing, ['a.txt']);
  assert.deepEqual(bad.mismatched, ['b/c.txt']);
  assert.deepEqual(bad.extra, ['new.txt']);
});

test('the bundle carries every ref, bead branches and refs/dolt/data included, and a clone from it matches', () => {
  const repo = makeRepo();
  const out = tmp();
  const b = lib.makeBundle(repo, path.join(out, 'repo.bundle'));
  const names = b.refs.map((r) => r.ref);
  for (const r of ['refs/heads/main', 'refs/heads/bead/bw-xxxx', 'refs/dolt/data']) assert.ok(names.includes(r), r);
  const v = lib.verifyBundle(path.join(out, 'repo.bundle'), b.refs, out);
  assert.deepEqual(v, { ok: true, problems: [], refsChecked: b.refs.length });
});

test('verifyBundle fails when the bundle lacks a recorded ref', () => {
  const repo = makeRepo();
  const out = tmp();
  const b = lib.makeBundle(repo, path.join(out, 'repo.bundle'));
  const v = lib.verifyBundle(path.join(out, 'repo.bundle'), [...b.refs, { ref: 'refs/heads/gone', sha: 'a'.repeat(40) }], out);
  assert.equal(v.ok, false);
  assert.match(v.problems[0], /refs\/heads\/gone is not in the clone/);
});

test('a destination inside the repo or on the same disk is refused', () => {
  const repo = makeRepo();
  assert.throws(() => lib.checkDestination(repo, path.join(repo, 'backups'), true), /inside the repo/);
  assert.throws(() => lib.checkDestination(repo, path.join(tmp(), 'b')), /same disk/);
  assert.doesNotThrow(() => lib.checkDestination(repo, path.join(tmp(), 'b'), true));
});

test('backupStore points the store at the destination, syncs, then puts the previous destination back', () => {
  const repo = makeRepo();
  put(repo, '.beads/dolt-backup.json', JSON.stringify({ backup_url: 'file://Z:\\old\\place' }));
  const { bd, calls } = fakeBd(repo);
  const dest = path.join(tmp(), 'bead-store');
  const r = lib.backupStore(repo, dest, bd);
  assert.deepEqual(
    calls.map((c) => c.args.join(' ')),
    [`backup init ${dest}`,'backup sync', 'backup init Z:\\old\\place', 'list --all --limit 0 --json'],
  );
  assert.ok(calls.every((c) => c.cwd === repo));
  assert.equal(r.restoredPrevious, true);
  assert.equal(r.issueCount, 3);
});

test('verifyStore restores into a scratch folder, never the live store, and counts the issues', () => {
  const scratch = tmp();
  const { bd, calls } = fakeBd(null, { issues: 3 });
  const ok = lib.verifyStore('/dest/bead-store', 3, scratch, 'bw', bd);
  assert.equal(ok.ok, true);
  assert.equal(ok.issueCount, 3);
  assert.ok(calls.every((c) => c.cwd.startsWith(scratch)), 'every bd call runs in the scratch folder');
  assert.deepEqual(calls[1].args, ['backup', 'restore', '--force', '/dest/bead-store']);
  const short = lib.verifyStore('/dest/bead-store', 5, tmp(), 'bw', fakeBd(null, { issues: 3 }).bd);
  assert.equal(short.ok, false);
  assert.match(short.problems[0], /lists 3 issues, the live store had 5/);
});

test('a whole run backs up, then verify reads it back and writes the record', async () => {
  const repo = makeRepo();
  const home = tmp();
  put(home, 'deploys.jsonl', 'd');
  put(home, 'tts-venv/lib.py', 'rebuildable');
  const dest = tmp();
  const { bd } = fakeBd(repo);
  const rec = await lib.runBackup({ repo, dest, home, allowSameDisk: true, bd });
  assert.equal(rec.ok, true);
  assert.ok(fs.existsSync(path.join(rec.out, 'repo.bundle')));
  assert.ok(fs.existsSync(path.join(rec.out, 'beadweaver-home', 'deploys.jsonl')));
  assert.ok(!fs.existsSync(path.join(rec.out, 'beadweaver-home', 'tts-venv')));
  const v = await lib.runVerify({ out: rec.out, bd });
  assert.equal(v.ok, true, JSON.stringify(v));
  const md = fs.readFileSync(path.join(rec.out, 'RECORD.md'), 'utf8');
  assert.match(md, /Verified .*: PASS/);
  assert.match(md, /repo\.bundle/);
});

test('verify fails when a copied file is damaged after the backup', async () => {
  const repo = makeRepo();
  const dest = tmp();
  const { bd } = fakeBd(repo);
  const rec = await lib.runBackup({ repo, dest, home: tmp(), allowSameDisk: true, bd });
  fs.writeFileSync(path.join(rec.out, 'repo', 'ignored.txt'), 'corrupt');
  const v = await lib.runVerify({ out: rec.out, bd });
  assert.equal(v.ok, false);
  assert.deepEqual(v.repoCopy.mismatched, ['ignored.txt']);
});

test('uncommitted work in a bead worktree is named in the record', async () => {
  const repo = makeRepo();
  const wtPath = path.join(tmp(), 'wt');
  git(repo, 'worktree', 'add', '-q', wtPath, '-b', 'bead/bw-wt');
  put(wtPath, 'wip.txt', 'not committed');
  const { bd } = fakeBd(repo);
  const rec = await lib.runBackup({ repo, dest: tmp(), home: tmp(), allowSameDisk: true, bd });
  assert.equal(rec.worktreesNotCopied.length, 1);
  assert.equal(rec.worktreesNotCopied[0].dirty, true);
  assert.match(fs.readFileSync(path.join(rec.out, 'RECORD.md'), 'utf8'), /UNCOMMITTED WORK/);
});
