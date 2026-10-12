#!/usr/bin/env node
'use strict';

/*
 * The "roomier Dispatch panel and its 7-state bar, from the user point of view" demo (bw-reme.7).
 *
 *   npm run demo:dispatch-layout
 *
 * Seeds a fresh, isolated bw-demo with the complex scenario, stages its epics with long titles and mixed priorities (the
 * seed's epics are all P1 with short titles, which would show neither wrapping nor priority groups), then drives a real
 * VS Code Extension Development Host window through scripts/demo/dispatch-layout-walkthrough.ts via
 * vscode-extension-tester. Writes docs/demos/dispatch-layout/ (screenshots, walkthrough.md, recording.mp4 built with
 * ffmpeg from the captured frames at their native resolution, as bw-aadc does for the other demos). Prints the
 * recording's ffprobe size next to the window's. Exits non-zero if the run failed or any live check in the
 * walkthrough did not hold.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { getScreens, screenEnvFor } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo.js');
const { recordFrames, captionSteps } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** epic id -> [priority, title]: long titles so they wrap in a 400 px column, spread over four priority bands. */
const STAGING = {
  'demo-eng': [0, 'Greeting engine: apply locale, honorific and time-of-day rules in one predictable order for every caller'],
  'demo-rel': [1, 'Release ladder: everything that has to be true before the first public release goes out the door'],
  'demo-i18n': [1, 'Localisation of every greeting, error message and help text into the supported languages'],
  'demo-play': [2, 'Greeting toys (ready to sling): small independent additions to the greet app'],
  'demo-cli': [2, 'CLI polish: flags, exit codes and help output that behave the way people expect'],
  'demo-doc': [3, 'Documentation'],
  'demo-obs': [3, 'Observability: structured logs, timings and a debug mode that does not change behaviour'],
};

/** Beads with titles long enough to wrap in the Beads list's row. */
const LONG_BEADS = {
  'demo-eng7': 'Profile the greeting benchmarks across every locale and honorific combination and record the slowest ten with their inputs so the engine work can target them',
  'demo-cli2': 'The --shout flag upper-cases the greeting but must leave the name exactly as the user typed it, including accents, apostrophes and mixed-case surnames',
};

function stageEpics(demo) {
  for (const [id, [priority, title]] of Object.entries(STAGING)) {
    execFileSync(BD, ['update', id, '--priority', String(priority), '--title', title], { cwd: demo, stdio: 'inherit' });
  }
  for (const [id, title] of Object.entries(LONG_BEADS)) {
    execFileSync(BD, ['update', id, '--title', title], { cwd: demo, stdio: 'inherit' });
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:dispatch-layout' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'dispatch-layout');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  let failed = null;
  try {
    stageEpics(demo);
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/dispatch-layout-walkthrough.js',
          '--storage', run.storage,
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', 'scripts/demo/code-settings.json',
          '--open_resource', demo,
          '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        { ...process.env, BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_STORAGE: run.storage, ...screenEnvFor(process.env.BW_DEMO_SCREEN, getScreens()) },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p (a no-op when already even)
    // captions.json (written by the walkthrough): each step's claim, check result and frame span -> the subtitle track and recording.srt
    const captionsFile = path.join(out, 'captions.json');
    const captions = fs.existsSync(captionsFile) ? captionSteps(JSON.parse(fs.readFileSync(captionsFile, 'utf8')).steps, 2) : undefined;
    const { probe = { video: {} }, cues } = recordFrames({ framesDir: frames, outDir: out, fps: 2, captions });
    fs.rmSync(captionsFile, { force: true });
    if (cues) console.log(`captions: ${cues} cue(s) in recording.mp4 and recording.srt, ${probe.subtitles ? probe.subtitles.length : 0} subtitle stream(s)`);
    const winFile = path.join(out, 'window.json');
    const win = fs.existsSync(winFile) ? JSON.parse(fs.readFileSync(winFile, 'utf8')) : {};
    console.log(`ffprobe width,height,frames: ${probe.video.width},${probe.video.height},${probe.video.frames}; window screenshot ${win.screenshotWidth}x${win.screenshotHeight}; window rect ${JSON.stringify(win.windowRect)}`);
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  const resultsFile = path.join(out, 'results.json');
  if (fs.existsSync(resultsFile)) {
    const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
    if (results.failed.length > 0) {
      throw new Error(`${results.failed.length} live check(s) did not hold:\n  - ${results.failed.join('\n  - ')}`);
    }
  }
  console.log(`Dispatch layout demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Dispatch layout demo failed:', err);
  process.exit(1);
});
