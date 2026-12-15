'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { boxOf, unionOf, edgesOf, fillOf, pictureArea, sampleTimes, filmStarts, SAMPLES } = require('./subject');

/** A w x h gray frame of background 20 with a block of 200s from (x0, y0) to (x1, y1), drawn as dotted rows so it is not a rule. */
function frame(w, h, [x0, y0, x1, y1]) {
  const g = new Uint8Array(w * h).fill(20);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if ((x + y) % 2 === 0) g[y * w + x] = 200;
  return g;
}

test('boxOf finds the content of a frame as shares of it', () => {
  const b = boxOf(frame(100, 50, [20, 10, 60, 30]), 100, 50);
  assert.ok(Math.abs(b.left - 0.2) < 0.05 && Math.abs(b.right - 0.6) < 0.05);
  assert.ok(Math.abs(b.top - 0.2) < 0.06 && Math.abs(b.bottom - 0.6) < 0.06);
});

test('boxOf returns null for an empty frame and ignores a masked corner', () => {
  assert.strictEqual(boxOf(new Uint8Array(100 * 50).fill(20), 100, 50), null);
  const g = frame(100, 50, [70, 0, 100, 10]);
  assert.strictEqual(boxOf(g, 100, 50, { mask: { left: 0.69, top: 0, right: 1, bottom: 0.21 } }), null);
});

test('boxOf drops a long border rule so it does not stretch the subject to the frame', () => {
  const g = frame(100, 50, [30, 15, 50, 30]);
  for (let x = 0; x < 100; x++) g[x] = 220; // a full-width rule across the top
  const b = boxOf(g, 100, 50);
  assert.ok(b.top > 0.1 && fillOf(b) < 0.4);
});

test('unionOf boxes the boxes, ignoring nulls, and fillOf is the width share', () => {
  const u = unionOf([{ left: 0.2, top: 0.2, right: 0.4, bottom: 0.5 }, null, { left: 0.1, top: 0.3, right: 0.3, bottom: 0.9 }]);
  assert.deepStrictEqual(u, { left: 0.1, top: 0.2, right: 0.4, bottom: 0.9 });
  assert.ok(Math.abs(fillOf(u) - 0.3) < 1e-9);
  assert.strictEqual(unionOf([null]), null);
  assert.strictEqual(fillOf(null), 0);
});

test('edgesOf says which edges the content reaches, so cut text before and after can be compared', () => {
  assert.deepStrictEqual(edgesOf({ left: 0, top: 0.1, right: 1, bottom: 0.9 }), { left: true, top: false, right: true, bottom: false });
  assert.deepStrictEqual(edgesOf(null), { left: false, top: false, right: false, bottom: false });
});

test('pictureArea sits under the strip when there is one', () => {
  assert.ok(pictureArea(true).y > 0 && pictureArea(false).y === 0);
  assert.ok(pictureArea(true).height < pictureArea(false).height);
});

test('filmStarts moves each segment earlier by the crossfades up to and including it', () => {
  const s = filmStarts([{ start: 0 }, { start: 10, crossfade: 0.7 }, { start: 20 }, { start: 30, crossfade: 0.7 }]);
  assert.deepStrictEqual(s.map((n) => Math.round(n * 10) / 10), [0, 9.3, 19.3, 28.6]);
});

test('sampleTimes spreads samples inside a segment after its settle time, and a short one is sampled at its middle', () => {
  const t = sampleTimes({ start: 100, duration: 10 });
  assert.strictEqual(t.length, SAMPLES);
  assert.ok(t[0] >= 100 && t.at(-1) <= 110);
  assert.deepStrictEqual(sampleTimes({ start: 50, duration: 0.2 }), [50.1]);
});
