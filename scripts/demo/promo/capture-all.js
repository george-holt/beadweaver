#!/usr/bin/env node
'use strict';

/*
 * Records every promo shot and checks each take itself (bw-vzhd.14), so the capture can run unattended instead of a
 * person running each runner and watching it. For each shot it runs the shot's own runner (shotN.js --record --out
 * docs/demos/promo/shotN/, bw-vzhd.13/.22), then checks the take mechanically. docs/demos/promo/ is the main
 * checkout's even when run from a bead worktree (defaultOutDir, bw-zsvy):
 *
 *   runner     the runner exited 0 -- its dry-run assertions (src/test/demo/promoShot*.demo.ts) ran in the take too
 *   files      recording.mp4, recording-meta.json, events.json and window-placement.json are all there
 *   ffprobe    the recording is H.264
 *   size       its frame size is the work area the window was maximized onto (recording-meta.json and the placement
 *              target agree with it; 3840x2088 on the capture machine as of 2026-10-21, bw-vzhd.23)
 *   maximized  the window was really maximized (IsZoomed) when the take started (screen-helper.js writes
 *              window-placement.json at placement, before the scenario starts recording)
 *   events     events.json holds what the shot's beat needs (shot-requirements.js, the same requirement the dry run asserts)
 *
 * and writes contact.png (one frame every 3 s) for the cleanliness check, which the session running the capture does
 * by inspecting it (the bw-vzhd.19 defects and anything personal). A take that fails a check is re-run, up to
 * `--attempts` (default 3); a shot that fails every attempt stops the run with the failing check named.
 * docs/demos/promo/capture-report.json records, per shot, the attempts, ffprobe summary (with effective fps,
 * bw-vzhd.20), event counts, window placement, contact-sheet path and pass/fail per check.
 *
 * A shot can declare `humanSetup: { state }` when it needs a real Claude session put into a state by hand. Before each
 * of its attempts (including after a failed check, instead of retrying on its own) the run stops with a banner, a
 * beep and a Windows notification, waits for Enter or the go-file it names, counts down 3 s and records. No shot
 * declares one today: every scenario's stand-in is scripted (bw-vzhd.22).
 *
 * Recording takes over the screen (real-time desktop capture of the primary monitor): run it only when nobody is
 * using the machine. Never run by the test suite; capture-all.test.js injects the runner, ffprobe and the prompts.
 *
 *   npm run demo:promo-capture [-- --shots 2,5] [--attempts 3] [--out <dir>] [--now]
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { checkShotEvents, SHOT3_COUNT } = require('./shot-requirements.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');

/**
 * docs/demos/promo/ in the main checkout, found from `cwd` (it or one of its bead worktrees) through
 * `git rev-parse --git-common-dir`. The folder is gitignored, so a take written inside a bead worktree is deleted with
 * the worktree when the merge queue lands the bead (bw-zsvy: bw-vzhd.14's final takes were lost that way). Outside a
 * git checkout, this checkout's own docs/demos/promo/.
 */
function defaultOutDir(cwd = ROOT) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', windowsHide: true });
  const main = r.status === 0 ? path.dirname(path.resolve(r.stdout.trim())) : ROOT;
  return path.join(main, 'docs', 'demos', 'promo');
}

const SHOTS = [
  { shot: 2, runner: 'shot2.js' },
  { shot: 3, runner: 'shot3.js', merged: SHOT3_COUNT },
  { shot: 4, runner: 'shot4.js' },
  { shot: 5, runner: 'shot5.js' },
  { shot: 7, runner: 'shot7.js' },
  { shot: 8, runner: 'shot8.js' },
];

const TAKE_FILES = ['recording.mp4', 'recording-meta.json', 'events.json', 'window-placement.json'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const size = (w, h) => `${w}x${h}`;

/**
 * The mechanical checks of one take in `dir` (see the header). `probe(file)` is recorder.js probeMedia's shape.
 * Returns `{ ok, failedCheck, checks: [{ name, ok, detail }], ffprobe, eventCounts, window }`.
 */
function checkTake({ shot, dir, exitCode, probe, expectedMerged }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  const result = () => {
    const failed = checks.find((c) => !c.ok);
    return { ok: !failed, failedCheck: failed?.name, checks, ffprobe, eventCounts, window };
  };
  let ffprobe;
  let eventCounts;
  let window;

  add('runner', exitCode === 0, `exit ${exitCode}`);
  const missing = TAKE_FILES.filter((f) => !fs.existsSync(path.join(dir, f)));
  add('files', missing.length === 0, missing.length ? `missing ${missing.join(', ')}` : TAKE_FILES.join(', '));
  if (missing.length) return result();

  let video;
  try {
    video = probe(path.join(dir, 'recording.mp4')).video;
    const effectiveFps = video.duration ? Math.round((video.frames / video.duration) * 10) / 10 : undefined;
    ffprobe = { codec: video.codec, width: video.width, height: video.height, duration: video.duration, frames: video.frames, effectiveFps };
    add('ffprobe', video.codec === 'h264', `${video.codec} ${size(video.width, video.height)} ${video.duration}s ${video.frames} frames (${effectiveFps} fps effective)`);
  } catch (err) {
    add('ffprobe', false, err.message);
  }

  const meta = readJson(path.join(dir, 'recording-meta.json'));
  const placement = readJson(path.join(dir, 'window-placement.json'));
  const target = placement.target ?? {};
  if (video) {
    const got = size(video.width, video.height);
    const sizes = [got, size(meta.width, meta.height), size(target.width, target.height)];
    add('size', sizes.every((s) => s === got), `recording ${sizes[0]}; recording-meta ${sizes[1]}; work area (placement target) ${sizes[2]}`);
  }

  window = {
    maximized: placement.ok === true && placement.zoomed === true,
    topmost: placement.topmost === true,
    frameRect: placement.frameRect,
    target: placement.target,
    reason: placement.reason,
  };
  add('maximized', window.maximized, window.maximized ? `IsZoomed, frame ${JSON.stringify(placement.frameRect)}` : `not maximized: ${placement.reason ?? `IsZoomed=${placement.zoomed}`}`);
  add('on-top', window.topmost, window.topmost ? 'WS_EX_TOPMOST: no other window can cover it' : 'not topmost: another window could cover the recorded region');

  const events = checkShotEvents(shot, readJson(path.join(dir, 'events.json')), expectedMerged ? { merged: expectedMerged } : {});
  eventCounts = events.counts;
  add('events', events.ok, events.ok ? JSON.stringify(events.counts) : events.failures.join('; '));
  return result();
}

/**
 * Stops for a human-staged shot: a beep and a notification, then the banner and the wait for the go (Enter, or the
 * go-file), all before the runner starts so none of it is in the take; then a 3 s "hands off" countdown.
 */
async function humanSetupPause({ spec, goFile, deps }) {
  const { state } = spec.humanSetup;
  const rule = '='.repeat(78);
  const banner = [
    '', rule, rule,
    `   HUMAN SETUP NEEDED -- SHOT ${spec.shot}`,
    '',
    '   Put a real Claude session into this state:',
    `     ${state}`,
    '',
    '   Then press Enter in this console, or create this file:',
    `     ${goFile}`,
    '   Recording starts 3 s after the go: hands off the machine from then on.',
    rule, rule, '',
  ].join('\n');
  deps.beep();
  const notice = deps.notify(`Promo capture: shot ${spec.shot} needs you`, `Set up: ${state}. Then press Enter in the capture console.`);
  await deps.prompt(banner, goFile);
  notice?.close?.();
  for (let s = 3; s > 0; s--) {
    deps.log(`shot ${spec.shot}: hands off -- recording in ${s}`);
    await deps.sleep(1000);
  }
}

/** Records one shot, retrying a failed take up to `attempts` times. Returns its capture-report.json entry. */
async function captureShot({ spec, outRoot, attempts = 3, deps }) {
  const dir = path.join(outRoot, `shot${spec.shot}`);
  const humanStaged = Boolean(spec.humanSetup);
  const attemptLog = [];
  let take;
  for (let n = 1; n <= attempts; n++) {
    if (humanStaged) await humanSetupPause({ spec, goFile: path.join(outRoot, `go-shot${spec.shot}`), deps });
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    deps.log(`shot ${spec.shot}: attempt ${n} of ${attempts}`);
    // A locked session still records (the lock screen) and passes every file and window check, so look before and after.
    if (deps.desktopLocked()) {
      take = { ok: false, failedCheck: 'desktop', checks: [{ name: 'desktop', ok: false, detail: 'the desktop was locked before the take; not run' }] };
    } else {
      let exitCode;
      try {
        exitCode = await deps.runShot(spec, dir);
      } catch (err) {
        deps.log(`shot ${spec.shot}: runner failed to start: ${err.message}`);
        exitCode = -1;
      }
      take = checkTake({ shot: spec.shot, dir, exitCode, probe: deps.probe, expectedMerged: spec.merged });
      if (deps.desktopLocked()) {
        take.checks.unshift({ name: 'desktop', ok: false, detail: 'the desktop was locked when the take ended' });
        take.ok = false;
        take.failedCheck = 'desktop';
      }
    }
    attemptLog.push({ attempt: n, ok: take.ok, failedCheck: take.failedCheck, checks: take.checks });
    if (take.ok) break;
    const failed = take.checks.find((c) => !c.ok);
    deps.log(`shot ${spec.shot}: attempt ${n} failed the ${failed.name} check: ${failed.detail}`);
  }

  const checks = [...take.checks];
  let contactSheet;
  if (take.ffprobe) {
    try {
      contactSheet = deps.contactSheet(dir, take.ffprobe);
      checks.push({ name: 'contact-sheet', ok: true, detail: contactSheet });
    } catch (err) {
      checks.push({ name: 'contact-sheet', ok: false, detail: err.message });
    }
  }
  const failed = checks.find((c) => !c.ok);
  return {
    shot: spec.shot,
    dir,
    humanStaged,
    attempts: attemptLog.length,
    pass: !failed,
    failedCheck: failed?.name,
    ffprobe: take.ffprobe,
    eventCounts: take.eventCounts,
    window: take.window,
    contactSheet,
    checks,
    attemptLog,
  };
}

/** ffmpeg args for contact.png: one frame every `every` s, `width` px wide, tiled `cols` across into a single image. */
function contactSheetArgs({ input, output, duration, every = 3, cols = 10, width = 384 }) {
  const rows = Math.max(1, Math.ceil(Math.max(1, Math.ceil(duration / every)) / cols));
  return ['-y', '-loglevel', 'error', '-i', input, '-vf', `fps=1/${every},scale=${width}:-2,tile=${cols}x${rows}`, '-frames:v', '1', output];
}

/** Runs every shot in `shots`, stopping at the first that fails all its attempts; writes and returns the report. */
async function captureAll({ shots = SHOTS, outRoot = defaultOutDir(), attempts = 3, deps = defaultDeps(), startDelayMs = 10_000, now = () => new Date() }) {
  deps.log(
    [
      'capture-all: recording takes over the screen (real-time capture of the primary monitor, a VS Code window',
      `maximized on it, shot after shot: ${shots.map((s) => s.shot).join(', ')}). Leave the machine alone until it`,
      'finishes; Ctrl+C now to abort.',
    ].join('\n'),
  );
  for (let ms = startDelayMs; ms > 0; ms -= 1000) {
    deps.log(`capture-all: starting in ${Math.ceil(ms / 1000)} s`);
    await deps.sleep(Math.min(1000, ms));
  }
  fs.mkdirSync(outRoot, { recursive: true });
  const reportFile = path.join(outRoot, 'capture-report.json');
  // A partial run (--shots) keeps an earlier run's entries for the shots it does not record.
  const running = new Set(shots.map((s) => s.shot));
  const kept = fs.existsSync(reportFile) ? readJson(reportFile).shots.filter((s) => !running.has(s.shot)) : [];
  const report = { startedAt: now().toISOString(), outDir: outRoot, attemptLimit: attempts, ok: false, shots: [...kept] };
  const write = () => {
    report.shots.sort((a, b) => a.shot - b.shot);
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  };
  // Desktop duplication loses access when the display sleeps or the session idle-locks, so hold it awake throughout.
  const awake = deps.keepAwake();
  try {
    for (const spec of shots) {
      const r = await captureShot({ spec, outRoot, attempts, deps });
      report.shots.push(r);
      write();
      if (!r.pass) {
        report.stopped = { shot: spec.shot, check: r.failedCheck };
        deps.log(`capture-all: shot ${spec.shot} failed the ${r.failedCheck} check on all ${r.attempts} attempt(s); stopping`);
        break;
      }
    }
  } finally {
    awake?.release();
  }
  report.ok = !report.stopped && shots.every((s) => report.shots.some((e) => e.shot === s.shot)) && report.shots.every((e) => e.pass);
  report.finishedAt = now().toISOString();
  write();
  return readJson(reportFile);
}

/** The real runner, ffprobe, ffmpeg and console/desktop alerts. */
function defaultDeps() {
  const { findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../recorder.js');
  const tool = (name) => {
    const bin = findTool(name);
    if (!bin) throw new Error(`${NO_FFMPEG_NOTICE} (${name})`);
    return bin;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    runShot: (spec, dir) =>
      new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [path.join(__dirname, spec.runner), '--record', '--out', dir], { stdio: 'inherit' });
        proc.once('error', reject);
        proc.once('exit', (code) => resolve(code ?? -1));
      }),
    probe: (file) => probeMedia(tool('ffprobe'), file),
    contactSheet: (dir, probed) => {
      const output = path.join(dir, 'contact.png');
      execFileSync(tool('ffmpeg'), contactSheetArgs({ input: path.join(dir, 'recording.mp4'), output, duration: probed.duration }), { stdio: 'inherit' });
      return output;
    },
    prompt: (banner, goFile) =>
      new Promise((resolve) => {
        fs.rmSync(goFile, { force: true });
        console.log(banner);
        const rl = readline.createInterface({ input: process.stdin });
        const done = () => {
          clearInterval(poll);
          rl.close();
          fs.rmSync(goFile, { force: true });
          resolve();
        };
        const poll = setInterval(() => fs.existsSync(goFile) && done(), 500);
        rl.once('line', done);
      }),
    notify: (title, body) => {
      if (process.platform !== 'win32') return undefined;
      // A tray balloon (shown as a Windows notification) from a PowerShell kept alive until the go, then killed, so
      // its icon and toast are gone before the take starts.
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$n = New-Object System.Windows.Forms.NotifyIcon',
        '$n.Icon = [System.Drawing.SystemIcons]::Warning',
        '$n.Visible = $true',
        `$n.ShowBalloonTip(60000, '${title.replace(/'/g, "''")}', '${body.replace(/'/g, "''")}', 'Warning')`,
        'Start-Sleep -Seconds 3600',
      ].join('; ');
      const proc = spawn('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true });
      return { close: () => proc.kill() };
    },
    beep: () => {
      process.stdout.write('\x07');
      if (process.platform === 'win32') {
        spawnSync('powershell', ['-NoProfile', '-Command', '[console]::beep(880,300); [console]::beep(660,300); [console]::beep(880,300)'], { stdio: 'ignore', windowsHide: true });
      }
    },
    sleep,
    log: (line) => console.log(line),
    // OpenInputDesktop fails while the lock screen (the Winlogon desktop) has the input.
    desktopLocked: () => {
      if (process.platform !== 'win32') return false;
      const ps = [
        "Add-Type -Name D -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern IntPtr OpenInputDesktop(uint f, bool i, uint a); [DllImport(\"user32.dll\")] public static extern bool CloseDesktop(IntPtr h);'",
        '$h = [W.D]::OpenInputDesktop(0, $false, 0x0100)',
        'if ($h -eq [IntPtr]::Zero) { "locked" } else { [void][W.D]::CloseDesktop($h); "unlocked" }',
      ].join('; ');
      const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
      return r.stdout.trim() === 'locked';
    },
    keepAwake: () => {
      if (process.platform !== 'win32') return undefined;
      // ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED, held by a PowerShell that lives until released.
      const ps = [
        "Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
        '[void][W.P]::SetThreadExecutionState([uint32]"0x80000003")',
        'Start-Sleep -Seconds 86400',
      ].join('; ');
      const proc = spawn('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true });
      return { release: () => proc.kill() };
    },
  };
}

function parseArgs(argv) {
  const a = { shots: SHOTS, attempts: 3, out: defaultOutDir(), startDelayMs: 10_000 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--shots') {
      const want = argv[++i].split(',').map(Number);
      a.shots = want.map((n) => SHOTS.find((s) => s.shot === n) ?? (() => { throw new Error(`no shot ${n}; shots: ${SHOTS.map((s) => s.shot).join(', ')}`); })());
    } else if (argv[i] === '--attempts') a.attempts = Number(argv[++i]);
    else if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--now') a.startDelayMs = 0;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--shots 2,5] [--attempts 3] [--out <dir>] [--now]`);
  }
  return a;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  captureAll({ shots: args.shots, outRoot: args.out, attempts: args.attempts, startDelayMs: args.startDelayMs })
    .then((report) => {
      for (const s of report.shots) console.log(`shot ${s.shot}: ${s.pass ? 'pass' : `FAIL (${s.failedCheck})`} after ${s.attempts} attempt(s)${s.contactSheet ? `; contact sheet ${s.contactSheet}` : ''}`);
      console.log(`capture-all: ${report.ok ? 'every shot passed' : 'stopped'}; report ${path.join(args.out, 'capture-report.json')}`);
      process.exit(report.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error('capture-all failed:', err);
      process.exit(1);
    });
}

module.exports = { SHOTS, checkTake, captureShot, captureAll, humanSetupPause, contactSheetArgs, defaultOutDir };
