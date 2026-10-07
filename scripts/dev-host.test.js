'use strict';
// Run: node --test scripts/dev-host.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listWorktrees, needsInstall, hostEnv, hostArgs, resolvePick } = require('./dev-host.js');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dev-host-test-'));
}

test('listWorktrees returns the directories under .beads/worktrees, sorted, ignoring files', () => {
  const root = tmp();
  const wt = path.join(root, '.beads', 'worktrees');
  fs.mkdirSync(path.join(wt, 'bw-b'), { recursive: true });
  fs.mkdirSync(path.join(wt, 'bw-a'));
  fs.writeFileSync(path.join(wt, 'stray.log'), '');
  assert.deepStrictEqual(listWorktrees(root), ['bw-a', 'bw-b']);
});

test('listWorktrees is empty when .beads/worktrees does not exist', () => {
  assert.deepStrictEqual(listWorktrees(tmp()), []);
});

test('needsInstall is true only without node_modules', () => {
  const dir = tmp();
  assert.strictEqual(needsInstall(dir), true);
  fs.mkdirSync(path.join(dir, 'node_modules'));
  assert.strictEqual(needsInstall(dir), false);
});

test('hostEnv drops ELECTRON_RUN_AS_NODE and keeps the rest', () => {
  const env = hostEnv({ ELECTRON_RUN_AS_NODE: '1', PATH: 'x' });
  assert.strictEqual('ELECTRON_RUN_AS_NODE' in env, false);
  assert.strictEqual(env.PATH, 'x');
});

test('hostArgs loads the worktree as the extension and opens the demo folder', () => {
  assert.deepStrictEqual(hostArgs('C:\wt', 'C:\demo'), [
    '--extensionDevelopmentPath=C:\wt',
    'C:\demo',
  ]);
});

test('resolvePick accepts an id or a 1-based number and rejects anything else', () => {
  const names = ['bw-a', 'bw-b'];
  assert.strictEqual(resolvePick('bw-b', names), 'bw-b');
  assert.strictEqual(resolvePick('1', names), 'bw-a');
  assert.strictEqual(resolvePick('3', names), undefined);
  assert.strictEqual(resolvePick('nope', names), undefined);
});
