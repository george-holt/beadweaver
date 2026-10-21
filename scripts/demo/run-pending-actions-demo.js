#!/usr/bin/env node
'use strict';

/*
 * Demo capture for bw-tjvp: Merge on a Ready-to-merge bead in the native Active Beads tree reads
 * "Merging…" the instant it is clicked, before the bd write that actually queues it completes, then the
 * bead leaves Ready to merge for its merged state. Unlike bw-xuhh's own demo (a webview card's Sling),
 * this exercises the native tree row's pending overlay (dispatchTreeModel.ts's `pendingOverride`).
 *
 * A scripted session (fake-session.js, standing in for claude so no quota is spent) slings a real bead
 * through a real worktree/branch/commit/handoff, so Merge has a real bead to land -- not a hand-crafted
 * label with nothing behind it.
 *
 *   npm run demo:pending-actions
 *   node scripts/demo/run-pending-actions-demo.js [path-to-bw-demo] [--keep]
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { appendRun } = require('../test-log.js');
const { settle } = require('../quarantine.js');
const { BD } = require('../seed-bw-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
// A dedicated, higher-priority bead (not the seed's own demo-shout/demo-bye, both priority 1): the walkthrough
// needs exactly one bead it can name up front and be sure "Sling Next Eligible Bead" picks, so this demo's own
// pass/fail never rides on how `bd ready`/the ranker break a tie between two equal-priority seed beads (caught
// live: readyIds()[0] and what Sling Next actually launched disagreed on a tie, leaving the tracked id stuck
// open while a different bead ran).
const BEAD_ID = 'demo-merge';

function addBead(demo) {
  execFileSync(
    BD,
    [
      'create', '--id', BEAD_ID,
      // Short id and title (unlike the longer seed beads): the Active Beads tree's row label is "<id> <title>",
      // and VS Code squeezes the row's description (where the pending word lands) before the label when a
      // narrow sidebar can't fit both, so a long label here would crop "Merging…" out of the screenshots.
      '--title', 'Add goodnight',
      '--description', 'Add goodnight.py with goodnight(name) returning "Goodnight, <name>!", plus its own test file. Touches new files only.',
      '--acceptance', '1. goodnight("Ada") returns "Goodnight, Ada!"\n2. test_goodnight.py covers it and passes',
      '-t', 'task', '-p', '0', '--silent',
    ],
    { cwd: demo, encoding: 'utf8' },
  );
}

function buildSettings(logDir) {
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-session.js').replaceAll(path.sep, '/');
  const log = logDir.replaceAll(path.sep, '/');
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none',
    // No `--linger`: the scripted session hands off as soon as it has made the worktree, branch, commit
    // and done handoff -- there is nothing for this demo to show mid-session, unlike bw-xuhh's own.
    'beadweaver.lite.sessionCommand': `node "${fake}" {id} >> "${log}/session-{id}.log" 2>&1`,
    // A trivially-passing check in place of a real test command (as run-merge-cleanup-demo.js does): this
    // demo is about the pending-mark UI, not about re-proving the merge queue's own refinery check.
    'beadweaver.lite.verifyCommands': [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'],
    'beadweaver.lite.maxSessions': 2,
  };
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const args = parseRunArgs(argv);
  const started = Date.now();
  const label = 'demo:pending-actions';
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label });
  try {
    addBead(run.demo);
    ensureTemplate();
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(path.join(os.tmpdir(), 'bw-extest-template'), run.storage, { recursive: true });
    const logDir = path.join(path.dirname(run.storage), 'session-logs');
    fs.mkdirSync(logDir, { recursive: true });
    const settingsPath = path.join(path.dirname(run.storage), 'pending-actions-settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify(buildSettings(logDir), null, 2));
    console.log(`${label}: workspace ${run.demo}, storage ${run.storage}`);
    extest(
      [
        'setup-and-run', 'out/demo/pending-actions-walkthrough.js',
        '--storage', run.storage,
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', settingsPath,
        '--open_resource', run.demo,
        '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
      ],
      { ...process.env, BW_DEMO_PATH: run.demo, BW_DEMO_STORAGE: run.storage, BW_DEMO_BEAD: BEAD_ID, ...resolveScreenEnv(), ...(args.out ? { BW_DEMO_OUT: args.out } : {}) },
    );
    appendRun({ tier: 'e2e', command: label, passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: Date.now() - started }, { cwd: ROOT });
  } catch (e) {
    const line = appendRun({ tier: 'e2e', command: label, passed: 0, failed: 1, skipped: 0, failingTests: [`${label}: ${e.message}`], durationMs: Date.now() - started }, { cwd: ROOT });
    if (settle({ tier: 'e2e', status: 1, line, cwd: ROOT }) !== 0) throw e;
    return; // quarantined (bw-hgax): reported above, does not fail the run
  } finally {
    run.cleanup();
  }
  if (settle({ tier: 'e2e', status: 0, cwd: ROOT }) !== 0) throw new Error(`${label}: the quarantine list names a closed bead (above)`);
}

main().catch((err) => {
  console.error(`${err.message}`);
  process.exit(1);
});
