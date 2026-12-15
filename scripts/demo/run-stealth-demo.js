#!/usr/bin/env node
'use strict';

/*
 * The Stealth demo (bw-dfsv.8): a developer in a team that has not adopted Beads works through Beadweaver in Stealth, and
 * the team sees only an ordinary pull request.
 *
 *   npm run demo:stealth       (compiles first; --out <dir> sets the output, default docs/demos/bw-dfsv.8; --keep keeps the temp run)
 *   node scripts/demo/run-stealth-demo.js
 *
 * Builds a fresh "team" repo in a temp directory (a bare origin that looks like git@github.com:acme/team-app.git, a clone
 * with a few files and no trace of Beads), a temp BEADWEAVER_HOME, a fresh VS Code profile, and shims first on PATH for
 * `claude` (fake-claude.js) and `gh` (stealth-remote-shim.js); GIT_SSH_COMMAND routes the github.com origin to the bare
 * repo. src/test/demo/stealth.demo.ts drives the window and writes docs/demos/bw-dfsv.8/ (screenshots, walkthrough.md, the
 * teammate's views). This script then exits non-zero if any teammate view (status, ls-remote, log, tree, PR title/body/
 * branch) has a .beads path, a refs/dolt ref, a bead/ branch or the bead id (stealth-leaks.js).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { ensureVSCode, freePort } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { findTeammateLeaks } = require('./stealth-leaks.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'team-app-greet';
const SHIM = path.join(ROOT, 'scripts', 'demo', 'stealth-remote-shim.js');
const fwd = (p) => p.replaceAll(path.sep, '/');

function git(cwd, env, ...args) {
  return execFileSync('git', ['-c', 'user.name=Dev Eloper', '-c', 'user.email=dev@example.com', ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
}

/** The team's repository: no Beads, no Claude files, a bare origin that answers to git@github.com:acme/team-app.git. */
function buildTeamRepo(root, env) {
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work', 'team-app');
  const teammate = path.join(root, 'teammate', 'team-app');
  fs.mkdirSync(origin, { recursive: true });
  git(origin, env, 'init', '--bare', '-q', '-b', 'main');
  fs.mkdirSync(work, { recursive: true });
  git(work, env, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(work, 'README.md'), '# team-app\n\nThe team\'s small app.\n');
  fs.writeFileSync(path.join(work, 'app.py'), 'def main():\n    print("team-app")\n');
  fs.writeFileSync(path.join(work, '.gitignore'), '__pycache__/\n');
  git(work, env, 'add', '-A');
  git(work, env, 'commit', '-q', '-m', 'Initial commit');
  // The merge queue squashes with whatever identity the checkout has, as it would for any developer's.
  git(work, env, 'config', 'user.name', 'Dev Eloper');
  git(work, env, 'config', 'user.email', 'dev@example.com');
  git(work, env, 'remote', 'add', 'origin', 'git@github.com:acme/team-app.git');
  git(work, env, 'push', '-q', '-u', 'origin', 'main');
  fs.mkdirSync(path.dirname(teammate), { recursive: true });
  git(path.dirname(teammate), env, 'clone', '-q', 'git@github.com:acme/team-app.git', 'team-app');
  return { origin, work, teammate };
}

/**
 * `gh.exe` in `dir`: the extension runs `gh` with execFile and no shell, which on Windows finds an .exe only (a gh.cmd shim is
 * invisible to it, and the machine's real gh would answer instead). A one-screen C# launcher, built with the .NET Framework's
 * own csc.exe, runs `node stealth-remote-shim.js gh <args>` and passes its output and exit code through.
 */
function buildGhExe(dir) {
  const src = path.join(dir, 'gh-launcher.cs');
  fs.writeFileSync(
    src,
    `using System; using System.Diagnostics; using System.Text;
class Gh { static int Main(string[] a) {
  var sb = new StringBuilder("\\"" + @"${SHIM}" + "\\" gh");
  foreach (var x in a) sb.Append(" \\"" + x.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"") + "\\"");
  var p = Process.Start(new ProcessStartInfo("node", sb.ToString()) { UseShellExecute = false });
  p.WaitForExit(); return p.ExitCode; } }
`,
  );
  const csc = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(csc, ['/nologo', '/target:exe', `/out:${path.join(dir, 'gh.exe')}`, src]);
}

/** A directory first on PATH holding claude.cmd (the scripted session) and gh.cmd (the pull-request shim). */
function shimDir(log) {
  const dir = tempWorkspace('bw-stealth-shims-');
  const claude = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  // The extension's sign-in probe (extension.ts globalConfigFindings) spawns the resolved `claude` without a shell, which a bare
  // .cmd cannot survive (spawn EINVAL). resolveClaudeExecutable follows an npm-style shim to the real binary next to it, so the
  // shim names one: a tiny real .exe (whoami) whose output says nothing about being signed out. Sessions still run the .cmd.
  const real = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
  fs.mkdirSync(real, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), path.join(real, 'claude.exe'));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nrem "%~dp0node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"\nnode "${claude}" %* >> "${log}" 2>&1\n`);
  buildGhExe(dir);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  let out = path.join(ROOT, 'docs', 'demos', 'bw-dfsv.8');
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = path.resolve(argv[++i]);
    else if (argv[i] === '--keep') keep = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--keep]`);
  }

  const root = tempWorkspace('bw-stealth-', { keep });
  const home = path.join(root, 'beadweaver-home'); // BEADWEAVER_HOME: where the choice and the store go
  const profile = path.join(root, 'profile');
  const prs = path.join(root, 'prs.json');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });

  const sshEnv = { GIT_SSH_COMMAND: `node "${fwd(SHIM)}" ssh`, BW_STEALTH_ORIGIN: fwd(path.join(root, 'origin.git')), BW_STEALTH_PRS: prs };
  const { work, teammate } = buildTeamRepo(root, sshEnv);

  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        // A fast, trivially-passing check in place of a real test run: this demo is about what the team sees.
        'beadweaver.lite.verifyCommands': [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'],
        'beadweaver.lite.maxSessions': 2,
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

  const log = path.join(out, 'sessions.log'); // kept only when the run failed, to diagnose it
  const shims = shimDir(log);
  // Claude Code's trust of the workspace lives in <CLAUDE_CONFIG_DIR>/.claude.json (src/dispatch/folderTrust.ts). A scratch
  // one that trusts only the demo workspace means Start never raises the modal "does not trust this folder" question, which
  // a test host refuses; the real ~/.claude.json is neither read nor written.
  const claudeConfig = path.join(root, 'claude-config');
  fs.mkdirSync(claudeConfig, { recursive: true });
  fs.writeFileSync(path.join(claudeConfig, '.claude.json'), JSON.stringify({ projects: { [fwd(work)]: { hasTrustDialogAccepted: true } } }, null, 2));
  Object.assign(process.env, sshEnv, { BEADWEAVER_HOME: home, CLAUDE_CONFIG_DIR: claudeConfig });
  process.env.PATH = shims + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts
  const port = await freePort();

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [work, '--user-data-dir', profile, `--remote-debugging-port=${port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'stealth.demo.js',
        BW_DEMO_PATH: work,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(port),
        BW_DEMO_STARTUP_TOAST_OK: '1',
        BW_FAKE_COMMIT_MESSAGE: 'Add a greeting',
        BW_FAKE_OUTPUT: JSON.stringify({ [BEAD_ID]: { file: 'greeting.py', content: 'def greet(name):\n    return f"Hello, {name}!"\n' } }),
        BW_STEALTH_BEAD: BEAD_ID,
        BW_STEALTH_TEAMMATE: teammate,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    removeTempWorkspace(shims);
  }

  let leaks = [];
  const viewsFile = path.join(out, 'views.json');
  if (!failed) {
    // AC2: the run fails if any view a teammate has carries a trace of Beads.
    leaks = findTeammateLeaks(JSON.parse(fs.readFileSync(viewsFile, 'utf8')), BEAD_ID);
    const verdict = leaks.length === 0
      ? ['## Leak check', '', `No captured teammate view has a \`.beads\` path, a \`refs/dolt\` ref, a \`bead/\` branch or the bead id (\`${BEAD_ID}\`).`, '']
      : ['## Leak check: FAILED', '', ...leaks.map((l) => `- ${l}`), ''];
    fs.appendFileSync(path.join(out, 'walkthrough.md'), `\n${verdict.join('\n')}`);
  }
  try {
    removeTempWorkspace(root); // prints the path instead when kept
  } catch {
    // a lingering Dolt handle on Windows: the OS reaps the temp folder
  }
  if (failed) throw failed;
  fs.rmSync(log, { force: true });
  if (leaks.length > 0) {
    throw new Error(`a teammate would see a trace of Beads:\n${leaks.map((l) => `  ${l}`).join('\n')}`);
  }
  console.log(`Stealth demo written to ${path.relative(ROOT, out)}: no trace of Beads in any teammate view.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Stealth demo failed:', err);
    process.exit(1);
  });
}
