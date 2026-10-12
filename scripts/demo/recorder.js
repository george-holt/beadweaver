'use strict';

/*
 * The one shared recorder for the demo runners (bw-zssc): finding ffmpeg/ffprobe, building recording.mp4 from a
 * frames directory or an ffmpeg concat list, reading the result back with ffprobe, and the no-ffmpeg fallback (a
 * recording.gif plus a printed notice, for the runner that opts in). Every scripts/demo/run-*-demo.js calls this
 * instead of spelling out its own finder and libx264 command line. What stays in a runner is what is specific to
 * it: how it captures frames and what its steps are.
 *
 * The pure parts (toolCandidates, buildEncodeArgs, parseProbe) take and return data; the rest (findTool, encode,
 * probeMedia, recordFrames) run processes and accept their tools/log as parameters so they are testable.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

/** Even dimensions are required by yuv420p; a no-op when the frame size is already even. */
const PAD_FILTER = 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
const NO_FFMPEG_NOTICE = 'ffmpeg not found on PATH or at the WinGet Links location';

/** Where a tool may live: on PATH, else the WinGet Links location (common on Windows, which often excludes it from PATH). */
function toolCandidates(name, env = process.env) {
  return [name, path.join(env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', `${name}.exe`)];
}

function runsOk(bin) {
  try {
    return spawnSync(bin, ['-version'], { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}

/** The first candidate that runs, or null if none does. */
function findTool(name, { env = process.env, runs = runsOk } = {}) {
  return toolCandidates(name, env).find((bin) => runs(bin)) ?? null;
}

/**
 * The ffmpeg command line for recording.mp4: libx264/yuv420p/crf 20, padded to even dimensions.
 *   frames: { dir, pattern ('%05d.png'), fps }   numbered PNGs played at fps
 *   concat: { listFile, filters[], rate }        an ffmpeg concat list through a filter chain, at output rate `rate`
 */
function buildEncodeArgs({ output, frames, concat }) {
  if (Boolean(frames) === Boolean(concat)) throw new Error('buildEncodeArgs needs exactly one of frames or concat');
  const tail = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', output];
  if (frames) {
    return ['-y', '-loglevel', 'error', '-framerate', String(frames.fps), '-i', path.join(frames.dir, frames.pattern ?? '%05d.png'), '-vf', PAD_FILTER, ...tail];
  }
  return ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat.listFile, '-vf', concat.filters.join(','), '-r', String(concat.rate), ...tail];
}

/** Runs ffmpeg with buildEncodeArgs. `ffmpeg` defaults to findTool('ffmpeg'); null (none found) throws the no-ffmpeg notice. */
function encode({ ffmpeg = findTool('ffmpeg'), stdio = 'inherit', ...spec }) {
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot build ${path.basename(spec.output)}`);
  execFileSync(ffmpeg, buildEncodeArgs(spec), { stdio });
}

/** "30000/1001" or "2/1" or "2" -> number. */
function rate(text) {
  const [n, d] = String(text ?? '').split('/').map(Number);
  return d ? n / d : n;
}

/** ffprobe `-of json` text -> { video: {codec,width,height,frameRate,frames,duration}, subtitles: [{codec,default,language}], duration }. */
function parseProbe(text) {
  const j = JSON.parse(text);
  const streams = j.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error('ffprobe: no video stream');
  return {
    video: {
      codec: v.codec_name,
      width: v.width,
      height: v.height,
      frameRate: rate(v.r_frame_rate),
      frames: Number(v.nb_frames),
      duration: Number(v.duration ?? j.format?.duration),
    },
    subtitles: streams.filter((s) => s.codec_type === 'subtitle').map((s) => ({ codec: s.codec_name, default: s.disposition?.default === 1, language: s.tags?.language })),
    duration: Number(j.format?.duration),
  };
}

/** ffprobe on a media file, parsed. */
function probeMedia(ffprobe, file) {
  const out = execFileSync(
    ffprobe,
    ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames,duration:stream_disposition=default:stream_tags=language:format=duration', '-of', 'json', file],
    { encoding: 'utf8' },
  );
  return parseProbe(out);
}

/**
 * recording.mp4 from the numbered PNGs in framesDir, at their own (native) resolution. Without ffmpeg: with a
 * gifFallback option ({ delayCs, maxWidth }) writes recording.gif via scripts/demo/gif.js after printing the
 * notice; without one throws, naming the missing tool. Returns { file, frames, probe } (probe is undefined for a gif).
 */
function recordFrames({ framesDir, outDir, fps, framePattern = '%05d.png', gifFallback, tools, log = console.log }) {
  const t = tools ?? { ffmpeg: findTool('ffmpeg'), ffprobe: findTool('ffprobe') };
  const files = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort();
  const mb = (file) => (fs.statSync(path.join(outDir, file)).size / 1e6).toFixed(1);
  if (!t.ffmpeg) {
    if (!gifFallback) throw new Error(`${NO_FFMPEG_NOTICE}: cannot build recording.mp4`);
    const { decodePng, encodeGif } = require('./gif');
    log(`${NO_FFMPEG_NOTICE}; falling back to recording.gif`);
    fs.writeFileSync(path.join(outDir, 'recording.gif'), encodeGif(files.map((f) => () => decodePng(fs.readFileSync(path.join(framesDir, f)))), gifFallback.delayCs, gifFallback.maxWidth));
    log(`recording.gif: ${files.length} frames, ${mb('recording.gif')} MB`);
    return { file: 'recording.gif', frames: files.length, probe: undefined };
  }
  encode({ ffmpeg: t.ffmpeg, output: path.join(outDir, 'recording.mp4'), frames: { dir: framesDir, pattern: framePattern, fps } });
  log(`recording.mp4: ${files.length} frames, ${mb('recording.mp4')} MB`);
  return { file: 'recording.mp4', frames: files.length, probe: t.ffprobe ? probeMedia(t.ffprobe, path.join(outDir, 'recording.mp4')) : undefined };
}

module.exports = { PAD_FILTER, NO_FFMPEG_NOTICE, toolCandidates, findTool, buildEncodeArgs, encode, parseProbe, probeMedia, recordFrames };
