'use strict';
// Run: node --test scripts/demo/window-settings.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { buildWindowSettings } = require('./window-settings');
const { sessionFacts } = require('./fake-session');

test('window settings: scripted session with session id, linger and a per-session log; reconciler grace as given', () => {
  // Paths are built with the platform's separator, so the inputs are too ("C:\\repo" is one odd folder name on Linux).
  const root = ['C:', 'repo'].join(path.sep);
  const logs = ['C:', 'logs'].join(path.sep);
  const s = buildWindowSettings(root, logs, { linger: 12, graceSeconds: 7 });
  assert.strictEqual(
    s['beadweaver.lite.sessionCommand'],
    'node "C:/repo/scripts/demo/fake-session.js" {id} --session-id {session} --linger 12 >> "C:/logs/session-{id}.log" 2>&1',
  );
  assert.strictEqual(s['beadweaver.lite.reconcileGraceSeconds'], 7);
  assert.deepStrictEqual(s['beadweaver.lite.verifyCommands'], ['python -m pytest -q']);
  assert.doesNotMatch(s['beadweaver.lite.sessionCommand'], /;|\| /, 'plain cmd.exe and PowerShell compatible');
});

test('the scripted session reports its pid and session id so a harness can find the process and check the id', () => {
  assert.strictEqual(sessionFacts(['demo-x', '--session-id', 'abc-123'], 4242), '[scripted session] demo-x: pid 4242, session abc-123');
  assert.strictEqual(sessionFacts(['demo-x'], 4242), '[scripted session] demo-x: pid 4242, session (none)');
});
