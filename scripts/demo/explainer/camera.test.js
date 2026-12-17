'use strict';

/* The follow camera's path over a fixture pointer log (bw-edyw). */

const test = require('node:test');
const assert = require('node:assert');
const cam = require('./camera');

// A 3840x2100 recording on its 3840x2160 canvas (30 rows above it). Targets: two near each other, then one far later.
const CANVAS = { width: 3840, height: 2160, top: 30, left: 0 };
const CLICKS = [
  // The first target is late enough for the slower push-in (CAMERA.push, bw-zdrm) to start from the whole screen, as a take's does.
  { t: 4, rect: { x: 400, y: 300, width: 200, height: 60 }, label: 'a' },
  { t: 6, rect: { x: 900, y: 500, width: 200, height: 60 }, label: 'b' },
  { t: 22, rect: { x: 3000, y: 1700, width: 300, height: 80 }, label: 'c' },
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
  const s = cam.stateAt(path(), 4 + 0.2);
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
  const a = cam.stateAt(p, 4.2);
  const mid = cam.stateAt(p, 5.3);
  const b = cam.stateAt(p, 6.2);
  assert.ok(mid.z > 1.5, 'still zoomed between them');
  assert.ok(mid.cx > a.cx && mid.cx < b.cx, `x between: ${a.cx} < ${mid.cx} < ${b.cx}`);
});

test('far apart targets: it eases out to the whole screen between them, then pushes in again', () => {
  const p = path();
  near(cam.stateAt(p, 14).z, 1, 1e-6);
  assert.ok(cam.stateAt(p, 22 - 0.1).z > 1.5, 'zoomed in on the third as it lands');
  assert.ok(cam.stateAt(p, 6 + cam.CAMERA.hold + 0.3).z < cam.stateAt(p, 6.5).z, 'easing out after the hold');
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

// bw-qqtg: every camera move eases out exponentially (fast departure, long settle) instead of smoothstep.
test('the ease is one named exponential ease-out: 0 at its start, 1 at its end, fast early and slow late', () => {
  assert.strictEqual(typeof cam.easeOutExpo, 'function');
  near(cam.easeOutExpo(0), 0, 1e-12);
  near(cam.easeOutExpo(1), 1, 1e-12);
  near(cam.easeOutExpo(-1), 0, 1e-12, 'clamped below');
  near(cam.easeOutExpo(2), 1, 1e-12, 'clamped above');
  assert.ok(cam.easeOutExpo(0.25) > 0.8, `most of the move done a quarter in: ${cam.easeOutExpo(0.25)}`);
  assert.ok(cam.easeOutExpo(0.5) > cam.easeOutExpo(0.25) && cam.easeOutExpo(0.75) > cam.easeOutExpo(0.5), 'increasing');
  assert.ok(1 - cam.easeOutExpo(0.75) < 0.2 * (1 - cam.easeOutExpo(0.25)), 'the last quarter covers little');
  // Not smoothstep: at 0.1 smoothstep is 0.028, the exponential ease is already well along.
  assert.ok(cam.easeOutExpo(0.1) > 0.4, `${cam.easeOutExpo(0.1)}`);
});

test('a move follows the ease in position and in log zoom: halfway in time is far past halfway in distance', () => {
  const p = [{ t: 0, z: 1, cx: 1000, cy: 500 }, { t: 2, z: 2, cx: 3000, cy: 1500 }];
  const s = cam.stateAt(p, 0.5);
  const k = cam.easeOutExpo(0.25);
  near(s.cx, 1000 + 2000 * k, 1e-6);
  near(s.cy, 500 + 1000 * k, 1e-6);
  near(s.z, Math.exp(Math.log(2) * k), 1e-9);
  near(cam.stateAt(p, 0).z, 1, 1e-9);
  near(cam.stateAt(p, 2).z, 2, 1e-9);
  near(cam.stateAt(p, 2).cx, 3000, 1e-9);
});

test('the ffmpeg term is the same curve: evaluated at sample times it matches stateAt', () => {
  const f = cam.cameraFilter([{ t: 0, z: 1, cx: 1000, cy: 500 }, { t: 2, z: 1, cx: 3000, cy: 500 }], { canvas: CANVAS, duration: 2 });
  assert.ok(f.includes('pow(2,-10*'), `an exponential in the expression: ${f}`);
  assert.ok(!f.includes('3-2*'), `no smoothstep left: ${f}`);
  const m = /x='max\(0,min\(iw-iw\/zoom,\((.*?)\)-iw\/zoom\/2\)\)'/.exec(f);
  assert.ok(m, f);
  for (const tt of [0, 0.1, 0.5, 1, 1.9, 2]) {
    const expr = m[1].replace(/\(in\/60\+\(mod\(on,\d+\)\/\d+-0\.5\)\*[\d.]+\/60\)/g, String(tt)).replace(/clip\(/g, 'clip(').replace(/pow\(/g, 'pow(');
    const clip = (v, a, b) => Math.max(a, Math.min(b, v));
    const pow = Math.pow;
    const got = eval(expr); // eslint-disable-line no-eval -- the expression is our own, over numbers only
    near(got, cam.stateAt([{ t: 0, z: 1, cx: 1000, cy: 500 }, { t: 2, z: 1, cx: 3000, cy: 500 }], tt).cx, 0.05, `at ${tt}`);
  }
});

test('no move begins with a visible jump: the first 100 ms of a push-in and a pull-out advance in small, shrinking steps', () => {
  const p = path();
  const frames = (from) => Array.from({ length: 7 }, (_, i) => cam.stateAt(p, from + i / 60)); // 0..100 ms at 60 fps
  const pushStart = 4 - cam.CAMERA.arrive - cam.CAMERA.push;
  const pullStart = 6 + cam.CAMERA.hold;
  for (const [name, from, span] of [['push-in', pushStart, cam.CAMERA.push], ['pull-out', pullStart, cam.CAMERA.out]]) {
    const f = frames(from);
    near(f[0].z, name === 'push-in' ? 1 : cam.stateAt(p, 6.5).z, 1e-6, `${name} starts at rest`);
    const lz = f.map((s) => Math.log(s.z));
    const total = Math.abs(Math.log(name === 'push-in' ? cam.stateAt(p, 4 - cam.CAMERA.arrive).z : cam.stateAt(p, 6.5).z));
    const steps = lz.slice(1).map((v, i) => Math.abs(v - lz[i]));
    assert.ok(steps[0] > 0, `${name} leaves at once`);
    // The exponential ease departs at full speed (about 7 move-lengths a second); over the shortest move, 0.9 s, that is
    // 12% in the first frame, which the motion blur (bw-dsgg) smears. A jump would be a first step near the whole move.
    assert.ok(steps[0] <= 0.15 * total, `${name}: first frame covers ${(100 * steps[0] / total).toFixed(1)}% of the move`);
    for (let i = 1; i < steps.length; i++) assert.ok(steps[i] <= steps[i - 1] + 1e-12, `${name}: steps shrink, frame ${i}`);
    assert.ok(span > 0.1);
  }
});

// bw-zdrm: easeOutExpo for every move not meant to be linear; a pan meant to be steady says so; moves are slow enough to read.
test('a move is easeOutExpo unless its arriving keyframe says linear (bw-zdrm)', () => {
  const expo = [{ t: 0, z: 1, cx: 1000, cy: 500 }, { t: 2, z: 1, cx: 3000, cy: 500 }];
  const steady = [expo[0], { ...expo[1], ease: 'linear' }];
  near(cam.stateAt(expo, 0.5).cx, 1000 + 2000 * cam.easeOutExpo(0.25), 1e-6);
  near(cam.stateAt(steady, 0.5).cx, 1500, 1e-6, 'a quarter of the time, a quarter of the way');
  near(cam.stateAt(steady, 1).cx, 2000, 1e-6);
  near(cam.stateAt(steady, 2).cx, 3000, 1e-6);
  assert.throws(() => cam.stateAt([expo[0], { ...expo[1], ease: 'bounce' }], 1), /no camera ease "bounce"/);
});

test('the ffmpeg term of a linear pan is a steady ramp, an expo one is exponential (bw-zdrm)', () => {
  const to = { t: 2, z: 1, cx: 3000, cy: 500 };
  const from = { t: 0, z: 1, cx: 1000, cy: 500 };
  const steady = cam.cameraFilter([from, { ...to, ease: 'linear' }], { canvas: CANVAS, duration: 2 });
  const expo = cam.cameraFilter([from, to], { canvas: CANVAS, duration: 2 });
  assert.ok(!steady.includes('pow(2,-10*'), `no exponential in a linear pan: ${steady}`);
  assert.ok(expo.includes('pow(2,-10*'), expo);
  assert.ok(/\(2000\)\*clip\(/.test(steady), `the distance times the clipped progress: ${steady}`);
});

test('every follow-camera move takes long enough to read: a glide, a push-in and a pull-out each at least a second (bw-zdrm)', () => {
  for (const key of ['glide', 'push', 'out']) assert.ok(cam.CAMERA[key] >= 1, `${key} is ${cam.CAMERA[key]} s`);
});

test('supersampling enlarges the canvas before the crop and scales the path with it, so a slow stretch moves in sub-pixel steps (bw-zdrm)', () => {
  const p = [{ t: 0, z: 1, cx: 1000, cy: 500 }, { t: 2, z: 2, cx: 3000, cy: 500 }];
  const plain = cam.cameraFilter(p, { canvas: CANVAS, duration: 2 });
  const fine = cam.cameraFilter(p, { canvas: CANVAS, duration: 2, supersample: 2 });
  assert.ok(!plain.includes('scale=iw'), plain);
  assert.ok(fine.startsWith('scale=iw*2:ih*2:flags=bicubic,zoompan='), fine);
  assert.ok(fine.includes('2000+') && fine.includes('(4000)*'), `x scaled by 2: ${fine}`);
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
