'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { planTiles, covers } = require('./tiles.js');

test('a page shorter than the view is one tile', () => {
  assert.deepStrictEqual(planTiles(300, 800), [{ top: 0, height: 300 }]);
});

test('a tall page is tiled to its full scroll height, the last tile pulled back to the bottom', () => {
  const tiles = planTiles(2000, 800);
  assert.deepStrictEqual(tiles.map((t) => t.top), [0, 800, 1200]);
  assert.ok(covers(tiles, 2000));
});

test('coverage fails when a gap is left', () => {
  assert.ok(!covers([{ top: 0, height: 800 }, { top: 900, height: 800 }], 1700));
  assert.ok(!covers([{ top: 0, height: 800 }], 2000));
});
