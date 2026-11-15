'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { excerpt, focusLine, visibleText, renderReadme } = require('./run-ui-review-gates-demo.js');

test('focusLine reads the line under "# focus"', () => {
  assert.equal(focusLine('shown\n# focus\nbutton "Save"\n\n# accessibility tree\n'), 'button "Save"');
  assert.equal(focusLine('no focus section'), undefined);
});

test('visibleText drops everything before the visible-text section', () => {
  assert.equal(visibleText('# focus\nx\n# visible text\nhello'), '# visible text\nhello');
  assert.equal(visibleText('plain'), 'plain');
});

test('excerpt keeps matching lines, trimmed, up to the limit', () => {
  assert.equal(excerpt('  a1\nb\n a2 \na3', /^a/, 2), 'a1\na2');
});

test('renderReadme names the bead each step demonstrates and what the script checked', () => {
  const md = renderReadme([{ n: 1, slug: 's', title: 'T', bead: 'bw-ygby', call: 'show()', captures: ['01-s.png'], text: 'x', checks: ['it reached Closed'] }]);
  assert.match(md, /Demonstrates: bw-ygby/);
  assert.match(md, /!\[T: 01-s\.png\]\(captures\/01-s\.png\)/);
  assert.match(md, /- it reached Closed/);
});
