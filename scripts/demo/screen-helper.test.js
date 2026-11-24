'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  pickTargetRect, expectedDipRect, screenEnvFor, formatScreenList, byX,
  DEFAULT_SCREEN_INDEX, resolveScreenEnv, moveWindowFromEnv, outerRectFor,
  placementScript, checkMaximized, moveWindowToRect,
} = require('./screen-helper.js');

// This user's real three-monitor layout (bw-jgbf close reason): primary 4K@150% at x=0, a 1080p@100% screen at
// x=3840, and a second 4K@150% screen (the "3rd screen") at x=5760.
const SCREENS = [
  { index: 2, primary: true, x: 0, y: 0, width: 3840, height: 2160, workX: 0, workY: 0, workWidth: 3840, workHeight: 2100, scale: 1.5 },
  { index: 0, primary: false, x: 3840, y: 0, width: 1920, height: 1080, workX: 3840, workY: 0, workWidth: 1920, workHeight: 1040, scale: 1 },
  { index: 1, primary: false, x: 5760, y: 0, width: 3840, height: 2160, workX: 5760, workY: 0, workWidth: 3840, workHeight: 2100, scale: 1.5 },
];

test('pickTargetRect: no choice -> no rect, no notice (today\'s default behaviour, unchanged)', () => {
  assert.deepEqual(pickTargetRect(SCREENS, undefined), { rect: null, notice: null });
  assert.deepEqual(pickTargetRect(SCREENS, null), { rect: null, notice: null });
  assert.deepEqual(pickTargetRect(SCREENS, ''), { rect: null, notice: null });
});

test('pickTargetRect: index 3 (left-to-right order) is the "3rd screen", physical workArea rect', () => {
  const { rect, notice } = pickTargetRect(SCREENS, '3');
  assert.equal(notice, null);
  assert.deepEqual(rect.physical, { x: 5760, y: 0, width: 3840, height: 2100 });
  assert.equal(rect.scale, 1.5);
});

test('pickTargetRect: index 3\'s DIP rect starts after screen 1 and 2\'s own DIP widths (2560 + 1920 = 4480)', () => {
  const { rect } = pickTargetRect(SCREENS, '3');
  assert.equal(rect.dip.x, 4480);
  assert.equal(rect.dip.y, 0);
  assert.equal(rect.dip.width, 2560);
  assert.equal(rect.dip.height, 1400);
});

test('pickTargetRect: index 2 is the differently-scaled 1080p screen, DIP origin right after the primary (2560)', () => {
  const { rect } = pickTargetRect(SCREENS, '2');
  assert.deepEqual(rect.physical, { x: 3840, y: 0, width: 1920, height: 1040 });
  assert.equal(rect.scale, 1);
  assert.deepEqual(rect.dip, { x: 2560, y: 0, width: 1920, height: 1040 });
});

test('pickTargetRect: "primary" picks the primary screen regardless of its position in the list', () => {
  const { rect } = pickTargetRect(SCREENS, 'primary');
  assert.deepEqual(rect.physical, { x: 0, y: 0, width: 3840, height: 2100 });
});

test('pickTargetRect: an out-of-range index falls back safely with a printed notice', () => {
  const { rect, notice } = pickTargetRect(SCREENS, '9');
  assert.equal(rect, null);
  assert.match(notice, /not a valid 1-based screen index/);
});

test('pickTargetRect: a non-numeric, non-"primary" choice falls back safely with a printed notice', () => {
  const { rect, notice } = pickTargetRect(SCREENS, 'nope');
  assert.equal(rect, null);
  assert.match(notice, /not a valid 1-based screen index/);
});

test('pickTargetRect: index 0 (not 1-based) is out of range', () => {
  const { rect, notice } = pickTargetRect(SCREENS, '0');
  assert.equal(rect, null);
  assert.match(notice, /not a valid 1-based screen index/);
});

test('expectedDipRect: a single-screen list has no left-hand offset', () => {
  const only = [SCREENS[0]];
  assert.deepEqual(expectedDipRect(only, only[0]), { x: 0, y: 0, width: 2560, height: 1400 });
});

test('screenEnvFor: unset choice returns {} (no env added, nothing to pass through)', () => {
  assert.deepEqual(screenEnvFor(undefined, SCREENS), {});
});

test('screenEnvFor: a valid choice returns BW_DEMO_SCREEN_RECT as JSON of the picked rect', () => {
  const env = screenEnvFor('3', SCREENS);
  const parsed = JSON.parse(env.BW_DEMO_SCREEN_RECT);
  assert.deepEqual(parsed.physical, { x: 5760, y: 0, width: 3840, height: 2100 });
});

test('formatScreenList: left-to-right order, 1-based index, marks PRIMARY', () => {
  const lines = formatScreenList(SCREENS).split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^1\s+3840x2160\+0\+0\s+scale 1\.5\s+PRIMARY$/);
  assert.match(lines[1], /^2\s+1920x1080\+3840\+0\s+scale 1$/);
  assert.match(lines[2], /^3\s+3840x2160\+5760\+0\s+scale 1\.5$/);
});

test('byX: sorts screens left-to-right by physical x', () => {
  const sorted = byX(SCREENS);
  assert.deepEqual(sorted.map((s) => s.x), [0, 3840, 5760]);
});

// bw-zdns: resolveScreenEnv is the one place every launch site asks "which monitor" -- it resolves
// BW_DEMO_SCREEN (or the project default when unset) against a (possibly fake, for testability) screen
// query, and never throws: an unsupported platform or a failed screen query falls back the same way an
// invalid index does today.

test('resolveScreenEnv: DEFAULT_SCREEN_INDEX is "3" (the project default monitor, bw-zdns)', () => {
  assert.equal(DEFAULT_SCREEN_INDEX, '3');
});

test('resolveScreenEnv: no BW_DEMO_SCREEN -> picks the project default monitor (3rd screen)', () => {
  const env = resolveScreenEnv({ choice: undefined, platform: 'win32', screensFn: () => SCREENS });
  const parsed = JSON.parse(env.BW_DEMO_SCREEN_RECT);
  assert.deepEqual(parsed.physical, { x: 5760, y: 0, width: 3840, height: 2100 });
});

test('resolveScreenEnv: BW_DEMO_SCREEN overrides the default', () => {
  const env = resolveScreenEnv({ choice: '2', platform: 'win32', screensFn: () => SCREENS });
  const parsed = JSON.parse(env.BW_DEMO_SCREEN_RECT);
  assert.deepEqual(parsed.physical, { x: 3840, y: 0, width: 1920, height: 1040 });
});

test('resolveScreenEnv: an invalid override still falls back safely (no env, no throw)', () => {
  assert.deepEqual(resolveScreenEnv({ choice: '9', platform: 'win32', screensFn: () => SCREENS }), {});
});

test('resolveScreenEnv: a non-win32 platform falls back without ever querying screens', () => {
  const screensFn = () => { throw new Error('must not be called on a non-win32 platform'); };
  assert.deepEqual(resolveScreenEnv({ choice: '3', platform: 'linux', screensFn }), {});
});

test('resolveScreenEnv: a failed screen query falls back safely instead of throwing', () => {
  const screensFn = () => { throw new Error('no DISPLAY'); };
  assert.deepEqual(resolveScreenEnv({ choice: '3', platform: 'win32', screensFn }), {});
});

// moveWindowFromEnv: the inside-the-launched-window half of the mechanism (mirrors dispatch-layout-walkthrough.ts's
// pre-existing inline version). It reads what resolveScreenEnv put in the environment and never throws: a demo
// whose window couldn't be found/moved should still run, not fail outright over window placement.

test('moveWindowFromEnv: no BW_DEMO_SCREEN_RECT -> no-op, moveFn never called', () => {
  let called = false;
  moveWindowFromEnv({}, () => { called = true; });
  assert.equal(called, false);
});

test('moveWindowFromEnv: BW_DEMO_SCREEN_RECT without BW_DEMO_STORAGE -> warns, moveFn never called', () => {
  let called = false;
  const rect = JSON.stringify({ physical: { x: 5760, y: 0, width: 3840, height: 2100 } });
  moveWindowFromEnv({ BW_DEMO_SCREEN_RECT: rect }, () => { called = true; });
  assert.equal(called, false);
});

test('moveWindowFromEnv: both set -> moveFn called with the storage path and physical rect', () => {
  const physical = { x: 5760, y: 0, width: 3840, height: 2100 };
  const calls = [];
  moveWindowFromEnv(
    { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical }), BW_DEMO_STORAGE: '/tmp/some-storage' },
    (storagePath, rect) => { calls.push([storagePath, rect]); return { ok: true }; },
    () => {},
  );
  assert.deepEqual(calls, [['/tmp/some-storage', physical]]);
});

test('moveWindowFromEnv: moveFn returning not-ok, or throwing, does not throw out of moveWindowFromEnv', () => {
  const env = { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: { x: 0, y: 0, width: 1, height: 1 } }), BW_DEMO_STORAGE: '/tmp/x' };
  assert.doesNotThrow(() => moveWindowFromEnv(env, () => ({ ok: false, reason: 'no window handle found' }), () => {}));
  assert.doesNotThrow(() => moveWindowFromEnv(env, () => { throw new Error('powershell exploded'); }, () => {}));
});

// moveCursorTo (bw-vzhd.19): the mouse is parked at the window's own corner once it moves, instead of left
// wherever it was -- a promo recording must never catch it idling mid-screen with a busy icon.

test('moveWindowFromEnv: a successful move also parks the cursor, at the rect\'s own top-left corner', () => {
  const physical = { x: 5760, y: 0, width: 3840, height: 2100 };
  const calls = [];
  moveWindowFromEnv(
    { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical }), BW_DEMO_STORAGE: '/tmp/some-storage' },
    () => ({ ok: true }),
    (x, y) => calls.push([x, y]),
  );
  assert.deepEqual(calls, [[5760, 0]]);
});

test('moveWindowFromEnv: a failed or throwing move never parks the cursor', () => {
  const env = { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: { x: 0, y: 0, width: 1, height: 1 } }), BW_DEMO_STORAGE: '/tmp/x' };
  let called = false;
  const cursorFn = () => { called = true; };
  moveWindowFromEnv(env, () => ({ ok: false, reason: 'no window handle found' }), cursorFn);
  assert.equal(called, false);
  moveWindowFromEnv(env, () => { throw new Error('powershell exploded'); }, cursorFn);
  assert.equal(called, false);
});

test('moveWindowFromEnv: cursorFn throwing does not throw out of moveWindowFromEnv', () => {
  const env = { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: { x: 0, y: 0, width: 1, height: 1 } }), BW_DEMO_STORAGE: '/tmp/x' };
  assert.doesNotThrow(() => moveWindowFromEnv(env, () => ({ ok: true }), () => { throw new Error('cursor move exploded'); }));
});

test('outerRectFor grows the SetWindowPos rect by the invisible resize borders, so the visible frame fills the target exactly (bw-vzhd.19)', () => {
  // A window placed at the 3rd screen's rect at 150%: Windows 11 keeps ~11px of invisible border on the left,
  // right and bottom (none on top), so the visible frame (DWMWA_EXTENDED_FRAME_BOUNDS) sits inside the rect.
  const target = { x: 5760, y: 0, width: 3840, height: 2100 };
  const windowRect = { left: 5760, top: 0, right: 9600, bottom: 2100 };
  const frameRect = { left: 5771, top: 0, right: 9589, bottom: 2089 };
  assert.deepEqual(outerRectFor(target, windowRect, frameRect), { x: 5749, y: 0, width: 3862, height: 2111 });
});

test('outerRectFor leaves the rect unchanged when the window has no invisible border', () => {
  const target = { x: 0, y: 0, width: 1920, height: 1040 };
  const r = { left: 0, top: 0, right: 1920, bottom: 1040 };
  assert.deepEqual(outerRectFor(target, r, r), target);
});

// bw-vzhd.22: a dry run's window is out of the way, parked just past the rightmost screen, still rendering.
test('offscreenEnv parks the window past the right edge of the rightmost screen, marked offscreen', () => {
  const { offscreenEnv } = require('./screen-helper.js');
  const rect = JSON.parse(offscreenEnv(SCREENS).BW_DEMO_SCREEN_RECT);
  assert.equal(rect.offscreen, true);
  assert.ok(rect.physical.x >= 5760 + 3840, `x ${rect.physical.x} is past every screen`);
  assert.ok(rect.physical.width >= 1280 && rect.physical.height >= 800, 'big enough for the cockpit to lay out');
});

test('offscreenEnv with no screens reported returns {} (the window stays where it opens)', () => {
  const { offscreenEnv } = require('./screen-helper.js');
  assert.deepEqual(offscreenEnv([]), {});
});

test('moveWindowFromEnv moves a parked window but leaves the cursor alone', () => {
  const { offscreenEnv } = require('./screen-helper.js');
  const moves = [];
  const cursor = [];
  moveWindowFromEnv({ ...offscreenEnv(SCREENS), BW_DEMO_STORAGE: 'p' }, (s, r) => (moves.push(r), { ok: true }), (x, y) => cursor.push([x, y]));
  assert.equal(moves.length, 1);
  assert.deepEqual(cursor, []);
});

// bw-vzhd.23 x bw-vzhd.22: SW_MAXIMIZE on a window parked past every screen would maximize it onto the nearest
// monitor, over the person's work -- a parked window is placed restored; an on-screen one is maximized.
test('moveWindowFromEnv: a parked (offscreen) window is moved with maximize:false, an on-screen one with maximize:true', () => {
  const { offscreenEnv } = require('./screen-helper.js');
  const opts = [];
  const moveFn = (s, r, o) => (opts.push(o), { ok: true });
  moveWindowFromEnv({ ...offscreenEnv(SCREENS), BW_DEMO_STORAGE: 'p' }, moveFn, () => {});
  moveWindowFromEnv({ BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: { x: 0, y: 0, width: 1, height: 1 } }), BW_DEMO_STORAGE: 'p' }, moveFn, () => {});
  assert.deepEqual(opts, [{ maximize: false }, { maximize: true }]);
});

// bw-vzhd.14: capture-all.js checks each take started maximized, from the placement result written to
// BW_DEMO_PLACEMENT_FILE (the window's own IsZoomed, not a re-derivation).
test('moveWindowFromEnv: with BW_DEMO_PLACEMENT_FILE, writes the placement result (IsZoomed, rects, target), moved or not', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-placement-')), 'window-placement.json');
  const physical = { x: 0, y: 0, width: 3840, height: 2088 };
  const env = { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical }), BW_DEMO_STORAGE: 'p', BW_DEMO_PLACEMENT_FILE: file };
  const frameRect = { left: 0, top: 0, right: 3840, bottom: 2088 };
  moveWindowFromEnv(env, () => ({ ok: true, zoomed: true, hwnd: 1, frameRect, windowRect: frameRect }), () => {});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ok: true, zoomed: true, frameRect, windowRect: frameRect, target: physical });
  moveWindowFromEnv(env, () => ({ ok: false, zoomed: false, reason: 'IsZoomed is false' }), () => {});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ok: false, zoomed: false, reason: 'IsZoomed is false', target: physical });
  moveWindowFromEnv(env, () => { throw new Error('powershell exploded'); }, () => {});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ok: false, zoomed: false, reason: 'powershell exploded', target: physical });
});

// bw-vzhd.23: a placement really maximizes the window (ShowWindow SW_MAXIMIZE) after SetWindowPos picks the monitor.
const WORK = { x: 0, y: 0, width: 3840, height: 2100 };

test('placementScript: ShowWindow(hwnd, SW_MAXIMIZE=3) comes after SetWindowPos, then IsZoomed is checked and reported', () => {
  const ps = placementScript('C:\\x\\storage', WORK);
  const setPos = ps.indexOf('::SetWindowPos($h,');
  const maximize = ps.indexOf('::ShowWindow($h, 3)');
  const zoomed = ps.lastIndexOf('::IsZoomed($h)'); // the first is the restore-if-already-maximized check
  assert.ok(setPos >= 0, 'SetWindowPos call present');
  assert.ok(maximize > setPos, 'ShowWindow(h, 3) after SetWindowPos');
  assert.ok(zoomed > maximize, 'IsZoomed checked after ShowWindow');
  assert.match(ps, /zoomed = \[bool\]/);
  assert.match(ps, /public static extern bool ShowWindow\(IntPtr hWnd, int nCmdShow\)/);
  assert.match(ps, /public static extern bool IsZoomed\(IntPtr hWnd\)/);
});

test('placementScript: an already-maximized window is restored (SW_RESTORE=9) before SetWindowPos moves it to the target monitor', () => {
  const ps = placementScript('C:\\x\\storage', WORK);
  const restore = ps.indexOf('::ShowWindow($h, 9)');
  assert.ok(restore >= 0 && restore < ps.indexOf('::SetWindowPos($h,'));
});

test('placementScript with maximize: false keeps the restored-window path: no SW_MAXIMIZE', () => {
  const ps = placementScript('C:\\x\\storage', WORK, { maximize: false });
  assert.ok(!ps.includes('::ShowWindow($h, 3)'));
  assert.ok(ps.includes('::SetWindowPos($h,'));
});

// bw-vzhd.14: a maximized window can still sit under another app's window (a take of shot 2 filmed the person's own
// app over a maximized, IsZoomed VS Code), so a maximized placement is also made topmost, and reports it.
test('placementScript: after SW_MAXIMIZE the window is made topmost (HWND_TOPMOST=-1) and WS_EX_TOPMOST is reported', () => {
  const ps = placementScript('C:\\x\\storage', WORK);
  const topmost = ps.indexOf('::SetWindowPos($h, [IntPtr]-1,');
  assert.ok(topmost > ps.indexOf('::ShowWindow($h, 3)'), 'HWND_TOPMOST after SW_MAXIMIZE');
  assert.match(ps, /topmost = \$topmost/);
  assert.match(ps, /GetWindowLongPtr\(\$h, -20\)/);
});

test('placementScript with maximize: false never makes the window topmost (a parked dry-run window)', () => {
  assert.ok(!placementScript('C:\\x\\storage', WORK, { maximize: false }).includes('[IntPtr]-1,'));
});

test('moveWindowFromEnv: the placement file carries topmost', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-placement-')), 'window-placement.json');
  const env = { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: WORK }), BW_DEMO_STORAGE: 'p', BW_DEMO_PLACEMENT_FILE: file };
  moveWindowFromEnv(env, () => ({ ok: true, zoomed: true, topmost: true }), () => {});
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).topmost, true);
});

test('placementScript quotes a storage path with an apostrophe for the PowerShell string', () => {
  assert.ok(placementScript("C:\\O'Brien\\s", WORK).includes("Contains('C:\\O''Brien\\s')"));
});

// A maximized 150% window on the primary 4K screen: GetWindowRect hangs 11px off every side, the visible frame is the work area.
const MAXED = { ok: true, zoomed: true, windowRect: { left: -11, top: -11, right: 3851, bottom: 2111 }, frameRect: { left: 0, top: 0, right: 3840, bottom: 2100 } };

test('checkMaximized: zoomed, frame equal to the work area and window rect covering it -> ok', () => {
  assert.deepEqual(checkMaximized(MAXED, WORK), { ok: true });
});

test('checkMaximized: not zoomed -> not ok, with a reason', () => {
  const r = checkMaximized({ ...MAXED, zoomed: false }, WORK);
  assert.equal(r.ok, false);
  assert.match(r.reason, /IsZoomed/);
});

test('checkMaximized: zoomed on the wrong monitor (frame is not the target work area) -> not ok', () => {
  const r = checkMaximized({ ...MAXED, frameRect: { left: 3840, top: 0, right: 5760, bottom: 1040 }, windowRect: { left: 3829, top: -11, right: 5771, bottom: 1051 } }, WORK);
  assert.equal(r.ok, false);
  assert.match(r.reason, /work area/);
});

test('moveWindowToRect: a placement that did not end maximized reports ok:false the same way a failed move does', () => {
  const r = moveWindowToRect('s', WORK, { run: () => ({ ...MAXED, zoomed: false, pid: 1, hwnd: 2 }) });
  assert.equal(r.ok, false);
  assert.match(r.reason, /IsZoomed/);
  assert.equal(r.pid, 1);
});

test('moveWindowToRect: a maximized placement returns ok with zoomed and both rects, and runs one script (no border regrow pass)', () => {
  let calls = 0;
  const r = moveWindowToRect('s', WORK, { run: () => { calls++; return { ...MAXED, pid: 1, hwnd: 2 }; } });
  assert.equal(r.ok, true);
  assert.equal(r.zoomed, true);
  assert.equal(calls, 1);
});

test('moveWindowToRect: a not-found window is passed through unchanged', () => {
  const nf = { ok: false, reason: 'no window handle found' };
  assert.deepEqual(moveWindowToRect('s', WORK, { run: () => nf }), nf);
});

// bw-dwuv: a take films the client area under the native title bar, so the window title is never in the picture.
const { clientOuterRectFor } = require('./screen-helper.js');

// A 4K window with a 63px-tall native title bar (31 at 100%, doubled at 200% plus the frame), 15px invisible side borders.
const WINDOW = { left: -15, top: 0, right: 3855, bottom: 1900 };
const CLIENT = { left: 0, top: 63, right: 3840, bottom: 1890 };

test('clientOuterRectFor: grows the window by its title bar and frame so the client area is the target size', () => {
  const outer = clientOuterRectFor({ x: 0, y: 0, width: 3840, height: 1776 }, WINDOW, CLIENT);
  assert.deepEqual(outer, { x: -15, y: 0, width: 3870, height: 1776 + 63 + 10, clientOffset: { left: 15, top: 63 } });
});

test('moveWindowToRect with client: places without maximizing, grows to the client size, reports the client area', () => {
  const target = { x: 0, y: 0, width: 3840, height: 1776 };
  const scripts = [];
  const run = (code) => {
    scripts.push(code);
    if (scripts.length === 1) return { ok: true, zoomed: false, hwnd: 7, windowRect: WINDOW, frameRect: WINDOW, clientRect: CLIENT };
    return { ok: true, clientRect: { left: 0, top: 63, right: 3840, bottom: 63 + 1776 } };
  };
  const moved = moveWindowToRect('s', target, { maximize: false, client: true, run });
  assert.ok(moved.ok);
  assert.deepEqual(moved.clientRect, { left: 0, top: 63, right: 3840, bottom: 1839 });
  assert.ok(!scripts[0].includes('ShowWindow($h, 3)'), 'never maximized: a maximized window fills the work area, title bar included');
  assert.match(scripts[1], /SetWindowPos\(\$h, \[IntPtr\]::Zero, -15, 0, 3870, 1849,/);
});

test('moveWindowToRect with client: a client area that is not the target size is not ok, with the sizes in the reason', () => {
  const run = (() => { let n = 0; return () => (++n === 1 ? { ok: true, hwnd: 7, windowRect: WINDOW, frameRect: WINDOW, clientRect: CLIENT } : { ok: true, clientRect: { left: 0, top: 63, right: 3800, bottom: 1839 } }); })();
  const moved = moveWindowToRect('s', { x: 0, y: 0, width: 3840, height: 1776 }, { maximize: false, client: true, run });
  assert.equal(moved.ok, false);
  assert.match(moved.reason, /3800x1776 is not the target 3840x1776/);
});

test('placementScript measures the client area (GetClientRect, ClientToScreen) for the recorder', () => {
  const ps = placementScript('s', WORK, { maximize: false });
  assert.match(ps, /GetClientRect\(\$h, \$cr\)/);
  assert.match(ps, /ClientToScreen\(\$h, \$cp\)/);
  assert.match(ps, /clientRect = \$clientRect/);
});

test('moveWindowFromEnv: a client rect is placed with client: true and its client area is written to the placement file', () => {
  const file = require('node:path').join(require('node:os').tmpdir(), `bw-dwuv-placement-${process.pid}.json`);
  const physical = { x: 0, y: 0, width: 3840, height: 1776 };
  const clientRect = { left: 0, top: 63, right: 3840, bottom: 1839 };
  let asked;
  moveWindowFromEnv(
    { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical, maximize: false, client: true }), BW_DEMO_STORAGE: 'p', BW_DEMO_PLACEMENT_FILE: file },
    (_s, _r, o) => { asked = o; return { ok: true, clientRect }; },
    () => {},
  );
  assert.deepEqual(asked, { maximize: false, client: true });
  assert.deepEqual(JSON.parse(require('node:fs').readFileSync(file, 'utf8')).clientRect, clientRect);
  require('node:fs').rmSync(file, { force: true });
});

test('maybeStartCapture films the placed client area, not the rect it was given; an unplaced or wrong-size one throws (bw-dwuv)', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { maybeStartCapture } = require('./promo/capture-and-export.js');
  const physical = { x: 0, y: 0, width: 3840, height: 1776 };
  const file = path.join(os.tmpdir(), `bw-dwuv-capture-${process.pid}.json`);
  const env = (extra = {}) => ({ BW_PROMO_RECORD: '1', BW_DEMO_SCREEN_RECT: JSON.stringify({ physical, maximize: false, client: true }), BW_DEMO_PLACEMENT_FILE: file, ...extra });
  const outputs = () => [{ index: 0, x: 0, y: 0, width: 3840, height: 2160 }];
  try {
    fs.rmSync(file, { force: true });
    assert.throws(() => maybeStartCapture('o', env(), outputs), /client area was not placed/);
    fs.writeFileSync(file, JSON.stringify({ ok: true, clientRect: { left: 0, top: 63, right: 3800, bottom: 1839 } }));
    assert.throws(() => maybeStartCapture('o', env(), outputs), /3800x1776, not the picture's 3840x1776/);
  } finally {
    fs.rmSync(file, { force: true });
  }
});
