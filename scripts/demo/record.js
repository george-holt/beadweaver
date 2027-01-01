#!/usr/bin/env node
'use strict';
/**
 * Records a bead's change, one clip per acceptance criterion (bw-czcn.3):
 *
 *   npm run demo:record -- <bead-id> <script> [--workspace <dir>]
 *
 * <script> is a JS module:
 *
 *   module.exports = {
 *     panel: { open: 'gates', args: [], expect: 'Gates' },   // open: a screen name of scripts/ui-review/window.js or a command id
 *     setup: async ({ workspace, home }) => {},              // optional: seed the isolated workspace before the panel opens
 *     criteria: [{ criterion: 1, steps: [{ click: '#x' }, { wait: 500 }] }],
 *   };
 *
 * A step is one of window.js `act`'s: { command, args }, { key }, { click: selector }, { eval: expression } or { wait: ms }.
 *
 * Writes recording/after.mp4 and recording/chapters.json into the bead's media folder (docs/design/conventions.md
 * "A bead's recording"), one chapter per entry of `criteria` in criterion order, showing the panel alone at its size on
 * screen. It then builds the commit the branch started from (at-start.js), runs the same script there and writes
 * recording/before.mp4 with the same chapters; a criterion whose steps fail there is marked as having no before.
 * Nothing is written unless the whole run succeeds. Needs `npm run compile` and `npm run compile:tests`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { startingCommit, atStartingCommit } = require('./at-start.js');
const { findTool, encode } = require('./recorder.js');
const { mainCheckout, mediaDir, ensureMediaDir } = require('./media-dir.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');
const USAGE = 'usage: npm run demo:record -- <bead-id> <script> [--workspace <dir>]';
const FPS = 10;
/** How long the screen is left alone after each step, and at the end of a clip, so the user can see what happened. */
const STEP_PAUSE_MS = 700;
const END_HOLD_MS = 1200;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
const comparable = (p) => (process.platform === 'win32' ? real(p).toLowerCase() : real(p));
/** `dir` is `place` or inside it. */
const within = (dir, place) => {
  const rel = path.relative(comparable(place), comparable(dir));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** Why the window may not open `dir` (docs/testing.md), or undefined when it may. */
function refusal(dir, { cwd = process.cwd(), home = os.homedir(), env = process.env } = {}) {
  const checkouts = [mainCheckout(ROOT)];
  try {
    checkouts.push(mainCheckout(cwd));
  } catch { /* not run from a checkout */ }
  // Narrowest first: the bead store and a bead worktree are both inside a repo root.
  const places = [
    ['the repo root', ROOT, (d, p) => comparable(d) === comparable(p)],
    ['the live bead store', env.BEADS_DIR],
    ...checkouts.map((c) => ['the live bead store', path.join(c, '.beads')]),
    ...checkouts.map((c) => ['the repo root', c]),
    ['the repo root', ROOT],
    ['bw-demo', path.join(home, 'source', 'bw-demo')],
    ['~/.claude', path.join(home, '.claude')],
  ];
  for (const [name, place, matches = within] of places) {
    if (place && matches(dir, place)) return `refusing to record in ${dir}: it is ${name}`;
  }
  const rel = path.relative(comparable(os.tmpdir()), comparable(dir));
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return `refusing to record in ${dir}: it is not under the temp folder ${os.tmpdir()}`;
  return undefined;
}

/** The script's clips in criterion order; throws saying what is wrong with it. */
function loadScript(file) {
  const script = require(path.resolve(file));
  if (!script?.panel?.open) throw new Error(`${file}: panel.open must name the panel to record (a screen name or a command id)`);
  const clips = script.criteria;
  if (!Array.isArray(clips) || clips.length === 0) throw new Error(`${file}: criteria must list one { criterion, steps } per criterion`);
  for (const c of clips) {
    if (!Number.isInteger(c?.criterion) || c.criterion < 1 || !Array.isArray(c.steps)) {
      throw new Error(`${file}: each entry of criteria needs a criterion number from 1 and a list of steps`);
    }
  }
  const sorted = [...clips].sort((a, b) => a.criterion - b.criterion);
  const twice = sorted.find((c, i) => c.criterion === sorted[i - 1]?.criterion);
  if (twice) throw new Error(`${file}: criterion ${twice.criterion} is listed more than once`);
  return { ...script, criteria: sorted };
}

/**
 * Writes `shots` ({ png, at: ms }), taken as fast as the window answers, as numbered frames at FPS from `first`, each
 * frame the latest shot at its moment, so the clip plays in real time. Returns the next free frame number.
 */
function writeFrames(dir, first, shots, endAt) {
  const count = Math.max(1, Math.round(((endAt - shots[0].at) / 1000) * FPS));
  let s = 0;
  for (let i = 0; i < count; i++) {
    const at = shots[0].at + (i * 1000) / FPS;
    while (s + 1 < shots.length && shots[s + 1].at <= at) s++;
    fs.writeFileSync(path.join(dir, `${String(first + i).padStart(5, '0')}.png`), shots[s].png);
  }
  return first + count;
}

/** Shoots `rect` over and over while `steps` runs. */
async function filmed(w, rect, steps) {
  const shots = [];
  let done = false;
  const shoot = async () => {
    const at = Date.now();
    shots.push({ at, png: await w.frame(rect) });
  };
  await shoot();
  const camera = (async () => {
    while (!done) {
      await shoot();
      await sleep(1000 / FPS / 2);
    }
  })();
  camera.catch(() => undefined); // awaited below; this only stops a failed shot being "unhandled" while the steps run
  try {
    await steps();
  } finally {
    done = true;
    await camera;
  }
  return { shots, endAt: Date.now() };
}

/** Sets the workspace up and opens the script's panel; returns the rectangle to film and the window's size. */
async function openPanel(w, script) {
  if (script.setup) await w.loadFixture(script.setup);
  const { open, args, expect } = script.panel;
  const tag = await w.tag();
  await w.open(open, { args, expect });
  await w.settle(tag);
  await w.clearNotifications();
  const { panel, window } = await w.measure();
  if (!panel) throw new Error(`no panel on screen after opening ${open}`);
  // H.264 needs even sides.
  const even = (n) => Math.floor(n / 2) * 2;
  return { rect: { x: Math.round(panel.x), y: Math.round(panel.y), width: even(panel.width), height: even(panel.height) }, window };
}

/**
 * Films each clip of `script` in the open window `w`; returns { rect, window, clips: [{ criterion, shots, endAt }] }.
 * A step that fails stops the run. On the starting commit (`asBefore`) it only marks its clip with `problem`, since
 * what a bead adds is not there yet. `size` films that width and height, so both recordings have the same.
 */
async function filmClips(w, script, { asBefore = false, size, log = console.log } = {}) {
  const panel = await openPanel(w, script);
  const rect = { ...panel.rect, ...size };
  const clips = [];
  for (const { criterion, steps } of script.criteria) {
    await w.clearNotifications();
    let problem;
    const { shots, endAt } = await filmed(w, rect, async () => {
      await sleep(STEP_PAUSE_MS);
      for (const [i, step] of steps.entries()) {
        try {
          const tag = await w.tag();
          const result = await w.act(step);
          if (step.eval !== undefined) log(`criterion ${criterion} step ${i + 1}: ${result}`);
          if (step.wait === undefined) {
            await w.settle(tag);
            await sleep(STEP_PAUSE_MS);
          }
        } catch (e) {
          problem = `step ${i + 1} ${JSON.stringify(step)}: ${e.message}`;
          if (!asBefore) throw new Error(`criterion ${criterion} ${problem}`);
          log(`criterion ${criterion}: no before: ${problem}`);
          break;
        }
      }
      await sleep(END_HOLD_MS);
    });
    clips.push({ criterion, shots, endAt, problem });
  }
  return { rect, window: panel.window, clips };
}

const frameCount = ({ shots, endAt }) => Math.max(1, Math.round(((endAt - shots[0].at) / 1000) * FPS));

/**
 * Writes the frames of the after clips, and of the before clips when there are any, on one timeline: a chapter is as
 * long as the longer of its two clips, the shorter one holding its last picture. Returns the chapters.
 */
function writeClips(log, after, afterDir, before, beforeDir) {
  let next = 0;
  return after.map((clip, i) => {
    const earlier = before?.[i];
    const shown = earlier !== undefined && !earlier.problem;
    const count = Math.max(frameCount(clip), shown ? frameCount(earlier) : 0);
    const write = (dir, { shots }) => writeFrames(dir, next, shots, shots[0].at + (count * 1000) / FPS);
    write(afterDir, clip);
    if (earlier) write(beforeDir, earlier);
    const chapter = { criterion: clip.criterion, start: next / FPS, end: (next + count) / FPS, before: shown };
    next += count;
    log(`criterion ${clip.criterion}: ${count / FPS} s`);
    return chapter;
  });
}

/** The checkout `cwd` is in, when it is an extension: what gets recorded, and what has a starting commit. */
function extensionCheckout(cwd) {
  const top = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout?.trim();
  try {
    return JSON.parse(fs.readFileSync(path.join(top, 'package.json'), 'utf8')).engines?.vscode ? path.resolve(top) : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a window on `options`, films the script in it and closes it. */
async function filmInWindow(script, options, filming) {
  const { openWindow } = require('../ui-review/window.js');
  // Device scale 1: a pixel of the recording is a pixel of the panel, on any monitor.
  const w = await openWindow({ ...options, launchArgs: ['--force-device-scale-factor=1'], log: (m) => console.log(m) });
  try {
    return await filmClips(w, script, filming);
  } finally {
    await w.close();
  }
}

/**
 * The same clips on the commit the branch started from, or undefined, saying why, when there is nothing to show: no
 * starting commit, or a panel that is not there on it. A starting commit that does not build fails the run.
 */
async function filmBefore(script, checkout, workspace, size) {
  const sha = checkout && startingCommit(checkout);
  if (!sha) {
    console.log(`no before recording: ${checkout ? 'there is no starting commit' : 'this checkout is not an extension'}`);
    return undefined;
  }
  console.log(`recording the starting commit ${sha.slice(0, 9)}`);
  return atStartingCommit(
    checkout,
    async ({ dir }) => {
      try {
        return await filmInWindow(script, { workspace, extensionRoot: dir }, { asBefore: true, size });
      } catch (e) {
        console.log(`no before recording: ${e.message}`);
        return undefined;
      }
    },
    { sha },
  );
}

async function main(argv) {
  const args = [...argv];
  const at = args.indexOf('--workspace');
  const workspace = at < 0 ? undefined : args.splice(at, 2)[1];
  const [id, file, extra] = args;
  if (!id || !file || extra !== undefined || (at >= 0 && !workspace)) throw new Error(USAGE);
  if (workspace) {
    const why = refusal(path.resolve(workspace));
    if (why) throw new Error(why);
  }
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error('ffmpeg is needed to record, and it was not found on PATH or at the WinGet Links location; nothing was written');
  mediaDir(id); // refuses a bad bead id, or a cwd outside a checkout, before the window is built
  const script = loadScript(file);

  // The window's bd must find the workspace's own store, never one this shell points at.
  delete process.env.BEADS_DIR;
  delete process.env.BEADS_DB;
  const { takeSlot } = require('../take-slot.js');
  await takeSlot({ cwd: ROOT });
  const scratch = tempWorkspace('bw-record-');
  try {
    const given = workspace && path.resolve(workspace);
    // The before run must start from the workspace as it was given, not as the after run's steps left it.
    let copy;
    if (given) {
      copy = path.join(scratch, 'workspace');
      fs.cpSync(given, copy, { recursive: true });
    }
    const checkout = extensionCheckout(process.cwd());
    const after = await filmInWindow(script, { workspace: given, extensionRoot: checkout ?? ROOT }, {});
    const { width, height } = after.rect;
    const before = await filmBefore(script, checkout, copy, { width, height });

    const dirs = { after: path.join(scratch, 'after'), before: path.join(scratch, 'before') };
    Object.values(dirs).forEach((d) => fs.mkdirSync(d));
    const chapters = writeClips(console.log, after.clips, dirs.after, before?.clips, dirs.before);
    // A before recording that shows no criterion is not one.
    const names = chapters.some((c) => c.before) ? ['after', 'before'] : ['after'];
    for (const name of names) encode({ ffmpeg, output: path.join(scratch, `${name}.mp4`), frames: { dir: dirs[name], fps: FPS } });

    const out = path.join(ensureMediaDir(id), 'recording');
    fs.mkdirSync(out, { recursive: true });
    // An earlier run's before.mp4 does not share this run's chapter times.
    fs.rmSync(path.join(out, 'before.mp4'), { force: true });
    for (const name of names) fs.copyFileSync(path.join(scratch, `${name}.mp4`), path.join(out, `${name}.mp4`));
    fs.writeFileSync(path.join(out, 'chapters.json'), `${JSON.stringify({ width, height, chapters }, null, 2)}\n`);
    const { window } = after;
    console.log(`recorded ${chapters.length} chapter(s), ${width}x${height} of a window ${window.width}x${window.height}, in ${out}`);
  } finally {
    removeTempWorkspace(scratch);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    () => process.exit(0),
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}

module.exports = { refusal, loadScript, writeFrames, writeClips };
