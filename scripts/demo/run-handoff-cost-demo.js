#!/usr/bin/env node
'use strict';

/*
 * What a film revision handoff costs now (bw-qhkb.7), seen in a real VS Code.
 *
 *   npm run demo:capture-bw-qhkb-7     (compiles first; a fresh isolated bw-demo by default; --keep keeps it, --out <dir> sets the output)
 *
 * Opens a fresh bw-demo in a downloaded VS Code with this extension and a throwaway profile, with BW_TEST_SLOT_DIR
 * pointing at a throwaway directory (never the machine's real ~/.beadweaver/test-slots), and runs
 * src/test/demo/handoffCost.demo.ts in the extension host, which writes docs/demos/bw-qhkb.7/.
 * The before/after table beside it comes from scripts/demo/handoff-cost-table.js over the run log.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:capture-bw-qhkb-7' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-qhkb.7');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2),
  );

  // The walkthrough and screenshots are rewritten; the README (with the generated table) beside them stays.
  fs.rmSync(path.join(out, 'screenshots'), { recursive: true, force: true });
  fs.rmSync(path.join(out, 'walkthrough.md'), { force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  const slotDir = tempWorkspace('bw-qhkb-7-slots-');

  const { runTests } = require('@vscode/test-electron');
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'handoffCost.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, BW_TEST_SLOT_DIR: slotDir, ...resolveScreenEnv() },
    });
  } finally {
    fs.rmSync(slotDir, { recursive: true, force: true });
    run.cleanup();
  }
  console.log(`Handoff cost demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Handoff cost demo failed:', err);
  process.exit(1);
});
