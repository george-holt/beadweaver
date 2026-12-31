'use strict';

// node --test scripts/hermetic-run/first-run.test.js
// The parts of the first-run check that need no Claude Code: which screens a terminal's text shows, and what a watched
// session is given of the environment. The screen texts are what Claude Code 2.1.x printed (bw-rjhq).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { screensOn, sessionEnv, accessToken, firstRunStage } = require('./first-run.js');
const lib = require('./lib.js');

test('the trust prompt, the theme screen and the sign-in screen are each recognised through colour codes and cursor moves', () => {
  assert.deepStrictEqual(screensOn('\u001b[1m Trust this \u001b[0mrepository?\r\n C:/x/repo  Files here can run code without asking.'), ['trust']);
  assert.deepStrictEqual(screensOn('Do you trust the files in this folder?  Yes, I trust this folder'), ['trust']);
  assert.deepStrictEqual(screensOn("Let's get started.\n To change this later, run /theme\n ❯ Auto (match terminal)"), ['theme']);
  assert.deepStrictEqual(screensOn('Select login method:\n 1. Claude account with subscription'), ['sign-in']);
});

test('a session that reached its prompt shows no screen, whatever it says about sign-in or mentions in passing', () => {
  assert.deepStrictEqual(screensOn('❯ Reply with the word OK.\n ⏵⏵ auto mode on (shift+tab to cycle)  Not logged in · run /login'), []);
  assert.deepStrictEqual(screensOn(''), []);
});

test("a watched session gets the new config folder and nothing of a Claude Code session that runs the check", () => {
  const env = sessionEnv({ PATH: 'p', CLAUDE_CONFIG_DIR: 'old', CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 't', ANTHROPIC_API_KEY: 'k' }, 'new');
  assert.deepStrictEqual(env, { PATH: 'p', CLAUDE_CONFIG_DIR: 'new', DISABLE_AUTOUPDATER: '1' });
  assert.strictEqual(sessionEnv({}, 'new', 'tok').CLAUDE_CODE_OAUTH_TOKEN, 'tok', 'a sign-in is passed only when the caller gives one');
});

test('the sign-in token is read from a credentials file, and a missing or odd file gives none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-firstrun-test-'));
  try {
    const file = path.join(dir, '.credentials.json');
    assert.strictEqual(accessToken(file), undefined);
    fs.writeFileSync(file, '{not json');
    assert.strictEqual(accessToken(file), undefined);
    fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'abc' } }));
    assert.strictEqual(accessToken(file), 'abc');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('first-run is a stage the run drives itself, reported before the manual one', () => {
  const ids = lib.STAGES.map((s) => s.id);
  assert.ok(lib.AUTOMATED.includes('first-run'));
  assert.strictEqual(ids.indexOf('first-run'), ids.indexOf('real-session') - 1);
  assert.strictEqual(typeof firstRunStage, 'function');
});
