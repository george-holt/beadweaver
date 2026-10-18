#!/usr/bin/env node
'use strict';

/*
 * "I drive, you record" (bw-ujmx): prepares a fresh, empty trip-split project per
 * docs/demos/flagship/script.md's pre-flight 1-2, opens it in a real VS Code window (not a test
 * harness), positions that window at exactly 1920x1080 on a monitor with no DPI scaling, and
 * starts scripts/demo/record-window.js capturing it with ffmpeg gdigrab. A human drives
 * everything after that -- the planning chat, Drafts, Approve, Dispatch, Sling -- and signals done
 * by creating the printed stop file (or the session this runs from does, on request).
 *
 *   node scripts/demo/run-flagship-record.js
 *
 * Prints the take's output directory and the stop-file path, then exits; record-window.js (run
 * separately, in the background) is what actually blocks until stopped. Writes
 * docs/demos/flagship/take-<n>/ with rect.json removed once recording starts (it is consumed by
 * record-window.js) and recording.raw.mp4 left for the caller to finalize into recording.mp4
 * once the human-written notes.md and any recording.srt exist (see docs/testing.md and
 * docs/demos/flagship/script.md pre-flight 10).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');
const { getScreens, expectedDipRect } = require('./screen-helper.js');
const { execFileSync: execSync } = require('node:child_process');

/**
 * `code <folder>` with VS Code already running does not spawn a new process with the folder in
 * its own command line -- it sends an IPC message to the existing main process, which opens a new
 * window from an existing renderer (found this positioning trip-split: screen-helper.js's own
 * moveWindowToRect, which matches by command line, never finds anything here). Match by window
 * title instead (VS Code's title bar names the open folder).
 */
function moveWindowByTitle(titleSubstring, rect) {
  const q = titleSubstring.replace(/'/g, "''");
  const code = `
Add-Type -Name Win32Win -Namespace Win32 -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
'
[Win32.Win32Win]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null
$target = Get-Process -Name Code -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*${q}*' } | Select-Object -First 1
if (-not $target) {
  $titles = Get-Process -Name Code -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty MainWindowTitle
  Write-Output (ConvertTo-Json @{ ok = $false; reason = 'no window with that title'; titles = $titles } -Compress)
  exit 0
}
$ok = [Win32.Win32Win]::SetWindowPos($target.MainWindowHandle, [IntPtr]::Zero, ${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}, 0x0014)
Write-Output (ConvertTo-Json @{ ok = [bool]$ok; pid = $target.Id; title = $target.MainWindowTitle } -Compress)
`;
  const stdout = execSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
  return JSON.parse(stdout.trim().split('\n').pop());
}

const ROOT = path.resolve(__dirname, '..', '..');
const TRIP_SPLIT = '~\\source\\trip-split';

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
const git = (cwd, ...args) => sh(cwd, 'git', ['-c', 'user.name=trip-split', '-c', 'user.email=trip-split@localhost', ...args]);

function bdBinary() {
  if (process.platform !== 'win32') return 'bd';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) return exe;
  }
  return 'bd';
}
const BD = bdBinary();

function createTripSplit() {
  fs.rmSync(TRIP_SPLIT, { recursive: true, force: true });
  fs.mkdirSync(TRIP_SPLIT, { recursive: true });
  git(TRIP_SPLIT, 'init', '-q', '-b', 'main');
  sh(TRIP_SPLIT, BD, ['init', '--prefix', 'trip', '--quiet']);
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'kit', 'install.js'), TRIP_SPLIT], { stdio: 'inherit' });
  fs.mkdirSync(path.join(TRIP_SPLIT, '.claude', 'commands'), { recursive: true });
  // The kit does not ship either of these (script correction, bw-ujmx take 2): bw-plan-epic-draft.md
  // is project-specific by design, and bw-dispatch.md is needed for Sling to work at all.
  for (const name of ['bw-plan-epic-draft.md', 'bw-dispatch.md']) {
    fs.copyFileSync(path.join(ROOT, '.claude', 'commands', name), path.join(TRIP_SPLIT, '.claude', 'commands', name));
  }
  git(TRIP_SPLIT, 'add', '-A');
  git(TRIP_SPLIT, 'commit', '-q', '-m', 'Empty project');
}

function writeWorkspaceSettings() {
  fs.mkdirSync(path.join(TRIP_SPLIT, '.vscode'), { recursive: true });
  fs.writeFileSync(
    path.join(TRIP_SPLIT, '.vscode', 'settings.json'),
    JSON.stringify({ 'beadweaver.lite.sessionMode': 'background', 'window.zoomLevel': 2 }, null, 2),
  );
}

function pickRecordingRect() {
  const screens = getScreens();
  const target = screens.find((s) => s.width === 1920 && s.height === 1080);
  if (!target) throw new Error(`no 1920x1080 monitor found among: ${screens.map((s) => `${s.width}x${s.height}@${s.scale}`).join(', ')}`);
  const physical = { x: target.x, y: target.y, width: 1920, height: 1080 };
  return { physical, dip: expectedDipRect(screens, target), scale: target.scale, index: target.index };
}

function nextTakeDir() {
  const base = path.join(ROOT, 'docs', 'demos', 'flagship');
  let max = 0;
  if (fs.existsSync(base)) {
    for (const entry of fs.readdirSync(base)) {
      const m = /^take-(\d+)$/.exec(entry);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return path.join(base, `take-${max + 1}`);
}

async function main() {
  const out = nextTakeDir();
  fs.mkdirSync(out, { recursive: true });

  createTripSplit();
  writeWorkspaceSettings();
  const rect = pickRecordingRect();

  console.log(`opening ${TRIP_SPLIT} in VS Code...`);
  execFile('code', [TRIP_SPLIT], { windowsHide: true }, () => {});

  console.log('waiting for the window, then moving it to the recording rect...');
  let moved;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    moved = moveWindowByTitle('trip-split', rect.physical);
    if (moved.ok) break;
  }
  if (!moved || !moved.ok) {
    console.error(`could not find/move the trip-split window after 20s: ${JSON.stringify(moved)}`);
    console.error('position it manually if needed; recording will still start at the chosen rect.');
  } else {
    console.log(`window moved: ${JSON.stringify(moved)}`);
  }

  const rectFile = path.join(out, 'rect.json');
  fs.writeFileSync(rectFile, JSON.stringify(rect, null, 2));
  const stopFile = path.join(out, 'STOP');
  const rawFile = path.join(out, 'recording.raw.mp4');

  console.log('');
  console.log(`Take directory: ${path.relative(ROOT, out)}`);
  console.log(`Start recording with:`);
  console.log(`  node scripts/demo/record-window.js "${rectFile}" "${rawFile}" "${stopFile}"`);
  console.log(`Stop it by creating: ${stopFile}`);
}

main().catch((err) => {
  console.error('Prep failed:', err);
  process.exit(1);
});
