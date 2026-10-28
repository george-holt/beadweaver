#!/usr/bin/env node
'use strict';

/*
 * The "make the tests pass" film (bw-vqgf; docs/demos/make-tests-pass/script.md): one terminal, a scripted Claude Code
 * session (session.js) and a human typing on a mechanical keyboard (typing.js, keyboard.js).
 *
 *   node scripts/demo/make-tests-pass/run.js [--out <dir>] [--speed <n>] [--record] [--keep]
 *
 * A dry run (the default) never opens a window: it plays the session headless (`--speed` compresses it) and writes
 * <dir>/transcript.txt, keystrokes.json ([{ t, key, loud }], t seconds from the session's start), session.json
 * (`{ speed, duration }`, the session's length in its own sped-up seconds) and keyboard.wav.
 *
 * `--record` opens a bare VS Code window (src/test/demo/makeTestsPass.demo.ts; the terminal-chaos profile: nothing of
 * Beadweaver in frame) with the session in one editor-area terminal, captured by the promo's real-time recorder into
 * <dir>/recording.mp4 and recording-meta.json. The keystroke log is then re-timed against the capture's start,
 * keyboard.wav is mixed to the recording's length and muxed in as <dir>/final.mp4.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { mixTrack, encodeWav } = require('./keyboard');
const { firstChangeIn, alignKeys } = require('./sync');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SESSION = path.join(__dirname, 'session.js');
const RECORD_OUTPUTS = ['recording.mp4', 'recording-meta.json', 'keystrokes.json', 'keyboard.wav', 'final.mp4', 'transcript.txt'];

function writeTrack(file, events, duration) {
  fs.writeFileSync(file, encodeWav(mixTrack(events, { duration, seed: 1 })));
}

function dryRun(out, { speed = 1 } = {}) {
  fs.mkdirSync(out, { recursive: true });
  const log = path.join(out, 'session-log.json');
  const transcript = path.join(out, 'transcript.txt');
  const r = spawnSync(process.execPath, [SESSION, '--speed', String(speed), '--log', log, '--transcript', transcript, '--exit'], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`the session failed (${r.status}): ${r.stderr}`);
  const { keys, duration } = JSON.parse(fs.readFileSync(log, 'utf8'));
  fs.rmSync(log);
  fs.writeFileSync(path.join(out, 'keystrokes.json'), `${JSON.stringify(keys, null, 2)}\n`);
  fs.writeFileSync(path.join(out, 'session.json'), `${JSON.stringify({ speed, duration }, null, 2)}\n`);
  writeTrack(path.join(out, 'keyboard.wav'), keys, keys[keys.length - 1].t + 1);
  return { keys, duration };
}

/** The settings of a window with nothing but one terminal, as terminal-chaos.js's. */
function windowSettings() {
  const { profileSettings } = require('../promo/harness');
  return profileSettings({
    'workbench.activityBar.location': 'hidden',
    'workbench.statusBar.visible': false,
    'workbench.layoutControl.enabled': false,
    'window.commandCenter': false,
    'workbench.editor.empty.hint': 'hidden',
    'workbench.editor.showTabs': 'none',
    'workbench.tips.enabled': false,
    'extensions.ignoreRecommendations': true,
    'git.enabled': false,
    'terminal.integrated.enablePersistentSessions': false,
    'terminal.integrated.showExitAlert': false,
    'terminal.integrated.fontSize': 16,
    'terminal.integrated.cursorBlinking': false, // a still prompt: sync.js finds the first glyph by the first change
    'terminal.integrated.gpuAcceleration': 'off', // DOM renderer: the scenario reads the rows over DevTools
  });
}

function ffprobeDuration(ffprobe, file) {
  return Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true }).trim());
}

/**
 * Re-times the session's log (`{ startedAt, keys }`) to the picture and muxes the keyboard track onto the recording.
 * startedAt against the capture's start only says roughly where the first keystroke is (ffmpeg's first frame comes
 * ~0.2s after the capture's stamp); sync.js finds its glyph in the frames and the keys are placed from there.
 */
function finishTake(out, { startedAt, keys }) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error(`${NO_FFMPEG_NOTICE}: cannot mix the keyboard track`);
  const meta = JSON.parse(fs.readFileSync(path.join(out, 'recording-meta.json'), 'utf8'));
  const estimate = keys[0].t + (startedAt - Date.parse(meta.startedAt)) / 1000;
  if (estimate < 0) throw new Error(`the first keystroke came ${-estimate}s before the capture started`);
  const recording = path.join(out, 'recording.mp4');
  // The prompt is still for the 1s before the first key (session.js), and the capture clock only ever runs late, so
  // nothing else changes in this window.
  const firstGlyphAt = firstChangeIn({ ffmpeg, ffprobe }, recording, { from: estimate - 0.8, to: estimate + 0.3, fps: meta.fps });
  fs.writeFileSync(path.join(out, 'keystrokes.json'), `${JSON.stringify(keys, null, 2)}\n`);
  const wav = path.join(out, 'keyboard.wav');
  writeTrack(wav, alignKeys(keys, firstGlyphAt, meta.fps), ffprobeDuration(ffprobe, recording));
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', recording, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', path.join(out, 'final.mp4')], { windowsHide: true });
  return { estimate, firstGlyphAt };
}

async function record(out, { keep = false } = {}) {
  const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
  const { freePort, ensureVSCode, installShippedCommands } = require('../../demo-workspace.js');
  const { runScreenEnv } = require('../promo/harness');
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  fs.mkdirSync(out, { recursive: true });
  for (const f of RECORD_OUTPUTS) fs.rmSync(path.join(out, f), { force: true });

  const scratch = tempWorkspace('bw-make-tests-pass-', { keep });
  try {
    const workspace = path.join(scratch, 'pricing');
    fs.mkdirSync(workspace, { recursive: true });
    installShippedCommands(workspace);
    const profile = path.join(scratch, 'profile');
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify(windowSettings(), null, 2));
    const log = path.join(scratch, 'session-log.json');
    const port = await freePort();
    const { runTests } = require('@vscode/test-electron');
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [workspace, '--user-data-dir', profile, `--remote-debugging-port=${port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'makeTestsPass.demo.js',
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: profile,
        BW_DEMO_DEBUG_PORT: String(port),
        BW_DEMO_PLACEMENT_FILE: path.join(out, 'window-placement.json'),
        BW_PROMO_RECORD: '1',
        BW_MTP_PLAN: JSON.stringify({ node: process.execPath, session: SESSION, cwd: workspace, log, transcript: path.join(out, 'transcript.txt') }),
        ...runScreenEnv({ record: true }),
      },
    });
    const { estimate, firstGlyphAt } = finishTake(out, JSON.parse(fs.readFileSync(log, 'utf8')));
    const missing = RECORD_OUTPUTS.filter((f) => !fs.existsSync(path.join(out, f)));
    if (missing.length) throw new Error(`the take is missing ${missing.join(', ')} in ${out}`);
    console.log(`make-tests-pass: first glyph at ${firstGlyphAt.toFixed(3)}s in the recording (the capture clock said ${estimate.toFixed(3)}s)`);
  } finally {
    if (!keep) removeTempWorkspace(scratch);
  }
}

function parseArgs(argv) {
  const a = { out: undefined, speed: 1, record: false, keep: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--speed') a.speed = Number(argv[++i]);
    else if (argv[i] === '--record') a.record = true;
    else if (argv[i] === '--keep') a.keep = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--speed <n>] [--record] [--keep]`);
  }
  return a;
}

async function main(argv) {
  const args = parseArgs(argv);
  const out = args.out ?? require('../promo/harness').scratchOutDir('make-tests-pass');
  if (args.record) await record(out, args);
  else dryRun(out, args);
  console.log(`make-tests-pass: wrote ${out}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('make-tests-pass failed:', err);
    process.exit(1);
  });
}

module.exports = { dryRun, finishTake, record };
