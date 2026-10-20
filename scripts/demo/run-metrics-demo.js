#!/usr/bin/env node
'use strict';

/*
 * The "breaches in the cockpit status bar" demo (bw-mqwq, epic bw-zttx).
 *
 *   npm run demo:metrics
 *
 * A fixture `BEADWEAVER_HOME` (never a real repo's or the real ~/.beadweaver -- docs/testing.md)
 * carries a pre-written `metrics/breaches.json` in scripts/metrics/alerts.js's own shape, then a
 * real VS Code Extension Development Host window (vscode-extension-tester) opens on a fresh basic
 * bw-demo and screenshots the status bar item via scripts/demo/capture-metrics-status.ts.
 * Writes docs/demos/bw-mqwq/screenshots/.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

// Two breaches, same shape scripts/metrics/alerts.js's writeBreaches writes -- a fresh as_of so the
// demo starts showing a fresh item, not a stale one.
const BREACHES = {
  as_of: new Date().toISOString(),
  breaches: [
    { metric: 'ai.land_rate', value: 42, threshold: { min: 70 } },
    { metric: 'ai.h_to_closed', value: 96, threshold: { max: 48 } },
  ],
};

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:metrics' });
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-mqwq');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const scratch = path.dirname(run.storage);
  const home = path.join(scratch, 'bw-home');
  fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
  fs.writeFileSync(path.join(home, 'metrics', 'breaches.json'), JSON.stringify(BREACHES, null, 2) + '\n');

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/capture-metrics-status.js',
          '--storage', run.storage,
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', 'scripts/demo/code-settings.json',
          '--open_resource', run.demo,
          '--package_options', JSON.stringify({ packagePath: path.join(scratch, 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        {
          ...process.env,
          BW_DEMO_PATH: run.demo,
          BW_DEMO_OUT: out,
          BW_DEMO_STORAGE: run.storage,
          // Read by the extension host's metrics-status poll (src/extension.ts, src/views/metricsStatus.ts),
          // so it finds this fixture's breaches.json rather than any real ~/.beadweaver.
          BEADWEAVER_HOME: home,
          ...resolveScreenEnv(),
        },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  console.log(`Metrics status demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Metrics status demo failed:', err);
  process.exit(1);
});
