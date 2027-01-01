#!/usr/bin/env node
'use strict';

/*
 * The decision page's before and after player in a real extension host (bw-czcn.5, bw-czcn.6).
 *
 *   npm run demo:decision-recording     (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *
 * Opens a fresh bw-demo in a downloaded VS Code with this extension and a throwaway profile, and runs
 * src/test/demo/decisionRecording.demo.ts in the extension host, which makes a sample recording inside that workspace
 * and writes screenshots and a README to the bead's media folder (never committed). Needs ffmpeg.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { ensureMediaDir } = require('./media-dir.js');
const { findTool } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  if (!findTool('ffmpeg')) throw new Error('ffmpeg is needed to make the sample recording and was not found');
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:decision-recording' });
  assertNoSessionCommandOverride(run.demo);
  const out = args.out ?? path.join(ensureMediaDir('bw-czcn.6'), 'screenshots');

  fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(run.profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2),
  );

  const { runTests } = require('@vscode/test-electron');
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [run.demo, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'decisionRecording.demo.js', BW_DEMO_PATH: run.demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: run.profile, ...resolveScreenEnv() },
    });
  } finally {
    run.cleanup();
  }
  console.log(`Decision-recording demo written to ${out}`);
}

main().catch((err) => {
  console.error('Decision-recording demo failed:', err);
  process.exit(1);
});
