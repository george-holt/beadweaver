'use strict';
// Run: node --test scripts/check-state-colours.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { usesIn, scan, tableTokens } = require('./check-state-colours.js');

test('a theme colour in CSS or a ThemeColor string is found, and chrome colours are not', () => {
  const css = '.a { color: var(--vscode-charts-orange); border-color: var(--vscode-focusBorder); background: var(--vscode-testing-iconPassed); }';
  assert.deepStrictEqual(usesIn(css).map((u) => u.token), ['charts.orange', 'testing.iconPassed']);
  const ts = "const c = new vscode.ThemeColor('charts.red'); const d = new vscode.ThemeColor('foreground');";
  assert.deepStrictEqual(usesIn(ts).map((u) => u.token), ['charts.red']);
});

test('a comment line naming a token is not a use', () => {
  assert.deepStrictEqual(usesIn('/* --vscode-charts-green */\n// charts.green\n * errorForeground'), []);
});

test('a token outside the table is a stray; a table token and an Engine alert variant are not', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-statecolours-'));
  fs.mkdirSync(path.join(dir, 'webview'));
  fs.writeFileSync(
    path.join(dir, 'webview', 'a.css'),
    '.x { color: var(--vscode-charts-orange); }\n.y { color: var(--vscode-charts-pink); }\n.z { background: var(--vscode-editorWarning-background); }\n',
  );
  const { uses, strays } = scan(['webview'], dir);
  assert.strictEqual(uses, 3);
  assert.deepStrictEqual(strays, ['webview/a.css:2: charts.pink is not in the State colours table']);
});

test('the table is read from stateColours.ts: sixteen rows, one token each', () => {
  const tokens = tableTokens();
  assert.strictEqual(tokens.length, 16);
  assert.strictEqual(new Set(tokens).size, tokens.length);
});

test('the shipped webview/, src/views/ and src/dispatch/model/ use only table colours', () => {
  const { uses, strays } = scan();
  assert.deepStrictEqual(strays, []);
  assert.ok(uses > 0);
});
