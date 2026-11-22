#!/usr/bin/env node
'use strict';
/**
 * Loudness of a film: `node scripts/demo/explainer/loudness.js <take>/film.mp4` reads ffmpeg's ebur128 and exits 1
 * outside YouTube's bounds (about -14 LUFS integrated, true peak at most -1 dBTP), 0 inside (bw-gnaj).
 */
const { spawnSync } = require('node:child_process');

const BOUNDS = { minLufs: -15, maxLufs: -13, maxTruePeak: -1 };

/** `{ lufs, truePeak }` from ebur128's closing summary (the per-frame lines before it are not the result). */
function parseEbur128(log) {
  const at = log.lastIndexOf('Summary:');
  const summary = at < 0 ? '' : log.slice(at);
  const lufs = summary.match(/^\s*I:\s*(-?[\d.]+)\s*LUFS/m);
  const peak = summary.match(/^\s*Peak:\s*(-?[\d.]+)\s*dBFS/m);
  if (!lufs || !peak) throw new Error('no ebur128 summary with an integrated loudness and a true peak in the ffmpeg output');
  return { lufs: Number(lufs[1]), truePeak: Number(peak[1]) };
}

/** `{ ok, problems }`: the measurement against BOUNDS. */
function judge({ lufs, truePeak }) {
  const problems = [];
  if (lufs < BOUNDS.minLufs || lufs > BOUNDS.maxLufs) problems.push(`integrated loudness ${lufs} LUFS is outside ${BOUNDS.minLufs} to ${BOUNDS.maxLufs}`);
  if (truePeak > BOUNDS.maxTruePeak) problems.push(`true peak ${truePeak} dBTP is above ${BOUNDS.maxTruePeak}`);
  return { ok: problems.length === 0, problems };
}

/** ffmpeg's ebur128 over `film`'s audio, parsed. */
function measure(film, ffmpeg) {
  const r = spawnSync(ffmpeg, ['-nostats', '-hide_banner', '-i', film, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  return parseEbur128(`${r.stderr}`);
}

if (require.main === module) {
  const film = process.argv[2];
  if (!film) {
    console.error('usage: node scripts/demo/explainer/loudness.js <take>/film.mp4');
    process.exit(2);
  }
  const { findTool } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) {
    console.error('ffmpeg not found');
    process.exit(2);
  }
  const m = measure(film, ffmpeg);
  const { ok, problems } = judge(m);
  console.log(`${film}: ${m.lufs} LUFS integrated, true peak ${m.truePeak} dBTP${ok ? ' (within bounds)' : ''}`);
  for (const p of problems) console.error(`loudness: ${p}`);
  process.exit(ok ? 0 : 1);
}

module.exports = { BOUNDS, parseEbur128, judge, measure };
