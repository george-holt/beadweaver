'use strict';
// Tests for scripts/demo/shared/cursor/overlay.js (bw-sfar.1): time <-> frame mapping, the pointer's path between clicks, the click ring, and the rasteriser.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ov = require('./overlay');
const { findTool, probeMedia } = require('../../recorder');

const ffmpeg = findTool('ffmpeg');
const ffprobe = findTool('ffprobe');
const needTools = ffmpeg && ffprobe ? {} : { skip: 'ffmpeg/ffprobe not found' };

const rect = (x, y) => ({ x: x - 10, y: y - 5, width: 20, height: 10 }); // centred on (x, y)
const doc = (clicks) => ({ version: 1, width: 400, height: 300, clicks });

/* ---------- time <-> frame (AC 2) ---------- */

test('frameAt rounds seconds to the nearest frame; timeAt is its inverse; frameCount covers the whole duration', () => {
  assert.strictEqual(ov.frameAt(0, 30), 0);
  assert.strictEqual(ov.frameAt(1, 30), 30);
  assert.strictEqual(ov.frameAt(2.4, 30), 72);
  assert.strictEqual(ov.frameAt(1.016, 30), 30); // 30.48 -> 30
  assert.strictEqual(ov.frameAt(1.02, 30), 31); // 30.6 -> 31
  assert.strictEqual(ov.timeAt(72, 30), 2.4);
  assert.strictEqual(ov.frameCount(5, 30), 150);
  assert.strictEqual(ov.frameCount(5.01, 30), 151);
  assert.throws(() => ov.frameAt(1, 0), /fps/);
});

/* ---------- pointer path (AC 2) ---------- */

test('the pointer rests on the first target until it is clicked', () => {
  const clicks = [{ t: 2, rect: rect(100, 100) }, { t: 4, rect: rect(300, 200) }];
  assert.deepStrictEqual(ov.pointerAt(clicks, 0), { x: 100, y: 100 });
  assert.deepStrictEqual(ov.pointerAt(clicks, 2), { x: 100, y: 100 });
});

test('between two clicks the pointer holds, then glides, arriving exactly at the second target on its click', () => {
  const clicks = [{ t: 2, rect: rect(100, 100) }, { t: 4, rect: rect(300, 200) }];
  const glide = 0.8;
  // Still on the first target until the glide begins (t = 4 - 0.8).
  assert.deepStrictEqual(ov.pointerAt(clicks, 3.2, { glide }), { x: 100, y: 100 });
  // Halfway through the glide, ease-in-out puts it at the midpoint.
  const mid = ov.pointerAt(clicks, 3.6, { glide });
  assert.ok(Math.abs(mid.x - 200) < 1e-9 && Math.abs(mid.y - 150) < 1e-9, JSON.stringify(mid));
  // Eased: a quarter of the way in time is less than a quarter of the way in space.
  const q = ov.pointerAt(clicks, 3.4, { glide });
  assert.ok(q.x > 100 && q.x < 150, JSON.stringify(q));
  // On the click, on the target; after the last click, it stays there.
  assert.deepStrictEqual(ov.pointerAt(clicks, 4, { glide }), { x: 300, y: 200 });
  assert.deepStrictEqual(ov.pointerAt(clicks, 9, { glide }), { x: 300, y: 200 });
});

test('the path is monotone along the line between the targets, and clicks closer together than the glide still arrive on time', () => {
  const clicks = [{ t: 1, rect: rect(0 + 10, 50) }, { t: 1.3, rect: rect(210, 50) }];
  let prev = -Infinity;
  for (let t = 1; t <= 1.3 + 1e-9; t += 0.01) {
    const p = ov.pointerAt(clicks, t, { glide: 0.6 });
    assert.strictEqual(p.y, 50);
    assert.ok(p.x >= prev - 1e-9, `x went back at t=${t}`);
    prev = p.x;
  }
  assert.deepStrictEqual(ov.pointerAt(clicks, 1.3, { glide: 0.6 }), { x: 210, y: 50 });
  // A short gap: the glide starts at the earlier click, not before it.
  assert.deepStrictEqual(ov.pointerAt(clicks, 1, { glide: 0.6 }), { x: 10, y: 50 });
});

test('with no clicks there is no pointer', () => {
  assert.strictEqual(ov.pointerAt([], 1), null);
});

/* ---------- the ring ---------- */

test('a ring appears on each click, grows and fades, and is gone after its lifetime', () => {
  const clicks = [{ t: 2, rect: rect(100, 100) }];
  assert.deepStrictEqual(ov.ringsAt(clicks, 1.99), []);
  const [start] = ov.ringsAt(clicks, 2, { ring: 0.5 });
  const [later] = ov.ringsAt(clicks, 2.25, { ring: 0.5 });
  assert.deepStrictEqual([start.x, start.y], [100, 100]);
  assert.ok(later.radius > start.radius && later.alpha < start.alpha, JSON.stringify({ start, later }));
  assert.deepStrictEqual(ov.ringsAt(clicks, 2.5, { ring: 0.5 }), []);
});

test('a hover entry draws no ring but still moves the pointer onto its target (bw-ddse)', () => {
  const clicks = [{ t: 1, rect: rect(10, 10) }, { t: 3, rect: rect(200, 100), hover: true }, { t: 5, rect: rect(200, 100) }];
  assert.deepStrictEqual(ov.ringsAt(clicks, 3, { ring: 0.5 }), [], 'no ring at the hover');
  assert.strictEqual(ov.ringsAt(clicks, 5, { ring: 0.5 }).length, 1, 'the click after it has its ring');
  assert.deepStrictEqual(ov.pointerAt(clicks, 3), { x: 200, y: 100 }, 'the pointer is on the hover target when it arrives');
  assert.deepStrictEqual(ov.pointerAt(clicks, 4), { x: 200, y: 100 }, 'and rests there until the click');
});

/* ---------- rasteriser ---------- */

const alphaAt = (buf, width, x, y) => buf[(y * width + x) * 4 + 3];

test('drawFrame paints the ring around the click and the pointer tip at the target, leaving the rest transparent', () => {
  const width = 400;
  const height = 300;
  const clicks = [{ t: 1, rect: rect(200, 150) }];
  const frame = new ov.FrameRenderer(width, height, { scale: 1 });
  const buf = frame.draw(clicks, 1.1);
  // The pointer's tip is the target pixel itself.
  assert.ok(alphaAt(buf, width, 201, 152) > 200, 'pointer body just below-right of its tip is opaque');
  // Some ring pixel sits on the ring's radius left of the target, where the pointer is not drawn.
  const [r] = ov.ringsAt(clicks, 1.1);
  assert.ok(alphaAt(buf, width, Math.round(200 - r.radius), 150) > 0, 'ring pixel left of the target');
  // Far corners are untouched.
  assert.strictEqual(alphaAt(buf, width, 0, 0), 0);
  assert.strictEqual(alphaAt(buf, width, width - 1, height - 1), 0);
  // The next frame clears what the previous one drew.
  const after = frame.draw(clicks, 5);
  assert.strictEqual(alphaAt(after, width, Math.round(200 - r.radius), 150), 0, 'the ring is cleared once it has faded');
});

/* ---------- the rendered overlay ---------- */

test('renderOverlay writes a transparent overlay video of the requested size, rate and length', needTools, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cursor-'));
  try {
    const out = path.join(dir, 'overlay.webm');
    await ov.renderOverlay({ clicks: doc([{ t: 0.3, rect: rect(100, 100) }, { t: 0.8, rect: rect(300, 200) }]), fps: 10, duration: 1, out, ffmpeg });
    const p = probeMedia(ffprobe, out);
    assert.strictEqual(p.video.codec, 'vp9');
    assert.deepStrictEqual([p.video.width, p.video.height, p.video.frameRate], [400, 300, 10]);
    assert.ok(Math.abs(p.duration - 1) < 0.15, `duration ${p.duration}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compositeArgs overlays the alpha video on the take, decoding VP9 with libvpx so the alpha survives', () => {
  const args = ov.compositeArgs({ take: 'take.mp4', overlay: 'o.webm', out: 'c.mp4' });
  assert.deepStrictEqual(args.slice(0, 7), ['-y', '-loglevel', 'error', '-i', 'take.mp4', '-c:v', 'libvpx-vp9']);
  // eof_action=pass: an overlay shorter than the take leaves the rest of the take as it was, rather than cutting it.
  assert.ok(args.includes('[0:v][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p'));
  assert.strictEqual(args.at(-1), 'c.mp4');
});
