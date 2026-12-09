'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { assertIsolated, pipeName, THEMES, renderAx, describeFocus, FOCUS_PROBE } =require('./window.js');

const TMP = path.join(os.tmpdir(), 'bw-ui-review-test-root');
const ok = { workspace: path.join(TMP, 'bw-demo-ab12', 'bw-demo'), home: path.join(TMP, 'bw-ui-review-home-x') };
const refuses = (over, re) => assert.throws(() => assertIsolated({ ...ok, ...over }, { tmpRoot: TMP }), re);

test('accepts a workspace and home under the run temp root', () => {
  assert.doesNotThrow(() => assertIsolated(ok, { tmpRoot: TMP }));
});

test('refuses the live .beads store', () => {
  // A drive-letter path is absolute only on Windows; on Linux "Z:\..." is a relative name under the repo root.
  const live = process.platform === 'win32' ? 'Z:\\beadweaver.beads' : '/home/user/beadweaver.beads';
  refuses({ workspace: live }, /live \.beads/);
  refuses({ workspace: path.join(TMP, 'x', '.beads') }, /live \.beads/);
});

test('refuses ~/source/bw-demo', () => {
  refuses({ workspace: path.join(os.homedir(), 'source', 'bw-demo') }, /bw-demo/);
});

test('refuses the bw-snapshot folder', () => {
  refuses({ workspace: path.join(os.homedir(), 'source', 'bw-snapshot') }, /bw-snapshot/);
});

test('refuses the repo root', () => {
  refuses({ workspace: path.resolve(__dirname, '..', '..') }, /repo root/);
});

test('refuses a BEADWEAVER_HOME that is not a scratch dir', () => {
  refuses({ home: path.join(os.homedir(), '.beadweaver') }, /BEADWEAVER_HOME/);
  refuses({ home: os.tmpdir() }, /BEADWEAVER_HOME/);
});

test('refuses a workspace outside the temp root even if it looks like a demo', () => {
  refuses({ workspace: path.join(os.homedir(), 'elsewhere', 'bw-demo') }, /not under/);
});

test('theme names map to the default VS Code themes', () => {
  assert.deepStrictEqual(THEMES, { dark: 'Default Dark Modern', light: 'Default Light Modern', hc: 'Default High Contrast' });
});

test('keyEvents maps a key name to trusted CDP key events (bw-nuym AC2)', () => {
  const { keyEvents } = require('./window.js');
  const tab = keyEvents('Tab');
  assert.deepStrictEqual(tab.map((e) => e.type), ['rawKeyDown', 'keyUp']);
  assert.strictEqual(tab[0].key, 'Tab');
  assert.strictEqual(tab[0].windowsVirtualKeyCode, 9);
  assert.strictEqual(keyEvents('ArrowDown')[0].windowsVirtualKeyCode, 40);
  assert.strictEqual(keyEvents('ArrowDown')[0].code, 'ArrowDown');
  const enter = keyEvents('Enter');
  assert.deepStrictEqual(enter.map((e) => e.type), ['keyDown', 'keyUp']);
  assert.strictEqual(enter[0].text, '\r');
  const shiftTab = keyEvents('Shift+Tab');
  assert.strictEqual(shiftTab[0].modifiers, 8);
  assert.strictEqual(shiftTab[0].key, 'Tab');
  const a = keyEvents('a');
  assert.deepStrictEqual(a.map((e) => e.type), ['keyDown', 'keyUp']);
  assert.strictEqual(a[0].text, 'a');
  assert.throws(() => keyEvents('Hyperspace'), /unknown key "Hyperspace".*Tab/);
});

test('renderAx marks the node whose accessibility properties say focused', () => {
  const prop = (v) => [{ name: 'focused', value: { type: 'booleanOrUndefined', value: v } }];
  const nodes = [
    { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2', '3'] },
    { nodeId: '2', role: { value: 'button' }, name: { value: 'Add an entry' }, properties: prop(true) },
    { nodeId: '3', role: { value: 'button' }, name: { value: 'Save' }, properties: prop(false) },
  ];
  assert.strictEqual(renderAx(nodes), 'button "Add an entry" [focused]\nbutton "Save"');
});

test('describeFocus names the role and name, and says when focus is outside the webview', () => {
  assert.strictEqual(describeFocus({ inWebview: true, tag: 'button', role: 'button', name: 'Add an entry' }), 'button "Add an entry" <button>');
  assert.match(describeFocus({ inWebview: false, where: 'focus is in the workbench, not the webview', tag: 'button', role: 'button', name: 'Save' }), /^outside the webview \(focus is in the workbench.*active element is button "Save"/);
  assert.match(describeFocus({ inWebview: true, tag: 'body' }), /no element/);
  assert.match(describeFocus({ error: 'boom' }), /^unknown \(boom\)/);
});

/** Runs the page-side probe against a stand-in document whose focused element is `el`. */
function probe(el, hasFocus = true, webview = true) {
  const doc = { hasFocus: () => hasFocus, activeElement: el };
  return new Function('document', `return ${FOCUS_PROBE('document', webview)};`)(doc);
}
const control = (tagName, attrs = {}, extra = {}) => ({ tagName, getAttribute: (k) => attrs[k] ?? null, innerText: '', value: '', ...extra });

test('the focus probe reports the focused control of the gate editor by role and name', () => {
  const add = control('BUTTON', {}, { innerText: 'Add an entry' });
  assert.strictEqual(probe(add).inWebview, true);
  assert.deepStrictEqual([probe(add).tag, probe(add).role, probe(add).name], ['button', 'button', 'Add an entry']);
  const sample = control('INPUT', { 'aria-label': 'Sample: review 1 in N' }, { type: 'number' });
  assert.deepStrictEqual([probe(sample).tag, probe(sample).role, probe(sample).name], ['input', 'spinbutton', 'Sample: review 1 in N']);
  assert.strictEqual(describeFocus(probe(add)), 'button "Add an entry" <button>');
});

test('the focus probe says focus is outside the webview when the captured document lacks it', () => {
  const r = probe(control('BUTTON', {}, { innerText: 'Save' }), false);
  assert.strictEqual(r.inWebview, false);
  assert.match(describeFocus(r), /^outside the webview/);
});

test('pipe name carries the run id', () => {
  assert.match(pipeName('abc123', 'win32'), /^\\\\\.\\pipe\\bw-ui-review-abc123$/);
  assert.match(pipeName('abc123', 'linux'), /bw-ui-review-abc123\.sock$/);
});
