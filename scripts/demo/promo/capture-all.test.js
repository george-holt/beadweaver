'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { SHOTS, checkTake, captureShot, captureAll, humanSetupPause, contactSheetArgs, defaultOutDir } = require('./capture-all.js');

const W = 3840;
const H = 2088;
const GOOD_PROBE = { video: { codec: 'h264', width: W, height: H, frames: 1800, duration: 60 }, duration: 60 };
const EVENTS = {
  2: [{ t: 1, kind: 'dispatched', beadId: 'a' }, { t: 2, kind: 'running', beadId: 'a' }, { t: 3, kind: 'verify-pass', beadId: 'a' }],
  8: [{ t: 1, kind: 'dispatched', beadId: 'a' }],
};

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-capture-all-test-'));
}

/** Writes a take into `dir` the way a recorded shot run leaves it. */
function writeTake(dir, { shot = 2, events = EVENTS[shot], zoomed = true, topmost = true, meta = { width: W, height: H } } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'recording.mp4'), 'mp4');
  fs.writeFileSync(path.join(dir, 'recording-meta.json'), JSON.stringify({ startedAt: '2026-10-22T00:00:00.000Z', fps: 30, ...meta }));
  fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify(events));
  fs.writeFileSync(
    path.join(dir, 'window-placement.json'),
    JSON.stringify({ ok: zoomed, zoomed, topmost, frameRect: { left: 0, top: 0, right: W, bottom: H }, target: { x: 0, y: 0, width: W, height: H } }),
  );
}

const byName = (checks) => Object.fromEntries(checks.map((c) => [c.name, c]));

// Shot 4 (a live ask answered in the Ask form) is retired with the one-answer box (bw-eptd.7).
test('SHOTS are 2, 3, 5, 7 and 8, each with its runner', () => {
  assert.deepStrictEqual(SHOTS.map((s) => s.shot), [2, 3, 5, 7, 8]);
  for (const s of SHOTS) assert.ok(fs.existsSync(path.join(__dirname, s.runner)), s.runner);
});

test('checkTake: a good take passes every check and reports ffprobe, event counts and the window', () => {
  const dir = tmp();
  writeTake(dir);
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => GOOD_PROBE });
  assert.strictEqual(r.ok, true, JSON.stringify(r.checks));
  assert.deepStrictEqual(r.checks.map((c) => c.name), ['runner', 'files', 'ffprobe', 'size', 'maximized', 'on-top', 'events']);
  assert.deepStrictEqual(r.ffprobe, { codec: 'h264', width: W, height: H, duration: 60, frames: 1800, effectiveFps: 30 });
  assert.deepStrictEqual(r.eventCounts, { dispatched: 1, running: 1, 'verify-pass': 1 });
  assert.strictEqual(r.window.maximized, true);
  assert.strictEqual(r.failedCheck, undefined);
});

test('checkTake: a non-zero runner exit fails the runner check and names it first', () => {
  const dir = tmp();
  writeTake(dir);
  const r = checkTake({ shot: 2, dir, exitCode: 1, probe: () => GOOD_PROBE });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.failedCheck, 'runner');
});

test('checkTake: missing files fail the files check, and probing is skipped', () => {
  const dir = tmp();
  let probed = false;
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => { probed = true; return GOOD_PROBE; } });
  assert.strictEqual(r.failedCheck, 'files');
  assert.match(byName(r.checks).files.detail, /recording\.mp4/);
  assert.strictEqual(probed, false);
});

test('checkTake: not H.264 fails ffprobe', () => {
  const dir = tmp();
  writeTake(dir);
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => ({ ...GOOD_PROBE, video: { ...GOOD_PROBE.video, codec: 'hevc' } }) });
  assert.strictEqual(r.failedCheck, 'ffprobe');
  assert.match(byName(r.checks).ffprobe.detail, /hevc/);
});

test('checkTake: a frame size other than the work area (recording-meta and the placement target) fails size', () => {
  const dir = tmp();
  writeTake(dir);
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => ({ ...GOOD_PROBE, video: { ...GOOD_PROBE.video, height: 2100 } }) });
  assert.strictEqual(r.failedCheck, 'size');
  assert.match(byName(r.checks).size.detail, /3840x2100.*3840x2088/);
});

test('checkTake: a window that was not maximized (IsZoomed false) fails maximized', () => {
  const dir = tmp();
  writeTake(dir, { zoomed: false });
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => GOOD_PROBE });
  assert.strictEqual(r.failedCheck, 'maximized');
  assert.strictEqual(r.window.maximized, false);
});

test('checkTake: a maximized window that was not topmost (another app could cover it) fails on-top', () => {
  const dir = tmp();
  writeTake(dir, { topmost: false });
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => GOOD_PROBE });
  assert.strictEqual(r.failedCheck, 'on-top');
  assert.strictEqual(r.window.topmost, false);
});

test("checkTake: events that miss the shot's dry-run requirement fail events, with the requirement named", () => {
  const dir = tmp();
  writeTake(dir, { events: [{ t: 1, kind: 'dispatched', beadId: 'a' }] });
  const r = checkTake({ shot: 2, dir, exitCode: 0, probe: () => GOOD_PROBE });
  assert.strictEqual(r.failedCheck, 'events');
  assert.match(byName(r.checks).events.detail, /expected a running event for a/);
});

function fakeDeps(overrides = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      runShot: async (spec, dir) => { calls.push(['run', spec.shot]); writeTake(dir, { shot: spec.shot }); return 0; },
      probe: () => GOOD_PROBE,
      contactSheet: (dir) => { const p = path.join(dir, 'contact.png'); fs.writeFileSync(p, 'png'); return p; },
      prompt: async (text) => { calls.push(['prompt', text]); },
      notify: (title, body) => calls.push(['notify', title, body]),
      beep: () => calls.push(['beep']),
      sleep: async (ms) => calls.push(['sleep', ms]),
      log: () => {},
      desktopLocked: () => false,
      keepAwake: () => { calls.push(['awake']); return { release: () => calls.push(['release']) }; },
      ...overrides,
    },
  };
}

test('captureShot: a take that passes on the first attempt is recorded once, with its contact sheet', async () => {
  const out = tmp();
  const { deps, calls } = fakeDeps();
  const r = await captureShot({ spec: { shot: 2, runner: 'shot2.js' }, outRoot: out, deps });
  assert.strictEqual(r.pass, true);
  assert.strictEqual(r.attempts, 1);
  assert.strictEqual(r.contactSheet, path.join(out, 'shot2', 'contact.png'));
  assert.deepStrictEqual(calls.filter((c) => c[0] === 'run'), [['run', 2]]);
});

test('captureShot: a shot failing every attempt stops after the limit with the failing check named', async () => {
  const out = tmp();
  let runs = 0;
  const { deps } = fakeDeps({ runShot: async (spec, dir) => { runs++; writeTake(dir, { zoomed: false }); return 0; } });
  const r = await captureShot({ spec: { shot: 2, runner: 'shot2.js' }, outRoot: out, attempts: 3, deps });
  assert.strictEqual(runs, 3);
  assert.strictEqual(r.pass, false);
  assert.strictEqual(r.attempts, 3);
  assert.strictEqual(r.failedCheck, 'maximized');
  assert.strictEqual(r.attemptLog.length, 3);
});

test('captureShot: a take that fails once and then passes is retried, and the folder starts clean each attempt', async () => {
  const out = tmp();
  let runs = 0;
  const { deps } = fakeDeps({
    runShot: async (spec, dir) => {
      runs++;
      assert.deepStrictEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], [], 'the shot folder is emptied before each attempt');
      writeTake(dir, { zoomed: runs > 1 });
      return 0;
    },
  });
  const r = await captureShot({ spec: { shot: 2, runner: 'shot2.js' }, outRoot: out, deps });
  assert.strictEqual(r.pass, true);
  assert.strictEqual(r.attempts, 2);
  assert.strictEqual(r.attemptLog[0].failedCheck, 'maximized');
});

// ddagrab records the lock screen when the session is locked, and every file, size and window check still passes
// (shot 2, 2026-10-22: a take of the lock screen marked pass), so the desktop is checked around each take.
test('captureShot: a take with the desktop locked before or after it fails the desktop check; locked before, it is not run', async () => {
  for (const lockedAt of ['before', 'after']) {
    const out = tmp();
    let samples = 0;
    let runs = 0;
    const { deps } = fakeDeps({
      desktopLocked: () => (samples++ === 0) === (lockedAt === 'before'),
      runShot: async (spec, dir) => { runs++; writeTake(dir, { shot: 2 }); return 0; },
    });
    const r = await captureShot({ spec: { shot: 2, runner: 'shot2.js' }, outRoot: out, attempts: 1, deps });
    assert.strictEqual(r.pass, false, lockedAt);
    assert.strictEqual(r.failedCheck, 'desktop', lockedAt);
    assert.strictEqual(runs, lockedAt === 'before' ? 0 : 1, lockedAt);
  }
});

test('humanSetupPause: banner naming the shot and the state, a beep and a notification, all before the go; then a 3 s countdown', async () => {
  const { deps, calls } = fakeDeps();
  await humanSetupPause({ spec: { shot: 8, runner: 'shot8.js', humanSetup: { state: 'a real session denied by the guard' } }, goFile: 'C:/x/go-shot8', deps });
  const kinds = calls.map((c) => c[0]);
  const promptAt = kinds.indexOf('prompt');
  assert.ok(promptAt > kinds.indexOf('beep') && promptAt > kinds.indexOf('notify'), `alerts come before the wait: ${kinds}`);
  const banner = calls[promptAt][1];
  assert.match(banner, /SHOT 8/);
  assert.match(banner, /a real session denied by the guard/);
  assert.match(banner, /Enter/);
  assert.match(banner, /C:\/x\/go-shot8/);
  assert.match(calls.find((c) => c[0] === 'notify')[2], /a real session denied by the guard/);
  assert.deepStrictEqual(calls.slice(promptAt + 1).filter((c) => c[0] === 'sleep'), [['sleep', 1000], ['sleep', 1000], ['sleep', 1000]]);
});

test('captureShot: a human-staged shot pauses before every attempt, including after a failed check, and is marked humanStaged', async () => {
  const out = tmp();
  let runs = 0;
  const { deps, calls } = fakeDeps({ runShot: async (spec, dir) => { runs++; calls.push(['run', spec.shot]); writeTake(dir, { shot: 8, zoomed: runs > 1 }); return 0; } });
  const r = await captureShot({ spec: { shot: 8, runner: 'shot8.js', humanSetup: { state: 'staged' } }, outRoot: out, deps });
  assert.strictEqual(r.pass, true);
  assert.strictEqual(r.humanStaged, true);
  const seq = calls.filter((c) => c[0] === 'prompt' || c[0] === 'run').map((c) => c[0]);
  assert.deepStrictEqual(seq, ['prompt', 'run', 'prompt', 'run']);
});

test('captureShot: a scripted shot never pauses', async () => {
  const out = tmp();
  const { deps, calls } = fakeDeps();
  const r = await captureShot({ spec: { shot: 2, runner: 'shot2.js' }, outRoot: out, deps });
  assert.strictEqual(r.humanStaged, false);
  assert.strictEqual(calls.some((c) => c[0] === 'prompt' || c[0] === 'notify'), false);
});

test('captureAll: every shot passing writes capture-report.json with ok and one entry per shot', async () => {
  const out = tmp();
  const { deps } = fakeDeps();
  const shots = [{ shot: 2, runner: 'shot2.js' }, { shot: 8, runner: 'shot8.js' }];
  const report = await captureAll({ shots, outRoot: out, deps, startDelayMs: 0 });
  const written = JSON.parse(fs.readFileSync(path.join(out, 'capture-report.json'), 'utf8'));
  assert.deepStrictEqual(written, report);
  assert.strictEqual(report.ok, true);
  assert.strictEqual(report.attemptLimit, 3);
  assert.deepStrictEqual(report.shots.map((s) => [s.shot, s.pass]), [[2, true], [8, true]]);
  const s2 = report.shots[0];
  for (const key of ['dir', 'attempts', 'humanStaged', 'ffprobe', 'eventCounts', 'window', 'contactSheet', 'checks', 'attemptLog']) {
    assert.ok(key in s2, `shot entry has ${key}`);
  }
  assert.ok(s2.checks.every((c) => typeof c.name === 'string' && typeof c.ok === 'boolean'));
});

test('captureAll: a shot that exhausts its attempts stops the run there, names the check, and the report says so', async () => {
  const out = tmp();
  const ran = [];
  const { deps } = fakeDeps({
    runShot: async (spec, dir) => { ran.push(spec.shot); writeTake(dir, { shot: spec.shot }); return spec.shot === 2 ? 1 : 0; },
  });
  const shots = [{ shot: 2, runner: 'shot2.js' }, { shot: 8, runner: 'shot8.js' }];
  const report = await captureAll({ shots, outRoot: out, attempts: 2, deps, startDelayMs: 0 });
  assert.deepStrictEqual(ran, [2, 2]);
  assert.strictEqual(report.ok, false);
  assert.deepStrictEqual(report.stopped, { shot: 2, check: 'runner' });
  assert.deepStrictEqual(report.shots.map((s) => s.shot), [2]);
});

// Desktop duplication (ddagrab) loses access when the display sleeps or the session locks, which killed a 36-minute
// unattended run at shot 3 (2026-10-22); the run holds the display awake from first shot to last.
test('captureAll: keeps the display awake around every shot, and releases it even when the run stops', async () => {
  for (const exit of [0, 1]) {
    const out = tmp();
    const { deps, calls } = fakeDeps({ runShot: async (spec, dir) => { calls.push(['run', spec.shot]); writeTake(dir, { shot: spec.shot }); return exit; } });
    await captureAll({ shots: [{ shot: 2, runner: 'shot2.js' }], outRoot: out, attempts: 1, deps, startDelayMs: 0 });
    const seq = calls.filter((c) => ['awake', 'run', 'release'].includes(c[0])).map((c) => c[0]);
    assert.deepStrictEqual(seq, ['awake', 'run', 'release'], `runner exit ${exit}`);
  }
});

// Shots can be captured in several smaller runs (--shots); each keeps the earlier runs' entries for the shots it skips.
test('captureAll: a partial run keeps the report entries of shots it did not record, replacing the ones it did', async () => {
  const out = tmp();
  const { deps } = fakeDeps();
  await captureAll({ shots: [{ shot: 2, runner: 'shot2.js' }, { shot: 8, runner: 'shot8.js' }], outRoot: out, deps, startDelayMs: 0 });
  const failing = fakeDeps({ runShot: async (spec, dir) => { writeTake(dir, { shot: spec.shot }); return 1; } });
  const r1 = await captureAll({ shots: [{ shot: 8, runner: 'shot8.js' }], outRoot: out, attempts: 1, deps: failing.deps, startDelayMs: 0 });
  assert.deepStrictEqual(r1.shots.map((s) => [s.shot, s.pass]), [[2, true], [8, false]]);
  assert.strictEqual(r1.ok, false);
  const r2 = await captureAll({ shots: [{ shot: 8, runner: 'shot8.js' }], outRoot: out, deps, startDelayMs: 0 });
  assert.deepStrictEqual(r2.shots.map((s) => [s.shot, s.pass]), [[2, true], [8, true]]);
  assert.strictEqual(r2.ok, true);
});

test('captureAll: says on start that it takes over the screen', async () => {
  const out = tmp();
  const lines = [];
  const { deps } = fakeDeps({ log: (l) => lines.push(l) });
  await captureAll({ shots: [{ shot: 2, runner: 'shot2.js' }], outRoot: out, deps, startDelayMs: 0 });
  assert.match(lines.join('\n'), /takes over the screen/i);
});

// docs/demos/promo/ is gitignored, so a take recorded inside a bead worktree went with the worktree when the merge
// queue removed it (bw-vzhd.14's final takes, 2026-10-22). The default lands in the main checkout instead.
test('defaultOutDir: run from a bead worktree, the takes land in the main checkout and survive the worktree removal', async () => {
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const main = tmp();
  git(main, 'init', '-q');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'root');
  const worktree = path.join(main, '.beads', 'worktrees', 'bw-test');
  git(main, 'worktree', 'add', '-q', '-b', 'bead/bw-test', worktree);

  const out = defaultOutDir(worktree);
  assert.strictEqual(fs.realpathSync.native(path.dirname(path.dirname(path.dirname(out)))), fs.realpathSync.native(main));
  assert.strictEqual(path.relative(path.dirname(path.dirname(path.dirname(out))), out), path.join('docs', 'demos', 'promo'));
  const { deps } = fakeDeps();
  await captureAll({ shots: [{ shot: 2, runner: 'shot2.js' }], outRoot: out, deps, startDelayMs: 0 });

  git(main, 'worktree', 'remove', '--force', worktree);
  assert.strictEqual(fs.existsSync(worktree), false);
  assert.ok(fs.existsSync(path.join(out, 'shot2', 'recording.mp4')), 'the take outlives the worktree');
  assert.ok(fs.existsSync(path.join(out, 'capture-report.json')));
});

test('defaultOutDir: outside any git checkout, it falls back to this checkout', () => {
  assert.strictEqual(defaultOutDir(os.tmpdir()), path.join(path.resolve(__dirname, '..', '..', '..'), 'docs', 'demos', 'promo'));
});

test('contactSheetArgs: one frame every 3 s, tiled into a single png', () => {
  const args = contactSheetArgs({ input: 'in.mp4', output: 'contact.png', duration: 60 });
  const vf = args[args.indexOf('-vf') + 1];
  assert.match(vf, /fps=1\/3/);
  assert.match(vf, /tile=10x2/);
  assert.deepStrictEqual(args.slice(-3), ['-frames:v', '1', 'contact.png']);
});
