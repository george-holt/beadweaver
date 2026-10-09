'use strict';
// Run: node --test scripts/demo/capture-settings.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildCaptureSettings } = require('./capture-settings');
const { lingerSeconds } = require('./fake-session');

test('capture settings run the scripted session, lingering, in place of claude, with two slots', () => {
  const s = buildCaptureSettings('C:/repo');
  assert.match(s['beadweaver.lite.sessionCommand'], /^node "C:\/repo\/scripts\/demo\/fake-session\.js" \{id\} --linger \d+; exit$/);
  assert.strictEqual(s['beadweaver.lite.maxSessions'], 2);
  assert.deepStrictEqual(s['beadweaver.lite.verifyCommands'], ['python -m pytest -q']);
});

test('lingerSeconds reads --linger, defaulting to 0 and ignoring junk', () => {
  assert.strictEqual(lingerSeconds(['demo-x']), 0);
  assert.strictEqual(lingerSeconds(['demo-x', '--linger', '12']), 12);
  assert.strictEqual(lingerSeconds(['demo-x', '--linger', 'abc']), 0);
  assert.strictEqual(lingerSeconds(['demo-x', '--linger']), 0);
});
