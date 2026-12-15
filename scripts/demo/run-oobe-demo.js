#!/usr/bin/env node
'use strict';

/*
 * The out-of-the-box demo (bw-xggx, epic bw-qazu): a first-time user opens Beadweaver in an EMPTY folder (no git, no bead store,
 * no files) and reaches a first bead that is ready to sling from the sidebar and Beadweaver's own pages, without a terminal of
 * their own.
 *
 *   npm run demo:oobe       (compiles first; --out <dir> sets the output, default .beads/bw-media/bw-xggx/ of the main checkout; --keep keeps the temp run)
 *   node scripts/demo/run-oobe-demo.js
 *
 * Builds, in temp directories only (never bw-demo, a real repo, the real ~/.claude or the live bead store, docs/testing.md): an
 * empty workspace folder, a BEADWEAVER_HOME, a fresh VS Code profile, a git config with no identity (so the setup page has to ask
 * for one) and a claude.cmd first on PATH that runs scripts/demo/fake-claude.js (the "Set up verification" session is scripted by
 * scripts/demo/fake-setup-session.js; it writes through the real scripts/set-gate-commands.js). src/test/demo/oobe.demo.ts drives
 * the window and writes the output folder (screenshots and walkthrough.md).
 */

const fs = require('node:fs');
const path = require('node:path');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { ensureVSCode, freePort } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');
const GATE_COMMANDS = 'node --version';

/** A directory first on PATH holding claude.cmd, which runs the scripted `claude`. */
function shimDir() {
  const dir = tempWorkspace('bw-oobe-shims-');
  const claude = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  // The extension's sign-in probe spawns the resolved `claude` without a shell, which a bare .cmd cannot survive (spawn EINVAL).
  // resolveClaudeExecutable follows an npm-style shim to the real binary next to it: a tiny real .exe whose output says nothing
  // about being signed out. The terminal session still runs the .cmd (same trick as run-stealth-demo.js).
  const real = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
  fs.mkdirSync(real, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), path.join(real, 'claude.exe'));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nrem "%~dp0node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"\nnode "${claude}" %*\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  // Demo output is not committed (the media rule): the bead's folder in the main checkout's .beads/bw-media/, shared by worktrees.
  let out = require('node:child_process').execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'demo', 'media-dir.js'), 'bw-xggx'], { cwd: ROOT, encoding: 'utf8' }).trim();
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = path.resolve(argv[++i]);
    else if (argv[i] === '--keep') keep = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--keep]`);
  }

  const root = tempWorkspace('bw-oobe-', { keep });
  const folder = path.join(root, 'my-new-project'); // the empty folder the user opens
  const home = path.join(root, 'beadweaver-home');
  const profile = path.join(root, 'profile');
  const claudeConfig = path.join(root, 'claude-config');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(claudeConfig, { recursive: true });
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  // No git identity anywhere, so the setup page asks for one (the first-time user's real situation).
  const gitconfig = path.join(root, 'empty.gitconfig');
  fs.writeFileSync(gitconfig, '');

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

  const shims = shimDir();
  Object.assign(process.env, {
    BEADWEAVER_HOME: home,
    CLAUDE_CONFIG_DIR: claudeConfig,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    BW_FAKE_GATE_COMMANDS: GATE_COMMANDS,
  });
  for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'BEADS_DIR']) delete process.env[k];
  process.env.PATH = shims + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts
  const port = await freePort();

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [folder, '--user-data-dir', profile, `--remote-debugging-port=${port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'oobe.demo.js',
        BW_DEMO_PATH: folder,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(port),
        BW_DEMO_STARTUP_TOAST_OK: '1',
        BW_OOBE_GATE_COMMANDS: GATE_COMMANDS,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    removeTempWorkspace(shims);
  }
  try {
    removeTempWorkspace(root); // prints the path instead when kept
  } catch {
    // a lingering Dolt handle on Windows: the OS reaps the temp folder
  }
  if (failed) throw failed;
  console.log(`Out-of-the-box demo written to ${out}.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Out-of-the-box demo failed:', err);
    process.exit(1);
  });
}
