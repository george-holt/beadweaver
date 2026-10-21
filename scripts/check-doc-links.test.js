'use strict';
// Run: node --test scripts/check-doc-links.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, 'check-doc-links.js');

function makeDocsDir(files) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-doclinks-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function run(dir) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    return { status: 0, stdout };
  } catch (e) {
    return { status: e.status, stdout: e.stdout };
  }
}

test('a heading with a space on each side of a slash slugs with a hyphen for every space, matching GitHub', () => {
  // A same-file "#anchor" link is skipped by the checker, so the cross-file-anchor path (the one that
  // actually validates a slug) needs two files, same as every real broken link this bug produced.
  const dir = makeDocsDir({
    'page.md': '## Create / update / close\n',
    'link.md': 'See [link](page.md#create--update--close).\n',
  });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a broken link in the read-only decision archive is a warning, not a failure; elsewhere it still fails', () => {
  const dir = makeDocsDir({
    'decisions/archive/old.md': 'The tree ([gone.ts](../../../src/gone.ts)).\n',
  });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
    assert.match(stdout, /warning.*gone\.ts/);
    fs.writeFileSync(path.join(dir, 'live.md'), 'See [gone](../src/gone.ts).\n');
    assert.strictEqual(run(dir).status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a broken link is still reported (the checker is not a no-op)', () => {
  const dir = makeDocsDir({
    'page.md': '## A heading\n',
    'link.md': 'See [link](page.md#no-such-heading).\n',
  });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 1);
    assert.match(stdout, /no-such-heading/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
