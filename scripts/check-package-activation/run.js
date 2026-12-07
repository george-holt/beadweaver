#!/usr/bin/env node
'use strict';

/*
 * Packaging smoke check (bw-jeuj; docs/testing.md "Which tier verifies a change").
 *
 *   node scripts/check-package-activation/run.js [--keep]
 *
 * Builds the real VSIX the same way `npm run package` does (`npm run compile && vsce package`), installs it
 * into an isolated --extensions-dir that has no repo node_modules anywhere in its ancestry, then activates it
 * from a throwaway probe extension's Extension Development Host and asserts activation succeeded. This is the
 * only check that exercises what a user's installed extension actually is: `npm test`'s own
 * --extensionDevelopmentPath is the repo root, which always has devDependencies' node_modules on disk, so it
 * cannot see a module that .vscodeignore excludes from the shipped VSIX (bw-jeuj: a top-level static import of
 * `@anthropic-ai/claude-agent-sdk`, external to the esbuild bundle but excluded from the VSIX by
 * `node_modules/**`, crashed activation in every installed build while every unit/integration run stayed green).
 *
 * --keep (or BW_KEEP_TEMP=1) leaves the temp extensions-dir/user-data-dir/VSIX in place and prints their paths, for
 * inspecting a failure by hand.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath, runTests } = require('@vscode/test-electron');

const { takeSlot } = require('../take-slot.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PROBE_DIR = path.join(__dirname, 'probe');

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}:\n${(r.stdout || '') + (r.stderr || '')}`);
  }
  return r.stdout;
}

/**
 * The VS Code binary, from the main checkout's shared `.vscode-test` (bw-hfgj). test-electron's own default is
 * `<cwd>/.vscode-test`, which in the interval run's temporary clean checkout (src/dispatch/verifyWorkspace.ts
 * `runInCleanCheckout`) is empty every time: each run re-downloaded ~380 MB, and a stalled or failed download
 * failed the check on a commit that did not touch it. Same cache and hard deadline `npm test` uses (bw-yjqx).
 */
async function locateVSCode(download, repoRoot, env = process.env) {
  const { resolveVscodeTestCache, downloadDeadlineMs, withDeadline } = require('../vscode-test-cache.js');
  const cachePath = resolveVscodeTestCache({ repoRoot, env });
  const ms = downloadDeadlineMs(env);
  return withDeadline(download({ cachePath }), ms, 'downloading VS Code');
}

async function main() {
  await takeSlot({ cwd: ROOT }); // bw-unfy.10: before the build and the VS Code launch; released at exit
  // A VS Code-hosted terminal sets this, which makes the downloaded binary reject its own flags, printing
  // "bad option: --foo" for every single one (src/test/runTest.ts has the same fix for the same reason).
  delete process.env.ELECTRON_RUN_AS_NODE;
  const keep = process.argv.includes('--keep');
  // bw-qtsp: removed at exit on every path (a failed build or install too), unless --keep or BW_KEEP_TEMP=1.
  const tmp = tempWorkspace('bw-package-activation-', { keep });
  const extensionsDir = path.join(tmp, 'extensions');
  const userDataDir = path.join(tmp, 'user-data');
  fs.mkdirSync(extensionsDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  console.error('building the VSIX (npm run compile && vendor-sdk && vsce package --no-dependencies) ...');
  sh('npm', ['run', 'compile'], ROOT);
  sh('node', ['scripts/vendor-sdk/run.js'], ROOT);
  const vsixPath = path.join(tmp, 'beadweaver.vsix');
  // --no-dependencies: `.vscodeignore` already excludes node_modules/** outright, so vsce's own
  // `npm list --production` dependency-bundling check is both unnecessary and (run from a bead worktree with
  // no node_modules of its own) spuriously fails with ELSPROBLEMS.
  sh('npx', ['vsce', 'package', '--no-dependencies', '--out', vsixPath], ROOT);
  if (!fs.existsSync(vsixPath)) {
    throw new Error(`vsce package did not produce ${vsixPath}`);
  }

  console.error('downloading/locating a VS Code test binary ...');
  const vscodeExecutablePath = await locateVSCode(downloadAndUnzipVSCode, ROOT);
  // Not resolveCliArgsFromVSCodeExecutablePath: it fills in its OWN default --extensions-dir/--user-data-dir
  // (under the shared .vscode-test cache, nested under the repo's own ancestry) whenever those flags are not
  // already present in the args array it is given, which is exactly the isolation this check cannot have.
  const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);

  console.error(`installing the VSIX into an isolated --extensions-dir (${extensionsDir}) ...`);
  const install = spawnSync(`"${cli}"`, ['--install-extension', vsixPath, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (install.status !== 0) {
    throw new Error(`--install-extension failed:\n${install.stdout}${install.stderr}`);
  }

  try {
    console.error('activating the installed VSIX inside a probe extension host ...');
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: PROBE_DIR,
      extensionTestsPath: path.join(PROBE_DIR, 'test', 'index.js'),
      launchArgs: [`--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`],
    });
  } finally {
    removeTempWorkspace(tmp);
  }
  console.log('RESULT: PASS (the packaged VSIX activated with no repo node_modules present)');
}

module.exports = { locateVSCode };

if (require.main === module) {
  main().catch((err) => {
    console.error('RESULT: FAIL');
    console.error(err.message || err);
    process.exit(1);
  });
}
