'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' });
}

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-runner-setup-'));
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'root');
  return dir;
}

const commits = (dir) => Number(git(dir, 'rev-list', '--count', 'HEAD').trim());

// bw-rshu: bw-jbdn's createDemoWorkspace commits the shipped commands into the seed baseline, so each runner's own
// commitDispatchCommand then finds nothing to commit -- which must not fail the runner's setup.
for (const runner of ['run-flagship-demo.js', 'run-merge-cleanup-demo.js', 'run-review-demo.js']) {
  const { commitDispatchCommand } = require(path.join(__dirname, runner));

  test(`${runner}: commitDispatchCommand commits /bw-dispatch into a workspace that lacks it`, () => {
    const dir = repo();
    commitDispatchCommand(dir);
    assert.strictEqual(commits(dir), 2);
    assert.strictEqual(git(dir, 'status', '--porcelain'), '');
  });

  test(`${runner}: commitDispatchCommand is a no-op when the seed baseline already has /bw-dispatch`, () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, '.claude', 'commands'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(dir, '.claude', 'commands', 'bw-dispatch.md'));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'baseline with commands');
    assert.doesNotThrow(() => commitDispatchCommand(dir));
    assert.strictEqual(commits(dir), 2);
  });
}
