#!/usr/bin/env node
'use strict';

/*
 * bw-eptd.1: reruns the live-TUI-session spike's (a)-(e) against a real VS Code (launched by
 * @vscode/test-electron) and a real interactive `claude`, in scratch workspaces only -- never
 * bw-demo, this repo's bead store, or ~/.claude (only read, plus whatever a real `claude`
 * invocation writes there itself as normal operation). Prints each finding and exits 0.
 *
 *   node scripts/spike/live-tui/run.js
 *
 * Two separate real VS Code launches:
 *   - "liveTui": hidden-terminal mechanics, claude status transitions, multi-line input, resume,
 *     and the idle-session memory/CPU footprint (a, b, c, d-resume, e).
 *   - "liveTuiReload": a hidden terminal running claude, reloaded mid-session, checked
 *     OS-level afterward (d-reload) -- same technique as scripts/spike/run-reload-spike.js (bw-gjbv).
 *
 * Writes docs/spikes/live-tui-sessions.md by hand from this run's printed findings (this script
 * prints, it does not write the doc itself, so a human/agent reviews the real numbers first).
 *
 * Two launch-blocker fixes found 2026-10-20 by probing outside the harness (see the bead's
 * notes): (1) `CLAUDE_CODE_CHILD_SESSION` (inherited from the dispatched session that runs this
 * harness, through test-electron -> VS Code -> its terminals) makes a nested `claude` never write
 * its session file -- every `CLAUDE*` env var is stripped before spawning test-electron, below.
 * (2) a scratch dir under the OS temp dir has no trusted ancestor in `~/.claude.json`, so `claude`
 * stops at its folder-trust dialog instead of launching -- scratch dirs now live under this
 * worktree's own (gitignored) `out/`, which inherits the worktree's existing trust.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolveScreenEnv } = require('../../demo/screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
// Reuse the main checkout's already-downloaded VS Code (this worktree has none of its own): a
// bead worktree shares one git history with the main checkout (`--git-common-dir`), same
// reasoning scripts/test-log.js's sharedLogFile() uses for the shared run log.
const GIT_COMMON_DIR = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
const VSCODE_TEST_CACHE = GIT_COMMON_DIR ? path.join(path.dirname(GIT_COMMON_DIR), '.vscode-test') : undefined;

// Under this worktree's own gitignored out/, not the OS temp dir: a nested `claude` launched with
// a temp-dir cwd has no trusted ancestor in ~/.claude.json and stalls at its folder-trust dialog;
// a cwd inside this already-trusted worktree launches normally.
const SCRATCH_ROOT = path.join(ROOT, 'out', 'spike-live-tui-scratch');

function mkScratchDir(prefix) {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, prefix));
}

function pidAlive(pid) {
  if (!pid) return false;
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
    timeout: 120_000,
    ...(VSCODE_TEST_CACHE ? { cachePath: VSCODE_TEST_CACHE } : {}),
  });
}

function rmDirBestEffort(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch (err) {
    console.error(`Could not fully remove ${dir} (leaving it for manual cleanup):`, err.message);
  }
}

async function runMainSuite(dir) {
  const profile = mkScratchDir('bw-spike-live-tui-profile-');
  const workspace = mkScratchDir('bw-spike-live-tui-ws-');
  settingsFor(profile);
  let runError = null;
  try {
    await runOnce({ suite: 'liveTui', dir, profile, workspace });
  } catch (err) {
    runError = err.message;
    console.error('liveTui suite ended non-zero:', err.message);
  } finally {
    rmDirBestEffort(profile);
    rmDirBestEffort(workspace);
  }
  const f = path.join(dir, 'live-tui-results.json');
  const results = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  return { results, runError };
}

async function runReloadSuite(dir) {
  const profile = mkScratchDir('bw-spike-live-tui-reload-profile-');
  const workspace = mkScratchDir('bw-spike-live-tui-reload-ws-');
  settingsFor(profile);
  let runError = null;
  try {
    await runOnce({ suite: 'liveTuiReload', dir, profile, workspace });
  } catch (err) {
    runError = err.message;
    console.error('liveTuiReload scenario run ended non-zero (expected -- see below):', err.message);
  } finally {
    await new Promise((r) => setTimeout(r, 5000));
    const phaseFile = path.join(dir, 'live-tui-reload-phase1.json');
    const before = fs.existsSync(phaseFile) ? JSON.parse(fs.readFileSync(phaseFile, 'utf8')) : null;
    rmDirBestEffort(profile);
    rmDirBestEffort(workspace);
    if (!before) return { before: null, runError };
    return {
      before,
      claudePidAliveAfterReload: pidAlive(before.claudePid),
      shellPidAliveAfterReload: pidAlive(before.shellPid),
      runError,
    };
  }
}

function printFinding(label, value) {
  console.log(`\n--- ${label} ---`);
  console.log(JSON.stringify(value, null, 2));
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase().startsWith('CLAUDE')) delete process.env[key];
  }
  const dir = mkScratchDir('bw-spike-live-tui-state-');
  console.log(`State dir: ${dir}`);

  const main = await runMainSuite(dir);
  const reload = await runReloadSuite(dir);

  const r = main.results ?? {};
  printFinding('(a) hidden terminal mechanics', r.a_hiddenMechanics);
  printFinding('launch', r.launch);
  printFinding('(b1) plain reply, no tool use', r.b1_plainReply);
  printFinding('(b2) permission prompt', r.b2_permissionPrompt);
  printFinding('(b3) AskUserQuestion', r.b3_askUserQuestion);
  printFinding('(b4) plain-text question in prose', r.b4_plainTextQuestion);
  printFinding('(c) multi-line sendText', r.c_multilineSendText);
  printFinding('(d) resume in a new hidden terminal', r.d_resume);
  printFinding('(d) reload survival (OS-level, outside the reloaded window)', reload);
  printFinding('(e) idle-session memory/CPU footprint (5 sessions)', r.e_idleFootprint);

  fs.writeFileSync(path.join(ROOT, 'bw-eptd-1-spike-results.json'), JSON.stringify({ main: r, reload }, null, 2));
  console.log('\nFull results also written to bw-eptd-1-spike-results.json (gitignored scratch, not committed).');
  rmDirBestEffort(dir);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Spike runner failed:', err);
    process.exit(0); // the spike reports findings, including failures; it does not fail the run itself
  });
