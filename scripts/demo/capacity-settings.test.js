'use strict';
// Run: node --test scripts/demo/capacity-settings.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildCapacitySettings } = require('./capacity-settings');

test('capacity settings cap sessions at 1 and run the scripted session in place of claude', () => {
  const s = buildCapacitySettings('C:/repo', 'C:/repo/.demo-vscode');
  assert.match(s['beadweaver.lite.sessionCommand'], /^node "C:\/repo\/scripts\/demo\/fake-session\.js" \{id\} --linger \d+ /);
  assert.strictEqual(s['beadweaver.lite.maxSessions'], 1);
  assert.deepStrictEqual(s['beadweaver.lite.verifyCommands'], ['python -m pytest -q']);
});

test('the session command is cmd.exe-safe and logs its output under this run\'s own directory', () => {
  const cmd = buildCapacitySettings('C:/repo', 'C:/repo/.demo-vscode')['beadweaver.lite.sessionCommand'];
  assert.match(cmd, / >> "C:\/repo\/\.demo-vscode\/session-\{id\}\.log" 2>&1$/);
  assert.doesNotMatch(cmd, /;|Tee-Object|\| /, 'no PowerShell-only syntax');
});

test('the linger seconds are configurable, defaulting to 20', () => {
  assert.match(buildCapacitySettings('C:/repo', 'C:/repo/log')['beadweaver.lite.sessionCommand'], /--linger 20 /);
  assert.match(buildCapacitySettings('C:/repo', 'C:/repo/log', 5)['beadweaver.lite.sessionCommand'], /--linger 5 /);
});
