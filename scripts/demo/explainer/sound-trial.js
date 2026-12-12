'use strict';

/*
 * The explainer's sound trial (bw-hhgk): one section of a finished take's film.mp4 rendered three ways into a folder --
 * `as-now` (the section as it is), `bed` (a music bed ducked under the narration by sidechaincompress) and `bed-clicks`
 * (the bed plus a light tick on each click the take logged) -- and the bed's level under speech, in LU below the narration.
 *
 * Everything heard beyond the narration is synthesised here by ffmpeg (sine pads, a decaying sine tick): no third-party
 * recording, so no licence to carry. A bought or found track would have to bring its own (see the bead).
 *
 *   node scripts/demo/explainer/sound-trial.js <take-dir> <out-dir> [from-seconds] [length-seconds]
 *
 * Pure: chordInputs, tickTimes, measureArgs, parseIntegrated. The rest runs ffmpeg.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** The pad's chords (Hz), each held CHORD_SECONDS and crossfaded into the next. A minor, F, C, G: plain, and never in the way of a voice. */
const CHORDS = [
  [110, 164.81, 220, 261.63],
  [87.31, 174.61, 220, 261.63],
  [130.81, 196, 261.63, 329.63],
  [98, 196, 246.94, 293.66],
];
const CHORD_SECONDS = 16;
const CHORD_OVERLAP = 3;
/** The bed's level before ducking, dB, and the duck: how hard and how fast it gives way when the narration speaks. */
const BED_GAIN_DB = 0;
const DUCK = { threshold: 0.02, ratio: 2.5, attack: 150, release: 500 };
/**
 * A mouse click: a burst of noise (the switch's snap, no pitch to ring) with a short low thump under it (the button
 * bottoming out), each dying in milliseconds; `seconds` long, `gainDb` its level.
 */
const TICK = { noiseDecay: 450, thumpHz: 160, thumpDecay: 220, seconds: 0.04, gainDb: -12 };

/** The ffmpeg `-f lavfi` sources and the filter graph that make a pad `seconds` long: sines per chord, crossfaded, softened. */
function chordInputs(seconds) {
  const inputs = [];
  const graph = [];
  const chords = Math.ceil((seconds - CHORD_OVERLAP) / (CHORD_SECONDS - CHORD_OVERLAP));
  const labels = [];
  for (let c = 0; c < chords; c++) {
    const notes = CHORDS[c % CHORDS.length];
    const first = inputs.length;
    for (const hz of notes) inputs.push(`sine=f=${hz}:sample_rate=48000:d=${CHORD_SECONDS}`);
    const ins = notes.map((_, i) => `[${first + i}:a]`).join('');
    const delay = Math.round(c * (CHORD_SECONDS - CHORD_OVERLAP) * 1000);
    graph.push(
      `${ins}amix=inputs=${notes.length}:normalize=0,afade=t=in:d=${CHORD_OVERLAP},afade=t=out:st=${CHORD_SECONDS - CHORD_OVERLAP}:d=${CHORD_OVERLAP},adelay=${delay}:all=1[c${c}]`,
    );
    labels.push(`[c${c}]`);
  }
  graph.push(
    `${labels.join('')}amix=inputs=${chords}:normalize=0,lowpass=f=1400,tremolo=f=0.12:d=0.25,aecho=0.8:0.6:700:0.3,` +
      `volume=${BED_GAIN_DB}dB,atrim=end=${seconds.toFixed(3)},afade=t=in:d=2,afade=t=out:st=${(seconds - 3).toFixed(3)}:d=3,aformat=channel_layouts=stereo[bed]`,
  );
  return { inputs, graph };
}

/** Film seconds, within [from, from + length), at which the take's logged clicks land, from its plan's segments. */
function tickTimes(plan, clicksByTake, from, length) {
  const out = [];
  for (const seg of plan.segments) {
    const clicks = clicksByTake[seg.take];
    if (!clicks || seg.from === undefined || seg.to === undefined) continue;
    const speed = seg.speed > 1 ? seg.speed : 1;
    for (const c of clicks) {
      if (c.t < seg.from || c.t >= seg.to) continue;
      const at = seg.start + (c.t - seg.from) / speed - from;
      if (at >= 0 && at < length) out.push(Math.round(at * 1000) / 1000);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** ffmpeg args that print a file's integrated loudness (EBU R128) to stderr. */
const measureArgs = (file) => ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'];

/** The integrated loudness (LUFS) in ebur128's closing summary, or NaN. */
function parseIntegrated(log) {
  const summary = log.slice(log.lastIndexOf('Integrated loudness'));
  const m = /I:\s+(-?[\d.]+)\s+LUFS/.exec(summary);
  return m ? Number(m[1]) : NaN;
}

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-y', '-loglevel', 'error', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ').slice(0, 300)} failed: ${r.stderr}`);
}

function loudness(file) {
  const r = spawnSync('ffmpeg', measureArgs(file), { encoding: 'utf8', maxBuffer: 1 << 28 });
  return parseIntegrated(r.stderr);
}

function main(argv) {
  const [takeDir, outDir, fromArg = '157.11', lengthArg = '63.36'] = argv;
  if (!takeDir || !outDir) throw new Error('usage: sound-trial.js <take-dir> <out-dir> [from] [length]');
  const from = Number(fromArg);
  const length = Number(lengthArg);
  fs.mkdirSync(outDir, { recursive: true });
  const film = path.join(takeDir, 'film.mp4');
  const plan = JSON.parse(fs.readFileSync(path.join(takeDir, 'film-plan.json'), 'utf8'));
  const clicksByTake = {};
  for (const take of ['sections23', 'sections457']) {
    const f = path.join(takeDir, take, 'clicks.json');
    if (fs.existsSync(f)) clicksByTake[take] = JSON.parse(fs.readFileSync(f, 'utf8')).clicks;
  }
  const seg = ['-ss', String(from), '-t', String(length)];
  const asNow = path.join(outDir, 'as-now.mp4');
  const narration = path.join(outDir, 'narration.wav');
  const bedRaw = path.join(outDir, 'bed-raw.wav');
  const bedDucked = path.join(outDir, 'bed-ducked.wav');
  const ticks = path.join(outDir, 'ticks.wav');

  ffmpeg([...seg, '-i', film, '-c', 'copy', asNow]);
  ffmpeg([...seg, '-i', film, '-vn', '-ar', '48000', '-ac', '2', narration]);

  const { inputs, graph } = chordInputs(length);
  ffmpeg([...inputs.flatMap((s) => ['-f', 'lavfi', '-i', s]), '-filter_complex', graph.join(';'), '-map', '[bed]', bedRaw]);
  ffmpeg([
    '-i', bedRaw, '-i', narration,
    '-filter_complex',
    `[0:a][1:a]sidechaincompress=threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attack}:release=${DUCK.release}:makeup=1[d]`,
    '-map', '[d]', bedDucked,
  ]);

  const times = tickTimes(plan, clicksByTake, from, length);
  const tickChain = times.length
    ? `aevalsrc='(0.8*(2*random(0)-1)*exp(-t*${TICK.noiseDecay})+0.5*sin(2*PI*${TICK.thumpHz}*t)*exp(-t*${TICK.thumpDecay}))':d=${TICK.seconds}:s=48000,highpass=f=120,lowpass=f=7000,volume=${TICK.gainDb}dB,asplit=${times.length}${times.map((_, i) => `[t${i}]`).join('')};` +
      times.map((t, i) => `[t${i}]adelay=${Math.round(t * 1000)}:all=1[u${i}]`).join(';') +
      `;${times.map((_, i) => `[u${i}]`).join('')}amix=inputs=${times.length}:normalize=0,aformat=channel_layouts=stereo,apad=whole_dur=${length}[k]`
    : `anullsrc=r=48000:cl=stereo,atrim=end=${length}[k]`;
  ffmpeg(['-filter_complex', tickChain, '-map', '[k]', '-t', String(length), ticks]);

  const mixTo = (extra, out) =>
    ffmpeg([
      '-i', asNow, '-i', bedDucked, ...extra.inputs,
      '-filter_complex',
      `[0:a]aresample=48000,aformat=channel_layouts=stereo[n];[n][1:a]${extra.mix}amix=inputs=${2 + extra.inputs.length / 2}:normalize=0:duration=first[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', out,
    ]);
  mixTo({ inputs: [], mix: '' }, path.join(outDir, 'bed.mp4'));
  mixTo({ inputs: ['-i', ticks], mix: '[2:a]' }, path.join(outDir, 'bed-clicks.mp4'));

  const nI = loudness(narration);
  const bI = loudness(bedDucked);
  const report = {
    section: { from, length },
    clicks: times.length,
    narration_lufs: nI,
    bed_under_speech_lufs: bI,
    bed_below_narration_lu: Math.round((nI - bI) * 10) / 10,
    bed: { gain_db: BED_GAIN_DB, duck: DUCK },
    tick: TICK,
    film_lufs: { as_now: loudness(asNow), bed: loudness(path.join(outDir, 'bed.mp4')), bed_clicks: loudness(path.join(outDir, 'bed-clicks.mp4')) },
    licence: 'Synthesised by ffmpeg lavfi (sine, aevalsrc) in this script: no third-party audio.',
  };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { chordInputs, tickTimes, measureArgs, parseIntegrated };
