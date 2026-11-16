'use strict';
// The explainer runner's modes (bw-aweq adds --review: film-review.mp4 beside film.mp4).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { parseArgs } = require('./run');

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
