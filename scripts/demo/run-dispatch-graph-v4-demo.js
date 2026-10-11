#!/usr/bin/env node
'use strict';

/*
 * The "dispatch graph v4 from the user point of view" demo (bw-vczt.9).
 *
 *   npm run demo:dispatch-graph-v4
 *
 * Seeds a fresh, isolated bw-demo with the complex scenario, stages `demo-play1` as a genuinely
 * busy bead (the `dispatch-running` label, a `claude_session_id`, and a Claude Code session file
 * saying status busy), then drives a real VS Code Extension Development Host window through
 * scripts/demo/dispatch-graph-v4-walkthrough.ts via vscode-extension-tester (the same mechanism
 * verify-bead-graph.ts uses). Writes docs/demos/dispatch-graph-v4/ (screenshots, walkthrough.md,
 * recording.mp4).
 *
 * The faked session file is never written to the real ~/.claude/sessions: USERPROFILE (and HOME)
 * are redirected to a throwaway directory for the launched VS Code process only, so
 * os.homedir()-based lookups inside that one process -- and nothing else on the machine -- see
 * the fake session.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { BD } = require('../seed-bw-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BREATHING_BEAD = 'demo-play1';
const BREATHING_SESSION_ID = 'demo-busy-1';

function findFfmpeg() {
  const links = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  return fs.existsSync(links) ? links : 'ffmpeg';
}

/** A long-lived, harmless process to give the faked Claude session a real, checkable pid. Killed in `cleanup()`. */
function spawnSessionHolder() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
}

/** Everything that makes `demo-play1` show as a live, busy session, without touching the real ~/.claude. */
function stageBreathingFixture(demo, fakeHome) {
  execFileSync(BD, ['update', BREATHING_BEAD, '--add-label', 'dispatch-running', '--set-metadata', `claude_session_id=${BREATHING_SESSION_ID}`], { cwd: demo, stdio: 'inherit' });
  const sessionsDir = path.join(fakeHome, '.claude', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const holder = spawnSessionHolder();
  fs.writeFileSync(
    path.join(sessionsDir, `${holder.pid}.json`),
    JSON.stringify({ pid: holder.pid, sessionId: BREATHING_SESSION_ID, cwd: 'unused', status: 'busy' }),
  );
  return holder;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:dispatch-graph-v4' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'dispatch-graph-v4');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  const fakeHome = path.join(path.dirname(run.storage), 'fakehome');
  fs.mkdirSync(fakeHome, { recursive: true });
  const holder = stageBreathingFixture(demo, fakeHome);

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/dispatch-graph-v4-walkthrough.js',
          '--storage', run.storage,
          // Not the user's ~/.vscode/extensions: another installed extension's webview could cover the Dispatch panel (bw-rdef).
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', 'scripts/demo/code-settings.json',
          '--open_resource', demo,
          // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
          '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        { ...process.env, BW_DEMO_PATH: demo, BW_DEMO_OUT: out, USERPROFILE: fakeHome, HOME: fakeHome },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    holder.kill();
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p
    execFileSync(
      findFfmpeg(),
      ['-y', '-loglevel', 'error', '-framerate', '2', '-i', path.join(frames, '%05d.png'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', path.join(out, 'recording.mp4')],
      { stdio: 'inherit' },
    );
    console.log(`recording.mp4: ${(fs.statSync(path.join(out, 'recording.mp4')).size / 1e6).toFixed(1)} MB`);
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  console.log(`Dispatch graph v4 demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Dispatch graph v4 demo failed:', err);
  process.exit(1);
});
