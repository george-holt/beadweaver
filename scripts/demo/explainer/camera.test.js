'use strict';

/* The follow camera's path over a fixture pointer log (bw-edyw). */

const test = require('node:test');
const assert = require('node:assert');
const cam = require('./camera');

// A 3840x2100 recording on its 3840x2160 canvas (30 rows above it). Targets: two near each other, then one far later.
const CANVAS = { width: 3840, height: 2160, top: 30, left: 0 };
const CLICKS = [
  { t: 2, rect: { x: 400, y: 300, width: 200, height: 60 }, label: 'a' },
  { t: 4, rect: { x: 900, y: 500, width: 200, height: 60 }, label: 'b' },
  { t: 20, rect: { x: 3000, y: 1700, width: 300, height: 80 }, label: 'c' },
];
const path = () => cam.followPath({ clicks: CLICKS, canvas: CANVAS });
const near = (a, b, e = 1) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('before the first target the camera shows the whole screen', () => {
  const s = cam.stateAt(path(), 0.5);
  near(s.z, 1, 1e-6);
  near(s.cx, 1920);
  near(s.cy, 1080);
});

test('it settles on a target with a margin around it, centred on the target', () => {
  const s = cam.stateAt(path(), 2 + 0.2);
  assert.ok(s.z > 1.5, `zoomed in: ${s.z}`);
  const vw = CANVAS.width / s.z;
  const vh = CANVAS.height / s.z;
  const r = CLICKS[0].rect;
  const [x0, y0] = [s.cx - vw / 2, s.cy - vh / 2];
  assert.ok(x0 <= r.x - cam.CAMERA.margin + 1 || x0 <= 0 + 1e-6, 'margin left of the target (or the screen edge)');
  assert.ok(r.x + r.width <= x0 + vw && r.y + CANVAS.top + r.height <= y0 + vh, 'target inside the view');
});

test('the zoom never exceeds where the recording still has a pixel per film pixel', () => {
  for (let t = 0; t < 30; t += 0.25) assert.ok(cam.stateAt(path(), t).z <= CANVAS.width / 1920 + 1e-9, `z at ${t}`);
  assert.strictEqual(cam.zoomCap(CANVAS), 2);
  const wide = cam.followPath({ clicks: [{ t: 1, rect: { x: 0, y: 0, width: 3800, height: 2000 } }], canvas: CANVAS });
  near(cam.stateAt(wide, 1.2).z, 1, 1e-6, 'a target as wide as the screen leaves it whole');
});

test('consecutive near targets glide: the camera stays in, moving from one to the next', () => {
  const p = path();
  const a = cam.stateAt(p, 2.2);
  const mid = cam.stateAt(p, 3.3);
  const b = cam.stateAt(p, 4.2);
  assert.ok(mid.z > 1.5, 'still zoomed between them');
  assert.ok(mid.cx > a.cx && mid.cx < b.cx, `x between: ${a.cx} < ${mid.cx} < ${b.cx}`);
});

test('far apart targets: it eases out to the whole screen between them, then pushes in again', () => {
  const p = path();
  near(cam.stateAt(p, 12).z, 1, 1e-6);
  assert.ok(cam.stateAt(p, 20 - 0.1).z > 1.5, 'zoomed in on the third as it lands');
  assert.ok(cam.stateAt(p, 4 + cam.CAMERA.hold + 0.3).z < cam.stateAt(p, 4.5).z, 'easing out after the hold');
});

test('the camera never leaves the screen', () => {
  for (let t = 0; t < 30; t += 0.1) {
    const s = cam.stateAt(path(), t);
    const vw = CANVAS.width / s.z;
    const vh = CANVAS.height / s.z;
    assert.ok(s.cx - vw / 2 >= -1e-6 && s.cx + vw / 2 <= CANVAS.width + 1e-6, `x at ${t}`);
    assert.ok(s.cy - vh / 2 >= -1e-6 && s.cy + vh / 2 <= CANVAS.height + 1e-6, `y at ${t}`);
  }
});

test('a segment takes the stretch of the path it shows, from its own start', () => {
  const s = cam.slicePath(path(), 3, 6);
  assert.ok(s[0].t <= 0 && s.at(-1).t >= 3, 'covers 0 to 3');
  near(cam.stateAt(s, 0.5).z, cam.stateAt(path(), 3.5).z, 1e-6);
  near(cam.stateAt(s, 0.5).cx, cam.stateAt(path(), 3.5).cx, 1e-6);
});

test('the ffmpeg filter is a zoompan of the canvas to the film frame, eased by the path', () => {
  const f = cam.cameraFilter(cam.slicePath(path(), 0, 8), { canvas: CANVAS, duration: 8 });
  assert.ok(f.startsWith("zoompan=z='exp("), f);
  assert.ok(f.includes('s=1920x1080') && f.includes(`d=${cam.BLUR.samples}`), f);
  assert.ok(/x='max\(0,min\(iw-iw\/zoom,/.test(f) && /y='max\(0,min\(ih-ih\/zoom,/.test(f), 'kept inside the canvas');
});

test('a moving stretch is rendered with motion blur: BLUR.samples sub-frames averaged down to the film rate (bw-dsgg)', () => {
  const { BLUR } = cam;
  const f = cam.cameraFilter(cam.slicePath(path(), 0, 8), { canvas: CANVAS, duration: 8 });
  assert.ok(f.includes(`d=${BLUR.samples}`), `zoompan draws ${BLUR.samples} sub-frames per film frame: ${f}`);
  assert.ok(f.includes(`fps=${60 * BLUR.samples}`), `at ${BLUR.samples} times the film rate: ${f}`);
  assert.ok(f.includes(`tmix=frames=${BLUR.samples}`), `averaged: ${f}`);
  assert.ok(f.includes(`mod(n,${BLUR.samples})`), `down to one frame per ${BLUR.samples}: ${f}`);
});

test('a held stretch is not blurred: one frame per film frame, as before', () => {
  const held = cam.slicePath(cam.followPath({ clicks: [], canvas: CANVAS }), 0, 8);
  const f = cam.cameraFilter(held, { canvas: CANVAS, duration: 8 });
  assert.ok(!f.includes('tmix'), f);
  assert.ok(f.includes('d=1:') && f.includes('fps=60,setsar'), f);
});

test('the blur is one named setting: the shutter is a fraction of a frame and the samples are at least two', () => {
  assert.ok(cam.BLUR.samples >= 2);
  assert.ok(cam.BLUR.shutter > 0 && cam.BLUR.shutter <= 1);
});

test('a take with no targets leaves the camera on the whole screen', () => {
  const p = cam.followPath({ clicks: [], canvas: CANVAS });
  near(cam.stateAt(p, 5).z, 1, 1e-6);
});

test('framing check: a frame closer to the camera crop than to the whole screen passes', () => {
  const full = Uint8Array.from({ length: 64 }, (_, i) => i);
  const crop = Uint8Array.from({ length: 64 }, (_, i) => 255 - i);
  assert.ok(cam.closerTo(crop, crop, full));
  assert.ok(!cam.closerTo(full, crop, full));
});
