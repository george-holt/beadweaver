'use strict';

/*
 * Where a screen shot's subject is in its picture (bw-myte): the box around everything that is not the background, measured on
 * frames of a rendered film. The film's crops (crop.js) are drawn from these boxes, and the same measurement, run on the film
 * after the crops, is the evidence that each cropped subject fills the frame and that no text is cut at an edge it was not cut
 * at before.
 *
 *   node scripts/demo/explainer/subject.js <take-dir> [--json <file>]    the table for take-<n>/film.mp4 and film-plan.json
 *
 * Pure: boxOf, unionOf, edgesOf, fillOf. The rest reads frames with ffmpeg.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { FRAME, STRIP_HEIGHT, PICTURE_HEIGHT } = require('./frame');

/** The width of the gray frame a box is measured on: a quarter of the film's, which still resolves a line of text. */
const MEASURE_WIDTH = 480;
/** How far a pixel's luma must differ from the picture's background to count as content, and how many such pixels make a row or column count (a lone pointer pixel is not a subject). */
const THRESHOLD = 22;
const MIN_RUN = 2;
/** Seconds into a segment before its frames are sampled (a crossfade, an entrance or a glide is over by then), and how many frames are sampled across it. */
const SETTLE = 1;
const SAMPLES = 5;

/**
 * The box around the content of a gray frame (`w` x `h`, row by row): shares `{ left, top, right, bottom }` of it, or null when
 * it is all background. Background is the most common luma. `mask` (a box in the same shares) is ignored, as is any row or
 * column with fewer than MIN_RUN content pixels.
 */
function boxOf(gray, w, h, { mask, threshold = THRESHOLD } = {}) {
  const hist = new Array(256).fill(0);
  for (const v of gray) hist[v]++;
  const bg = hist.indexOf(Math.max(...hist));
  const m = mask && { l: mask.left * w, t: mask.top * h, r: mask.right * w, b: mask.bottom * h };
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (Math.abs(gray[y * w + x] - bg) <= threshold) continue;
      if (m && x >= m.l && x < m.r && y >= m.t && y < m.b) continue;
      on[y * w + x] = 1;
    }
  }
  dropLines(on, w, h);
  const rows = new Array(h).fill(0);
  const cols = new Array(w).fill(0);
  let total = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (on[y * w + x]) {
        rows[y]++;
        cols[x]++;
        total++;
      }
    }
  }
  if (total < MIN_RUN) return null;
  // The box holding all but the thinnest TAIL of the content at each end: a stray pixel or a scrollbar does not stretch it.
  const lo = (a) => { let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (s > total * TAIL) return i; } return 0; };
  const hi = (a) => { let s = 0; for (let i = a.length - 1; i >= 0; i--) { s += a[i]; if (s > total * TAIL) return i + 1; } return a.length; };
  return { left: lo(cols) / w, top: lo(rows) / h, right: hi(cols) / w, bottom: hi(rows) / h };
}

/** The share of the content at each end of a box that does not count toward it. */
const TAIL = 0.04;
/** A horizontal or vertical run of content this share of the frame's side or longer is a border or a rule, not a subject. */
const LINE = 0.25;

/** Clears, in place, every content pixel on a horizontal or vertical run of at least LINE of the frame's width or height. */
function dropLines(on, w, h) {
  const clear = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!on[y * w + x]) { x++; continue; }
      let e = x;
      while (e < w && on[y * w + e]) e++;
      if (e - x >= LINE * w) for (let i = x; i < e; i++) clear.push(y * w + i);
      x = e;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!on[y * w + x]) { y++; continue; }
      let e = y;
      while (e < h && on[e * w + x]) e++;
      if (e - y >= LINE * h) for (let i = y; i < e; i++) clear.push(i * w + x);
      y = e;
    }
  }
  for (const i of clear) on[i] = 0;
}

/** The box around several boxes (nulls ignored), or null. */
function unionOf(boxes) {
  const real = boxes.filter(Boolean);
  if (!real.length) return null;
  return {
    left: Math.min(...real.map((b) => b.left)),
    top: Math.min(...real.map((b) => b.top)),
    right: Math.max(...real.map((b) => b.right)),
    bottom: Math.max(...real.map((b) => b.bottom)),
  };
}

/**
 * Which edges of the picture content touches: a box within `tol` (a share of the picture's side) of an edge reaches it, so
 * text there is cut or may be. `{ left, top, right, bottom }` booleans.
 */
function edgesOf(box, tol = 0.006) {
  if (!box) return { left: false, top: false, right: false, bottom: false };
  return { left: box.left <= tol, top: box.top <= tol, right: box.right >= 1 - tol, bottom: box.bottom >= 1 - tol };
}

/** How much of the picture's width a box takes, as a share. */
const fillOf = (box) => (box ? box.right - box.left : 0);

// --- Reading frames ---------------------------------------------------------------------------------------------

/** The picture a take shows in the film's frame (frame.js): under the strip when it has one, above the caption band always. */
function pictureArea(strip) {
  const top = strip ? STRIP_HEIGHT : 0;
  return { x: 0, y: top, width: FRAME.width, height: (strip ? PICTURE_HEIGHT - STRIP_HEIGHT : PICTURE_HEIGHT) };
}

/** A gray frame of the film at `t` seconds, cropped to `area` and scaled to MEASURE_WIDTH across: `{ gray, w, h }`. */
function grayFrame(ffmpeg, film, t, area) {
  const w = MEASURE_WIDTH;
  const h = 2 * Math.round((area.height * w) / area.width / 2);
  const out = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', t.toFixed(3), '-i', film, '-frames:v', '1', '-vf', `crop=${area.width}:${area.height}:${area.x}:${area.y},scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 24 });
  return { gray: Uint8Array.from(out), w, h };
}

/** The instants a segment is sampled at, in film seconds: SAMPLES across it, the first SETTLE seconds in (a short segment is sampled at its middle). */
function sampleTimes(seg) {
  const from = seg.start + Math.min(SETTLE, seg.duration / 2);
  const to = seg.start + Math.max(seg.duration - 0.2, seg.duration / 2);
  if (!(to > from + 0.1)) return [seg.start + seg.duration / 2];
  return Array.from({ length: SAMPLES }, (_, i) => from + ((to - from) * i) / (SAMPLES - 1));
}

/**
 * Where each plan segment starts in the film: the plan's `start`s run end to end, but a segment with a `crossfade` overlaps the
 * one before it by that long, so the film is shorter and each segment starts earlier by the crossfades up to and including it.
 * (Checked on take-2: the film's frames at 263 s and 266 s are the plan's segments at 269.8 s and 274.9 s.)
 */
function filmStarts(segments) {
  let overlap = 0;
  return segments.map((s) => {
    overlap += s.crossfade ?? 0;
    return s.start - overlap;
  });
}

/** The area of the picture a corner marker covers, as shares of the picture, from its transparent slide PNG's alpha, or undefined. */
function markerMask(ffmpeg, file, area) {
  if (!file || !fs.existsSync(file)) return undefined;
  const w = MEASURE_WIDTH;
  const h = 2 * Math.round((area.height * w) / area.width / 2);
  const out = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', file, '-vf', `alphaextract,crop=${area.width}:${area.height}:${area.x}:${area.y},scale=${w}:${h},format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 24 });
  return boxOf(Uint8Array.from(out), w, h, { threshold: 8 }) ?? undefined;
}

/**
 * The subject of every take segment of a rendered film: `[{ index, beat, take, strip, start, duration, box, edges, fill }]`.
 * `plan` is film-plan.json, `film` the mp4, `slidesDir` and `slideFiles` locate a segment's corner marker, which is ignored.
 */
function measureFilm({ ffmpeg, film, plan, slidesDir, slideFiles = {} }) {
  const rows = [];
  const starts = filmStarts(plan.segments);
  plan.segments.forEach((planned, index) => {
    const seg = { ...planned, start: starts[index] };
    if (!seg.take || seg.over) return;
    const area = pictureArea(Boolean(seg.strip));
    const mask = seg.marker ? markerMask(ffmpeg, path.join(slidesDir, slideFiles[seg.marker] ?? `${seg.marker}.png`), area) : undefined;
    const boxes = sampleTimes(seg).map((t) => {
      const f = grayFrame(ffmpeg, film, t, area);
      return boxOf(f.gray, f.w, f.h, { mask });
    });
    const box = unionOf(boxes);
    rows.push({ index, beat: seg.beat, take: seg.take, strip: Boolean(seg.strip), start: seg.start, duration: seg.duration, box, edges: edgesOf(box), fill: fillOf(box) });
  });
  return rows;
}

function main(argv) {
  const takeDir = path.resolve(argv[0] ?? '');
  const jsonAt = argv.indexOf('--json');
  const { findTool } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  const plan = JSON.parse(fs.readFileSync(path.join(takeDir, 'film-plan.json'), 'utf8'));
  const slidesDir = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'slides');
  const slideFiles = Object.fromEntries(require('./assemble').readSlides().map((s) => [s.id, s.file]));
  const rows = measureFilm({ ffmpeg, film: path.join(takeDir, 'film.mp4'), plan, slidesDir, slideFiles });
  const pct = (n) => `${(n * 100).toFixed(0).padStart(3)}%`;
  for (const r of rows) {
    const b = r.box;
    const edges = Object.entries(r.edges).filter(([, on]) => on).map(([k]) => k).join(',');
    console.log(`#${String(r.index).padStart(2)} beat ${String(r.beat).padStart(2)} ${r.take.padEnd(10)} ${r.start.toFixed(1).padStart(6)}s +${r.duration.toFixed(1).padStart(5)}  ` +
      (b ? `x ${pct(b.left)}-${pct(b.right)} y ${pct(b.top)}-${pct(b.bottom)} fills ${pct(r.fill)} wide${edges ? `  touches ${edges}` : ''}` : 'empty'));
  }
  if (jsonAt >= 0) fs.writeFileSync(argv[jsonAt + 1], `${JSON.stringify(rows, null, 2)}\n`);
}

module.exports = { MEASURE_WIDTH, THRESHOLD, MIN_RUN, SETTLE, SAMPLES, boxOf, unionOf, edgesOf, fillOf, pictureArea, sampleTimes, filmStarts, measureFilm };

if (require.main === module) main(process.argv.slice(2));
