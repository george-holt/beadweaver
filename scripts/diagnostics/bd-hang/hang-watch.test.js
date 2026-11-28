'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ownedTree, hungBds } = require('./hang-watch.js');

const p = (pid, ppid, name, createdMs = 0) => ({ pid, ppid, name, cmd: '', createdMs });

test('ownedTree: descendants of a root, and orphans of a dead owned parent, but nothing else', () => {
  const procs = [p(1, 0, 'Code.exe'), p(2, 1, 'cmd.exe'), p(3, 2, 'bd.exe'), p(9, 0, 'bd.exe'), p(10, 9, 'bd.exe'), p(20, 99, 'bd.exe')];
  assert.deepStrictEqual(ownedTree(procs, [1]).map((x) => x.pid), [1, 2, 3]);
  // the owned cmd (pid 2) died: its orphan bd (pid 5) still names it as its parent
  assert.deepStrictEqual(ownedTree([p(5, 2, 'bd.exe')], [], new Set([2])).map((x) => x.pid), [5]);
});

test('hungBds: only bd.exe older than the limit, oldest first', () => {
  const tree = [p(1, 0, 'Code.exe', 0), p(2, 1, 'bd.exe', 70_000), p(3, 1, 'bd.exe', 10_000), p(4, 1, 'bd.exe', 99_500), p(5, 1, 'node.exe', 0)];
  assert.deepStrictEqual(hungBds(tree, 100_000, 20_000).map((x) => x.pid), [3, 2]);
});
