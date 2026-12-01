#!/usr/bin/env node
'use strict';

/*
 * Builds the cold-open film (bw-ysqd): docs/demos/cold-open/film.mp4 and its stills.
 *
 *   npm run demo:cold-open [-- --footage <explainer take dir>] [--stills-only]
 *
 * Inputs: the narration clip (npm run demo:narrate -- cold-open), its word timings (docs/demos/cold-open/words.json) and the
 * film's own recordings (docs/demos/cold-open/footage: spec, questions, sections457). Nothing under docs/demos/explainer is
 * written. The plan, every number in it and its tests are in plan.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const P = require('./plan');
const { findTool } = require('../recorder');
const { renderOverlay } = require('../shared/cursor/overlay');

const REPO = path.join(__dirname, '..', '..', '..');
const DEMO = path.join(REPO, 'docs', 'demos', 'cold-open');
const WORK = path.join(DEMO, 'film-work');
// BW_NARRATION=voiceover: the author's recorded read (explainer/align.js --cold-open cuts it into voiceover/00-cold-open.wav).
const VOICEOVER = process.env.BW_NARRATION === 'voiceover';
const VOICEOVER_DIR = path.join(REPO, 'docs', 'demos', 'explainer', 'voiceover');
const NARRATION = VOICEOVER ? path.join(VOICEOVER_DIR, '00-cold-open.wav') : path.join(DEMO, 'narration', '01-cold-open.wav');

/** The folder holding the recordings of a clip that is not the film's own (none now: every clip is in docs/demos/cold-open/footage); `--footage <take dir>`. */
function footageDir(arg) {
  if (arg) return path.resolve(arg);
  throw new Error('a clip is not the film\'s own and no --footage <take dir> was given');
}

const run = (cmd, args, what) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || '').slice(-2000)}`);
  return r;
};

/** Where the pointer of the take's own clicks.json sits for `label`. */
function clickNamed(doc, label) {
  const c = doc.clicks.find((k) => k.label === label);
  if (!c) throw new Error(`sections457 clicks.json has no click "${label}"`);
  return c;
}

/** A pointer overlay (VP9 with alpha) for `clip`: parked at the pointer's last place, or gliding on to Merge and pressing it. */
async function pointerOverlay(clip, doc, ffmpeg) {
  const parked = clickNamed(doc, 'Merge… demo-hello.1');
  const merge = clickNamed(doc, 'Merge');
  const clicks = [{ t: 0, rect: parked.rect, hover: true }];
  if (clip.pointer === 'merge') clicks.push({ t: Math.max(0.01, +(merge.t - clip.recFrom).toFixed(3)), rect: merge.rect, label: 'Merge' });
  const out = path.join(WORK, `${clip.id}-pointer.webm`);
  await renderOverlay({ clicks: { version: 1, width: doc.width, height: doc.height, clicks }, fps: P.FPS, duration: clip.to - clip.from, out, ffmpeg });
  return out;
}

async function build({ footage, stillsOnly = false, log = console.log } = {}) {
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg and ffprobe are needed');
  // The recorded read's word timings are transcribed (and cached in voiceover/words.json) and its captions written to film.srt.
  const words = VOICEOVER
    ? require('../explainer/cues').clipWords(VOICEOVER_DIR, '00-cold-open.wav')
    : JSON.parse(fs.readFileSync(path.join(DEMO, 'words.json'), 'utf8'));
  if (VOICEOVER) fs.writeFileSync(path.join(DEMO, 'film.srt'), P.captionsSrt(words));
  const cue = P.cues(words);
  const plan = P.clips(cue);
  const dissolves = P.dissolves(plan);
  const film = path.join(DEMO, 'film.mp4');
  fs.mkdirSync(WORK, { recursive: true });

  if (!stillsOnly) {
    const dir = plan.clips.some((clip) => !clip.own) ? footageDir(footage) : null;
    const clicks457 = JSON.parse(fs.readFileSync(path.join(DEMO, 'footage', P.SECTIONS457, 'clicks.json'), 'utf8'));
    const inputs = [];
    const filters = [];
    let k = 0;
    const input = (args) => { inputs.push(...args); return k++; };
    const labels = {};
    for (const clip of plan.clips) {
      const dur = clip.to - clip.from;
      const file = clip.own ? path.join(DEMO, 'footage', clip.take, 'recording.mp4') : path.join(dir, clip.take, 'recording.mp4');
      // The recording runs out before the last shot does: the held last frame is shot 6's own tpad.
      const i = input(['-ss', String(clip.recFrom), '-t', String(clip.srcSeconds ?? dur + 0.1), '-i', file]);
      const o = clip.pointer ? input(['-c:v', 'libvpx-vp9', '-i', await pointerOverlay(clip, clicks457, ffmpeg)]) : null;
      log(`clip ${clip.id}: ${clip.take} from ${clip.recFrom}s, film ${clip.from.toFixed(3)}-${clip.to.toFixed(3)}s`);
      filters.push(P.clipFilter(clip, plan.moves, { inLabel: `${i}:v`, overlayLabel: o === null ? null : `${o}:v`, outLabel: `c_${clip.id}` }));
      labels[clip.id] = `c_${clip.id}`;
    }
    // The dissolve chain: each dissolve starts when its two clips overlap, in the accumulated stream's own time.
    let acc = labels.spec;
    const order = [['spec', 'questions'], ['questions', 'running'], ['running', 'merge'], ['merge', 'walk']];
    dissolves.forEach((d, n) => {
      const next = labels[d.to];
      const out = n === dissolves.length - 1 ? 'chain' : `x${n}`;
      filters.push(`[${acc}][${next}]xfade=transition=${d.dip ? 'fadeblack' : 'fade'}:duration=${(d.frames / P.FPS).toFixed(6)}:offset=${d.start.toFixed(6)}[${out}]`);
      acc = out;
      if (order[n][1] !== d.to) throw new Error(`dissolve ${n} joins ${d.to}, the chain expects ${order[n][1]}`);
    });
    filters.push(`[chain]fade=t=out:st=${P.TOTAL - P.FADE_OUT}:d=${P.FADE_OUT},format=yuv420p[vout]`);
    const audio = input(['-i', NARRATION]);
    const ms = Math.round(P.LEAD_IN * 1000);
    filters.push(`[${audio}:a]adelay=${ms}|${ms},apad=whole_dur=${P.TOTAL},aresample=48000,atrim=0:${P.TOTAL}[aout]`);
    const script = path.join(WORK, 'filter.txt');
    fs.writeFileSync(script, filters.join(';\n'));
    run(ffmpeg, [
      '-y', '-loglevel', 'error', ...inputs, '-/filter_complex', script, '-map', '[vout]', '-map', '[aout]',
      '-r', String(P.FPS), '-t', String(P.TOTAL), '-c:v', 'libx264', '-crf', '17', '-preset', 'slow', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', film,
    ], 'ffmpeg film');
    // Soft subtitles (film.srt, timed to the narration): a switchable track, not burned into the picture.
    const plain = path.join(WORK, 'film-nosubs.mp4');
    fs.rmSync(plain, { force: true });
    fs.renameSync(film, plain);
    run(ffmpeg, [
      '-y', '-loglevel', 'error', '-i', plain, '-i', path.join(DEMO, 'film.srt'), '-map', '0:v', '-map', '0:a', '-map', '1:0',
      '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English',
      '-disposition:s:0', 'default', '-movflags', '+faststart', film,
    ], 'ffmpeg subtitles');
    log(`wrote ${film} with a soft English subtitle track`);
  }

  // The evidence: one still per shot at its cue, the camera at rest at Merge, the whole window, and frames inside each dissolve.
  const stills = path.join(DEMO, 'stills');
  fs.rmSync(stills, { recursive: true, force: true }); // a stale still from an earlier cut is not evidence of this one
  fs.mkdirSync(stills, { recursive: true });
  const b = plan.boundaries;
  const shots = [
    ['shot1-small-spec', cue.spec + 0.5], ['shot2-agent-asked-questions', cue.questions + 1.2], ['shot3-broke-it-into-pieces', cue.pieces + 0.5],
    ['shot3-three-agents-building', cue.running + 0.5], ['shot3-finished-work-to-review', cue.board + 0.5], ['shot4-decision-to-review', cue.review + 0.6],
    ['rest-before-merge', plan.rest + 0.1], ['merge-pressed', cue.merge], ['shot5-purpose-and-proof', cue.tagline + 1.2],
    ['shot5-checks-proof', cue.tagline + 3.9], ['shot5-understand-the-project', cue.lastLine + 0.6],
  ];
  const frames = shots.map(([name, t]) => [name, t]);
  dissolves.forEach((d, n) => {
    for (const [tag, t] of [['a', d.start], ['b', d.at], ['c', d.end - 1 / P.FPS]]) frames.push([`dissolve${n + 1}-${tag}`, t]);
  });
  void b;
  for (const [name, t] of frames) {
    run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', film, '-frames:v', '1', path.join(stills, `${name}.png`)], `still ${name}`);
  }
  const { stdout } = run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', film], 'ffprobe');
  const info = { duration: Number(stdout.trim()), cues: cue, rest: plan.rest, dissolves: dissolves.map((d) => ({ at: d.at, frames: d.frames })), stills: frames.map(([n, t]) => ({ name: `${n}.png`, at: Number(t.toFixed(3)) })) };
  fs.writeFileSync(path.join(DEMO, 'film.json'), `${JSON.stringify(info, null, 2)}\n`);
  log(`film ${info.duration.toFixed(2)}s; ${frames.length} stills in ${stills}`);
  return info;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--footage');
  build({ footage: at >= 0 ? argv[at + 1] : null, stillsOnly: argv.includes('--stills-only') }).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { build, footageDir };
