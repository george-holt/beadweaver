'use strict';
// bw-dhns.1: the compare module on plain data (no git, no files).
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { compare } = require('../kit/hooks/lib/outside-changes.js');

const main = path.resolve('/repo');
const other = path.join(main, '.beads', 'worktrees', 'other');
const state = (checkouts, files = {}) => ({ checkouts, files });
const at = (head, status = {}) => ({ head, status });

test('a tracked file edited in the main checkout is listed; an unchanged dirty one is not', () => {
  const before = state({ [main]: at('a', { 'mine.txt': ' M:1' }) });
  const after = state({ [main]: at('a', { 'mine.txt': ' M:1', 'app.js': ' M:2' }) });
  assert.deepEqual(compare(before, after), [path.join(main, 'app.js')]);
});

test('a file that was already dirty and was written again is listed, as is one put back', () => {
  const before = state({ [main]: at('a', { 'again.txt': ' M:1', 'back.txt': ' M:1' }) });
  const after = state({ [main]: at('a', { 'again.txt': ' M:2' }) });
  assert.deepEqual(compare(before, after), [path.join(main, 'again.txt'), path.join(main, 'back.txt')]);
});

test('a commit the merge queue landed during the session is not listed; any other commit is', () => {
  const before = state({ [main]: at('a') });
  const after = state({ [main]: at('c') });
  const commits = { [main]: [{ sha: 'b', files: ['landed.js'] }, { sha: 'c', files: ['stray.js'] }] };
  assert.deepEqual(compare(before, after, { commits, landed: new Set(['b']) }), [path.join(main, 'stray.js')]);
});

test('a worktree whose own session was live is left out, one with no session is not', () => {
  const before = state({ [main]: at('a'), [other]: at('a') });
  const after = state({ [main]: at('a'), [other]: at('a', { 'x.js': '??:1' }) });
  assert.deepEqual(compare(before, after), [path.join(other, 'x.js')]);
  assert.deepEqual(compare(before, after, { live: [other] }), []);
});

test('a removed worktree is listed only when it had uncommitted changes', () => {
  const clean = state({ [main]: at('a'), [other]: at('a') });
  const dirty = state({ [main]: at('a'), [other]: at('a', { 'x.js': '??:1' }) });
  const after = state({ [main]: at('a') });
  assert.deepEqual(compare(clean, after), []);
  assert.deepEqual(compare(dirty, after), [`${other}/`]);
});

test('files outside the checkouts: added, changed and removed are listed', () => {
  const before = state({}, { '/h/a': '1', '/h/b': '1', '/h/c': '1' });
  const after = state({}, { '/h/a': '1', '/h/b': '2', '/h/d': '1' });
  assert.deepEqual(compare(before, after), ['/h/b', '/h/c', '/h/d']);
});
