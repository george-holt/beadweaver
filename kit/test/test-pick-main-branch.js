#!/usr/bin/env node
'use strict';

/*
 * The main-branch decision with no git and no filesystem (kit/hooks/lib/main-branch.js pickMainBranch, bw-ktag):
 * facts in, branch name out. The reader that gathers the facts from real git is covered by test-main-branch.js
 * (integration tier).
 *
 *   node kit/test/test-pick-main-branch.js
 */

const assert = require('assert');
const path = require('path');
const { pickMainBranch } = require(path.resolve(__dirname, '..', 'hooks', 'lib', 'main-branch.js'));

const refs = (...names) => new Set(names);
const pick = (originHead, existing) => pickMainBranch(originHead, (ref) => existing.has(ref));

const table = [
  ['only main', null, refs('refs/heads/main'), 'main'],
  ['only master', null, refs('refs/heads/master'), 'master'],
  ['neither main nor master', null, refs('refs/heads/trunk'), null],
  ['no refs at all', null, refs(), null],
  ['both, no origin/HEAD: main first', null, refs('refs/heads/main', 'refs/heads/master'), 'main'],
  ['origin/HEAD wins over both locals', 'master', refs('refs/heads/main', 'refs/heads/master'), 'master'],
  ['origin/HEAD names a non-standard branch', 'trunk', refs('refs/heads/trunk'), 'trunk'],
  ['origin/HEAD branch exists only as a remote-tracking ref', 'master', refs('refs/remotes/origin/master', 'refs/heads/main'), 'master'],
  ['origin/HEAD names a branch that exists nowhere: falls back to the local probe', 'gone', refs('refs/heads/main'), 'main'],
  ['origin/HEAD dangling and no local main/master', 'gone', refs('refs/heads/trunk'), null],
];

let failed = 0;
for (const [name, head, existing, want] of table) {
  try {
    assert.strictEqual(pick(head, existing), want);
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}
if (failed > 0) process.exit(1);
console.log('all scenarios passed');
