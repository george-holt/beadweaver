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
