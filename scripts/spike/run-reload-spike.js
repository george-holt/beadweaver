#!/usr/bin/env node
'use strict';

/*
 * The bw-gjbv spike: does a `bead <id>` terminal's shell process survive VS Code's
 * `Developer: Reload Window`, and what comes back after a full quit and reopen? Both run in a
 * real VS Code launched by @vscode/test-electron -- a separate process from this agent's own
 * session, not the window the doc's "an agent cannot reload the window it runs in" is about.
 *
 *   node scripts/spike/run-reload-spike.js
 *
 * Writes docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3 with the result.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolveScreenEnv } = require('../demo/screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** Independent, OS-level check: does this pid still exist, regardless of what VS Code reports. */
function pidAlive(pid) {
  if (process.platform !== 'win32') {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
  const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
  return r.stdout.toString().includes(String(pid));
}

function settingsFor(profileDir) {
  fs.mkdirSync(path.join(profileDir, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profileDir, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.enablePersistentSessions': true,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );
}

async function runOnce({ suite, dir, profile, workspace }) {
  const { runTests } = require('@vscode/test-electron');
  await runTests({
    extensionDevelopmentPath: ROOT,
    extensionTestsPath: path.join(ROOT, 'out', 'test', 'spike', 'index'),
    launchArgs: [workspace, '--user-data-dir', profile, '--disable-workspace-trust'],
    extensionTestsEnv: { BW_SPIKE_SUITE: suite, BW_SPIKE_DIR: dir, BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
  });
}

/** VS Code's own crash reporter can still hold a .dmp open briefly after the process exits. */
function rmDirBestEffort(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch (err) {
    console.error(`Could not fully remove ${dir} (leaving it for manual cleanup):`, err.message);
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-spike-'));
  console.log(`State dir: ${dir}`);

  // --- Reload: one VS Code process, self-triggered reload partway through. ---
  const reloadProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-spike-reload-profile-'));
  const reloadWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-spike-reload-ws-'));
  settingsFor(reloadProfile);
  let reloadResult;
  let reloadRunError = null;
  try {
    await runOnce({ suite: 'reload', dir, profile: reloadProfile, workspace: reloadWorkspace });
  } catch (err) {
    reloadRunError = err.message;
    console.error('Reload scenario run ended non-zero (expected -- see below):', err.message);
  } finally {
    // Give any teardown from the reload a moment to settle before checking the pid's fate.
    await new Promise((r) => setTimeout(r, 5000));
    const phaseFile = path.join(dir, 'reload-phase1.json');
    const before = fs.existsSync(phaseFile) ? JSON.parse(fs.readFileSync(phaseFile, 'utf8')) : null;
    reloadResult = before
      ? {
          scenario: 'reload',
          vscodeVersion: before.vscodeVersion,
          recordedAt: new Date().toISOString(),
          pidBeforeReload: before.pid,
          pidStillRunningAfterReload: pidAlive(before.pid),
          testRunEndedWith: reloadRunError,
        }
      : null;
    rmDirBestEffort(reloadProfile);
    rmDirBestEffort(reloadWorkspace);
  }

  // --- Quit + reopen: two separate VS Code processes sharing one profile/workspace. ---
  const quitProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-spike-quit-profile-'));
  const quitWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-spike-quit-ws-'));
  settingsFor(quitProfile);
  let quitResult;
  try {
    await runOnce({ suite: 'quitReopenCreate', dir, profile: quitProfile, workspace: quitWorkspace });
    await runOnce({ suite: 'quitReopenCheck', dir, profile: quitProfile, workspace: quitWorkspace });
  } catch (err) {
    console.error('Quit+reopen scenario did not complete cleanly:', err.message);
  } finally {
    const f = path.join(dir, 'quit-result.json');
    quitResult = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
    rmDirBestEffort(quitProfile);
    rmDirBestEffort(quitWorkspace);
  }

  console.log('Reload result:', JSON.stringify(reloadResult, null, 2));
  console.log('Quit+reopen result:', JSON.stringify(quitResult, null, 2));
  fs.writeFileSync(path.join(ROOT, 'bw-gjbv-spike-results.json'), JSON.stringify({ reloadResult, quitResult }, null, 2));
  rmDirBestEffort(dir);
}

main().catch((err) => {
  console.error('Spike runner failed:', err);
  process.exit(1);
});
