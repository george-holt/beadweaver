'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  pickTargetRect, expectedDipRect, screenEnvFor, formatScreenList, byX,
  DEFAULT_SCREEN_INDEX, resolveScreenEnv, moveWindowFromEnv, outerRectFor,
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
