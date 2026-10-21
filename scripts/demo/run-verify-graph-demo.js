#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:verify-graph` -- the v4 bead graph check (scripts/demo/verify-bead-graph.ts), plus the
 * working-card activity check (bw-jzjz.2: static glyph, activity line, age stamp). Both run in the same
 * vscode-extension-tester window; this wrapper exists only because the activity check needs `demo-play1`
 * genuinely live (the `dispatch-running` label, a `claude_session_id` and a Claude Code session file
 * saying status busy -- the same fixture run-dispatch-graph-v4-demo.js stages) plus a `dispatch_session` /
 * `git_worktree_path` pair so the real `SessionActivityWatcher` watches a transcript the test can write to.
 *
 * The `bd update` that stages `demo-play1` runs from inside the test itself (its own, last test), not here:
 * the rest of verify-bead-graph.ts's suite checks the plain complex seed, and staging it before VS Code
 * even launches made one more bead newly live right as the earliest tests were reading card/segment counts,
 * which was timed for the unstaged seed and flaked under the extra churn. `BW_BD_BIN` passes this process's
 * already-resolved `bd` binary through so the test need not re-resolve it against `rootDir: scripts/demo`.
 *
 * Nothing here touches the real `~/.claude`: USERPROFILE and HOME are redirected to a throwaway directory
 * for the launched VS Code process only, so os.homedir()-based lookups inside that one process -- the
 * fake session file, and the fake transcript the test itself writes under `<fakeHome>/.claude/projects/` --
 * see only the fake home. Nothing else on the machine does.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { appendRun } = require('../test-log.js');
const { settle } = require('../quarantine.js');
const { BD } = require('../seed-bw-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BREATHING_SESSION_ID = 'demo-busy-1';

/** A long-lived, harmless process to give the faked Claude session a real, checkable pid. Killed in `cleanup()`. */
function spawnSessionHolder() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
}

/** The Claude Code session file (status busy) the test's own `bd update` points `demo-play1` at, under the
 * redirected fake home -- never the real `~/.claude/sessions`. */
function writeBusySessionFile(fakeHome) {
  const sessionsDir = path.join(fakeHome, '.claude', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const holder = spawnSessionHolder();
  fs.writeFileSync(path.join(sessionsDir, `${holder.pid}.json`), JSON.stringify({ pid: holder.pid, sessionId: BREATHING_SESSION_ID, cwd: 'unused', status: 'busy' }));
  return holder;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const args = parseRunArgs(argv);
  const started = Date.now();
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:verify-graph' });
  const demo = run.demo;

  const fakeHome = path.join(path.dirname(run.storage), 'fakehome');
  fs.mkdirSync(fakeHome, { recursive: true });
  const holder = writeBusySessionFile(fakeHome);

  try {
    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    extest(
      [
        'setup-and-run', 'out/demo/verify-bead-graph.js',
        '--storage', run.storage,
        // Not the user's ~/.vscode/extensions: another installed extension's webview could cover the Dispatch panel (bw-rdef).
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', 'scripts/demo/code-settings.json',
        '--open_resource', demo,
        // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
        '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
      ],
      { ...process.env, BW_DEMO_PATH: demo, BW_DEMO_STORAGE: run.storage, BW_BD_BIN: BD, USERPROFILE: fakeHome, HOME: fakeHome, ...resolveScreenEnv(), ...(args.out ? { BW_DEMO_OUT: args.out } : {}) },
    );
    appendRun({ tier: 'e2e', command: 'demo:verify-graph', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: Date.now() - started }, { cwd: ROOT });
  } catch (e) {
    const line = appendRun({ tier: 'e2e', command: 'demo:verify-graph', passed: 0, failed: 1, skipped: 0, failingTests: [`demo:verify-graph: ${e.message}`], durationMs: Date.now() - started }, { cwd: ROOT });
    if (settle({ tier: 'e2e', status: 1, line, cwd: ROOT }) !== 0) throw e;
    return; // quarantined (bw-hgax): reported above, does not fail the run
  } finally {
    holder.kill();
    run.cleanup();
  }
  if (settle({ tier: 'e2e', status: 0, cwd: ROOT }) !== 0) throw new Error('demo:verify-graph: the quarantine list names a closed bead (above)');
  console.log('demo:verify-graph passed.');
}

main().catch((err) => {
  console.error(`demo:verify-graph failed: ${err.message}`);
  process.exit(1);
});
