#!/usr/bin/env node
'use strict';

/*
 * The epic's user-point-of-view demo (bw-ctkn.6): one recognisable Beadweaver mark across every
 * VS Code surface, and the Dispatch header lockup that shows at a glance when an agent is working.
 *
 *   npm run demo:logo
 *
 * Seeds a fresh, isolated bw-demo (complex scenario), drops this repo's own README.md and its two
 * lockup images into the demo workspace (so the capture script can preview the README's image
 * lockup in a real window without touching this checkout), and prepares a throwaway
 * USERPROFILE/HOME plus a long-lived holder process so the capture script can -- at the moment it
 * chooses -- write a Claude Code session file (status busy) that makes `demo-play1` genuinely
 * `working: true`, the same mechanism run-dispatch-graph-v4-demo.js uses (see its header comment):
 * the real `~/.claude/sessions` is never touched. Drives a real VS Code Extension Development Host
 * window through scripts/demo/capture-logo.ts via vscode-extension-tester. Writes docs/demos/logo/
 * (screenshots, walkthrough.md, recording.mp4).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** A long-lived, harmless process to give the faked Claude session a real, checkable pid (killed in `cleanup()`). */
function spawnSessionHolder() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
}

/** This repo's own README lockup (bw-ctkn.5), dropped into the demo workspace so the capture script can preview
 * it in a real window -- the demo workspace has neither file otherwise. */
function copyReadmeLockup(demo) {
  fs.mkdirSync(path.join(demo, 'docs', 'images'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(demo, 'README.md'));
  for (const name of ['beadweaver-banner.jpg', 'beadweaver-lockup-horizontal-light.png', 'beadweaver-lockup-horizontal-dark.png']) {
    fs.copyFileSync(path.join(ROOT, 'docs', 'images', name), path.join(demo, 'docs', 'images', name));
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:logo' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'logo');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
  copyReadmeLockup(demo);

  const fakeHome = path.join(path.dirname(run.storage), 'fakehome');
  fs.mkdirSync(path.join(fakeHome, '.claude', 'sessions'), { recursive: true });
  const holder = spawnSessionHolder();

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/capture-logo.js',
          '--storage', run.storage,
          // Not the user's ~/.vscode/extensions: another installed extension's webview could cover the Dispatch panel (bw-rdef).
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', 'scripts/demo/code-settings.json',
          '--open_resource', demo,
          // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
          '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        {
          ...process.env,
          BW_DEMO_PATH: demo,
          BW_DEMO_OUT: out,
          BW_DEMO_STORAGE: run.storage,
          BW_LOGO_HOLDER_PID: String(holder.pid),
          // The extension reads os.homedir() once at activation (src/extension.ts), so this must be set before
          // VS Code launches -- never changed mid-run, unlike the session file itself (written by the capture
          // script once it has captured the idle mark).
          USERPROFILE: fakeHome,
          HOME: fakeHome,
          ...resolveScreenEnv(),
        },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    holder.kill();
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p
    recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  console.log(`Logo demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('demo:logo failed:', err);
  process.exit(1);
});
