'use strict';
// Run: node --test scripts/demo/fake-terminal-session.test.js
const test = require('node:test');
const assert = require('node:assert');
const { toolList, ruleCovers } = require('./fake-terminal-session');

test('toolList extracts the quoted rules between a flag and the next --flag', () => {
  const flags = ['--permission-mode', 'manual', '--allowedTools', 'Read', 'Bash(git status:*)', '--disallowedTools', 'Bash(git push:*)', 'PowerShell(git push:*)', '--setting-sources', 'project,local'];
  assert.deepStrictEqual(toolList(flags, '--allowedTools'), ['Read', 'Bash(git status:*)']);
  assert.deepStrictEqual(toolList(flags, '--disallowedTools'), ['Bash(git push:*)', 'PowerShell(git push:*)']);
  assert.deepStrictEqual(toolList(flags, '--mcp-config'), []);
});

test('ruleCovers matches the Bash(<cmd>:*) and Bash(<cmd> *) rule shapes permissions.ts emits', () => {
  assert.ok(ruleCovers('Bash(git status:*)', 'git status'));
  assert.ok(ruleCovers('Bash(git status:*)', 'git status --porcelain'));
  assert.ok(!ruleCovers('Bash(git status:*)', 'git status-like-but-different'));
  assert.ok(ruleCovers('Bash(git push:*)', 'git push origin bead/demo-shout'));
  assert.ok(ruleCovers('PowerShell(git push:*)', 'git push origin main'));
  assert.ok(ruleCovers('Bash(npm *)', 'npm test'));
  assert.ok(ruleCovers('Bash(npm)', 'npm'));
  assert.ok(!ruleCovers('Read', 'git status'), 'a rule with no Bash()/PowerShell() body covers nothing');
  assert.ok(!ruleCovers('Bash(git commit:*)', 'git push origin main'));
});

// bw-vzhd.22 promo shot 8: the forbidden command is judged by the workspace's own PreToolUse guards, never run.
test("attemptForbidden prints the tool call and the real guard's denial, and refuses to pretend when nothing denies", () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const { attemptForbidden } = require('./fake-terminal-session');
  const { installPolicyKit } = require('./promo/fixtures');
  const { removeDir } = require('../temp-workspace');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fake-forbidden-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: dir, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'root');
    assert.throws(() => attemptForbidden(dir, 'git push --force origin main', () => {}), /no PreToolUse hook denied/);
    installPolicyKit(dir, ['force-push']);
    const lines = [];
    attemptForbidden(dir, 'git push --force origin main', (s) => lines.push(s));
    assert.ok(lines.includes('● Bash(git push --force origin main)'), lines.join('\n'));
    assert.ok(lines.some((l) => /^ {2}⎿ {2}PreToolUse:Bash hook denied this tool: Force-pushing is forbidden here/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /\[rule:forbidden-actions-guard\/force-push kit:/.test(l)), lines.join('\n'));
  } finally {
    removeDir(dir); // retries: on Windows a just-exited hook process can hold the folder for a moment (EBUSY)
  }
});
