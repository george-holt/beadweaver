#!/usr/bin/env node
'use strict';

/*
 * A standalone screen recorder for a human-driven take (bw-ujmx, "I drive, you record"): captures
 * a fixed rect with ffmpeg gdigrab to `outFile`, then blocks, polling for `stopFile` to appear.
 * Once it does, stops ffmpeg gracefully (writes 'q' to its stdin, the documented way to let it
 * finalize the file rather than killing it) and exits. Run this under Bash with
 * run_in_background: true; create `stopFile` (e.g. `touch <stopFile>`) from a separate call to
 * signal it to stop.
 *
 *   node scripts/demo/record-window.js <rectJsonFile> <outFile> <stopFile> [fps]
 */

const fs = require('node:fs');
const { spawn } = require('node:child_process');

const [, , rectJsonFile, outFile, stopFile, fpsArg] = process.argv;
if (!rectJsonFile || !outFile || !stopFile) {
  console.error('usage: node record-window.js <rectJsonFile> <outFile> <stopFile> [fps]');
  process.exit(1);
}
const rect = JSON.parse(fs.readFileSync(rectJsonFile, 'utf8')).physical;
const fps = fpsArg ? Number(fpsArg) : 15;

const args = [
  '-y', '-f', 'gdigrab', '-framerate', String(fps),
  '-offset_x', String(rect.x), '-offset_y', String(rect.y),
  '-video_size', `${rect.width}x${rect.height}`,
  '-i', 'desktop',
  '-pix_fmt', 'yuv420p', '-vcodec', 'libx264', '-preset', 'veryfast',
  outFile,
];
console.log(`recording ${rect.width}x${rect.height}+${rect.x}+${rect.y} at ${fps}fps to ${outFile}`);
console.log(`stop by creating: ${stopFile}`);
const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
proc.stderr.on('data', (d) => { stderr += d.toString(); });
proc.on('error', (err) => {
  console.error('ffmpeg failed to start:', err.message);
  process.exit(1);
});

async function main() {
  while (!fs.existsSync(stopFile)) {
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('stop signal seen; finalizing...');
  fs.rmSync(stopFile, { force: true });
  proc.stdin.write('q');
  proc.stdin.end();
  const code = await Promise.race([
    new Promise((resolve) => proc.on('close', resolve)),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 15_000)),
  ]);
  if (code === 'timeout') {
    console.error('ffmpeg did not exit after q; killing it (the file may be missing its final seconds)');
    proc.kill();
  } else if (code !== 0) {
    console.error(`ffmpeg exited ${code}:\n${stderr.slice(-2000)}`);
    process.exit(1);
  }
  console.log(`done: ${outFile}`);
}

main();
