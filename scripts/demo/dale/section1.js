#!/usr/bin/env node
'use strict';

/*
 * The Dale cut's section 1, "The terminals" (bw-dbjw.4; docs/demos/flagship-dale/script.md 0:20-1:15). The screen is
 * the shared terminal-chaos take (bw-jfdv, scripts/demo/shared/terminal-chaos.js: four terminals, the branch list, the
 * slide); what this adds is the gag the script draws on afterwards -- a chat-style toast in the bottom-right corner
 * from a fictional colleague in a fictional workspace, "lol only 4? 🙃", during the co-worker line only ("Voice and
 * staging": generic styling, so it reads as a gag rather than a real product or person).
 *
 *   npm run demo:dale -- --section 1 [--record] [--from <dir>] [--out <dir>] [--toast-at <start>-<end>] [--render-toast]
 *
 * `--record` records a fresh terminal-chaos take into <out> first; `--from <dir>` reuses an existing one (a folder
 * holding its recording.mp4 and slide.png, e.g. docs/demos/bw-jfdv). Either way <out>/section1.mp4 is the take held
 * to 30s (its last frame cloned: the chaos take runs 20s) with the toast composited in, then the slide for 25s. With
 * neither, a dry run writes <out>/section1-plan.json: the ffmpeg command it would run. `--render-toast` redraws
 * toast.png beside this file (committed, so the take needs no font work); `--toast-at` moves the toast's window, in
 * seconds from the section's start (0 = the script's 0:20), once the narration's real timing is known (bw-dbjw.7).
 */

const fs = require('node:fs');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TOAST_FILE = path.join(__dirname, 'toast.png');
const OUTPUT = 'section1.mp4';
/** Seconds of each half of the section: the terminals (0:20-0:50) and the slide (0:50-1:15). */
const SEGMENTS = { terminals: 30, slide: 25 };
/**
 * When the toast shows, in seconds from the section's start. The co-worker line is the last of the terminals' four
 * paragraphs; ~87 of their ~157 words come before it, so at an even pace it starts ~16.5s into the 30s and runs to the
 * cut. An estimate until the narration is voiced (script.md: "timings are estimates until the first read-through").
 */
const TOAST_WINDOW = { start: 16.5, end: 30 };
/** The toast's inset from the frame's right and bottom edges, in take pixels (3840-wide). */
const MARGIN = 56;
const FPS = 30;

/** Made up, every word: no real chat product's name, colours or layout, no real person. */
const TOAST = {
  name: 'Brayden K.',
  workspace: 'hyperscale-crew · #ten-agents · now',
  message: 'lol only 4? 🙃',
  initials: 'BK',
};

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

/** `terminals`: the terminals' length, longer than the script's 30s when the film stretches it to the narration (assemble.js). */
function checkWindow({ start, end }, terminals = SEGMENTS.terminals) {
  if (!(start < end)) throw new Error(`the toast's window must start before its end (got ${start}-${end})`);
  if (start < 0 || end > terminals) throw new Error(`the toast's window must lie inside the terminals' 0-${terminals}s (got ${start}-${end})`);
  return { start, end };
}

/** `"16.5-30"` -> `{ start: 16.5, end: 30 }`, checked against the terminals' half. */
function parseWindow(text) {
  const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(text ?? '');
  if (!m) throw new Error(`--toast-at wants <start>-<end> in seconds, got ${text}`);
  return checkWindow({ start: Number(m[1]), end: Number(m[2]) });
}

/**
 * The ffmpeg command for section1.mp4: input 0 the chaos take, held to the terminals' length; input 1 the toast,
 * overlaid in the bottom-right corner only inside `window` (fading in and out over a quarter second); input 2 the
 * slide, cropped to fill the take's frame, joined after the toast is already composited so it never carries it.
 */
function composeArgs({ take, slide, toast, out, width, height, window = TOAST_WINDOW, terminals = SEGMENTS.terminals, slideSeconds = SEGMENTS.slide }) {
  const { start, end } = checkWindow(window, terminals);
  const fade = 0.25;
  const filter = [
    `[0:v]tpad=stop_mode=clone:stop=-1,trim=duration=${terminals},setpts=PTS-STARTPTS,fps=${FPS},format=yuv420p[bg]`,
    `[1:v]format=rgba,fade=t=in:st=${start}:d=${fade}:alpha=1,fade=t=out:st=${end - fade}:d=${fade}:alpha=1[toast]`,
    `[bg][toast]overlay=x=W-w-${MARGIN}:y=H-h-${MARGIN}:enable='between(t,${start},${end})':eof_action=pass,format=yuv420p,setsar=1[t]`,
    `[2:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${FPS},format=yuv420p,setsar=1[s]`,
    `[t][s]concat=n=2:v=1:a=0[v]`,
  ].join(';');
  return [
    '-y', '-loglevel', 'error',
    '-i', take,
    '-loop', '1', '-framerate', String(FPS), '-t', String(terminals), '-i', toast,
    '-loop', '1', '-framerate', String(FPS), '-t', String(slideSeconds), '-i', slide,
    '-filter_complex', filter, '-map', '[v]',
    '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', out,
  ];
}

// --- The toast image -------------------------------------------------------------------------------------------

const CARD = { width: 840, height: 212, radius: 26, border: 2 };
const AVATAR = { cx: 30 + 52, cy: CARD.height / 2, r: 52 };
const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const COLORS = { card: rgb(0x2a2c30), border: rgb(0x45484e), avatar: rgb(0x3e8e7e) };

/** Coverage (0-1) of pixel (px, py) by a rounded rectangle inset `inset` from the card's edge, 4x4 supersampled. */
function roundedCover(px, py, inset) {
  const { width, height, radius } = CARD;
  const r = radius - inset;
  let n = 0;
  for (let sy = 0; sy < 4; sy++) {
    for (let sx = 0; sx < 4; sx++) {
      const x = px + (sx + 0.5) / 4;
      const y = py + (sy + 0.5) / 4;
      const dx = Math.max(inset + r - x, 0, x - (width - inset - r));
      const dy = Math.max(inset + r - y, 0, y - (height - inset - r));
      if (x >= inset && x <= width - inset && y >= inset && y <= height - inset && dx * dx + dy * dy <= r * r) n++;
    }
  }
  return n / 16;
}

/** The toast's shapes as raw RGBA (straight alpha): a bordered rounded card and a round avatar; the text is ffmpeg's. */
function toastCanvas() {
  const { width, height, border } = CARD;
  const data = Buffer.alloc(width * height * 4);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const outer = roundedCover(px, py, 0);
      if (!outer) continue;
      const inner = roundedCover(px, py, border);
      const d = Math.hypot(px + 0.5 - AVATAR.cx, py + 0.5 - AVATAR.cy);
      const av = Math.max(0, Math.min(1, AVATAR.r + 0.5 - d));
      const o = (py * width + px) * 4;
      for (let c = 0; c < 3; c++) {
        const base = COLORS.border[c] + (COLORS.card[c] - COLORS.border[c]) * (inner / outer);
        data[o + c] = Math.round(base + (COLORS.avatar[c] - base) * av);
      }
      data[o + 3] = Math.round(255 * outer);
    }
  }
  return data;
}

function toastFonts() {
  const fonts = { regular: 'C:/Windows/Fonts/segoeui.ttf', bold: 'C:/Windows/Fonts/segoeuib.ttf', emoji: 'C:/Windows/Fonts/seguiemj.ttf' };
  const missing = Object.values(fonts).filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`the toast is drawn with Segoe UI (Windows); missing ${missing.join(', ')}`);
  return fonts;
}

/** ffmpeg's arguments for toast.png: the canvas on stdin, then the name, the workspace line, the message and the initials. */
function toastArgs({ output, textFiles, fonts }) {
  const { width, height } = CARD;
  const x = AVATAR.cx + AVATAR.r + 30;
  const text = (font, file, size, color, pos) => `drawtext=fontfile=${filterPath(font)}:textfile=${filterPath(file)}:fontsize=${size}:fontcolor=${color}:${pos}`;
  const draws = [
    text(fonts.bold, textFiles.name, 36, '0xf2f3f5', `x=${x}:y=36`),
    text(fonts.regular, textFiles.workspace, 27, '0x9a9ea6', `x=${x}:y=84`),
    text(fonts.emoji, textFiles.message, 44, '0xe9eaec', `x=${x}:y=128`),
    text(fonts.bold, textFiles.initials, 38, '0xffffff', `x=${AVATAR.cx}-text_w/2:y=${AVATAR.cy}-text_h/2`),
  ];
  return ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', '-', '-vf', `${draws.join(',')},format=rgba`, '-frames:v', '1', output];
}

function renderToast(output = TOAST_FILE) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot draw the toast`);
  const tmp = tempWorkspace('bw-dale-toast-');
  try {
    const textFiles = {};
    for (const key of ['name', 'workspace', 'message', 'initials']) {
      textFiles[key] = path.join(tmp, `${key}.txt`);
      fs.writeFileSync(textFiles[key], TOAST[key]);
    }
    execFileSync(ffmpeg, toastArgs({ output, textFiles, fonts: toastFonts() }), { input: toastCanvas(), windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    return output;
  } finally {
    removeTempWorkspace(tmp);
  }
}

// --- The runner ------------------------------------------------------------------------------------------------

/**
 * section1.mp4 in `out` from the chaos take in `from` (its recording.mp4, recording-meta.json and slide.png), its two
 * halves `terminals` and `slideSeconds` long (the script's 30s and 25s unless the film stretches them).
 */
function compose({ from, out, window, terminals, slideSeconds }) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot compose section 1`);
  const meta = JSON.parse(fs.readFileSync(path.join(from, 'recording-meta.json'), 'utf8'));
  if (!fs.existsSync(TOAST_FILE)) renderToast();
  const output = path.join(out, OUTPUT);
  const args = composeArgs({ take: path.join(from, 'recording.mp4'), slide: path.join(from, 'slide.png'), toast: TOAST_FILE, out: output, width: meta.width, height: meta.height, window, terminals, slideSeconds });
  fs.mkdirSync(out, { recursive: true });
  execFileSync(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  return output;
}

function parseArgs(argv) {
  const a = { out: undefined, from: undefined, record: false, keep: false, renderToast: false, window: TOAST_WINDOW };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--section') {
      if (argv[++i] !== '1') throw new Error(`only section 1 is built here so far (got --section ${argv[i]})`);
    } else if (arg === '--out') a.out = path.resolve(argv[++i]);
    else if (arg === '--from') a.from = path.resolve(argv[++i]);
    else if (arg === '--record') a.record = true;
    else if (arg === '--keep') a.keep = true;
    else if (arg === '--render-toast') a.renderToast = true;
    else if (arg === '--toast-at') a.window = parseWindow(argv[++i]);
    else throw new Error(`unexpected argument ${arg}; usage: --section 1 [--record] [--from <dir>] [--out <dir>] [--toast-at <start>-<end>] [--render-toast]`);
  }
  return a;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.renderToast) console.log(`section 1: drew ${renderToast()}`);
  const out = args.out ?? require('../promo/harness').scratchOutDir('dale-section1');
  if (args.record) {
    await require('../shared/terminal-chaos').record(out, { keep: args.keep });
    console.log(`section 1: wrote ${compose({ from: out, out, window: args.window })}`);
  } else if (args.from) {
    console.log(`section 1: wrote ${compose({ from: args.from, out, window: args.window })}`);
  } else {
    fs.mkdirSync(out, { recursive: true });
    const plan = composeArgs({ take: '<take>/recording.mp4', slide: '<take>/slide.png', toast: TOAST_FILE, out: path.join(out, OUTPUT), width: 3840, height: 2088, window: args.window });
    fs.writeFileSync(path.join(out, 'section1-plan.json'), `${JSON.stringify({ toast: TOAST, window: args.window, ffmpeg: plan }, null, 2)}\n`);
    console.log(`section 1: dry run, wrote ${path.join(out, 'section1-plan.json')} (--record or --from <dir> to compose)`);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('dale section 1 failed:', err);
    process.exit(1);
  });
}

module.exports = { main, composeArgs, toastArgs, toastCanvas, toastFonts, renderToast, compose, parseArgs, parseWindow, TOAST, TOAST_WINDOW, SEGMENTS, MARGIN, TOAST_FILE };
