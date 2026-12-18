'use strict';

/*
 * Frames of the slide entrances (bw-mcqv): renders a title card's pop-in and a text slide's rise-in through the same ffmpeg
 * filters the film uses (assemble.js entranceFilter) and saves the start, middle and end of each, as PNGs and one contact
 * sheet each, under docs/demos/explainer/entrances/. `node scripts/demo/explainer/entrance-frames.js`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ENTRANCE, entranceFilter } = require('./assemble');
const { OUTPUT } = require('./frame');
const { PAPER } = require('./slide-pages');
const { findTool } = require('../recorder');

const ROOT = path.join(__dirname, '..', '..', '..');
const SLIDES = path.join(ROOT, 'docs', 'demos', 'explainer', 'slides');
const OUT = path.join(ROOT, 'docs', 'demos', 'explainer', 'entrances');
/** The paper the slides enter over (bw-xevr: the Cobalt Paper slides are cream; slides.json's `background` is what the film uses). */
const BACKGROUND = PAPER.paper;
/** The two entrances shown: a slide with the art band (fade) and one without (rise); the film's own slides. */
const SHOWN = [
  { name: 'title-fade', slide: '01-opening-title.png', preset: 'fade' },
  { name: 'figure-rise', slide: '05-failure-dice-roll.png', preset: 'rise' },
];
/** Seconds into the entrance of the start, the middle and the end (the text at rest). */
const AT = { start: 0, middle: ENTRANCE.seconds / 2, end: ENTRANCE.seconds + 0.3 };

function frame(ffmpeg, { slide, preset }, t, file) {
  const { pre, overlay } = entranceFilter(preset);
  const seconds = 2;
  const graph = `[1:v]fps=${OUTPUT.fps},scale=${OUTPUT.width}:${OUTPUT.height},setsar=1,format=rgba,${pre}[e];[0:v]setsar=1[b];[b][e]overlay=${overlay}:shortest=1,format=yuv420p`;
  const r = spawnSync(
    ffmpeg,
    ['-y', '-loglevel', 'error', '-f', 'lavfi', '-t', String(seconds), '-i', `color=c=${BACKGROUND}:s=${OUTPUT.width}x${OUTPUT.height}:r=${OUTPUT.fps}`,
      '-loop', '1', '-framerate', String(OUTPUT.fps), '-t', String(seconds), '-i', path.join(SLIDES, slide),
      '-filter_complex', graph, '-ss', t.toFixed(3), '-frames:v', '1', file],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${slide} at ${t}s: ${r.stderr}`);
}

function main() {
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error('ffmpeg not found');
  fs.mkdirSync(OUT, { recursive: true });
  for (const shown of SHOWN) {
    for (const [when, t] of Object.entries(AT)) {
      const file = path.join(OUT, `${shown.name}-${when}.png`);
      frame(ffmpeg, shown, t, file);
      console.log(`${file} (${shown.preset}, ${t.toFixed(2)} s)`);
    }
  }
}

if (require.main === module) main();

module.exports = { SHOWN, AT };
