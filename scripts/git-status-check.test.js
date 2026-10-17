'use strict';
// Run: node --test scripts/git-status-check.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { gitStatusLines, newGitStatusLines } = require('./git-status-check.js');

function git(args, cwd) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-gitstatus-'));
  git(['init', '-q', '-b', 'main'], dir);
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'Test'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  git(['add', '.'], dir);
  git(['commit', '-q', '-m', 'init'], dir);
  return dir;
}

test('newGitStatusLines is empty when nothing changed', () => {
  const dir = makeRepo();
  try {
    const before = gitStatusLines(dir);
    const after = gitStatusLines(dir);
    assert.deepStrictEqual(newGitStatusLines(before, after), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('newGitStatusLines names a stray file a run left behind, even one named {}', () => {
  const dir = makeRepo();
  try {
    const before = gitStatusLines(dir);
    fs.writeFileSync(path.join(dir, '{}'), '');
    const after = gitStatusLines(dir);
    const added = newGitStatusLines(before, after);
    assert.strictEqual(added.length, 1);
    assert.match(added[0], /\{\}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('newGitStatusLines also names a tracked file the run modified', () => {
  const dir = makeRepo();
  try {
    const before = gitStatusLines(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'changed');
    const after = gitStatusLines(dir);
    assert.strictEqual(newGitStatusLines(before, after).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('newGitStatusLines ignores pre-existing untracked clutter, only flags what changed after', () => {
  const dir = makeRepo();
  try {
    fs.writeFileSync(path.join(dir, 'already-there.txt'), 'x');
    const before = gitStatusLines(dir);
    const after = gitStatusLines(dir);
    assert.deepStrictEqual(newGitStatusLines(before, after), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
