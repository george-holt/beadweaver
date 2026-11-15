'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { assertIsolated, pipeName, THEMES } = require('./window.js');

const TMP = path.join(os.tmpdir(), 'bw-ui-review-test-root');
const ok = { workspace: path.join(TMP, 'bw-demo-ab12', 'bw-demo'), home: path.join(TMP, 'bw-ui-review-home-x') };
const refuses = (over, re) => assert.throws(() => assertIsolated({ ...ok, ...over }, { tmpRoot: TMP }), re);

test('accepts a workspace and home under the run temp root', () => {
  assert.doesNotThrow(() => assertIsolated(ok, { tmpRoot: TMP }));
});

test('refuses the live .beads store', () => {
  refuses({ workspace: 'Z:\\beadweaver.beads' }, /live \.beads/);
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

test('pipe name carries the run id', () => {
  assert.match(pipeName('abc123', 'win32'), /^\\\\\.\\pipe\\bw-ui-review-abc123$/);
  assert.match(pipeName('abc123', 'linux'), /bw-ui-review-abc123\.sock$/);
});
