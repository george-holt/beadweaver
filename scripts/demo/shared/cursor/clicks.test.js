'use strict';
// Tests for scripts/demo/shared/cursor/clicks.js (bw-sfar.1): the clicks.json schema and the element-rect -> recording-pixel mapping.
const test = require('node:test');
const assert = require('node:assert');
const { validateClicks, toRecordingRect, target, buildClicks } = require('./clicks');

const ok = () => ({ version: 1, width: 3840, height: 2100, clicks: [{ t: 1.5, rect: { x: 10, y: 20, width: 80, height: 30 }, label: 'Merge' }, { t: 3, rect: { x: 400, y: 900, width: 40, height: 40 } }] });

/* ---------- schema (AC 1) ---------- */

test('validateClicks accepts a well-formed clicks.json and returns it', () => {
  const doc = ok();
  assert.strictEqual(validateClicks(doc), doc);
  assert.doesNotThrow(() => validateClicks({ version: 1, width: 10, height: 10, clicks: [] }));
});

test('validateClicks rejects a wrong version, a missing size, and a non-array clicks', () => {
  assert.throws(() => validateClicks({ ...ok(), version: 2 }), /version must be 1/);
  assert.throws(() => validateClicks({ ...ok(), width: undefined }), /width must be a positive integer/);
  assert.throws(() => validateClicks({ ...ok(), height: 0 }), /height must be a positive integer/);
  assert.throws(() => validateClicks({ ...ok(), clicks: {} }), /clicks must be an array/);
  assert.throws(() => validateClicks(null), /must be an object/);
});

test('validateClicks rejects a bad t, a bad rect, a non-string label, and clicks out of time order', () => {
  const withClick = (c) => ({ ...ok(), clicks: [c] });
  assert.throws(() => validateClicks(withClick({ t: -1, rect: { x: 0, y: 0, width: 1, height: 1 } })), /clicks\[0\]: t must be/);
  assert.throws(() => validateClicks(withClick({ t: '1', rect: { x: 0, y: 0, width: 1, height: 1 } })), /t must be/);
  assert.throws(() => validateClicks(withClick({ t: 1, rect: { x: 0, y: 0, width: 1 } })), /rect.height must be a number/);
  assert.throws(() => validateClicks(withClick({ t: 1, rect: { x: 0, y: 0, width: 0, height: 1 } })), /positive width and height/);
  assert.throws(() => validateClicks(withClick({ t: 1 })), /rect must be an object/);
  assert.throws(() => validateClicks(withClick({ t: 1, rect: { x: 0, y: 0, width: 1, height: 1 }, label: 3 })), /label must be a string/);
  const doc = ok();
  doc.clicks.reverse();
  assert.throws(() => validateClicks(doc), /clicks\[1\]: t 1.5 is before the previous click's 3/);
});

test('buildClicks sorts clicks by time and stamps the version', () => {
  const doc = buildClicks({ width: 100, height: 50, clicks: [{ t: 2, rect: { x: 0, y: 0, width: 1, height: 1 } }, { t: 1, rect: { x: 5, y: 5, width: 1, height: 1 } }] });
  assert.strictEqual(doc.version, 1);
  assert.deepStrictEqual(doc.clicks.map((c) => c.t), [1, 2]);
});

/* ---------- rect mapping (AC 1) ---------- */

test('toRecordingRect: an element in the workbench page itself at scale 1 is unchanged', () => {
  assert.deepStrictEqual(toRecordingRect({ x: 12, y: 34, width: 56, height: 78 }), { x: 12, y: 34, width: 56, height: 78 });
});

test("toRecordingRect: an element rect plus its webview iframe's offset, at devicePixelRatio 2, lands in recording pixels", () => {
  // The decision screen's Merge button: 12.5,467 inside the webview, whose iframe sits at 261,48 in the workbench page.
  const r = toRecordingRect({ x: 12.5, y: 467, width: 40, height: 15.5 }, { frameOffset: { x: 261, y: 48 }, scale: 2 });
  assert.deepStrictEqual(r, { x: 547, y: 1030, width: 80, height: 31 });
});

test("toRecordingRect adds the viewport's origin within the recording after scaling", () => {
  const r = toRecordingRect({ x: 10, y: 10, width: 10, height: 10 }, { frameOffset: { x: 5, y: 0 }, scale: 1.5, origin: { x: 100, y: 7 } });
  assert.deepStrictEqual(r, { x: 123, y: 22, width: 15, height: 15 });
});

test('toRecordingRect rejects a degenerate rect (a hidden element measures 0x0)', () => {
  assert.throws(() => toRecordingRect({ x: 0, y: 0, width: 0, height: 0 }), /positive width and height/);
});

test('buildClicks keeps the text typed into a field (bw-ccnp) and rejects a non-string one', () => {
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  const doc = buildClicks({ width: 10, height: 10, clicks: [{ t: 1, rect, label: 'Type yes', typed: 'yes' }] });
  assert.strictEqual(doc.clicks[0].typed, 'yes');
  assert.throws(() => buildClicks({ width: 10, height: 10, clicks: [{ t: 1, rect, typed: 5 }] }), /typed must be a string/);
});

test('buildClicks keeps a hover entry (bw-ddse: the pointer moves onto a spot, no click) and rejects a non-boolean one', () => {
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  const doc = buildClicks({ width: 10, height: 10, clicks: [{ t: 1, rect, label: 'Point at the menu', hover: true }, { t: 2, rect }] });
  assert.strictEqual(doc.clicks[0].hover, true);
  assert.strictEqual(doc.clicks[1].hover, undefined);
  assert.throws(() => buildClicks({ width: 10, height: 10, clicks: [{ t: 1, rect, hover: 'yes' }] }), /hover must be a boolean/);
});

test("target is the rect's centre", () => {
  assert.deepStrictEqual(target({ x: 10, y: 20, width: 80, height: 30 }), { x: 50, y: 35 });
});
