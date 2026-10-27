'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { matchingHooks, runPreToolUseHooks } = require('./run-hooks.js');
const { installPolicyKit } = require('./fixtures.js');
const { removeDir } = require('../../temp-workspace.js');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** A repo with the kit installed and force-push opted in, committed: what promo shot 8 seeds (bw-vzhd.22). */
function policyRepo() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'promo-hooks-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'root');
  installPolicyKit(dir, ['force-push']);
  return dir;
}

test('matchingHooks: a matcher is a regex over the whole tool name, and an empty matcher matches every tool', () => {
  const settings = {
    hooks: {
      PreToolUse: [
        { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'a' }] },
        { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'b' }] },
        { matcher: '', hooks: [{ type: 'command', command: 'c', timeout: 7 }] },
        { matcher: 'Bas', hooks: [{ type: 'command', command: 'd' }] },
      ],
    },
  };
  assert.deepStrictEqual(matchingHooks(settings, 'Bash').map((h) => h.command), ['a', 'c']);
  assert.strictEqual(matchingHooks(settings, 'Bash')[1].timeout, 7);
});

test("runPreToolUseHooks: the workspace's own forbidden-actions-guard denies a force-push, through its configured hook command", () => {
  const dir = policyRepo();
  try {
    const r = runPreToolUseHooks({ projectDir: dir, command: 'git push --force origin main' });
    assert.strictEqual(r.denied, true, JSON.stringify(r));
    assert.match(r.reason, /Force-pushing is forbidden here/);
    assert.match(r.reason, /\[rule:forbidden-actions-guard\/force-push kit:/);
    assert.match(r.hook, /run\.js" forbidden-actions-guard$/);
  } finally {
    removeDir(dir); // retries: on Windows a just-exited hook process can hold the folder for a moment (EBUSY)
  }
});

test('runPreToolUseHooks: an ordinary command is not denied', () => {
  const dir = policyRepo();
  try {
    assert.strictEqual(runPreToolUseHooks({ projectDir: dir, command: 'git status' }).denied, false);
  } finally {
    removeDir(dir); // retries: on Windows a just-exited hook process can hold the folder for a moment (EBUSY)
  }
});
