#!/usr/bin/env node
'use strict';

/*
 * The "your place survives a refresh" demo (bw-mysd.7, epic bw-mysd).
 *
 *   npm run demo:keep-place       (compiles first; a fresh isolated complex bw-demo; --keep keeps it, --out <dir> sets the output)
 *
 * Opens a fresh complex bw-demo in a downloaded VS Code with this extension and a throwaway profile.
 * src/test/demo/keepPlace.demo.ts drives the window and writes docs/demos/bw-mysd.7/ (before/after
 * screenshots, walkthrough.md): the decision screen with typed input through a burst of bd changes, the
 * Dispatch graph zoomed and scrolled through a model that moves cards, and the Dependencies view scrolled
 * through a refresh. Exits non-zero if any check failed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:keep-place' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-mysd.7');

  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // a demo never pushes
  } catch {
    // none: the normal case
  }

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'keepPlace.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) {
    throw failed;
  }
  console.log(`Keep-place demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Keep-place demo failed:', err);
    process.exit(1);
  });
}
