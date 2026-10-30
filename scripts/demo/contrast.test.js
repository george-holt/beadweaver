'use strict';
// Tests for scripts/demo/contrast.js (bw-tzap.3): the WCAG ratio and the pixel-window measurement.
const test = require('node:test');
const assert = require('node:assert');
const { contrastRatio, measure, modeColour, MIN_RATIO } = require('./contrast');

test('black on white is 21:1 and identical colours are 1:1', () => {
  assert.strictEqual(Math.round(contrastRatio([0, 0, 0], [255, 255, 255]) * 100) / 100, 21);
  assert.strictEqual(contrastRatio([10, 20, 30], [10, 20, 30]), 1);
});

test('the ratio is symmetric', () => {
  assert.strictEqual(contrastRatio([119, 119, 119], [255, 255, 255]), contrastRatio([255, 255, 255], [119, 119, 119]));
});

test('#777 on white is the textbook 4.48:1', () => {
  assert.strictEqual(contrastRatio([119, 119, 119], [255, 255, 255]).toFixed(2), '4.48');
});

test('modeColour picks the most common pixel', () => {
  assert.deepStrictEqual(modeColour([[1, 1, 1], [9, 9, 9], [9, 9, 9]]), [9, 9, 9]);
});

test('measure finds the line as the extreme pixel against the window background', () => {
  const bg = [24, 24, 24];
  const window = [bg, bg, bg, bg, [60, 60, 60], [132, 132, 132], bg];
  const m = measure(window);
  assert.deepStrictEqual(m.line, [132, 132, 132]);
  assert.deepStrictEqual(m.background, bg);
  assert.ok(m.ratio >= MIN_RATIO);
});

test('measure uses a given background and reports a faint line below 3:1', () => {
  const m = measure([[248, 248, 248], [235, 235, 235]], [248, 248, 248]);
  assert.deepStrictEqual(m.line, [235, 235, 235]);
  assert.ok(m.ratio < MIN_RATIO);
});
