#!/usr/bin/env node
'use strict';

/*
 * The unattended ask-live demo (bw-qjxw.3): a dispatched session asks the human in VS Code.
 *
 *   npm run demo:ask            (compiles first; bw-demo defaults to ~/source/bw-demo)
 *   node scripts/demo/run-ask-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), then opens it in a
 * downloaded VS Code with this extension and a throwaway profile whose beadweaver.lite.sessionCommand runs
 * scripts/demo/fake-ask-session.js with the launcher's real {permissions} flags. The extension-host script
 * src/test/demo/askLive.demo.ts drives it and writes docs/demos/ask-live/ (screenshots + walkthrough.md).
 * Only Claude Code is replaced by a script; see the opening note of the walkthrough.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { acquire } = require('../demo-lock.js');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DEBUG_PORT = 9341;

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const demo = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'source', 'bw-demo'));
  // Held for the whole run, released on exit: no other session reseeds or drives bw-demo meanwhile (bw-vhyy).
  acquire(demo, 'demo:ask');
  const out = path.join(ROOT, 'docs', 'demos', 'ask-live');

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ask-live-'));
  fs.rmSync(path.join(os.tmpdir(), 'bw-ask-live-session.log'), { force: true });
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-ask-session.js').replace(/\\/g, '/');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        // `; exit` closes the terminal when the script ends: the session-ended signal verify runs on.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions}; exit`,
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
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'askLive.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(DEBUG_PORT) },
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(`Ask-live demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Ask-live demo failed:', err);
  process.exit(1);
});
