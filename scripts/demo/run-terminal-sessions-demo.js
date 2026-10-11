#!/usr/bin/env node
'use strict';

/*
 * The terminal-sessions demo (bw-zfkb.6): sling a bead and watch it run in a terminal to Ready to merge.
 *
 *   npm run demo:terminal-sessions      (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-terminal-sessions-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), then opens it in a
 * downloaded VS Code with this extension and a throwaway profile whose beadweaver.lite.sessionMode is `terminal`
 * (bw-zfkb.2) and whose beadweaver.lite.sessionCommand runs scripts/demo/fake-terminal-session.js with the
 * launcher's real {permissions} flags. The extension-host script src/test/demo/terminalSessions.demo.ts drives
 * it and writes docs/demos/terminal-sessions/ (screenshots, walkthrough.md, recording.mp4 at window resolution).
 * Only Claude Code is replaced by a script; see the opening note of the walkthrough.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');

function findFfmpeg() {
  const links = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  return fs.existsSync(links) ? links : 'ffmpeg';
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:terminal-sessions' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'terminal-sessions');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not

  const profile = run.profile;
  const sessionLog = path.join(path.dirname(profile), 'terminal-session.log'); // per run, so parallel runs do not share it
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-terminal-session.js').replace(/\\/g, '/');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.sessionMode': 'terminal',
        // A visible terminal types this line into its own shell (TerminalWindow.sendText); no `; exit`, the bead's
        // handoff (not a process exit) ends the session (bw-zfkb.3), and the script waits on stdin for `/exit`.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions} --log "${sessionLog}"`,
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 1,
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
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'terminalSessions.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_TERMINAL_SESSION_LOG: sessionLog, BW_DEMO_DEBUG_PORT: String(run.port) },
    });
  } catch (err) {
    failed = err;
  } finally {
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
  if (failed) {
    throw failed;
  }
  console.log(`Terminal-sessions demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Terminal-sessions demo failed:', err);
  process.exit(1);
});
