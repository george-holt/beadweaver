#!/usr/bin/env node
'use strict';

/*
 * bw-efzs: bead worktrees live at <repo>/.beads/worktrees/<id> and nothing
 * ignored that path, so every repo using the claim hook showed it as
 * untracked. ensureWorktreesIgnored() appends it to the repo's
 * .git/info/exclude (per-clone, no tracked file touched) and is idempotent.
 *
 *   node kit/test/test-ensure-ignored.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const gw = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-ignored-'));
let failed = 0;
function scenario(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

function newRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 't@t']);
  git(dir, ['config', 'user.name', 't']);
  fs.writeFileSync(path.join(dir, 'f.txt'), 'x');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'init']);
  return dir;
}

function isIgnored(repo, rel) {
  try {
    git(repo, ['check-ignore', '-q', rel]);
    return true;
  } catch (e) {
    return false;
  }
}

scenario('exports ensureWorktreesIgnored', () => {
  assert.strictEqual(typeof gw.ensureWorktreesIgnored, 'function');
});

scenario('ignores .beads/worktrees without touching tracked files', () => {
  const repo = newRepo('a');
  fs.mkdirSync(path.join(repo, '.beads', 'worktrees', 'x-1'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.beads', 'worktrees', 'x-1', 'f'), 'y');
  assert.strictEqual(isIgnored(repo, '.beads/worktrees/x-1'), false, 'precondition: not ignored');
  gw.ensureWorktreesIgnored(repo);
  assert.strictEqual(isIgnored(repo, '.beads/worktrees/x-1'), true);
  assert.strictEqual(git(repo, ['status', '--porcelain']).trim(), '', 'status clean');
});

scenario('idempotent: second call adds no second entry', () => {
  const repo = newRepo('b');
  gw.ensureWorktreesIgnored(repo);
  gw.ensureWorktreesIgnored(repo);
  const ex = fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
  assert.strictEqual(ex.split('\n').filter((l) => l.trim() === '.beads/worktrees/').length, 1);
});

scenario('no-op when already ignored by a tracked .gitignore', () => {
  const repo = newRepo('c');
  fs.mkdirSync(path.join(repo, '.beads'));
  fs.writeFileSync(path.join(repo, '.beads', '.gitignore'), 'worktrees/\n');
  const p = path.join(repo, '.git', 'info', 'exclude');
  const before = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  gw.ensureWorktreesIgnored(repo);
  const after = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  assert.strictEqual(after, before);
});

scenario('preserves existing exclude content, including a missing trailing newline', () => {
  const repo = newRepo('d');
  const p = path.join(repo, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '*.keep');
  gw.ensureWorktreesIgnored(repo);
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  assert.ok(lines.includes('*.keep'));
  assert.ok(lines.includes('.beads/worktrees/'));
});

scenario('works from a linked worktree (writes the common git dir)', () => {
  const repo = newRepo('e');
  const wt = path.join(tmp, 'e-wt');
  git(repo, ['worktree', 'add', '-q', '-b', 'side', wt]);
  gw.ensureWorktreesIgnored(wt);
  fs.mkdirSync(path.join(repo, '.beads', 'worktrees', 'y'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.beads', 'worktrees', 'y', 'f'), 'z');
  assert.strictEqual(isIgnored(repo, '.beads/worktrees/y'), true);
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failed) {
  console.log(`\n${failed} scenario(s) failed`);
  process.exit(1);
}
console.log('\nall scenarios passed');
