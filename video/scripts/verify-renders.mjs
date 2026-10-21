#!/usr/bin/env node
// ffprobe-based check for every render target (bw-vzhd.8 AC2-AC4): resolution,
// fps, codec, duration, audio present/absent, GIF size and loop cleanliness.
// Exits non-zero (and says why) when a file is missing or any value is wrong.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'out');

const EXPECTED_FPS = 30;
const EXPECTED_CODEC = 'h264';
const PRODUCT_DURATION_RANGE = [64, 68]; // 65s since beat sheet rev 2 dropped the roadmap beat
const HIRING_DURATION_RANGE = [88, 92];

const MP4_TARGETS = [
  { file: 'product-1080p.mp4', width: 1920, height: 1080, durationRange: PRODUCT_DURATION_RANGE },
  { file: 'product-1440p.mp4', width: 2560, height: 1440, durationRange: PRODUCT_DURATION_RANGE },
  { file: 'product-square.mp4', width: 1080, height: 1080, durationRange: PRODUCT_DURATION_RANGE },
  { file: 'hiring-1080p.mp4', width: 1920, height: 1080, durationRange: HIRING_DURATION_RANGE },
  { file: 'hiring-1440p.mp4', width: 2560, height: 1440, durationRange: HIRING_DURATION_RANGE },
  { file: 'hiring-square.mp4', width: 1080, height: 1080, durationRange: HIRING_DURATION_RANGE },
];

const GIF_TARGET = {
  file: 'timelapse.gif',
  durationRange: [6, 8],
  maxBytes: 15 * 1024 * 1024,
  // YAVG (0-255) between the first and last frame after a difference blend;
  // empirically ~0.02 on the placeholder render, so 5.0 leaves wide margin
  // while still catching a genuinely mismatched loop point.
  loopDiffThreshold: 5,
};

function ffprobe(filePath) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate',
      '-show_entries', 'format=duration',
      '-of', 'json',
      filePath,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    return null;
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function parseFrameRate(rFrameRate) {
  const [num, den] = rFrameRate.split('/').map(Number);
  return den ? num / den : num;
}

function fail(label, reason) {
  console.log(`${label}: FAIL - ${reason}`);
  return false;
}

function checkMp4(target) {
  const filePath = join(outDir, target.file);
  if (!existsSync(filePath)) {
    return fail(target.file, 'missing');
  }

  const probe = ffprobe(filePath);
  if (!probe) {
    return fail(target.file, 'ffprobe failed to read the file');
  }

  const video = probe.streams.find((s) => s.codec_type === 'video');
  const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
  const duration = Number(probe.format?.duration);
  const [minDuration, maxDuration] = target.durationRange;

  if (!video) {
    return fail(target.file, 'no video stream');
  }

  const fps = parseFrameRate(video.r_frame_rate);
  const summary = `${video.width}x${video.height} ${fps}fps ${video.codec_name} audio=${hasAudio ? 'yes' : 'no'} duration=${duration.toFixed(2)}s`;

  const problems = [];
  if (video.width !== target.width || video.height !== target.height) {
    problems.push(`expected ${target.width}x${target.height}`);
  }
  if (fps !== EXPECTED_FPS) {
    problems.push(`expected ${EXPECTED_FPS}fps`);
  }
  if (video.codec_name !== EXPECTED_CODEC) {
    problems.push(`expected codec ${EXPECTED_CODEC}`);
  }
  if (!hasAudio) {
    problems.push('expected an audio stream');
  }
  if (!(duration >= minDuration && duration <= maxDuration)) {
    problems.push(`expected duration ${minDuration}-${maxDuration}s`);
  }

  if (problems.length > 0) {
    return fail(target.file, `${summary} (${problems.join('; ')})`);
  }

  console.log(`${target.file}: OK - ${summary}`);
  return true;
}

/** Extracts frame `index` of `filePath` to `pngPath` via ffmpeg. */
function extractFrame(filePath, index, pngPath) {
  spawnSync(
    'ffmpeg',
    ['-y', '-i', filePath, '-vf', `select='eq(n\\,${index})'`, '-vframes', '1', pngPath],
    { stdio: 'ignore' },
  );
}

/** Mean luma difference (0-255) between the first and last frame of a GIF. */
function gifLoopDiff(filePath, frameCount) {
  const firstPng = join(outDir, '.verify-loop-first.png');
  const lastPng = join(outDir, '.verify-loop-last.png');
  try {
    extractFrame(filePath, 0, firstPng);
    extractFrame(filePath, frameCount - 1, lastPng);
    if (!existsSync(firstPng) || !existsSync(lastPng)) {
      return null;
    }
    const result = spawnSync(
      'ffmpeg',
      [
        '-y', '-i', firstPng, '-i', lastPng,
        '-lavfi', 'blend=all_mode=difference,format=gray,signalstats,metadata=print:file=-',
        '-f', 'null', '-',
      ],
      { encoding: 'utf8' },
    );
    const match = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(`${result.stdout}\n${result.stderr}`);
    return match ? Number(match[1]) : null;
  } finally {
    for (const p of [firstPng, lastPng]) {
      if (existsSync(p)) unlinkSync(p);
    }
  }
}

function checkGif(target) {
  const filePath = join(outDir, target.file);
  if (!existsSync(filePath)) {
    return fail(target.file, 'missing');
  }

  const probe = ffprobe(filePath);
  if (!probe) {
    return fail(target.file, 'ffprobe failed to read the file');
  }

  const video = probe.streams.find((s) => s.codec_type === 'video');
  const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
  const duration = Number(probe.format?.duration);
  const sizeBytes = statSync(filePath).size;
  const [minDuration, maxDuration] = target.durationRange;

  if (!video) {
    return fail(target.file, 'no video stream');
  }

  const fps = parseFrameRate(video.r_frame_rate);
  const frameCount = Math.round(duration * fps);
  const loopDiff = gifLoopDiff(filePath, frameCount);

  const summary = `${video.width}x${video.height} ${fps}fps audio=${hasAudio ? 'yes' : 'no'} duration=${duration.toFixed(2)}s size=${(sizeBytes / 1024).toFixed(0)}KB loopDiff=${loopDiff === null ? 'n/a' : loopDiff.toFixed(3)}`;

  const problems = [];
  if (hasAudio) {
    problems.push('expected no audio stream');
  }
  if (!(duration >= minDuration && duration <= maxDuration)) {
    problems.push(`expected duration ${minDuration}-${maxDuration}s`);
  }
  if (sizeBytes > target.maxBytes) {
    problems.push(`expected size <= ${(target.maxBytes / 1024 / 1024).toFixed(0)}MB`);
  }
  if (loopDiff === null) {
    problems.push('could not measure loop difference');
  } else if (loopDiff > target.loopDiffThreshold) {
    problems.push(`loop difference ${loopDiff.toFixed(3)} exceeds threshold ${target.loopDiffThreshold}`);
  }

  if (problems.length > 0) {
    return fail(target.file, `${summary} (${problems.join('; ')})`);
  }

  console.log(`${target.file}: OK - ${summary}`);
  return true;
}

let allOk = true;
for (const target of MP4_TARGETS) {
  if (!checkMp4(target)) allOk = false;
}
if (!checkGif(GIF_TARGET)) allOk = false;

process.exit(allOk ? 0 : 1);
