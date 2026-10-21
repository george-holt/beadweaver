'use strict';

/*
 * The one shared recorder for the demo runners (bw-zssc): finding ffmpeg/ffprobe, building recording.mp4 from a
 * frames directory or an ffmpeg concat list, reading the result back with ffprobe, and the no-ffmpeg fallback (a
 * recording.gif plus a printed notice, for the runner that opts in). Every scripts/demo/run-*-demo.js calls this
 * instead of spelling out its own finder and libx264 command line. What stays in a runner is what is specific to
 * it: how it captures frames and what its steps are.
 *
 * Captions (bw-zssc): a demo can hand recordFrames its steps (text, check result, start/end time). They become cues
 * (buildCues), a sidecar recording.srt (toSrt) and a soft mov_text subtitle track muxed into recording.mp4 as the
 * default-on track (buildEncodeArgs' `subtitle` option): the picture is untouched and the player can switch the track
 * off. Words first, never colour alone: the cue says CHECK OK / CHECK FAIL / CHECK KNOWN DEFECT <bead>.
 *
 * The pure parts (toolCandidates, buildEncodeArgs, parseProbe, buildCues, toSrt, parseSrt, captionSteps) take and return data; the rest (findTool, encode,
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
    // windowsHide (bw-tkss): findTool('ffmpeg') runs this probe from inside the extension host during a promo
    // capture (realtime-recorder.js's startCapture), which has no console of its own on Windows -- without the
    // flag the probe itself flashes a visible console window over the screen region being captured (bw-vzhd.19).
    return spawnSync(bin, ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0;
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
 *   subtitle: { srtFile }                        optional: mux that .srt in as a default-on mov_text track
 */
function buildEncodeArgs({ output, frames, concat, subtitle }) {
  if (Boolean(frames) === Boolean(concat)) throw new Error('buildEncodeArgs needs exactly one of frames or concat');
  const subInput = subtitle ? ['-i', subtitle.srtFile] : [];
  const codec = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20'];
  const subTrack = subtitle
    ? ['-map', '0:v:0', '-map', '1:0', '-c:s', 'mov_text', '-disposition:s:0', 'default', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=What to validate']
    : [];
  if (frames) {
    return ['-y', '-loglevel', 'error', '-framerate', String(frames.fps), '-i', path.join(frames.dir, frames.pattern ?? '%05d.png'), ...subInput, '-vf', PAD_FILTER, ...codec, ...subTrack, output];
  }
  return ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat.listFile, ...subInput, '-vf', concat.filters.join(','), '-r', String(concat.rate), ...codec, ...subTrack, output];
}

/**
 * ffmpeg args that mux narration onto an already-built recording.mp4 (bw-dsnw, scripts/demo/run-narrate.js):
 * one `adelay` per clip placing it at its own beat's start time, mixed down to one track, encoded as AAC.
 * The video and any existing subtitle track are copied untouched (`0:s:0?`: the `?` skips the map instead
 * of failing when `video` carries no subtitle stream). `clips`: [{ file, startSec }], at least one. The
 * picture is the canonical timeline: `videoDurationSec`, when given, trims the output to it (`-t`) so a
 * clip shorter than its window leaves trailing silence rather than a shortened picture, and a clip that
 * overruns its window (the very thing the timing report flags) is cut rather than extending the file.
 * Without it (no ffprobe available) falls back to `-shortest`, which does not make that distinction.
 */
function buildAudioMixArgs({ output, video, clips, videoDurationSec }) {
  if (!clips || clips.length === 0) throw new Error('buildAudioMixArgs needs at least one clip');
  const inputs = ['-i', video, ...clips.flatMap((c) => ['-i', c.file])];
  const delayed = clips.map((c, i) => {
    const ms = Math.round(c.startSec * 1000);
    return `[${i + 1}:a]adelay=${ms}|${ms}[a${i}]`;
  });
  const mixed = clips.map((_, i) => `[a${i}]`).join('');
  const filter = [...delayed, `${mixed}amix=inputs=${clips.length}:dropout_transition=0:normalize=0[mix]`].join(';');
  const trim = videoDurationSec === undefined ? ['-shortest'] : ['-t', String(videoDurationSec)];
  return ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '0:v:0', '-map', '[mix]', '-map', '0:s:0?', '-c:v', 'copy', '-c:s', 'copy', '-c:a', 'aac', ...trim, output];
}

/** Runs ffmpeg with buildAudioMixArgs, probing `video`'s own duration first (via `ffprobe`, default findTool('ffprobe'))
 * so the mux trims to it rather than to whichever of video/audio happens to be shorter. `ffmpeg` defaults to
 * findTool('ffmpeg'); null (none found) throws the no-ffmpeg notice. */
function mixAudio({ ffmpeg = findTool('ffmpeg'), ffprobe = findTool('ffprobe'), stdio = 'inherit', ...spec }) {
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot build ${path.basename(spec.output)}`);
  const videoDurationSec = spec.videoDurationSec ?? (ffprobe ? probeMedia(ffprobe, spec.video).duration : undefined);
  execFileSync(ffmpeg, buildAudioMixArgs({ ...spec, videoDurationSec }), { stdio });
}

const CHECKS = ['ok', 'FAIL', 'KNOWN DEFECT'];

/**
 * Steps -> subtitle cues. A step is { text, check?: 'ok'|'FAIL'|'KNOWN DEFECT', known?: bead id, note?, start, end }
 * (seconds). Cue text: "Step n/total - CHECK <result>" (just "Step n/total" when the step has no check), the step's
 * text, then the note. A failing or known-defect step says so in words.
 */
function buildCues(steps) {
  return steps.map((s, i) => {
    if (!(s.end > s.start)) throw new Error(`caption step ${i + 1}: end (${s.end}) must be after start (${s.start})`);
    if (s.check !== undefined && !CHECKS.includes(s.check)) throw new Error(`caption step ${i + 1}: check must be one of ${CHECKS.join(', ')}, got ${s.check}`);
    const known = s.check === 'KNOWN DEFECT' && s.known ? ` ${s.known}` : '';
    const result = s.check === undefined ? '' : ` - CHECK ${s.check === 'ok' ? 'OK' : s.check}${known}`;
    const lines = [`Step ${i + 1}/${steps.length}${result}`, s.text];
    if (s.note) lines.push(s.note);
    return { start: s.start, end: s.end, text: lines.join('\n') };
  });
}

const pad = (n, w) => String(n).padStart(w, '0');
function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  return `${pad(Math.floor(ms / 3600000), 2)}:${pad(Math.floor(ms / 60000) % 60, 2)}:${pad(Math.floor(ms / 1000) % 60, 2)},${pad(ms % 1000, 3)}`;
}
function parseSrtTime(t) {
  const m = /^(\d+):(\d\d):(\d\d),(\d{3})$/.exec(t.trim());
  if (!m) throw new Error(`bad srt time: ${t}`);
  return (Number(m[1]) * 3600000 + Number(m[2]) * 60000 + Number(m[3]) * 1000 + Number(m[4])) / 1000;
}

/** Cues -> .srt text. */
function toSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n\n`).join('');
}

/** .srt text -> cues (to compare an extracted track with the sidecar). */
function parseSrt(text) {
  return text.split('\r\n').join('\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((block) => {
    const [, timing, ...body] = block.split('\n');
    const [a, b] = timing.split('-->');
    return { start: parseSrtTime(a), end: parseSrtTime(b), text: body.join('\n') };
  });
}

/** Steps that carry frame spans ({ startFrame, endFrame }) -> steps with start/end seconds at `fps`; an empty span gets one frame. */
function captionSteps(steps, fps) {
  return steps.map(({ startFrame, endFrame, ...rest }) => ({ ...rest, start: startFrame / fps, end: Math.max(endFrame, startFrame + 1) / fps }));
}

/** The first subtitle stream of an mp4 as .srt text (what a player would show), via ffmpeg. */
function extractSubtitles(ffmpeg, file) {
  return execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' });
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
 * notice; without one throws, naming the missing tool. `captions` (steps with start/end seconds, see buildCues) writes the
 * sidecar recording.srt and, in the mp4, the default-on subtitle track. Returns { file, frames, probe, cues (the cue count) } (probe is undefined for a gif).
 */
function recordFrames({ framesDir, outDir, fps, framePattern = '%05d.png', gifFallback, tools, captions, log = console.log }) {
  const t = tools ?? { ffmpeg: findTool('ffmpeg'), ffprobe: findTool('ffprobe') };
  const files = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort();
  const srtFile = path.join(outDir, 'recording.srt');
  const cues = captions ? buildCues(captions) : undefined;
  if (cues) fs.writeFileSync(srtFile, toSrt(cues));
  const mb = (file) => (fs.statSync(path.join(outDir, file)).size / 1e6).toFixed(1);
  if (!t.ffmpeg) {
    if (!gifFallback) throw new Error(`${NO_FFMPEG_NOTICE}: cannot build recording.mp4`);
    const { decodePng, encodeGif } = require('./gif');
    log(`${NO_FFMPEG_NOTICE}; falling back to recording.gif`);
    fs.writeFileSync(path.join(outDir, 'recording.gif'), encodeGif(files.map((f) => () => decodePng(fs.readFileSync(path.join(framesDir, f)))), gifFallback.delayCs, gifFallback.maxWidth));
    log(`recording.gif: ${files.length} frames, ${mb('recording.gif')} MB`);
    return { file: 'recording.gif', frames: files.length, probe: undefined, cues: cues?.length };
  }
  encode({ ffmpeg: t.ffmpeg, output: path.join(outDir, 'recording.mp4'), frames: { dir: framesDir, pattern: framePattern, fps }, subtitle: cues ? { srtFile } : undefined });
  log(`recording.mp4: ${files.length} frames, ${mb('recording.mp4')} MB`);
  return { file: 'recording.mp4', frames: files.length, probe: t.ffprobe ? probeMedia(t.ffprobe, path.join(outDir, 'recording.mp4')) : undefined, cues: cues?.length };
}

module.exports = { PAD_FILTER, NO_FFMPEG_NOTICE, toolCandidates, findTool, buildEncodeArgs, buildAudioMixArgs, buildCues, toSrt, parseSrt, captionSteps, encode, mixAudio, extractSubtitles, parseProbe, probeMedia, recordFrames };
