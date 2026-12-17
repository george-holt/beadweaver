'use strict';

/*
 * The explainer film's cold open, filmed (bw-zdzd.7; docs/demos/explainer/script.md section 0, George 2026-10-28): eight
 * real Claude Code sessions working at once in one VS Code window, each on its own prompt, so the zoom out (assemble.js
 * zoomChain: one terminal, four, eight) shows real text moving rather than the generated terminal-chaos take.
 *
 *   npm run demo:explainer -- --section 0 [--out <dir>] [--keep]     (always records: it has no dry run)
 *
 * The sessions work in a clone of the manual test workspace (bw-demo, the greet app), named greet-studio, at the drive's
 * root and deleted afterwards (George's calls: a clone, never bw-demo itself; no user name in a path on screen). The
 * clone drops bw-demo's bead store and kit (DROP), so it is a plain Python project to an agent. Each session is the
 * real `claude` binary on Haiku loading only the clone's settings and no MCP servers (ISOLATION), so none of the
 * person's plugins or hooks load (the kit's bead guards would refuse their work). Seven accept edits and may run
 * python; one is told to ask a question first and is left unanswered -- the one "waiting for you since you went to get
 * coffee". Two or three others usually stop at a permission prompt too, which George kept: the viewer can't tell either.
 *
 * The editor grid is 3x3 of 16:9 cells, eight terminals and an empty ninth, so one cell, the top-left 2x2 and the whole
 * window are each a 16:9 view for the zoom. The window is recorded with the promo's real-time recorder after every
 * session is under way; every other window on the screen is minimized for the take and restored after (George's call).
 * Writes <out>/recording.mp4, recording-meta.json, panes.json (each cell's rectangle in the recording) and
 * terminals.json (what each terminal showed at the end).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
/**
 * The manual test workspace (docs/testing.md), a sibling of the main checkout -- found through git's common dir, since
 * a bead runs in a worktree under .beads/worktrees/. Only cloned, never written.
 */
function bwDemo(root = ROOT) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  return path.resolve(path.dirname(common), '..', 'bw-demo');
}
const CLONE_NAME = 'greet-studio';
/**
 * Where the clone is staged: a short path at the drive's root, so a path a session types shows no user name (the take
 * of 2026-10-28 showed C:/Users/<name>/AppData/... in two terminals; George's call). Only ever removed with MARKER in it.
 */
const CLONE_HOME = path.join(path.parse(require('node:os').tmpdir()).root, CLONE_NAME);
const MARKER = '.greet-studio-take';
/** bw-demo's bead store and kit, and other agents' copies of them: not part of the app, and an agent reads them. */
const DROP = ['.beads', '.claude', '.agents', '.codex', 'CLAUDE.md', 'AGENTS.md'];
const MODEL = 'haiku';
/**
 * Each session loads only the clone's own settings and no MCP servers: none of the person's user-level plugins or hooks
 * (the kit's bead guards would refuse the work). --safe-mode did the same but printed a banner in every terminal.
 */
const ISOLATION = ['--setting-sources', 'project', '--strict-mcp-config'];
/** Seconds recorded from the sessions' start; the film's zoom uses about 15 from where most are working. */
const HOLD_SECONDS = 45;
const RECORD_OUTPUTS = ['recording.mp4', 'recording-meta.json', 'panes.json', 'terminals.json'];
/** Run without asking: the app's own tests and scripts. Edits are accepted by --permission-mode acceptEdits. */
const ALLOWED = ['Bash(python *)', 'Bash(python3 *)', 'Bash(py *)', 'Bash(pytest *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)'];

/**
 * The eight sessions, in editor-grid order (VS Code numbers a 3x3 grid down each column: 1-3 the left column). Cell 1
 * is the zoom's "one"; cells 1, 2, 4, 5 its "four", with the asking session at 2; cell 9 stays empty.
 */
const PANES = [
  { cell: 1, prompt: 'Read greet.py and test_greet.py. Add a --shout flag that prints the greeting in capitals and a --whisper flag that prints it in lower case, reject using both at once, write tests for all three cases, document the flags in README.md, and run the tests.' },
  { cell: 2, asks: true, prompt: 'Before you change anything, ask me which language greet.py should support next: French, Spanish or German. Wait for my answer, then add it with a test.' },
  { cell: 3, prompt: 'Read every Python file here. Add type hints to every function, add a small mypy configuration, explain each hint you chose in a short comment, then run the tests.' },
  { cell: 4, prompt: 'Read greet.py and test_greet.py. Add a --times N option that repeats the greeting N times, reject negative N, write tests for 0, 1, 3 and -1, document it in README.md, and run the tests.' },
  { cell: 5, prompt: 'Read greet.py and test_greet.py. Make greet.py reject an empty or whitespace-only name with a clear error message and exit code 2, trim surrounding spaces from valid names, write tests for each case, and run them.' },
  { cell: 6, prompt: 'Read every file in this repo, then rewrite README.md so a new contributor can install, run and test greet.py in five minutes, with an example of each option. Check each command you document by running it.' },
  { cell: 7, prompt: 'Read greet.py and test_greet.py, then write Google-style docstrings for every function and every test, and add a module docstring to each file explaining what it is for.' },
  { cell: 8, prompt: 'Read every file in this repo, then write a CONTRIBUTING.md covering setup, running the tests, the code style you can infer from the code, and how to propose a change, and add a CHANGELOG.md with the history you can find in git log.' },
];

/**
 * The arguments each session's `claude` starts with. --allowedTools takes any number of values, so it gets one
 * comma-separated value and an option after it: otherwise it swallows the prompt as one more tool (2026-10-28's take,
 * whose seven sessions sat at an empty prompt).
 */
function sessionArgs(pane) {
  const mode = pane.asks ? [] : ['--permission-mode', 'acceptEdits', '--allowedTools', ALLOWED.join(',')];
  return [...ISOLATION, ...mode, '--model', MODEL, pane.prompt];
}

/** The Claude Code binary `claude` runs (the npm shim's target), so a terminal can start it with plain arguments. */
function claudeBinary(env = process.env) {
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    for (const rel of [path.join('node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), 'claude.exe']) {
      const f = path.join(dir, rel);
      if (dir && fs.existsSync(f)) return f;
    }
  }
  throw new Error('no claude.exe on PATH (npm install -g @anthropic-ai/claude-code)');
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true });
}

/**
 * `clone` (CLONE_HOME by default): a clone of bw-demo without its bead store and kit, committed so the sessions start
 * clean, with MARKER in its .git so removeClone knows it is ours. A folder already there is replaced only if it is ours.
 */
function stageClone(clone = CLONE_HOME, source = bwDemo()) {
  if (!fs.existsSync(path.join(source, '.git'))) throw new Error(`no bw-demo at ${source} (docs/testing.md)`);
  removeClone(clone);
  if (fs.existsSync(clone)) throw new Error(`${clone} exists and is not a greet-studio take's clone; move it and record again`);
  git(path.dirname(clone), 'clone', '-q', '--no-hardlinks', source, path.basename(clone));
  fs.writeFileSync(path.join(clone, '.git', MARKER), 'staged by scripts/demo/explainer/terminals.js\n');
  for (const f of DROP) fs.rmSync(path.join(clone, f), { recursive: true, force: true });
  git(clone, 'add', '-A');
  if (git(clone, 'status', '--porcelain').trim()) git(clone, 'commit', '-q', '-m', 'greet-studio: the app without its tracker');
  return clone;
}

/**
 * Removes a clone stageClone made (MARKER in its .git), and nothing else; retried while the sessions' processes let go
 * of it (Windows holds a folder a closing process still has open: EBUSY on 2026-10-28's take).
 */
function removeClone(clone = CLONE_HOME) {
  if (fs.existsSync(path.join(clone, '.git', MARKER))) fs.rmSync(clone, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

/** Windows' own minimize-all, and its undo: every other window off the screen for the take. */
function shellWindows(verb) {
  if (process.platform !== 'win32') return;
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject Shell.Application).${verb}()`], { windowsHide: true });
}

/** The profile's settings: the terminal-chaos window's (nothing but terminals), as that take had. */
function profileSettings() {
  const { profileSettings: promo } = require('../promo/harness');
  return promo({
    'workbench.activityBar.location': 'hidden',
    'workbench.statusBar.visible': false,
    'workbench.layoutControl.enabled': false,
    'window.commandCenter': false,
    'workbench.editor.empty.hint': 'hidden',
    'workbench.tips.enabled': false,
    'extensions.ignoreRecommendations': true,
    'git.enabled': false,
    'git.openRepositoryInParentFolders': 'never',
    'terminal.integrated.enablePersistentSessions': false,
    'terminal.integrated.showExitAlert': false,
    'terminal.integrated.gpuAcceleration': 'off',
  });
}

async function record(out, { keep = false } = {}) {
  const { freePort, ensureVSCode, installShippedCommands } = require('../../demo-workspace.js');
  const { runScreenEnv } = require('../promo/harness');
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  fs.mkdirSync(out, { recursive: true });
  for (const f of RECORD_OUTPUTS) fs.rmSync(path.join(out, f), { force: true });

  const scratch = tempWorkspace('bw-explainer-terminals-', { keep });
  let minimized = false;
  let clone;
  let logs;
  try {
    clone = stageClone();
    installShippedCommands(clone);
    const profile = path.join(scratch, 'profile');
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify(profileSettings(), null, 2));
    const plan = { claude: claudeBinary(), cwd: clone, holdSeconds: HOLD_SECONDS, panes: PANES.map((p) => ({ cell: p.cell, asks: !!p.asks, args: sessionArgs(p) })) };
    const port = await freePort();
    const { runTests } = require('@vscode/test-electron');
    shellWindows('MinimizeAll');
    minimized = true;
    logs = require('../promo/run-logs.js').startRunLogs(out, profile); // console.log and vscode-logs/ (bw-ybjy)
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [clone, '--user-data-dir', profile, `--remote-debugging-port=${port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'explainerTerminals.demo.js',
        // A Beadweaver home of its own, as the other takes have (sections23.js, sections457.js, cold-open/record.js): the film never
        // reads the machine's ~/.beadweaver, whose "the installed tool is behind main" notice refused to let the recording start (bw-cajp).
        BEADWEAVER_HOME: path.join(scratch, 'home'),
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: profile,
        BW_DEMO_DEBUG_PORT: String(port),
        BW_DEMO_PLACEMENT_FILE: path.join(out, 'window-placement.json'),
        BW_PROMO_RECORD: '1',
        BW_TERMINALS_PLAN: JSON.stringify(plan),
        ...runScreenEnv({ record: true }),
      },
    });
    const missing = RECORD_OUTPUTS.filter((f) => !fs.existsSync(path.join(out, f)));
    if (missing.length) throw new Error(`the take is missing ${missing.join(', ')} in ${out}`);
  } catch (err) {
    if (logs) logs.fail(err);
    throw err;
  } finally {
    if (logs) logs.finish(); // before removeTempWorkspace(scratch) deletes the profile
    if (minimized) shellWindows('UndoMinimizeAll');
    if (!keep) {
      removeTempWorkspace(scratch);
      try {
        if (clone) removeClone(clone);
      } catch (err) {
        // The take is already written; a clone left behind is replaced by the next take's stageClone.
        console.warn(`terminals: could not remove ${clone} (${err.code ?? err.message}); the next take replaces it`);
      }
    }
  }
}

function parseArgs(argv) {
  const a = { out: undefined, keep: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--record') continue; // always records; accepted so run.js can pass its flags through
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--keep]`);
  }
  return a;
}

async function runTerminals(argv) {
  const args = parseArgs(argv);
  const out = args.out ?? require('../promo/harness').scratchOutDir('explainer-terminals');
  await record(out, args);
  console.log(`terminals: wrote ${out}`);
}

module.exports = { runTerminals, record, stageClone, removeClone, sessionArgs, claudeBinary, parseArgs, PANES, MODEL, ALLOWED, ISOLATION, DROP, CLONE_NAME, CLONE_HOME, MARKER, HOLD_SECONDS };
