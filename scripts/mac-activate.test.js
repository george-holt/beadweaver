'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { appBundleOf, keepFrontmost } = require('./mac-activate.js');

test('appBundleOf finds the .app folder, spaces and all', () => {
  assert.strictEqual(appBundleOf('/w/.vscode-test/vscode-darwin-arm64-1.150.0/Visual Studio Code.app/Contents/MacOS/Code'), '/w/.vscode-test/vscode-darwin-arm64-1.150.0/Visual Studio Code.app');
  assert.strictEqual(appBundleOf('/usr/bin/code'), undefined);
});

test('keepFrontmost does nothing off macOS', () => {
  const calls = [];
  const stop = keepFrontmost('/a/Code.app/Contents/MacOS/Code', { platform: 'linux', run: (...a) => calls.push(a) });
  stop();
  assert.deepStrictEqual(calls, []);
});

test('keepFrontmost opens the bundle at once on macOS, and stop ends it', () => {
  const calls = [];
  const stop = keepFrontmost('/a/Visual Studio Code.app/Contents/MacOS/Code', { platform: 'darwin', everyMs: 5, run: (cmd, args) => calls.push([cmd, args]) });
  assert.deepStrictEqual(calls[0], ['/usr/bin/open', ['-a', '/a/Visual Studio Code.app']]);
  stop();
});
