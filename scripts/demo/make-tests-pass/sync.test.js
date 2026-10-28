'use strict';

// Lining the keyboard track up with the picture (bw-vqgf): the capture's recorded start time runs ~0.2s ahead of its
// first frame (ffmpeg's grab starting up), so the first typed glyph is found in the frames themselves.

const test = require('node:test');
const assert = require('node:assert');
const { firstChange } = require('./sync');

const W = 8;
const H = 4;
/** `n` grey frames, all alike except that from frame `at` on a few pixels light up (a glyph appearing). */
function frames(n, at, { noise = 0 } = {}) {
  const buf = Buffer.alloc(n * W * H, 30);
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < W * H; i++) buf[f * W * H + i] += (f * 7 + i * 13) % (noise + 1);
    if (f >= at) for (const i of [9, 10, 17, 18]) buf[f * W * H + i] = 220;
  }
  return buf;
}

test('the first frame that differs from the one before is where the glyph appeared', () => {
  const t = firstChange(frames(30, 12), { width: W, height: H, fps: 30, start: 2 });
  assert.strictEqual(t, 2 + 12 / 30);
});

test('encoder noise is not a change', () => {
  const t = firstChange(frames(30, 20, { noise: 3 }), { width: W, height: H, fps: 30, start: 0 });
  assert.strictEqual(t, 20 / 30);
});

test('no change in the window is an error, not a guess', () => {
  assert.throws(() => firstChange(frames(10, 99), { width: W, height: H, fps: 30, start: 0 }), /no change/);
});

test('keys are placed so the first sounds half a frame before its glyph is first seen, the rest at their logged spacing', () => {
  const { alignKeys } = require('./sync');
  const keys = [{ t: 2.0, key: 'm' }, { t: 2.08, key: 'a', loud: false }, { t: 2.5, key: 'Enter' }];
  const out = alignKeys(keys, 2.2, 30);
  const first = 2.2 - 1 / 60;
  assert.deepStrictEqual(out.map((k) => +k.t.toFixed(6)), [first, first + 0.08, first + 0.5].map((v) => +v.toFixed(6)));
  assert.deepStrictEqual(out.map((k) => k.key), ['m', 'a', 'Enter']);
});
