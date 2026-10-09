#!/usr/bin/env node
'use strict';

/*
 * The "Beads issues managed from VS Code" demo (bw-1vx.7).
 *
 *   npm run demo:beads-ui       (compiles first; bw-demo defaults to ~/source/bw-demo)
 *   node scripts/demo/run-beads-ui-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), opens it in a downloaded
 * VS Code with this extension and a throwaway profile, and runs src/test/demo/beadsUi.demo.ts in the extension host. That
 * script writes docs/demos/beads-ui/ (screenshots, walkthrough.md, frames/); this one turns the frames into
 * recording.mp4 at window resolution with ffmpeg (a demo recording is video, not a downscaled GIF).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { acquire } = require('../demo-lock.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DEBUG_PORT = 9343;

function findFfmpeg() {
  const links = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  return fs.existsSync(links) ? links : 'ffmpeg';
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const demo = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'source', 'bw-demo'));
  // Held for the whole run, released on exit: no other session reseeds or drives bw-demo meanwhile (bw-vhyy).
  acquire(demo, 'demo:beads-ui');
  const out = path.join(ROOT, 'docs', 'demos', 'beads-ui');

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beads-ui-'));
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${DEBUG_PORT}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'beadsUi.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(DEBUG_PORT) },
    });
  } catch (err) {
    failed = err;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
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
  if (failed) {
    throw failed;
  }
  console.log(`Beads-UI demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Beads-UI demo failed:', err);
  process.exit(1);
});
