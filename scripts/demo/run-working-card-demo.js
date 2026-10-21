#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:working-card` -- the needle, the ticker roll and the age crossfade (bw-appv), plus the
 * reduced-motion fallback, against a real VS Code Extension Development Host window. Runs the whole
 * verify-bead-graph.ts suite (the same one demo:verify-graph runs), not a BW_CAPTURE_GREP-filtered
 * subset: its "working card activity" test (bw-jzjz.2) is the one that makes `demo-play1` genuinely
 * live, and its own header comment explains why it is the *last* test in the suite -- several minutes
 * of prior wall-clock time already warm the extension's `bd` poll cycle by the time it runs. This
 * bead's own "working card motion" test, appended right after it, inherits that same warm-up; a
 * grep-filtered run skipping straight to those two tests was tried and flaked (the state never left
 * `ready` inside one fixed `sleep`, since the extension's first few poll cycles hadn't landed yet).
 *
 * Writes docs/demos/working-card/ (screenshots, recording.mp4 -- the needle, roll and crossfade in
 * motion, built from frames the test itself writes while `prefers-reduced-motion` is off).
 *
 * Nothing here touches the real ~/.claude: USERPROFILE and HOME are redirected to a throwaway
 * directory for the launched VS Code process only.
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
const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BREATHING_SESSION_ID = 'demo-busy-1';

/** A long-lived, harmless process to give the faked Claude session a real, checkable pid. Killed in `cleanup()`. */
function spawnSessionHolder() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
}

/** The Claude Code session file (status busy) the suite's own `bd update` points `demo-play1` at, under the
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
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:working-card' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'working-card');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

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
      {
        ...process.env,
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: run.storage,
        BW_BD_BIN: BD,
        USERPROFILE: fakeHome,
        HOME: fakeHome,
        ...resolveScreenEnv(),
      },
    );
    appendRun({ tier: 'e2e', command: 'demo:working-card', passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: Date.now() - started }, { cwd: ROOT });
  } catch (e) {
    const line = appendRun({ tier: 'e2e', command: 'demo:working-card', passed: 0, failed: 1, skipped: 0, failingTests: [`demo:working-card: ${e.message}`], durationMs: Date.now() - started }, { cwd: ROOT });
    if (settle({ tier: 'e2e', status: 1, line, cwd: ROOT }) !== 0) throw e;
    return; // quarantined (bw-hgax): reported above, does not fail the run
  } finally {
    holder.kill();
    run.cleanup();
  }
  if (settle({ tier: 'e2e', status: 0, cwd: ROOT }) !== 0) throw new Error('demo:working-card: the quarantine list names a closed bead (above)');

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  }
  fs.rmSync(frames, { recursive: true, force: true });
  console.log(`demo:working-card passed; written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error(`demo:working-card failed: ${err.message}`);
  process.exit(1);
});
