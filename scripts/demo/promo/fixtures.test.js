'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { commitDispatchCommand, installPolicyKit } = require('./fixtures.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' });
}

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-fixtures-'));
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'root');
  return dir;
}

const commits = (dir) => Number(git(dir, 'rev-list', '--count', 'HEAD').trim());

test('commitDispatchCommand commits /bw-dispatch into a workspace that lacks it', () => {
  const dir = repo();
  commitDispatchCommand(dir);
  assert.strictEqual(commits(dir), 2);
  assert.strictEqual(git(dir, 'status', '--porcelain'), '');
});

// bw-jbdn's createDemoWorkspace already commits the shipped commands into the seed baseline, so the same file
// arriving again is nothing to commit -- which must not fail the shot.
test('commitDispatchCommand is a no-op when the workspace already has the same /bw-dispatch committed', () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(dir, '.claude', 'commands', 'bw-dispatch.md'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'baseline with commands');
  assert.doesNotThrow(() => commitDispatchCommand(dir));
  assert.strictEqual(commits(dir), 2);
});

// bw-vzhd.22 shot 8: the policy the guard enforces is the workspace's own, committed so a bead worktree carries it too.
test('installPolicyKit commits the kit with forbiddenActions opted in, leaving a clean tree', () => {
  const dir = repo();
  installPolicyKit(dir, ['force-push']);
  const config = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'kit', 'config.json'), 'utf8'));
  assert.deepStrictEqual(config.forbiddenActions, ['force-push']);
  assert.ok(fs.existsSync(path.join(dir, '.claude', 'kit', 'hooks', 'forbidden-actions-guard.js')));
  assert.match(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'), /forbidden-actions-guard/);
  assert.strictEqual(commits(dir), 2);
  assert.strictEqual(git(dir, 'status', '--porcelain'), '');
});
