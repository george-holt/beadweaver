#!/usr/bin/env node
'use strict';

/*
 * The unattended Lite v0 demo: one command, no human input.
 *
 *   npm run demo:lite-v0            (compiles first; bw-demo defaults to ~/source/bw-demo)
 *   node scripts/demo/run-lite-v0.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), then
 * opens it in a downloaded VS Code with this extension and a throwaway profile whose settings
 * replace real Claude sessions with scripts/demo/fake-session.js (beadweaver.lite.sessionCommand).
 * The extension-host script src/test/demo/liteV0.demo.ts drives the real commands and writes
 * docs/demos/lite-v0/ (screenshots + walkthrough.md). Real Claude sessions are not exercised.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { acquire } = require('../demo-lock.js');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DEBUG_PORT = 9339;

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const demo = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'source', 'bw-demo'));
  // Held for the whole run, released on exit: no other session reseeds or drives bw-demo meanwhile (bw-vhyy).
  acquire(demo, 'demo:lite-v0');
  const out = path.join(ROOT, 'docs', 'demos', 'lite-v0');

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lite-v0-'));
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-session.js').replace(/\\/g, '/');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        // `; exit` closes the terminal when the script ends: the session-ended signal verify runs on.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} --ask demo-lang; exit`,
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 2,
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
  try {
    await runTests({
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${DEBUG_PORT}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(DEBUG_PORT) },
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(`Lite v0 demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Lite v0 demo failed:', err);
  process.exit(1);
});
