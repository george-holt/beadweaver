#!/usr/bin/env node
'use strict';

/*
 * The Ready to merge page's commit-message controls, seen in a real VS Code window (bw-fhcx).
 *
 *   npm run demo:commit-message     (compiles first; a fresh isolated bw-demo; --keep keeps it, --out <dir> sets the output)
 *
 * Opens a fresh bw-demo in a downloaded VS Code with this extension and a throwaway profile, and runs
 * src/test/demo/commitMessage.demo.ts in the extension host, which opens the real DecisionPanel on an invented bead and
 * writes docs/demos/bw-fhcx/vscode/ (screenshots, README.md). Same shape as run-decision-page-demo.js.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:commit-message' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-fhcx', 'vscode');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  // The extension records where this workspace is under BEADWEAVER_HOME; give it a scratch one so the run leaves nothing in the user's own ~/.beadweaver.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-home-'));
  const { runTests } = require('@vscode/test-electron');
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'commitMessage.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, BEADWEAVER_HOME: home, ...resolveScreenEnv() },
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    run.cleanup();
  }
  console.log(`Commit-message demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Commit-message demo failed:', err);
  process.exit(1);
});
