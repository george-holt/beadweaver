'use strict';
// Run: node --test scripts/demo/fake-conflict-session.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { resolveConflictSession, rebaseInProgress } = require('./fake-conflict-session');

const GIT_ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

function git(cwd, ...args) {
  return execFileSync('git', [...GIT_ID, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

/** A real repo with a line both `main`'s own later commit and a bead branch (cut before that commit) rewrite, so
 * rebasing the branch onto main conflicts the way `rebaseOntoMain` (mergeGit.ts) leaves it for a resolution session. */
function makeConflictedRebase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fake-conflict-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'shared.py'), 'ORIGINAL\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'branch', 'bead/demo-b');
  fs.writeFileSync(path.join(dir, 'shared.py'), 'MAIN-SIDE\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'main moved on');
  git(dir, 'checkout', '-q', 'bead/demo-b');
  fs.writeFileSync(path.join(dir, 'shared.py'), 'BEAD-SIDE\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'bead change');
  const rebase = spawnSync('git', [...GIT_ID, 'rebase', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.notStrictEqual(rebase.status, 0, 'the rebase must actually conflict for this fixture to be useful');
  return dir;
}

test('resolveConflictSession keeps the bead\'s own side and finishes the rebase', () => {
  const dir = makeConflictedRebase();
  try {
    assert.strictEqual(rebaseInProgress(dir), true, 'the fixture leaves a rebase paused');
    resolveConflictSession(dir);
    assert.strictEqual(rebaseInProgress(dir), false, 'the rebase finished');
    // .trim(), not a literal string match: Windows git (core.autocrlf) may check this file out with CRLF line endings.
    assert.strictEqual(fs.readFileSync(path.join(dir, 'shared.py'), 'utf8').trim(), 'BEAD-SIDE', 'the bead\'s own change (theirs, mid-rebase) survived');
    assert.strictEqual(git(dir, 'log', '-1', '--format=%s'), 'bead change', 'the branch still ends on its own commit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('resolveConflictSession gives up (leaves the rebase paused) rather than abort it, if it cannot finish within maxSteps', () => {
  const dir = makeConflictedRebase();
  try {
    resolveConflictSession(dir, 0);
    assert.strictEqual(rebaseInProgress(dir), true, 'zero steps: never touched, still paused');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
