'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { assertBuilt, missingBuild, isBeadWorktree, describeCheckout, classifyDownloadError, explainDownloadError, assertCacheUsable } = require('./preflight.js');
const { worktreeWarning } = require('./install.js');

test('complete build output passes; each missing file is named with its command', () => {
  assert.doesNotThrow(() => assertBuilt('/r', () => true));
  const only = (name) => (p) => !p.endsWith(name);
  assert.deepStrictEqual(missingBuild('/r', only('cdp.js')).map((m) => m.command), ['npm run compile:tests']);
  assert.throws(() => assertBuilt('/r', only(path.join('dist', 'extension.js'))), /dist\/extension\.js.*`npm run compile`/);
});

test('a bead worktree path is recognised, a main checkout is not', () => {
  assert.strictEqual(isBeadWorktree('Z:\\beadweaver\\.beads\\worktrees\\bw-bknu'), true);
  assert.strictEqual(isBeadWorktree('/home/u/repo/.beads/worktrees/bw-x'), true);
  assert.strictEqual(isBeadWorktree('/home/u/beadweaver'), false);
  assert.match(describeCheckout('/home/u/repo/.beads/worktrees/bw-x'), /bead worktree under \.beads\/worktrees/);
  assert.doesNotMatch(describeCheckout('/home/u/beadweaver'), /bead worktree/);
});

test('install warns from a bead worktree and stays quiet from the main checkout', () => {
  assert.match(worktreeWarning('/h/repo/.beads/worktrees/bw-x/scripts/ui-review/mcp-server.js'), /bead worktree.*main checkout/);
  assert.strictEqual(worktreeWarning('/h/repo/scripts/ui-review/mcp-server.js'), undefined);
});

test('a failed download is classified as network, cache or unzip, and the message says so', () => {
  const lib = (cause) => Object.assign(new Error('Failed to download and unzip VS Code 1.146.0'), { cause });
  assert.strictEqual(classifyDownloadError(lib(Object.assign(new Error('getaddrinfo ENOTFOUND update.code.visualstudio.com'), { code: 'ENOTFOUND' }))), 'network');
  assert.strictEqual(classifyDownloadError(Object.assign(new Error('EACCES: permission denied, mkdir'), { code: 'EACCES' })), 'cache');
  assert.strictEqual(classifyDownloadError(new Error('end of central directory record signature not found')), 'unzip');
  assert.strictEqual(classifyDownloadError(new Error('Failed to download and unzip VS Code 1.146.0')), 'unknown');
  const e = explainDownloadError(new Error('ETIMEDOUT'), '/c/.vscode-test');
  assert.match(e.message, /\(network\)/);
  assert.match(e.message, /ETIMEDOUT/);
});

test('an unwritable or file-shaped cache is refused with the fix', () => {
  const fake = { existsSync: () => true, statSync: () => ({ isDirectory: () => false }), accessSync: () => {} };
  assert.throws(() => assertCacheUsable('/c', fake), /is a file/);
  const ro = { existsSync: (p) => p === path.resolve('/'), statSync: () => ({ isDirectory: () => true }), accessSync: () => { throw new Error('x'); } };
  assert.throws(() => assertCacheUsable('/c/.vscode-test', ro), /BW_VSCODE_TEST_CACHE/);
});
