#!/usr/bin/env node
'use strict';

/*
 * The show-session demo (bw-eptd.2): sling a bead and see nothing appear; Show session brings its terminal forward,
 * Hide session puts it away again, and the session is still alive after it reached Ready to merge.
 *
 *   npm run demo:show-session      (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-show-session-demo.js [path-to-bw-demo]
 *
 * Same harness as run-terminal-sessions-demo.js: a fresh isolated bw-demo (never the shared one), a downloaded
 * VS Code with this extension and a throwaway profile whose beadweaver.lite.sessionMode is `terminal` and whose
 * beadweaver.lite.sessionCommand runs scripts/demo/fake-terminal-session.js with the launcher's real {permissions}
 * flags. The extension-host script src/test/demo/showSession.demo.ts drives it and writes docs/demos/bw-eptd.2/
 * (screenshots, walkthrough.md, recording.mp4 at window resolution). Only Claude Code is replaced by a script.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:show-session' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-eptd.2');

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
        // The session stays at its prompt after its handoff (bw-eptd.2): --stay keeps the script up long enough to show and hide it.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions} --log "${sessionLog}" --stay 600`,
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
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'showSession.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_TERMINAL_SESSION_LOG: sessionLog, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p
    recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) {
    throw failed;
  }
  console.log(`Show-session demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Show-session demo failed:', err);
  process.exit(1);
});
