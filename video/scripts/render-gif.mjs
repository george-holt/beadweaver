#!/usr/bin/env node
// Renders a silent, looping GIF of the time-lapse section (Shot 3, the
// 'timelapse' beat in src/timeline.ts, output seconds 30-40 of Core).
//
// The window below (output seconds 31-38, 7s) sits a full second inside
// each edge of that 10s slot so it starts and ends past the LowerThird's
// 0.5s fade in/out (src/lib/cardAnimation.ts FADE_FRAMES=15 @ 30fps),
// keeping the loop point clean. Remotion's own --codec=gif already runs an
// ffmpeg palette pass internally and produced a 77 KB file on the
// placeholder footage (well under the 15 MB budget), so there is no need
// for a second, hand-rolled palettegen/paletteuse pass.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const FPS = 30;
const SLOT_START_SEC = 30; // timeline.ts: { id: 'timelapse', startSec: 30, endSec: 40 }
const WINDOW_START_SEC = SLOT_START_SEC + 1;
const WINDOW_DURATION_SEC = 7;

const startFrame = (WINDOW_START_SEC) * FPS;
const endFrame = startFrame + WINDOW_DURATION_SEC * FPS;

const result = spawnSync(
  'remotion',
  [
    'render',
    'src/index.ts',
    'ProductCut',
    'out/timelapse.gif',
    '--codec=gif',
    `--frames=${startFrame}-${endFrame}`,
  ],
  { cwd: root, stdio: 'inherit', shell: true },
);

process.exit(result.status ?? 1);
