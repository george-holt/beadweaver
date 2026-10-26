#!/usr/bin/env node
'use strict';

/*
 * Drives capture-dep-views.ts against a fresh, isolated complex bw-demo (the same mechanism
 * run-extest.js uses), parsing the dep-views-specific CLI itself so unknown flags are not
 * refused by demo-workspace.js's generic parser.
 *
 *   npm run demo:dep-views -- --view <graph|dependencies|focus|matrix|beads> [--level epics|beads]
 *        [--bead <id>] [--minimap map|list] [--layout current|own|shared] [--keep] [--out <dir>]
 *
 * Writes docs/demos/dep-views/screenshots/<view>-<light|dark>.png. `--layout` (bw-uczr.18) always captures the
 * Dependencies view's beads level in that layout mode, whatever `--view` says, as
 * dependencies-beads-<layout>-<light|dark>[-end].png (the top of the canvas, then scrolled to its bottom).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDemoRun } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');
const VIEWS = ['graph', 'dependencies', 'focus', 'matrix', 'beads'];
const LEVELS = ['epics', 'beads'];
const MINIMAPS = ['map', 'list'];
const LAYOUTS = ['current', 'own', 'shared'];

function take(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv.splice(i, 2)[1];
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const view = take(argv, '--view') ?? 'dependencies';
  const level = take(argv, '--level');
  const bead = take(argv, '--bead');
  const minimap = take(argv, '--minimap');
  const layout = take(argv, '--layout');
  const out = take(argv, '--out');
  const keep = argv.includes('--keep');
  if (keep) argv.splice(argv.indexOf('--keep'), 1);
  if (argv.length > 0) throw new Error(`unexpected argument ${argv[0]}`);
  if (!VIEWS.includes(view)) throw new Error(`--view must be one of ${VIEWS.join(', ')}, got "${view}"`);
  if (level !== undefined && !LEVELS.includes(level)) throw new Error(`--level must be one of ${LEVELS.join(', ')}, got "${level}"`);
  if (minimap !== undefined && !MINIMAPS.includes(minimap)) throw new Error(`--minimap must be one of ${MINIMAPS.join(', ')}, got "${minimap}"`);
  if (layout !== undefined && !LAYOUTS.includes(layout)) throw new Error(`--layout must be one of ${LAYOUTS.join(', ')}, got "${layout}"`);

  const run = await createDemoRun({ scenario: 'complex', keep, label: 'demo:dep-views' });
  const outDir = out ? path.resolve(out) : path.join(ROOT, 'docs', 'demos', 'dep-views');
  fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });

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
        BW_DEP_VIEW: view,
        ...(level ? { BW_DEP_LEVEL: level } : {}),
        ...(bead ? { BW_DEP_BEAD: bead } : {}),
        ...(minimap ? { BW_DEP_MINIMAP: minimap } : {}),
        ...(layout ? { BW_DEP_LAYOUT: layout } : {}),
        ...resolveScreenEnv(),
      },
    );
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  console.log(`Dependency views screenshots written to ${path.relative(ROOT, outDir)}`);
}

main().catch((err) => {
  console.error('demo:dep-views failed:', err.message);
  process.exit(1);
});
