'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// bw-gtru retired the crop (bw-myte) and the caption band (bw-vjme): captions are a soft track (bw-fjvz), so no screen is
// tightened to a box or left a strip below. This file keeps its name so the old crop tests' command still runs.

test('there is no crop module: no screen is tightened to a box', () => {
  assert.ok(!fs.existsSync(path.join(__dirname, 'crop.js')), 'crop.js is gone');
});

test('no beat source carries a crop, and none of its frames is tightened to a box (bw-myte retired)', () => {
  const { BEAT_SOURCES } = require('./assemble');
  for (const p of BEAT_SOURCES.flat()) {
    assert.strictEqual(p.crop, undefined, 'a part has no crop');
    for (const f of p.frames ?? []) assert.strictEqual(f.crop, undefined, `frame ${JSON.stringify(f)} has no crop`);
  }
});

test('the request and its questions are framed alike, the whole screen, so the prompt\'s top and the questions\' bottom are in view and nothing reframes between them (bw-gtru)', () => {
  const { BEAT_SOURCES } = require('./assemble');
  const parts = BEAT_SOURCES.flat().filter((p) => p.mark === 'request' || p.mark === 'questions');
  assert.strictEqual(parts.length, 2);
  // (x is moved off the closed sidebar's share, assemble.js withoutSidebar; z and y are the whole screen's.)
  for (const p of parts) assert.deepStrictEqual(p.frames.map((f) => [f.z, f.y]), [[1, 0.5]]);
  assert.deepStrictEqual(parts[0].frames, parts[1].frames);
});

test('the explainer takes record with the editor minimap off (bw-gtru)', () => {
  const { FRAME_SETTINGS } = require('./frame');
  assert.strictEqual(FRAME_SETTINGS['editor.minimap.enabled'], false);
});
