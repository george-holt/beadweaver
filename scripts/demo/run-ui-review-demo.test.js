'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { redactImages, parseFixtureNames, renderReadme, THEMES } = require('./run-ui-review-demo.js');
const { FIXTURES } = require('../ui-review/fixtures/gates.js');

test('redactImages replaces each image block\'s data with the capture file name, in order', () => {
  const m = { result: { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'image', data: 'BBBB', mimeType: 'image/png' }, { type: 'text', text: 'hi' }] } };
  const r = redactImages(m, ['a.png', 'b.png']);
  assert.equal(r.result.content[0].data, '<file a.png>');
  assert.equal(r.result.content[1].data, '<file b.png>');
  assert.equal(r.result.content[2].text, 'hi');
  assert.equal(m.result.content[0].data, 'AAAA', 'the original is untouched');
});

test('parseFixtureNames finds every Gates fixture in the list_fixtures text', () => {
  const text = Object.entries(FIXTURES).map(([n, f]) => `${n}\n  ${f.story}`).join('\n\n');
  assert.deepEqual(parseFixtureNames(text), Object.keys(FIXTURES));
});

test('the demo covers dark, light and hc', () => {
  assert.deepEqual(THEMES, ['dark', 'light', 'hc']);
});

test('renderReadme leads with the problem and embeds each capture', () => {
  const md = renderReadme([{ n: 1, slug: 's', title: 'T', call: 'show()', captures: ['01-s.png'], text: 'screen: gates' }]);
  assert.match(md, /## The problem/);
  assert.match(md, /!\[T: 01-s\.png\]\(captures\/01-s\.png\)/);
  assert.match(md, /screen: gates/);
});
