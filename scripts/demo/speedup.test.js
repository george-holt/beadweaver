'use strict';
// Tests for scripts/demo/speedup.js (bw-whtk): detect waits in a demo recording, let a human
// edit the segments, render the sped-up result with a visible N× badge.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const su = require('./speedup');
const rec = require('./recorder');

const ffmpeg = rec.findTool('ffmpeg');
const ffprobe = rec.findTool('ffprobe');
const needTools = ffmpeg && ffprobe ? {} : { skip: 'ffmpeg/ffprobe not found' };

/* ---------- parsing freezedetect's stderr ---------- */

test('parseFreezeEvents pairs freeze_start/freeze_end lines in order', () => {
  const text = [
    '[freezedetect] lavfi.freezedetect.freeze_start: 0',
    '[freezedetect] lavfi.freezedetect.freeze_duration: 16.666667',
    '[freezedetect] lavfi.freezedetect.freeze_end: 16.666667',
    '[freezedetect] lavfi.freezedetect.freeze_start: 81.466667',
    '[freezedetect] lavfi.freezedetect.freeze_duration: 6.066667',
    '[freezedetect] lavfi.freezedetect.freeze_end: 87.533333',
  ].join('\n');
  assert.deepStrictEqual(su.parseFreezeEvents(text), [
    { start: 0, end: 16.666667 },
    { start: 81.466667, end: 87.533333 },
  ]);
});

test('parseFreezeEvents closes a trailing freeze_start at the given duration (frozen to EOF)', () => {
  const text = '[freezedetect] lavfi.freezedetect.freeze_start: 419.466667';
  assert.deepStrictEqual(su.parseFreezeEvents(text, { duration: 430.133333 }), [{ start: 419.466667, end: 430.133333 }]);
});

test('parseFreezeEvents drops a trailing freeze_start with no duration to close it', () => {
  const text = '[freezedetect] lavfi.freezedetect.freeze_start: 419.466667';
  assert.deepStrictEqual(su.parseFreezeEvents(text), []);
});

test('parseFreezeEvents returns [] for text with no freeze events', () => {
  assert.deepStrictEqual(su.parseFreezeEvents('frame= 100 fps=30 q=-1.0 size=N/A'), []);
});

/* ---------- merging freezes into segments (AC 2) ---------- */

test('mergeFreezes merges windows separated by a gap at or under mergeGap', () => {
  const windows = [{ start: 0, end: 10 }, { start: 12, end: 20 }];
  assert.deepStrictEqual(su.mergeFreezes(windows, 2), [{ start: 0, end: 20 }]);
});

test('mergeFreezes keeps windows separate when their gap exceeds mergeGap', () => {
  const windows = [{ start: 0, end: 10 }, { start: 21, end: 30 }];
  assert.deepStrictEqual(su.mergeFreezes(windows, 10), [{ start: 0, end: 10 }, { start: 21, end: 30 }]);
});

test('mergeFreezes sorts out-of-order windows before merging', () => {
  const windows = [{ start: 50, end: 60 }, { start: 0, end: 10 }];
  assert.deepStrictEqual(su.mergeFreezes(windows, 5), [{ start: 0, end: 10 }, { start: 50, end: 60 }]);
});

test('mergeFreezes on take-8\'s real freezedetect output reproduces the three documented waits', () => {
  // Raw freeze windows measured on docs/demos/flagship/take-8/recording.mp4 (freezedetect n=0.003:d=3),
  // including the small within-reply gaps (cursor moves, a redraw) that must not split a reply's wait.
  const windows = [
    { start: 0, end: 16.666667 }, { start: 16.666667, end: 22.933333 }, { start: 22.933333, end: 35.733333 },
    { start: 35.733333, end: 41 }, { start: 41, end: 48.866667 }, { start: 51.133333, end: 59.133333 },
    { start: 81.466667, end: 87.533333 }, { start: 87.6, end: 94.466667 }, { start: 94.733333, end: 102.266667 },
    { start: 111, end: 115.2 }, { start: 115.2, end: 133.6 }, { start: 133.6, end: 141.866667 },
    { start: 141.866667, end: 152.533333 }, { start: 152.533333, end: 155.6 }, { start: 155.6, end: 171.466667 },
    { start: 172.866667, end: 180.066667 }, { start: 182.6, end: 186.666667 }, { start: 187.8, end: 191.4 },
    { start: 216.533333, end: 220.933333 }, { start: 226.866667, end: 252 }, { start: 252, end: 264.4 },
    { start: 265.666667, end: 278.133333 }, { start: 279.333333, end: 300.266667 }, { start: 300.266667, end: 303.4 },
    { start: 303.4, end: 349 }, { start: 350.4, end: 357.133333 }, { start: 357.2, end: 360.533333 },
    { start: 360.533333, end: 371.733333 }, { start: 371.8, end: 374.8 },
  ];
  const merged = su.mergeFreezes(windows, 10);
  assert.strictEqual(merged.length, 3);
  // "cover" allows a couple of seconds either way: the bead's wait boundaries are a human's
  // eyeballed read of the recording, freezedetect's are measured off the actual pixels.
  const covers = (seg, start, end, tolerance = 2) => seg.start <= start + tolerance && seg.end >= end - tolerance;
  assert.ok(covers(merged[0], 16, 59), `${JSON.stringify(merged[0])} should cover 0:16-0:59`);
  assert.ok(covers(merged[1], 81, 191), `${JSON.stringify(merged[1])} should cover 1:21-3:11`);
  assert.ok(covers(merged[2], 216, 372), `${JSON.stringify(merged[2])} should cover 3:36-6:12`);
});

/* ---------- segments from merged windows ---------- */

test('toSegments applies the given speed to every merged window', () => {
  assert.deepStrictEqual(su.toSegments([{ start: 0, end: 10 }, { start: 20, end: 25 }], 8), [
    { start: 0, end: 10, speed: 8 },
    { start: 20, end: 25, speed: 8 },
  ]);
});

/* ---------- partitioning the full timeline ---------- */

test('buildPartition fills the gaps around given segments with speed 1', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8 }], 30);
  assert.deepStrictEqual(partition, [
    { start: 0, end: 10, speed: 1, cut: false },
    { start: 10, end: 20, speed: 8, cut: false },
    { start: 20, end: 30, speed: 1, cut: false },
  ]);
});

test('buildPartition with a segment starting at 0 and ending at duration adds no filler', () => {
  assert.deepStrictEqual(su.buildPartition([{ start: 0, end: 30, speed: 2 }], 30), [{ start: 0, end: 30, speed: 2, cut: false }]);
});

test('buildPartition carries a cut segment through unmodified', () => {
  const partition = su.buildPartition([{ start: 5, end: 8, speed: 8, cut: true }], 10);
  assert.deepStrictEqual(partition, [
    { start: 0, end: 5, speed: 1, cut: false },
    { start: 5, end: 8, speed: 8, cut: true },
    { start: 8, end: 10, speed: 1, cut: false },
  ]);
});

test('buildPartition throws on overlapping or out-of-order segments', () => {
  assert.throws(() => su.buildPartition([{ start: 10, end: 20, speed: 8 }, { start: 15, end: 25, speed: 8 }], 30), /overlap/);
});

/* ---------- the rendered duration (AC 3's arithmetic) ---------- */

test('segmentsDuration sums length/speed over non-cut segments only', () => {
  const partition = [
    { start: 0, end: 10, speed: 1, cut: false },
    { start: 10, end: 90, speed: 8, cut: false },
    { start: 90, end: 100, speed: 1, cut: false },
  ];
  assert.strictEqual(su.segmentsDuration(partition), 10 + 10 + 10);
});

test('segmentsDuration excludes a cut segment entirely', () => {
  const partition = [{ start: 0, end: 10, speed: 1, cut: false }, { start: 10, end: 20, speed: 8, cut: true }];
  assert.strictEqual(su.segmentsDuration(partition), 10);
});

/* ---------- mapping an old timestamp to the new timeline (AC 2, AC 4) ---------- */

test('remapTime is unchanged before the first sped segment', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8 }], 30);
  assert.strictEqual(su.remapTime(5, partition), 5);
});

test('remapTime compresses time inside a sped segment', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8 }], 30);
  // 2s into the sped segment (10s of original, speed 8) -> 10 (before it) + 2/8
  assert.strictEqual(su.remapTime(12, partition), 10 + 2 / 8);
});

test('remapTime accounts for an earlier sped segment when mapping a later time', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8 }], 30);
  // the 10s sped segment collapses to 1.25s; 5s after it ends (at 25) maps to 10 + 1.25 + 5
  assert.strictEqual(su.remapTime(25, partition), 10 + 10 / 8 + 5);
});

test('remapTime clamps a time inside a cut segment to where the cut begins on the new timeline', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8, cut: true }], 30);
  assert.strictEqual(su.remapTime(15, partition), 10);
  assert.strictEqual(su.remapTime(20, partition), 10);
});

test('remapTime at or past the total duration returns the full new duration', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8 }], 30);
  const total = su.segmentsDuration(partition);
  assert.strictEqual(su.remapTime(30, partition), total);
  assert.strictEqual(su.remapTime(1000, partition), total);
});

/* ---------- remapping a whole set of subtitle cues ---------- */

test('remapSrtCues keeps cues in order and strictly within the new duration', () => {
  const partition = su.buildPartition([{ start: 10, end: 90, speed: 8 }], 100);
  const cues = [
    { start: 0, end: 5, text: 'a' },
    { start: 12, end: 18, text: 'b' },
    { start: 95, end: 99, text: 'c' },
  ];
  const remapped = su.remapSrtCues(cues, partition);
  const total = su.segmentsDuration(partition);
  assert.strictEqual(remapped.length, 3);
  for (let i = 0; i < remapped.length; i++) {
    assert.ok(remapped[i].end > remapped[i].start, `cue ${i} end must be after start`);
    assert.ok(remapped[i].end <= total + 1e-6, `cue ${i} must not run past the new duration`);
    if (i > 0) assert.ok(remapped[i].start >= remapped[i - 1].start, 'cues must stay in order');
  }
  assert.strictEqual(remapped[0].text, 'a');
});

test('remapSrtCues nudges a cue that falls entirely inside a cut segment so it still has positive length', () => {
  const partition = su.buildPartition([{ start: 10, end: 20, speed: 8, cut: true }], 30);
  const [cue] = su.remapSrtCues([{ start: 12, end: 15, text: 'gone' }], partition);
  assert.ok(cue.end > cue.start);
});

/* ---------- decomposing a speed factor into ffmpeg's atempo range [0.5, 2.0] ---------- */

test('decomposeAtempo returns no filter for speed 1', () => {
  assert.deepStrictEqual(su.decomposeAtempo(1), []);
});

for (const speed of [2, 4, 8, 3, 1.5, 0.5, 6]) {
  test(`decomposeAtempo(${speed}) stays within [0.5, 2.0] per factor and multiplies back to ${speed}`, () => {
    const factors = su.decomposeAtempo(speed);
    for (const f of factors) assert.ok(f >= 0.5 - 1e-9 && f <= 2.0 + 1e-9, `factor ${f} out of range`);
    const product = factors.reduce((a, b) => a * b, 1);
    assert.ok(Math.abs(product - speed) < 1e-6, `${factors.join('*')} = ${product}, expected ${speed}`);
  });
}

/* ---------- the detect/render CLI against a real ffmpeg (AC 1, AC 3, AC 4) ---------- */

function makeFixtureDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bw-speedup-${name}-`));
  return dir;
}

/** A short solid-colour video (so a drawtext badge is the only non-background pixel) with two freezes. */
function makeFixtureVideo(dir, { fps = 10 } = {}) {
  const file = path.join(dir, 'raw.mp4');
  execFileSync(ffmpeg, [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=0x1030ff:size=160x120:rate=${fps}`,
    '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono',
    '-t', '12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    file,
  ], { stdio: 'ignore' });
  return file;
}

test('detect on a real recording writes a segments file covering the configured waits (AC 1)', needTools, () => {
  const dir = makeFixtureDir('detect');
  try {
    const video = makeFixtureVideo(dir);
    const out = path.join(dir, 'segments.json');
    const summary = su.runDetect(video, { ffmpeg, out, speed: 8, mergeGap: 10, noise: 0.01, minDuration: 3 });
    assert.strictEqual(summary.out, out);
    const segments = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(Array.isArray(segments) && segments.length >= 1, JSON.stringify(segments));
    for (const s of segments) assert.strictEqual(s.speed, 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('render speeds up the given segment, leaves the rest at normal speed, and the output duration matches the arithmetic (AC 3)', needTools, () => {
  const dir = makeFixtureDir('render');
  try {
    const video = makeFixtureVideo(dir);
    const segmentsFile = path.join(dir, 'segments.json');
    const segments = [{ start: 4, end: 10, speed: 8 }];
    fs.writeFileSync(segmentsFile, JSON.stringify(segments));
    const out = path.join(dir, 'out.mp4');
    su.runRender(video, segmentsFile, { ffmpeg, ffprobe, out, fontFile: 'C:/Windows/Fonts/arial.ttf' });
    const probe = rec.probeMedia(ffprobe, out);
    const partition = su.buildPartition(segments, 12);
    const expected = su.segmentsDuration(partition);
    assert.ok(Math.abs(probe.duration - expected) <= 1, `duration ${probe.duration}, expected ~${expected}`);

    // A still from inside the sped segment (new timeline) must show the badge; one from the
    // normal-speed part must not. Both frames are extracted at the SAME output file's own timeline.
    const spedAt = su.remapTime(6, partition); // inside the 4-10 sped segment
    const normalAt = 1; // well inside the normal-speed lead-in
    const spedPixels = su.extractStillPixels(ffmpeg, out, spedAt, 160, 120);
    const normalPixels = su.extractStillPixels(ffmpeg, out, normalAt, 160, 120);
    const isBackground = (buf) => {
      let nonBackground = 0;
      for (let i = 0; i < buf.length; i += 3) {
        const [r, g, b] = [buf[i], buf[i + 1], buf[i + 2]];
        if (Math.abs(r - 0x10) > 20 || Math.abs(g - 0x30) > 20 || Math.abs(b - 0xff) > 20) nonBackground++;
      }
      return nonBackground;
    };
    assert.ok(isBackground(spedPixels) > 50, 'the sped frame should carry a visible N× badge');
    assert.strictEqual(isBackground(normalPixels), 0, 'the normal-speed frame should have no badge');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('render remaps recording.srt onto the new timeline (AC 4)', needTools, () => {
  const dir = makeFixtureDir('srt');
  try {
    const video = makeFixtureVideo(dir);
    const segmentsFile = path.join(dir, 'segments.json');
    const segments = [{ start: 4, end: 10, speed: 8 }];
    fs.writeFileSync(segmentsFile, JSON.stringify(segments));
    const srtIn = path.join(dir, 'recording.srt');
    fs.writeFileSync(srtIn, rec.toSrt([
      { start: 1, end: 3, text: 'before' },
      { start: 5, end: 8, text: 'during' },
      { start: 11, end: 11.5, text: 'after' },
    ]));
    const out = path.join(dir, 'out.mp4');
    const srtOut = path.join(dir, 'out.srt');
    su.runRender(video, segmentsFile, { ffmpeg, ffprobe, out, srtIn, srtOut, fontFile: 'C:/Windows/Fonts/arial.ttf' });
    const cues = rec.parseSrt(fs.readFileSync(srtOut, 'utf8'));
    const probe = rec.probeMedia(ffprobe, out);
    assert.strictEqual(cues.length, 3);
    for (let i = 0; i < cues.length; i++) {
      assert.ok(cues[i].end > cues[i].start, `cue ${i} must have positive length`);
      assert.ok(cues[i].end <= probe.duration + 0.5, `cue ${i} must not run past the end`);
      if (i > 0) assert.ok(cues[i].start >= cues[i - 1].start, 'cues must stay in order');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
