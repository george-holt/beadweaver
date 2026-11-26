'use strict';
// The explainer runner's modes (bw-aweq adds --review: film-review.mp4 beside film.mp4).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { parseArgs, nextTake } = require('./run');

function demoWith(layout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-nexttake-'));
  for (const [rel, content] of Object.entries(layout)) {
    const p = path.join(dir, rel);
    if (content === null) fs.mkdirSync(p, { recursive: true });
    else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
  }
  return dir;
}

test('nextTake: a take folder holding only empty folders does not consume its number (bw-kvgr)', () => {
  const dir = demoWith({ 'take-12/film.mp4': 'x', 'take-13/film-work': null });
  try {
    assert.strictEqual(nextTake(dir), path.join(dir, 'take-13'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('nextTake: a take with a recording in it, however deep, is used, and an empty one below it is skipped over', () => {
  const dir = demoWith({ 'take-1/terminals/part.mp4': 'x', 'take-2/film-work': null, 'take-3/film.mp4': 'x' });
  try {
    assert.strictEqual(nextTake(dir), path.join(dir, 'take-4'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('nextTake: starts at take-1 with no folder, and reuses an empty take-1', () => {
  const dir = demoWith({ 'take-1': null });
  try {
    assert.strictEqual(nextTake(dir), path.join(dir, 'take-1'));
    assert.strictEqual(nextTake(path.join(dir, 'missing')), path.join(dir, 'missing', 'take-1'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--assemble <take> --review assembles the take and writes its review film too', () => {
  assert.deepStrictEqual(parseArgs(['--assemble', 'take-5', '--review']), { mode: 'assemble', keep: false, take: path.resolve('take-5'), review: true });
});

test('--record --review records, assembles and writes the review film', () => {
  assert.deepStrictEqual(parseArgs(['--record', '--review']), { mode: 'record', keep: false, take: undefined, review: true });
});

test('--review <take> alone writes the review film from that take\'s film.mp4, assembling nothing', () => {
  assert.deepStrictEqual(parseArgs(['--review', 'take-5']), { mode: 'review', keep: false, take: path.resolve('take-5'), review: true });
});

test('without --review nothing changes: --assemble writes film.mp4 only', () => {
  assert.deepStrictEqual(parseArgs(['--assemble', 'take-5']), { mode: 'assemble', keep: false, take: path.resolve('take-5'), review: false });
});
