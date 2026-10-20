'use strict';
// Run: node --test scripts/vscode-test-cache.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { resolveVscodeTestCache, withDeadline, downloadDeadlineMs, DEFAULT_DOWNLOAD_DEADLINE_MS } = require('./vscode-test-cache.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
}

/** A main checkout plus one linked worktree, like a bead's (bw-yjqx). */
function makeRepoWithWorktree() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vscodecache-')));
  const main = path.join(base, 'main');
  fs.mkdirSync(main);
  sh(main, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(main, 'file.txt'), 'x');
  sh(main, 'git', ['add', '.']);
  sh(main, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'baseline']);
  const worktree = path.join(base, 'wt');
  sh(main, 'git', ['worktree', 'add', '-q', '-b', 'bead/bw-test', worktree]);
  return { base, main, worktree };
}

test('vscode test cache: a linked worktree resolves to the main checkout\'s .vscode-test when BW_VSCODE_TEST_CACHE is unset', () => {
  const { base, main, worktree } = makeRepoWithWorktree();
  try {
    assert.strictEqual(path.resolve(resolveVscodeTestCache({ repoRoot: worktree, env: {} })), path.join(main, '.vscode-test'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vscode test cache: the main checkout resolves to its own .vscode-test', () => {
  const { base, main } = makeRepoWithWorktree();
  try {
    assert.strictEqual(path.resolve(resolveVscodeTestCache({ repoRoot: main, env: {} })), path.join(main, '.vscode-test'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vscode test cache: BW_VSCODE_TEST_CACHE, when set, wins over the main checkout', () => {
  const { base, worktree } = makeRepoWithWorktree();
  try {
    const override = path.join(base, 'elsewhere');
    assert.strictEqual(resolveVscodeTestCache({ repoRoot: worktree, env: { BW_VSCODE_TEST_CACHE: override } }), override);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vscode test cache: outside any git repo, falls back to the directory\'s own .vscode-test', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vscodecache-nogit-')));
  try {
    const env = { GIT_CEILING_DIRECTORIES: path.dirname(dir) };
    assert.strictEqual(path.resolve(resolveVscodeTestCache({ repoRoot: dir, env })), path.join(dir, '.vscode-test'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vscode test cache: a download that makes no progress fails with a clear error within the deadline', async () => {
  const neverSettles = new Promise(() => {});
  const started = Date.now();
  await assert.rejects(withDeadline(neverSettles, 200, 'VS Code download'), (err) => {
    assert.match(err.message, /VS Code download did not finish within 0\.2s/);
    assert.match(err.message, /BW_VSCODE_DOWNLOAD_DEADLINE_MS/);
    return true;
  });
  assert.ok(Date.now() - started < 5_000, 'rejected promptly');
});

test('vscode test cache: a download that finishes in time settles with its own result', async () => {
  assert.strictEqual(await withDeadline(Promise.resolve('C:/vscode/Code.exe'), 60_000, 'VS Code download'), 'C:/vscode/Code.exe');
  await assert.rejects(withDeadline(Promise.reject(new Error('boom')), 60_000, 'VS Code download'), /boom/);
});

test('vscode test cache: download deadline defaults, and BW_VSCODE_DOWNLOAD_DEADLINE_MS overrides it', () => {
  assert.strictEqual(downloadDeadlineMs({}), DEFAULT_DOWNLOAD_DEADLINE_MS);
  assert.strictEqual(downloadDeadlineMs({ BW_VSCODE_DOWNLOAD_DEADLINE_MS: '5000' }), 5000);
  assert.strictEqual(downloadDeadlineMs({ BW_VSCODE_DOWNLOAD_DEADLINE_MS: 'nope' }), DEFAULT_DOWNLOAD_DEADLINE_MS);
});
