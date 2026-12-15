#!/usr/bin/env node
'use strict';

/*
 * Builds the cold-open film (bw-ysqd), as its own video or as the opening of an explainer take (bw-djga).
 *
 *   npm run demo:cold-open                         docs/demos/cold-open/film.mp4, from the newest footage already filmed
 *   npm run demo:cold-open -- --footage <take>     the same, from that explainer take's footage
 *   npm run demo:cold-open -- --stills-only        only the stills, from the film already there
 *   npm run demo:cold-open-take [-- --keep]        films its three recordings fresh into docs/demos/cold-open/footage, then builds
 *
 * Inputs: the narration clip (npm run demo:narrate -- cold-open), its word timings (transcribed and cached beside it) and three
 * recordings (footage.js). The explainer's one-command take builds it into take-<n>/cold-open/ from the take's own recording of
 * sections 4, 5 and 7 (buildForTake). The plan, every number in it and its tests are in plan.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const P = require('./plan');
const F = require('./footage');
const { findTool } = require('../recorder');
const { renderOverlay } = require('../shared/cursor/overlay');

const REPO = path.join(__dirname, '..', '..', '..');
const DEMO = path.join(REPO, 'docs', 'demos', 'cold-open');
// BW_NARRATION=voiceover: the author's recorded read (explainer/align.js --cold-open cuts it into voiceover/00-cold-open.wav).
const VOICEOVER = process.env.BW_NARRATION === 'voiceover';
const NARRATION = VOICEOVER
  ? { dir: path.join(REPO, 'docs', 'demos', 'explainer', 'voiceover'), file: '00-cold-open.wav', fix: 'npm run demo:align-voiceover -- --cold-open --wav <the read>' }
  : { dir: path.join(DEMO, 'narration'), file: '01-cold-open.wav', fix: 'npm run demo:narrate -- cold-open' };

const run = (cmd, args, what) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true });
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
async function pointerOverlay(clip, doc, ffmpeg, work) {
  const parked = clickNamed(doc, 'Merge… demo-hello.1');
  const merge = clickNamed(doc, 'Merge');
  const clicks = [{ t: 0, rect: parked.rect, hover: true }];
  if (clip.pointer === 'merge') clicks.push({ t: Math.max(0.01, +(merge.t - clip.recFrom).toFixed(3)), rect: merge.rect, label: 'Merge' });
  const out = path.join(work, `${clip.id}-pointer.webm`);
  await renderOverlay({ clicks: { version: 1, width: doc.width, height: doc.height, clicks }, fps: P.FPS, duration: clip.to - clip.from, out, ffmpeg });
  return out;
}

/**
 * Builds film.mp4, film.srt, film.json and stills/ into `out` from `footage` (footage.js: each recording's folder), or from
 * the newest footage there is. Returns film.json's content.
 */
async function build({ footage, out = DEMO, stillsOnly = false, log = console.log } = {}) {
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg and ffprobe are needed');
  const source = footage ? { footage, times: F.timesOf(footage) } : F.latestFootage();
  log(`cold open: footage ${Object.values(source.footage).join(', ')}`);
  const voice = path.join(NARRATION.dir, NARRATION.file);
  if (!fs.existsSync(voice)) throw new Error(`no narration clip at ${voice} (${NARRATION.fix})`);
  // The clip's own word timings, transcribed when the clip is new and cached by its sha256 in words.json beside it.
  const words = require('../explainer/cues').clipWords(NARRATION.dir, NARRATION.file);
  const work = path.join(out, 'film-work');
  fs.mkdirSync(work, { recursive: true });
  const srt = path.join(out, 'film.srt');
  fs.writeFileSync(srt, P.captionsSrt(words));
  const cue = P.cues(words);
  const plan = P.clips(cue, source.times);
  const dissolves = P.dissolves(plan);
  const film = path.join(out, 'film.mp4');

  if (!stillsOnly) {
    const clicks457 = JSON.parse(fs.readFileSync(path.join(source.footage[P.SECTIONS457], 'clicks.json'), 'utf8'));
    const inputs = [];
    const filters = [];
    let k = 0;
    const input = (args) => { inputs.push(...args); return k++; };
    const labels = {};
    for (const clip of plan.clips) {
      const dur = clip.to - clip.from;
      const file = path.join(source.footage[clip.take], 'recording.mp4');
      const i = input(['-ss', String(clip.recFrom), '-t', String(clip.srcSeconds ?? dur + 0.1), '-i', file]);
      const o = clip.pointer ? input(['-c:v', 'libvpx-vp9', '-i', await pointerOverlay(clip, clicks457, ffmpeg, work)]) : null;
      log(`clip ${clip.id}: ${clip.take} from ${clip.recFrom}s, film ${clip.from.toFixed(3)}-${clip.to.toFixed(3)}s`);
      filters.push(P.clipFilter(clip, plan.moves, { inLabel: `${i}:v`, overlayLabel: o === null ? null : `${o}:v`, outLabel: `c_${clip.id}` }));
      labels[clip.id] = `c_${clip.id}`;
    }
    // The dissolve chain: each dissolve starts when its two clips overlap, in the accumulated stream's own time.
    let acc = labels.spec;
    const order = [['spec', 'questions'], ['questions', 'running'], ['running', 'merge'], ['merge', 'walk']];
    dissolves.forEach((d, n) => {
      const next = labels[d.to];
      const label = n === dissolves.length - 1 ? 'chain' : `x${n}`;
      filters.push(`[${acc}][${next}]xfade=transition=${d.dip ? 'fadeblack' : 'fade'}:duration=${(d.frames / P.FPS).toFixed(6)}:offset=${d.start.toFixed(6)}[${label}]`);
      acc = label;
      if (order[n][1] !== d.to) throw new Error(`dissolve ${n} joins ${d.to}, the chain expects ${order[n][1]}`);
    });
    filters.push(`[chain]fade=t=out:st=${P.TOTAL - P.FADE_OUT}:d=${P.FADE_OUT},format=yuv420p[vout]`);
    const audio = input(['-i', voice]);
    const ms = Math.round(P.LEAD_IN * 1000);
    filters.push(`[${audio}:a]adelay=${ms}|${ms},apad=whole_dur=${P.TOTAL},aresample=48000,atrim=0:${P.TOTAL}[aout]`);
    const script = path.join(work, 'filter.txt');
    fs.writeFileSync(script, filters.join(';\n'));
    // Rendered beside the film and moved onto it last: a build that fails leaves the film that was there.
    const plain = path.join(work, 'film-nosubs.mp4');
    run(ffmpeg, [
      '-y', '-loglevel', 'error', ...inputs, '-/filter_complex', script, '-map', '[vout]', '-map', '[aout]',
      '-r', String(P.FPS), '-t', String(P.TOTAL), '-c:v', 'libx264', '-crf', '17', '-preset', 'slow', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', plain,
    ], 'ffmpeg film');
    // Soft subtitles (film.srt, timed to the narration): a switchable track, not burned into the picture.
    run(ffmpeg, [
      '-y', '-loglevel', 'error', '-i', plain, '-i', srt, '-map', '0:v', '-map', '0:a', '-map', '1:0',
      '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English',
      '-disposition:s:0', 'default', '-movflags', '+faststart', film,
    ], 'ffmpeg subtitles');
    log(`wrote ${film} with a soft English subtitle track`);
  }

  // The evidence: one still per shot at its cue, the camera at rest at Merge, the whole window, and frames inside each dissolve.
  const stills = path.join(out, 'stills');
  fs.rmSync(stills, { recursive: true, force: true }); // a stale still from an earlier cut is not evidence of this one
  fs.mkdirSync(stills, { recursive: true });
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
  for (const [name, t] of frames) {
    run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', film, '-frames:v', '1', path.join(stills, `${name}.png`)], `still ${name}`);
  }
  const { stdout } = run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', film], 'ffprobe');
  const info = { duration: Number(stdout.trim()), cues: cue, rest: plan.rest, dissolves: dissolves.map((d) => ({ at: d.at, frames: d.frames })), stills: frames.map(([n, t]) => ({ name: `${n}.png`, at: Number(t.toFixed(3)) })) };
  fs.writeFileSync(path.join(out, 'film.json'), `${JSON.stringify(info, null, 2)}\n`);
  log(`film ${info.duration.toFixed(2)}s; ${frames.length} stills in ${stills}`);
  return info;
}

/** The cold open of an explainer take, built into take-<n>/cold-open/ from the take's own footage. */
const buildForTake = (take, options = {}) => build({ ...options, footage: F.takeFootage(take), out: F.inTake(take) });

function parseArgs(argv) {
  const a = { record: false, keep: false, stillsOnly: false, take: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--record') a.record = true;
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--stills-only') a.stillsOnly = true;
    else if (argv[i] === '--footage' && argv[i + 1]) a.take = path.resolve(argv[++i]);
    else throw new Error(`unexpected argument ${argv[i]}; usage: npm run demo:cold-open [-- --footage <explainer take>] [--stills-only], or npm run demo:cold-open-take [-- --keep] to film it fresh`);
  }
  if (a.record && (a.take || a.stillsOnly)) throw new Error('--record films fresh footage: it takes neither --footage nor --stills-only');
  return a;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (!args.record) return build({ footage: args.take && F.takeFootage(args.take), stillsOnly: args.stillsOnly });
  const footage = F.ownFootage();
  await F.filmScenes(footage, args);
  await require('../explainer/sections457').runSections457(['--out', footage[P.SECTIONS457], '--record', ...(args.keep ? ['--keep'] : [])]);
  return build({ footage });
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { build, buildForTake, parseArgs, main };
