'use strict';
// Run: node --test scripts/decisions-merge-attr.test.js
//
// Guards the `.gitattributes` union-merge rule for append-only decision logs (bw-xxru,
// bw-vwgq.4): asserts every *.md under docs/decisions/ resolves merge=union, and that the
// curated docs/decisions.md does not. Fails red if a future move of the decision files drops
// them from the pattern again.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repoRoot = path.join(__dirname, '..');

function findMdFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return findMdFiles(p);
    return e.name.endsWith('.md') ? [p] : [];
  });
}

function mergeAttr(relPath) {
  const out = execFileSync('git', ['check-attr', 'merge', '--', relPath], { cwd: repoRoot, encoding: 'utf8' });
  // "<path>: merge: <value>"
  return out.trim().split(': merge: ')[1];
}

test('every *.md under docs/decisions/ resolves merge=union', () => {
  const dir = path.join(repoRoot, 'docs', 'decisions');
  const files = findMdFiles(dir)
    .map((p) => path.relative(repoRoot, p).replace(/\\/g, '/'))
    .sort();
  assert.ok(files.length > 0, 'expected at least one decision log file under docs/decisions/');
  const notUnion = files.filter((f) => mergeAttr(f) !== 'union');
  console.log(`checked ${files.length} file(s) under docs/decisions/: ${files.join(', ')}`);
  assert.deepStrictEqual(notUnion, [], `expected merge=union for every file under docs/decisions/, but not set for: ${notUnion.join(', ')}`);
});

test('docs/decisions.md (curated reference) does not resolve merge=union', () => {
  const attr = mergeAttr('docs/decisions.md');
  console.log(`docs/decisions.md merge attribute: ${attr}`);
  assert.notStrictEqual(attr, 'union', 'docs/decisions.md is a curated reference, not an append-only log, and must not be union-merged');
});
