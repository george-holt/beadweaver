'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cropRect, fillAfter, cropPath, MARGIN } = require('./crop');
const { stateAt } = require('./camera');

const CANVAS = { width: 3840, height: 1776, left: 0, top: 0 };

test('the crop keeps the view\'s shape: its width and height are the same share', () => {
  const r = cropRect([0.14, 0.22, 0.89, 0.74]);
  assert.ok(Math.abs(r.u1 - r.u0 - (r.v1 - r.v0)) < 1e-9);
});

test('a compact subject fills at least 80 percent of the cropped width (acceptance criterion 1)', () => {
  const box = [0.14, 0.22, 0.89, 0.74];
  assert.ok(fillAfter(box, cropRect(box)) >= 0.8);
});

test('the crop stays inside the view and holds the subject with a margin', () => {
  const box = [0.02, 0.02, 0.4, 0.3];
  const r = cropRect(box);
  assert.ok(r.u0 >= 0 && r.v0 >= 0 && r.u1 <= 1 && r.v1 <= 1);
  assert.ok(r.u0 <= box[0] + 1e-9 && r.v0 <= box[1] + 1e-9 && r.u1 >= box[2] - 1e-9 && r.v1 >= box[3] - 1e-9);
  assert.ok(MARGIN > 0);
});

test('a subject that already fills the view is not cropped past it, so no text is cut at a new edge', () => {
  const r = cropRect([0.01, 0.02, 0.99, 0.98]);
  assert.deepStrictEqual(r, { u0: 0, v0: 0, u1: 1, v1: 1 });
});

test('cropPath zooms each keyframe by the crop\'s width share and moves its centre', () => {
  const rect = { u0: 0.25, v0: 0.25, u1: 0.75, v1: 0.75 };
  const path = [{ t: -1, z: 1, cx: 1920, cy: 888 }, { t: 1e6, z: 1, cx: 1920, cy: 888 }];
  const out = cropPath(path, rect, CANVAS);
  assert.strictEqual(out[0].z, 2);
  assert.strictEqual(out[0].cx, 1920);
  assert.strictEqual(out.length, 2);
});

test('cropPath keeps the view inside the canvas and the zoom at one recorded pixel per film pixel', () => {
  const rect = { u0: 0, v0: 0, u1: 0.2, v1: 0.2 };
  const [k] = cropPath([{ t: 0, z: 1, cx: 1920, cy: 888 }], rect, CANVAS);
  assert.strictEqual(k.z, 2);
  assert.ok(k.cx - CANVAS.width / k.z / 2 >= 0 && k.cy - CANVAS.height / k.z / 2 >= 0);
});

test('the cropped view shows the crop: the subject\'s left edge lands where the crop starts', () => {
  const rect = cropRect([0.14, 0.22, 0.89, 0.74]);
  const [k] = cropPath([{ t: 0, z: 1.4, cx: 1920, cy: 888 }], rect, CANVAS);
  const left = (rect.u0 - 0.5) * (CANVAS.width / 1.4) + 1920; // the crop's left edge in canvas pixels
  const viewLeft = k.cx - CANVAS.width / k.z / 2;
  assert.ok(Math.abs(left - viewLeft) < 1e-6);
  assert.deepStrictEqual(stateAt([{ t: 0, ...k }], 0).z, k.z);
});

test('the shots marked for cropping carry a crop in the assembly, and none of them is a slide or has the corner marker', () => {
  const { BEAT_SOURCES } = require('./assemble');
  const cropped = BEAT_SOURCES.flat().filter((p) => p.crop);
  for (const p of cropped) {
    assert.ok(p.take && p.frames, 'a crop belongs on a hand-framed screen take');
    assert.ok(!p.slide && !p.marker, 'not a slide, not under the corner marker');
    assert.ok(p.crop.length === 4 && p.crop.every((n) => n >= 0 && n <= 1));
    assert.ok(fillAfter(p.crop, cropRect(p.crop)) >= 0.8);
  }
});
