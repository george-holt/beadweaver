#!/usr/bin/env node
'use strict';

/*
 * Flagship section 1, "state of affairs" (bw-jfdv; docs/demos/flagship/script.md pre-flight 9 and section 1): four
 * plain terminals each running `claude` in a scratch folder, one of them stopped at a question, `git branch` in a
 * repo with six bead/... branches, then a plain slide. One shared runner for both films that open on it: the as-is
 * flagship (bw-zvkp) and the Dale cut (bw-dbjw, whose toast is drawn on afterwards, not here).
 *
 *   node scripts/demo/shared/terminal-chaos.js [--out <dir>] [--record] [--keep]
 *
 * A dry run (the default) never opens a window: it stages the scratch folders and the repo under <dir>/scratch,
 * starts the four sessions (scripts/demo/shared/chaos-session.js, scripted stand-ins: no quota, no real agents)
 * headless, waits for each to settle and writes <dir>/dry-run.json -- what each was doing, and the repo's branches.
 *
 * `--record` stages into a temp folder instead, draws <dir>/slide.png with ffmpeg, and opens a plain VS Code window
 * (src/test/demo/terminalChaos.demo.ts: activity bar, side bar and status bar hidden, so nothing of Beadweaver is in
 * frame) with the four sessions as terminals in a 2x2 editor grid and the git branch pane beside them, captured by the
 * promo's real-time recorder (scripts/demo/promo/realtime-recorder.js, 30fps) into <dir>/recording.mp4 and
 * recording-meta.json. Window placement is screen-helper.js's, as for every promo shot.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { SCRIPTS } = require('./chaos-session');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SESSION = path.join(__dirname, 'chaos-session.js');
const REPO_NAME = 'shop-app';
/** Opaque on purpose: the narration's point is that you would have to open each one to remember what it was for. */
const BRANCHES = ['bead/sa-kdnq', 'bead/sa-wtrv', 'bead/sa-hmpx', 'bead/sa-qzcb', 'bead/sa-fyjd', 'bead/sa-vgek'];
/** Grid order, column by column (VS Code numbers the 2x2 groups down each column): the question pane sits bottom left. */
const PANES = ['export', 'question', 'tests', 'refactor'];
const RECORD_OUTPUTS = ['recording.mp4', 'recording-meta.json', 'slide.png'];
const SLIDE = {
  items: ['Issue tracker', 'CI', 'Source control'],
  line: 'built for a team of humans; best practice priced for a large one',
};

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
}

/**
 * Builds <root>/scratch: one folder per session and the six-branch repo. Returns the plan both halves run from:
 * `{ workspace, panes: [{ kind, cwd }], repo, branches }`.
 */
function stage(root) {
  const workspace = path.join(root, 'scratch');
  fs.mkdirSync(workspace, { recursive: true });
  const panes = PANES.map((kind) => {
    const cwd = path.join(workspace, SCRIPTS[kind].folder);
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'README.md'), `# ${SCRIPTS[kind].folder}\n`);
    return { kind, cwd };
  });
  const repo = path.join(workspace, REPO_NAME);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), `# ${REPO_NAME}\n`);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'Initial commit');
  for (const b of BRANCHES) {
    git(repo, 'checkout', '-q', '-b', b, 'main');
    fs.writeFileSync(path.join(repo, `${b.slice('bead/'.length)}.md`), `work on ${b}\n`);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', `WIP ${b}`);
  }
  git(repo, 'checkout', '-q', 'main');
  return { workspace, panes, repo, branches: BRANCHES.slice() };
}

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

/** Has a session's output reached the state it settles in: a live spinner, or its prompt after a question. */
function settled(kind, output) {
  const text = stripAnsi(output);
  return SCRIPTS[kind].state === 'question' ? text.trimEnd().endsWith('>') : text.includes('esc to interrupt');
}

/** Starts the plan's sessions headless, waits for each to settle (or `timeoutMs`), and reports each one's state. */
async function runSessions(plan, { timeoutMs = 20_000 } = {}) {
  const procs = plan.panes.map((p) => {
    const child = spawn(process.execPath, [SESSION, p.kind], { cwd: p.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const s = { ...p, child, output: '', stderr: '' };
    child.stdout.on('data', (c) => { s.output += c; });
    child.stderr.on('data', (c) => { s.stderr += c; });
    return s;
  });
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !procs.every((s) => settled(s.kind, s.output) || s.child.exitCode !== null)) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 300)); // a live session is still up a moment later, not merely mid-exit
  const report = procs.map((s) => {
    const ok = settled(s.kind, s.output);
    return {
      name: 'claude',
      kind: s.kind,
      cwd: s.cwd,
      state: ok ? SCRIPTS[s.kind].state : 'unsettled',
      aliveAtEnd: s.child.exitCode === null,
      output: stripAnsi(s.output).replace(/\r\n/g, '\n'),
      ...(s.stderr ? { stderr: s.stderr } : {}),
    };
  });
  for (const s of procs) s.child.kill();
  return report;
}

async function dryRun(out) {
  fs.mkdirSync(out, { recursive: true });
  const plan = stage(out);
  const sessions = await runSessions(plan);
  const branches = git(plan.repo, 'branch', '--format=%(refname:short)').split(/\r?\n/).filter((b) => b.startsWith('bead/'));
  const report = { sessions, repo: plan.repo, branches };
  fs.writeFileSync(path.join(out, 'dry-run.json'), `${JSON.stringify(report, null, 2)}\n`);
  const bad = sessions.filter((s) => s.state === 'unsettled' || !s.aliveAtEnd);
  if (bad.length) throw new Error(`sessions did not settle: ${bad.map((s) => `${s.kind}${s.stderr ? ` (${s.stderr.trim()})` : ''}`).join(', ')}`);
  return report;
}

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

/**
 * The ffmpeg command that draws the slide: a plain dark card, the three tools in a row, the line beneath. Each line
 * is read from its own text file (`textFiles`: three items then the line), so nothing in it needs filter escaping.
 */
function slideArgs({ output, textFiles, fontFile, width = 3840, height = 2160 }) {
  const font = `fontfile=${filterPath(fontFile)}`;
  const big = Math.round(height / 14);
  const small = Math.round(height / 26);
  const third = width / 3;
  const draws = textFiles.slice(0, 3).map(
    (f, i) => `drawtext=${font}:textfile=${filterPath(f)}:fontcolor=0xe8e6e3:fontsize=${big}:x=${Math.round(third * i + third / 2)}-text_w/2:y=${Math.round(height * 0.38)}-text_h/2`,
  );
  draws.push(`drawbox=x=${Math.round(width * 0.2)}:y=${Math.round(height * 0.5)}:w=${Math.round(width * 0.6)}:h=${Math.max(2, Math.round(height / 540))}:color=0x5a5853:t=fill`);
  draws.push(`drawtext=${font}:textfile=${filterPath(textFiles[3])}:fontcolor=0xb5b1aa:fontsize=${small}:x=(w-text_w)/2:y=${Math.round(height * 0.6)}-text_h/2`);
  return ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x1e1e1e:s=${width}x${height}`, '-vf', draws.join(','), '-frames:v', '1', output];
}

function slideFont() {
  const candidates = process.platform === 'win32'
    ? ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/arial.ttf']
    : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf'];
  const found = candidates.find((f) => fs.existsSync(f));
  if (!found) throw new Error(`no font for the slide; looked for ${candidates.join(', ')}`);
  return found;
}

function writeSlide(out, { width = 3840, height = 2160 } = {}) {
  const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot draw the slide`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-chaos-slide-'));
  try {
    const textFiles = [...SLIDE.items, SLIDE.line].map((t, i) => {
      const f = path.join(tmp, `${i}.txt`);
      fs.writeFileSync(f, t);
      return f;
    });
    const output = path.join(out, 'slide.png');
    execFileSync(ffmpeg, slideArgs({ output, textFiles, fontFile: slideFont(), width, height }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    return output;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The VS Code profile's settings: the promo's (zoom, no Copilot chat, no trust prompt) plus a window with nothing but terminals. */
function chaosSettings() {
  const { profileSettings } = require('../promo/harness');
  return profileSettings({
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
    // The DOM renderer, so the scenario can read each terminal's rows over DevTools and check what is in frame.
    'terminal.integrated.gpuAcceleration': 'off',
  });
}

async function record(out, { keep = false } = {}) {
  const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
  const { freePort, ensureVSCode, installShippedCommands } = require('../../demo-workspace.js');
  const { runScreenEnv } = require('../promo/harness');
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  fs.mkdirSync(out, { recursive: true });
  for (const f of RECORD_OUTPUTS) fs.rmSync(path.join(out, f), { force: true });

  const scratch = tempWorkspace('bw-terminal-chaos-', { keep });
  try {
    const plan = stage(scratch);
    // The extension still loads (it is the development extension the host runs the scenario from) and warns when a
    // workspace lacks the commands it ships; installed, no toast, and the side bar that would show it is hidden.
    installShippedCommands(plan.workspace);
    writeSlide(out);
    const profile = path.join(scratch, 'profile');
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify(chaosSettings(), null, 2));
    const port = await freePort();
    const { runTests } = require('@vscode/test-electron');
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [plan.workspace, '--user-data-dir', profile, `--remote-debugging-port=${port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'terminalChaos.demo.js',
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: profile,
        BW_DEMO_DEBUG_PORT: String(port),
        BW_DEMO_PLACEMENT_FILE: path.join(out, 'window-placement.json'),
        BW_PROMO_RECORD: '1',
        BW_CHAOS_PLAN: JSON.stringify({ ...plan, node: process.execPath, session: SESSION, repoName: REPO_NAME }),
        ...runScreenEnv({ record: true }),
      },
    });
    const missing = RECORD_OUTPUTS.filter((f) => !fs.existsSync(path.join(out, f)));
    if (missing.length) throw new Error(`the take is missing ${missing.join(', ')} in ${out}`);
  } finally {
    if (!keep) removeTempWorkspace(scratch);
  }
}

function parseArgs(argv) {
  const a = { out: undefined, record: false, keep: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--record') a.record = true;
    else if (argv[i] === '--keep') a.keep = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--record] [--keep]`);
  }
  return a;
}

async function main(argv) {
  const args = parseArgs(argv);
  const out = args.out ?? require('../promo/harness').scratchOutDir('terminal-chaos');
  if (args.record) await record(out, args);
  else await dryRun(out);
  console.log(`terminal-chaos: wrote ${out}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('terminal-chaos failed:', err);
    process.exit(1);
  });
}

module.exports = { stage, runSessions, dryRun, record, slideArgs, writeSlide, settled, RECORD_OUTPUTS, SLIDE, PANES, BRANCHES, REPO_NAME };
