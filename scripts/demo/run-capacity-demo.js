#!/usr/bin/env node
'use strict';

/*
 * The "capacity meters and waiting beads from the user point of view" demo (bw-hjrn.6).
 *
 *   npm run demo:capacity
 *
 * Seeds a fresh, isolated bw-demo (the basic scenario: demo-shout and demo-bye are both ready, P1,
 * and touch independent files), with `beadweaver.lite.maxSessions` set to 1 so the second sling has
 * to queue behind the session cap (bw-hjrn.3) rather than start, then drives a real VS Code
 * Extension Development Host window through scripts/demo/capacity-walkthrough.ts via
 * vscode-extension-tester (the same mechanism verify-bead-graph.ts and the pending-sling demo use).
 * Writes docs/demos/capacity/ (screenshots, walkthrough.md).
 *
 * Runs `npm run vendor:sdk` first so the packaged extension under test carries the real
 * `@anthropic-ai/claude-agent-sdk` (capacity.ts's `makeCapacityQueryOpener` dynamically requires it;
 * `.vscodeignore` otherwise strips every `node_modules/**` from the vsix extest builds, which is the
 * one thing that makes the capacity probe always degrade in an installed build, bw-etns). This gives
 * the meters a real shot at a live reading from this machine's own signed-in `claude` -- spending no
 * tokens (src/dispatch/capacity.ts's own doc comment) -- but the walkthrough captures whatever the
 * probe actually returns rather than assuming success.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { buildCapacitySettings } = require('./capacity-settings.js');

const ROOT = path.resolve(__dirname, '..', '..');

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:capacity' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'capacity');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'vendor-sdk', 'run.js')], { stdio: 'inherit' });
  } catch (e) {
    console.warn(`demo:capacity: vendor:sdk failed (${e.message}); the capacity probe will degrade to "no reading"`);
  }

  const logDir = path.join(path.dirname(run.storage), 'session-logs');
  fs.mkdirSync(logDir, { recursive: true });
  const settings = path.join(path.dirname(run.storage), 'capacity-settings.json');
  // 60s, not the 20s default: demo-shout must stay running long enough for demo-bye's queued state
  // (dispatch_wait_reason "sessions") to be captured before the wait queue starts it on its own.
  fs.writeFileSync(settings, JSON.stringify(buildCapacitySettings(ROOT, logDir, 60), null, 2));

  let failed = null;
  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    try {
      extest(
        [
          'setup-and-run', 'out/demo/capacity-walkthrough.js',
          '--storage', run.storage,
          // Not the user's ~/.vscode/extensions: another installed extension's webview could cover the Dispatch panel (bw-rdef).
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', settings,
          '--open_resource', demo,
          // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
          '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        { ...process.env, BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_STORAGE: run.storage, ...resolveScreenEnv() },
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    run.cleanup();
  }

  if (failed) throw failed;
  console.log(`Capacity demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Capacity demo failed:', err);
  process.exit(1);
});
