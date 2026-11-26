'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { topIsMenuStrip, sampleTimes, checkRecording, assertNoMenuStrip, ROWS } = require('./menu-strip.js');
const { findTool } = require('../recorder');

const W = 64;
const rows = (...means) => Buffer.concat(means.map((m) => Buffer.alloc(W, m)));

test('a frame whose top rows are white is the menu strip; a dark one is not', () => {
  assert.strictEqual(topIsMenuStrip(rows(...Array(ROWS).fill(250)), W), true);
  assert.strictEqual(topIsMenuStrip(rows(...Array(ROWS).fill(20)), W), false);
});

test('one dark row among the top rows is not a strip (a white tab or a light theme is not the menu)', () => {
  assert.strictEqual(topIsMenuStrip(rows(250, 250, 250, 20, 250, 250, 250, 250), W), false);
});

test('a short buffer is an error, not a pass', () => {
  assert.throws(() => topIsMenuStrip(Buffer.alloc(W), W), /expected 8 rows/);
});

test('sampleTimes spreads the frames across the take and never lands on its end', () => {
  const t = sampleTimes(60, 6);
  assert.strictEqual(t.length, 6);
  assert.ok(t[0] > 0 && t[5] < 60);
});

const tools = { ffmpeg: findTool('ffmpeg'), ffprobe: findTool('ffprobe') };
const haveTools = Boolean(tools.ffmpeg && tools.ffprobe);

/** A 2 s 640x296 video: a dark screen, with a white band `band` pixels high along the top when `band` is set. */
function fixture(dir, name, band) {
  const out = path.join(dir, name);
  const vf = band ? `drawbox=x=0:y=0:w=iw:h=${band}:color=white:t=fill` : 'null';
  const r = spawnSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x1e1e1e:s=640x296:d=2:r=10', '-vf', vf, '-pix_fmt', 'yuv420p', out], { windowsHide: true });
  assert.strictEqual(r.status, 0, String(r.stderr));
  return out;
}

test('a recording with the strip along its top is refused; one without passes', { skip: !haveTools && 'ffmpeg not found' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-strip-'));
  try {
    const withStrip = fixture(dir, 'strip.mp4', 14);
    const without = fixture(dir, 'clean.mp4', 0);
    assert.ok(checkRecording(withStrip, tools).strips.length > 0);
    assert.throws(() => assertNoMenuStrip(withStrip, tools), /menu strip/);
    assert.deepStrictEqual(checkRecording(without, tools).strips, []);
    assert.doesNotThrow(() => assertNoMenuStrip(without, tools));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
