'use strict';
// Run: node --test scripts/public-repo-files.test.js
// bw-vbsy.10: a visitor to the public repo can find how to report a problem, how to report a security issue,
// and that pull requests are not yet accepted.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('CONTRIBUTING.md, SECURITY.md and a GitHub issue template exist', () => {
  for (const rel of ['CONTRIBUTING.md', 'SECURITY.md', '.github/ISSUE_TEMPLATE/bug_report.md']) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} is missing`);
  }
});

test('the README links to CONTRIBUTING.md, SECURITY.md and the issue template', () => {
  const readme = read('README.md');
  assert.match(readme, /\]\(CONTRIBUTING\.md\)/);
  assert.match(readme, /\]\(SECURITY\.md\)/);
  assert.match(readme, /\]\(\.github\/ISSUE_TEMPLATE\/bug_report\.md\)/);
});

test('CONTRIBUTING.md welcomes issues and says pull requests are not yet accepted', () => {
  const text = read('CONTRIBUTING.md');
  assert.match(text, /issues are welcome/i);
  assert.match(text, /pull requests are not (yet )?accepted/i);
});

test('SECURITY.md says how to report privately', () => {
  assert.match(read('SECURITY.md'), /private/i);
  assert.match(read('SECURITY.md'), /security\/advisories\/new/);
});

test('the issue template asks for the Beadweaver, VS Code and bd versions and what was seen', () => {
  const text = read('.github/ISSUE_TEMPLATE/bug_report.md');
  assert.match(text, /Beadweaver version/i);
  assert.match(text, /VS Code version/i);
  assert.match(text, /bd version/i);
  assert.match(text, /what (you|the user) saw/i);
});

test('the README does not say the repository is private or point at this machine', () => {
  const readme = read('README.md');
  assert.doesNotMatch(readme, /repository is\s+private/i);
  assert.doesNotMatch(readme, /[A-Za-z]:\\|\/Users\/|\/home\//);
});
