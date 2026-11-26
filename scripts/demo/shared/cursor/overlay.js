'use strict';

/*
 * Cursor overlay (bw-sfar.1): renders a clicks.json (./clicks.js) as a transparent video -- a pointer that rests on
 * each click's target, glides to the next one, and a ring that grows and fades on every click -- for takes recorded
 * without a pointer (realtime-recorder.js draws draw_mouse=0, and scenarios click through DevTools anyway).
 *
 * The overlay is VP9 with alpha in WebM (yuva420p): ffmpeg composites it over a take (compositeArgs; the decoder must
 * be libvpx-vp9, ffmpeg's native VP9 decoder drops the alpha plane), and Remotion plays it as a layer (Chromium
 * honours WebM alpha). Frames are rasterised here in plain JS and piped to ffmpeg as raw RGBA: only the pointer's
 * and ring's bounding boxes are drawn or cleared per frame, so a 4K overlay costs little beyond the pipe itself.
 *
 *   node scripts/demo/shared/cursor/overlay.js --fixture <dir> [--out <dir>]
 *
 * reads <dir>/clicks.json and <dir>/recording.mp4 and writes overlay.webm and composited.mp4 into --out (default
 * <dir>). frameAt/pointerAt/ringsAt/FrameRenderer/compositeArgs are pure.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn: nodeSpawn, execFileSync } = require('node:child_process');
const { validateClicks, target } = require('./clicks');
const { findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../../recorder');

/** Seconds a pointer takes to travel between two targets, and a click ring's lifetime. */
const DEFAULTS = { glide: 0.6, ring: 0.5 };

function checkFps(fps) {
  if (!(fps > 0)) throw new Error(`fps must be positive, got ${fps}`);
}

/** The frame showing time `t` (seconds since recording start): the nearest one. */
function frameAt(t, fps) {
  checkFps(fps);
  return Math.round(t * fps);
}

/** The time frame `frame` shows. */
function timeAt(frame, fps) {
  checkFps(fps);
  return frame / fps;
}

/** How many frames cover `duration` seconds. */
function frameCount(duration, fps) {
  checkFps(fps);
  return Math.ceil(duration * fps - 1e-9);
}

const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

/**
 * Where the pointer's tip is at time `t`, or null with no clicks. It rests on the first target until that click,
 * then on each target until it must leave for the next: the glide takes `glide` seconds (less when two clicks are
 * closer together, starting at the earlier click) and arrives on the next target exactly at its click.
 */
function pointerAt(clicks, t, { glide = DEFAULTS.glide } = {}) {
  if (clicks.length === 0) return null;
  let i = 0;
  while (i + 1 < clicks.length && clicks[i + 1].t <= t) i++;
  const from = target(clicks[i].rect);
  if (i + 1 >= clicks.length || t <= clicks[i].t) return from;
  const next = clicks[i + 1];
  const start = Math.max(clicks[i].t, next.t - glide);
  if (t <= start) return from;
  const to = target(next.rect);
  const e = easeInOut((t - start) / (next.t - start));
  return { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
}

/** The rings showing at time `t`: one per click in the `ring` seconds after it, growing and fading (alpha 1 -> 0). */
function ringsAt(clicks, t, { ring = DEFAULTS.ring, scale = 1 } = {}) {
  return clicks
    .filter((c) => !c.hover && t >= c.t && t < c.t + ring) // a hover (bw-ddse) moves the pointer onto a spot and clicks nothing
    .map((c) => {
      const u = (t - c.t) / ring;
      const grow = 1 - (1 - u) ** 2; // ease-out
      return { ...target(c.rect), radius: (8 + 22 * grow) * scale, alpha: 1 - u, width: 3 * scale };
    });
}

// The classic arrow pointer, tip at (0, 0), in units of `scale` pixels.
const ARROW = [[0, 0], [0, 17], [4, 13], [7, 20], [9.5, 19], [6.5, 12], [12, 12]];

function insidePolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToEdges(pts, x, y) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[j];
    const [bx, by] = pts[i];
    const dx = bx - ax;
    const dy = by - ay;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - u * dx, y - ay - u * dy));
  }
  return best;
}

/** The pointer as a straight-alpha RGBA sprite (white body, dark outline), 4x4 supersampled; its tip is pixel (0, 0). */
function pointerSprite(scale) {
  const pts = ARROW.map(([x, y]) => [x * scale, y * scale]);
  const width = Math.ceil(12 * scale) + 2;
  const height = Math.ceil(20 * scale) + 2;
  const outline = 1.2 * scale;
  const data = Buffer.alloc(width * height * 4);
  const N = 4;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let inside = 0;
      let light = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const x = px + (sx + 0.5) / N;
          const y = py + (sy + 0.5) / N;
          if (!insidePolygon(pts, x, y)) continue;
          inside++;
          if (distToEdges(pts, x, y) > outline) light++;
        }
      }
      if (!inside) continue;
      const o = (py * width + px) * 4;
      const v = Math.round((255 * light) / inside);
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = Math.round((255 * inside) / (N * N));
    }
  }
  return { width, height, data };
}

const RING_RGB = [255, 196, 46];

/**
 * Draws one overlay frame at a time into a reused RGBA buffer (straight alpha), clearing only what the previous
 * frame drew. `scale` sizes the pointer and ring (2 suits a 3840x2100 take at devicePixelRatio 2).
 */
class FrameRenderer {
  constructor(width, height, { scale = 1, glide = DEFAULTS.glide, ring = DEFAULTS.ring } = {}) {
    Object.assign(this, { width, height, scale, glide, ring });
    this.buf = Buffer.alloc(width * height * 4);
    this.sprite = pointerSprite(scale);
    this.dirty = [];
  }

  /** The frame for time `t` of `clicks` (clicks.json's `clicks`). The returned buffer is reused by the next call. */
  draw(clicks, t) {
    for (const box of this.dirty) this.clear(box);
    this.dirty = [];
    for (const r of ringsAt(clicks, t, { ring: this.ring, scale: this.scale })) this.drawRing(r);
    const p = pointerAt(clicks, t, { glide: this.glide });
    if (p) this.drawSprite(Math.round(p.x), Math.round(p.y));
    return this.buf;
  }

  /** `box` clipped to the frame, or null when nothing of it is on screen. */
  clip(x0, y0, x1, y1) {
    const box = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(this.width, x1), y1: Math.min(this.height, y1) };
    return box.x0 < box.x1 && box.y0 < box.y1 ? box : null;
  }

  clear({ x0, y0, x1, y1 }) {
    for (let y = y0; y < y1; y++) this.buf.fill(0, (y * this.width + x0) * 4, (y * this.width + x1) * 4);
  }

  /** Source-over of one straight-alpha pixel. */
  blend(o, r, g, b, a) {
    if (a <= 0) return;
    const buf = this.buf;
    const da = buf[o + 3] / 255;
    const oa = a + da * (1 - a);
    const mix = (s, d) => Math.round((s * a + d * da * (1 - a)) / oa);
    buf[o] = mix(r, buf[o]);
    buf[o + 1] = mix(g, buf[o + 1]);
    buf[o + 2] = mix(b, buf[o + 2]);
    buf[o + 3] = Math.round(oa * 255);
  }

  drawRing({ x, y, radius, alpha, width }) {
    const reach = radius + width;
    const box = this.clip(Math.floor(x - reach), Math.floor(y - reach), Math.ceil(x + reach) + 1, Math.ceil(y + reach) + 1);
    if (!box) return;
    this.dirty.push(box);
    for (let py = box.y0; py < box.y1; py++) {
      for (let px = box.x0; px < box.x1; px++) {
        const d = Math.hypot(px + 0.5 - x, py + 0.5 - y);
        const cover = Math.max(0, Math.min(1, width / 2 + 0.5 - Math.abs(d - radius)));
        if (cover > 0) this.blend((py * this.width + px) * 4, ...RING_RGB, cover * alpha);
      }
    }
  }

  drawSprite(x, y) {
    const s = this.sprite;
    const box = this.clip(x, y, x + s.width, y + s.height);
    if (!box) return;
    this.dirty.push(box);
    for (let py = box.y0; py < box.y1; py++) {
      for (let px = box.x0; px < box.x1; px++) {
        const so = ((py - y) * s.width + (px - x)) * 4;
        this.blend((py * this.width + px) * 4, s.data[so], s.data[so + 1], s.data[so + 2], s.data[so + 3] / 255);
      }
    }
  }
}

/** ffmpeg's arguments for encoding raw RGBA frames from stdin into a VP9-with-alpha WebM. */
function encodeArgs({ width, height, fps, out }) {
  return [
    '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-',
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-auto-alt-ref', '0',
    out,
  ];
}

/**
 * Renders `clicks` (a clicks.json document) to `out` (a .webm with alpha): `duration` seconds at `fps`, at the
 * document's own width/height. `scale` defaults to the recording's height over 1050 (2 for a 2100-high take).
 */
async function renderOverlay({ clicks: doc, fps, duration, out, ffmpeg = findTool('ffmpeg'), spawn = nodeSpawn, scale, glide, ring }) {
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot render the cursor overlay`);
  validateClicks(doc);
  const { width, height, clicks } = doc;
  const renderer = new FrameRenderer(width, height, { scale: scale ?? Math.max(1, height / 1050), glide, ring });
  const proc = spawn(ffmpeg, encodeArgs({ width, height, fps, out }), { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  const exited = new Promise((resolve, reject) => {
    proc.once('error', reject);
    proc.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code} encoding ${out}: ${stderr.trim()}`))));
  });
  const write = (buf) => new Promise((resolve, reject) => proc.stdin.write(buf, (err) => (err ? reject(err) : resolve())));
  try {
    const n = frameCount(duration, fps);
    for (let f = 0; f < n; f++) await write(renderer.draw(clicks, timeAt(f, fps)));
  } finally {
    proc.stdin.end();
  }
  await exited;
  return out;
}

/**
 * ffmpeg's arguments for compositing `overlay` (VP9 with alpha) over `take` into `out` (H.264). The overlay is
 * decoded with libvpx-vp9 (the native decoder drops alpha); eof_action=pass leaves the take as it was after an
 * overlay that ends early.
 */
function compositeArgs({ take, overlay, out }) {
  return [
    '-y', '-loglevel', 'error', '-i', take, '-c:v', 'libvpx-vp9', '-i', overlay,
    '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p',
    '-c:v', 'libx264', '-crf', '18', '-an', out,
  ];
}

/** overlay.webm and composited.mp4 in `out` for `dir`'s clicks.json over its recording.mp4. */
async function renderFixture(dir, out = dir, { ffmpeg = findTool('ffmpeg'), ffprobe = findTool('ffprobe') } = {}) {
  if (!ffmpeg || !ffprobe) throw new Error(`${NO_FFMPEG_NOTICE} (or ffprobe missing): cannot render the cursor overlay`);
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(dir, 'clicks.json'), 'utf8')));
  const take = path.join(dir, 'recording.mp4');
  const { video, duration } = probeMedia(ffprobe, take);
  if (video.width !== doc.width || video.height !== doc.height) {
    throw new Error(`clicks.json is ${doc.width}x${doc.height} but ${take} is ${video.width}x${video.height}`);
  }
  fs.mkdirSync(out, { recursive: true });
  const overlay = await renderOverlay({ clicks: doc, fps: video.frameRate, duration: duration || video.duration, out: path.join(out, 'overlay.webm'), ffmpeg });
  const composited = path.join(out, 'composited.mp4');
  execFileSync(ffmpeg, compositeArgs({ take, overlay, out: composited }), { stdio: 'inherit', windowsHide: true });
  return { overlay, composited };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dir = opt('--fixture');
  if (!dir) {
    console.error('usage: node scripts/demo/shared/cursor/overlay.js --fixture <dir> [--out <dir>]');
    process.exit(2);
  }
  renderFixture(dir, opt('--out') ?? dir).then(
    ({ overlay, composited }) => console.log(`wrote ${overlay}\nwrote ${composited}`),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  );
}

module.exports = { DEFAULTS, frameAt, timeAt, frameCount, pointerAt, ringsAt, pointerSprite, FrameRenderer, encodeArgs, renderOverlay, compositeArgs, renderFixture };
