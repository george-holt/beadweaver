#!/usr/bin/env node
'use strict';

/*
 * The bw-trds epic's user-point-of-view demo (bw-trds.10): drives capture-dep-views.ts in its routes mode
 * (BW_DEP_ROUTES=1) against a fresh, isolated complex bw-demo, the same way run-dep-views-demo.js drives its
 * per-view captures.
 *
 *   npm run demo:dep-routes [-- --keep] [-- --out <dir>]
 *
 * Writes docs/demos/dep-routes/screenshots/*.png and docs/demos/dep-routes/walkthrough.md, and exits non-zero
 * if any beat's check fails or the walkthrough was not written.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDemoRun } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

function take(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv.splice(i, 2)[1];
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const out = take(argv, '--out');
  const keep = argv.includes('--keep');
  if (keep) argv.splice(argv.indexOf('--keep'), 1);
  if (argv.length > 0) throw new Error(`unexpected argument ${argv[0]}`);

  const run = await createDemoRun({ scenario: 'complex', keep, label: 'demo:dep-routes' });
  const outDir = out ? path.resolve(out) : path.join(ROOT, 'docs', 'demos', 'dep-routes');
  const walkthrough = path.join(outDir, 'walkthrough.md');
  fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
  // A stale walkthrough must not pass for this run's.
  fs.rmSync(walkthrough, { force: true });

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    extest(
      [
        'setup-and-run', 'out/demo/capture-dep-views.js',
        '--storage', run.storage,
        // Not the user's ~/.vscode/extensions: another installed extension's webview could cover the Dispatch panel (bw-rdef).
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', 'scripts/demo/code-settings.json',
        '--open_resource', run.demo,
        // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
        '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
      ],
      {
        ...process.env,
        BW_DEMO_PATH: run.demo,
        BW_DEMO_OUT: outDir,
        BW_DEMO_STORAGE: run.storage,
        BW_DEP_VIEW: 'dependencies',
        BW_DEP_ROUTES: '1',
        ...resolveScreenEnv(),
      },
    );
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  if (!fs.existsSync(walkthrough)) throw new Error(`${path.relative(ROOT, walkthrough)} was not written`);
  console.log(`Dependency routes demo written to ${path.relative(ROOT, outDir)}`);
}

main().catch((err) => {
  console.error('demo:dep-routes failed:', err.message);
  process.exit(1);
});
