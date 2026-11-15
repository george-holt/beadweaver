#!/usr/bin/env node
'use strict';

/*
 * The gate editor's "1 in" sample field is displayed only for sampled review (bw-surw).
 *
 *   npm run demo:gate-sample-field     (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *
 * Opens a fresh bw-demo in a downloaded VS Code with this extension and a throwaway profile, and runs
 * src/test/demo/gateSampleField.demo.ts in the extension host, which reads the field's computed display from the
 * webview and writes docs/demos/bw-surw/ (screenshots, walkthrough.md).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:gate-sample-field' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-surw');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'workbench.colorTheme': 'Default Dark Modern',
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
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'gateSampleField.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } finally {
    run.cleanup();
  }
  console.log(`Gate sample field demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Gate sample field demo failed:', err);
  process.exit(1);
});
