#!/usr/bin/env node
'use strict';

/*
 * Emphasis styles on the decision screen (bw-ysqd): the film's gold outline against a softer set of looks.
 *
 *   npm run demo:emphasis     (compiles first; a fresh isolated bw-demo; --keep keeps it, --out <dir> sets the output)
 *
 * Opens a fresh bw-demo in a downloaded VS Code with this extension and a throwaway profile, and runs
 * src/test/demo/emphasisStyles.demo.ts in the extension host, which writes docs/demos/emphasis-styles/ (screenshots, README.md).
 * Off screen (screen-helper's parked window): it never covers the person's work and is not recorded.
 */

const fs = require('node:fs');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { getScreens, offscreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:emphasis' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'emphasis-styles');
  assertNoSessionCommandOverride(demo);

  fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(run.profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 1 }, null, 2),
  );
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'emphasisStyles.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: run.profile, ...offscreenEnv(getScreens()) },
    });
  } finally {
    if (!args.keep) run.cleanup();
  }
  console.log(`emphasis styles: wrote ${out}`);
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
