'use strict';
// Run: node --test scripts/check-tree-media.test.js  (bw-vbsy.5)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { check, trackedFiles } = require('./check-tree-media.js');

const run = (tree) => check(Object.keys(tree), (f) => tree[f]);

test('media that no page or test names, outside an allowed folder, is stray', () => {
  const { stray } = run({ 'docs/demos/bw-abcd/shot.png': '', 'docs/design/a.md': 'no pictures here' });
  assert.deepStrictEqual(stray, ['docs/demos/bw-abcd/shot.png']);
});

test('media a page links, relative to the page, is not stray', () => {
  const { stray, dead } = run({ 'docs/design/images/a.png': '', 'docs/design/a.md': '![a](images/a.png)' });
  assert.deepStrictEqual(stray, []);
  assert.deepStrictEqual(dead, []);
});

test('media a test or script names by its repo path is not stray', () => {
  const { stray } = run({ 'assets/x.wav': '', 'src/test/a.test.ts': "read('assets/x.wav')" });
  assert.deepStrictEqual(stray, []);
});

test('media in an allowed folder is kept without a page naming it', () => {
  const { stray } = run({ 'docs/demos/cold-open/stills/a.png': '', 'src/test/fixtures/b.svg': '', 'scripts/demo/make-tests-pass/samples/alpaca/press/SPACE.wav': '' });
  assert.deepStrictEqual(stray, []);
});

test('a bare file name in a page does not keep media with that name elsewhere in the tree', () => {
  const { stray } = run({ 'a/b/shot.png': '', 'docs/x.md': 'see shot.png' });
  assert.deepStrictEqual(stray, ['a/b/shot.png']);
});

test('a markdown image or html img whose file is not tracked is a dead link', () => {
  const { dead } = run({ 'docs/a.md': '![x](gone.png) and <img src="also-gone.jpg"> and [v](clip.mp4)' });
  assert.deepStrictEqual(dead.map((d) => d.link), ['gone.png', 'also-gone.jpg', 'clip.mp4']);
});

test('web links, data urls and links to non-media files are not image links to check', () => {
  const { dead } = run({ 'docs/a.md': '![x](https://example.com/a.png) ![y](data:image/png;base64,AAA) [z](other.md)' });
  assert.deepStrictEqual(dead, []);
});

test('an encoded space and an anchor still resolve to the tracked file', () => {
  const { dead } = run({ 'docs/my shot.png': '', 'docs/a.md': '![x](my%20shot.png#top)' });
  assert.deepStrictEqual(dead, []);
});

test('the Marketplace README, whose images vsce resolves from the repo root, may link them by repo path; no other page may', () => {
  const tree = { 'docs/images/marketplace/a.png': '', 'docs/marketplace/README.md': '![a](docs/images/marketplace/a.png) ![b](docs/images/marketplace/gone.png)', 'docs/other/README.md': '![a](docs/images/marketplace/a.png)' };
  const { dead } = run(tree);
  assert.deepStrictEqual(dead.map((d) => `${d.file}: ${d.link}`), ['docs/marketplace/README.md: docs/images/marketplace/gone.png', 'docs/other/README.md: docs/images/marketplace/a.png']);
});

test('this repo: no tracked media outside the allowed folders unless a page or test names it, and no dead image link', () => {
  const repo = path.resolve(__dirname, '..');
  const files = trackedFiles(repo);
  const { stray, dead } = check(files, (f) => {
    try {
      return fs.readFileSync(path.join(repo, f), 'utf8');
    } catch {
      return '';
    }
  });
  assert.deepStrictEqual(stray, [], `stray media:\n${stray.join('\n')}`);
  assert.deepStrictEqual(dead, [], `dead links:\n${dead.map((d) => `${d.file}: ${d.link}`).join('\n')}`);
});
