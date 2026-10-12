'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickTargetRect, expectedDipRect, screenEnvFor, formatScreenList, byX } = require('./screen-helper.js');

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
