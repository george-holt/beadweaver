#!/usr/bin/env node
'use strict';

/*
 * The unattended ask-live demo (bw-qjxw.3): a dispatched session asks the human in VS Code.
 *
 *   npm run demo:ask            (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-ask-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), then opens it in a
 * downloaded VS Code with this extension and a throwaway profile whose beadweaver.lite.sessionCommand runs
 * scripts/demo/fake-ask-session.js with the launcher's real {permissions} flags. The extension-host script
 * src/test/demo/askLive.demo.ts drives it and writes docs/demos/ask-live/ (screenshots + walkthrough.md).
 * Only Claude Code is replaced by a script; see the opening note of the walkthrough.
 */

const fs = require('node:fs');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:ask' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'ask-live');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not

  const profile = run.profile;
  const askLog = path.join(path.dirname(profile), 'ask-live-session.log'); // per run, so parallel runs do not share it
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-ask-session.js').replace(/\\/g, '/');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        // Sessions are background processes under cmd.exe (processRunner shell:true), so no `; exit`: the process ending is the session-ended signal verify runs on.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions} --log "${askLog}"`,
        // Asks reach the broker only from a background session; terminal mode (the default since bw-zfkb.2) asks in its own
        // terminal and passes no --mcp-config, so the scripted session would exit before its first ask (found in bw-kahf).
        'beadweaver.lite.sessionMode': 'background',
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
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'askLive.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_ASK_LIVE_LOG: askLog, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } finally {
    run.cleanup();
  }
  console.log(`Ask-live demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Ask-live demo failed:', err);
  process.exit(1);
});
