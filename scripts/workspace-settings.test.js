'use strict';
// Run: node --test scripts/workspace-settings.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('./workspace-settings.js');

function ws(settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-wsset-'));
  if (settings !== undefined) {
    fs.mkdirSync(path.join(dir, '.vscode'));
    fs.writeFileSync(path.join(dir, '.vscode', 'settings.json'), settings);
  }
  return dir;
}

test('a workspace with a sessionCommand override is refused, naming the file', () => {
  const dir = ws('{ // survival\n "beadweaver.lite.sessionCommand": "node sleeper.js {id}" }');
  try {
    assert.throws(() => assertNoSessionCommandOverride(dir), (e) => e.message.includes(path.join(dir, '.vscode', 'settings.json')) && /sessionCommand/.test(e.message));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no settings file, or one without the override, passes', () => {
  for (const s of [undefined, '{ "editor.tabSize": 2 }']) {
    const dir = ws(s);
    try {
      assertNoSessionCommandOverride(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
