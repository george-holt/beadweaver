'use strict';

/*
 * The explainer's before-and-after film (bw-pmmr): the old explainer on the left, the new one on the right, each clip the same
 * beat on both sides with a label naming the change it shows. A clip is `{ label, beads, before: seconds, after: seconds,
 * length }`; a sound clip is `{ sound: true, ... }` and plays one video then the other, full width (music cannot be heard side
 * by side). Pure: `clipArgs`, `soundArgs`. The rest runs ffmpeg.
 *
 *   node scripts/demo/explainer/side-by-side.js <before.mp4> <after.mp4> <out-dir> [--sound-old a.mp4 --sound-new b.mp4]
 *
 * The beat starts come from the two films' plans (film-plan.json): the sling beat (beat 13) opens at 244.0 s before and 222.2 s
 * after (the clip starts 2 s in, at the menu); the title card at 25 s in both; "failures together" (beat 6) at 134.0 s and 121.0 s.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** Each side's size in the film, and the label band above them. */
const SIDE = { width: 1600, height: 900 };
const BAND = 70;
const FONT = 'C\\:/Windows/Fonts/arial.ttf';

const CLIPS = [
  { id: 'camera', label: 'Camera moves ease out and carry motion blur', beads: ['bw-qqtg', 'bw-dsgg'], before: 246.0, after: 224.2, length: 8 },
  { id: 'title', label: 'The title card pops in', beads: ['bw-mcqv'], before: 25.0, after: 25.0, length: 6 },
  { id: 'slide', label: 'A text slide rises into place', beads: ['bw-mcqv'], before: 134.0, after: 121.0, length: 7 },
];

const esc = (s) => s.replace(/[:\\']/g, (c) => `\\${c}`);

/** ffmpeg args for one side-by-side clip: before left, after right, a label for each in the band, no sound. */
function clipArgs({ before, after, clip, out }) {
  const label = (text, x) => `drawtext=fontfile='${FONT}':text='${esc(text)}':fontsize=34:fontcolor=white:x=${x}:y=${(BAND - 34) / 2}`;
  const side = (i) => `[${i}:v]scale=${SIDE.width}:${SIDE.height},setsar=1,fps=30[s${i}]`;
  const graph = [
    side(0),
    side(1),
    `[s0][s1]hstack=inputs=2,pad=${SIDE.width * 2}:${SIDE.height + BAND}:0:${BAND}:color=0x14161c,` +
      `${label('Before (film of 2026-11-30)', 20)},${label(`After: ${clip.label} (${clip.beads.join(', ')})`, SIDE.width + 20)}[v]`,
  ].join(';');
  return ['-y', '-ss', String(clip.before), '-t', String(clip.length), '-i', before, '-ss', String(clip.after), '-t', String(clip.length), '-i', after,
    '-filter_complex', graph, '-map', '[v]', '-an', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', out];
}

/** ffmpeg args for one sound clip played full width: `label` in the band, the video's own sound kept, `length` seconds. */
function soundArgs({ file, label, length, from = 0, out }) {
  const graph = `[0:v]scale=${SIDE.width}:${SIDE.height},setsar=1,fps=30,pad=${SIDE.width * 2}:${SIDE.height + BAND}:${SIDE.width / 2}:${BAND}:color=0x14161c,` +
    `drawtext=fontfile='${FONT}':text='${esc(label)}':fontsize=34:fontcolor=white:x=20:y=${(BAND - 34) / 2}[v]`;
  return ['-y', '-ss', String(from), '-t', String(length), '-i', file, '-filter_complex', graph, '-map', '[v]', '-map', '0:a', '-ar', '48000', '-ac', '2',
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out];
}

function main(argv) {
  const [before, after, dir] = argv;
  const flag = (n) => argv[argv.indexOf(n) + 1];
  if (!before || !after || !dir) throw new Error('usage: side-by-side.js <before.mp4> <after.mp4> <out-dir> [--sound-old a.mp4 --sound-new b.mp4]');
  fs.mkdirSync(dir, { recursive: true });
  const run = (args) => {
    const r = spawnSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`);
  };
  const parts = [];
  for (const clip of CLIPS) {
    const out = path.join(dir, `${clip.id}.mp4`);
    run(clipArgs({ before, after, clip, out }));
    parts.push(out);
  }
  // Silent clips need a silent track so the parts join with the sound clips.
  const withSound = [];
  for (const p of parts) {
    const out = p.replace(/\.mp4$/, '-a.mp4');
    run(['-y', '-i', p, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:v', 'copy', '-c:a', 'aac', out]);
    withSound.push(out);
  }
  if (flag('--sound-old') && flag('--sound-new')) {
    const old = path.join(dir, 'sound-old.mp4');
    const fresh = path.join(dir, 'sound-new.mp4');
    run(soundArgs({ file: flag('--sound-old'), label: 'Sound, before: the section as it is now (no music)', length: 20, from: 5, out: old }));
    run(soundArgs({ file: flag('--sound-new'), label: 'Sound, after: the same section with the music bed (trial render, bw-hhgk; not in the film yet, bw-qqpq)', length: 20, from: 5, out: fresh }));
    withSound.push(old, fresh);
  }
  const list = path.join(dir, 'parts.txt');
  fs.writeFileSync(list, withSound.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  const film = path.join(dir, 'explainer-before-after.mp4');
  run(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', film]);
  console.log(`side-by-side: wrote ${film}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { CLIPS, SIDE, BAND, clipArgs, soundArgs };
