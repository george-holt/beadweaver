'use strict';

/*
 * clicks.json (bw-sfar.1): where and when a scripted demo clicked, so a pointer can be drawn over takes recorded with
 * draw_mouse=0 (realtime-recorder.js) -- scenarios click through DevTools/the DOM, so the real pointer never moves.
 * One format for both consumers: overlay.js renders it as a transparent video ffmpeg composites over a take, and the
 * Remotion promo plays that video as a layer.
 *
 *   { "version": 1, "width": 3840, "height": 2100,
 *     "clicks": [ { "t": 2.4, "rect": { "x": 547, "y": 1018, "width": 80, "height": 30 }, "label": "Merge" } ] }
 *
 * `width`/`height` are the recording's size in pixels; each click's `t` is seconds since recording start (the same
 * clock as events.json's `t`, recording-meta.json's `startedAt`) and `rect` is the clicked element in recording
 * pixels. `label` is optional, for whoever reads the file. `typed` (bw-ccnp) is present when the entry is text typed into
 * the field `rect` covers, rather than a click: the pointer rests on that field while it is typed. `hover` (bw-ddse) is true
 * for an entry that only moves the pointer onto `rect` and rests it there, with no click ring (the spot a right-click is about
 * to open a menu on). Clicks are in time order.
 *
 * toRecordingRect maps what a scenario can measure -- an element's getBoundingClientRect (CSS pixels, relative to its
 * own document) plus the offset of the frame(s) holding that document within the workbench page -- into recording
 * pixels. Pure; src/test/demo/clickLog.ts does the measuring.
 */

const VERSION = 1;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function checkRect(rect, where) {
  if (!rect || typeof rect !== 'object') throw new Error(`${where}: rect must be an object`);
  for (const k of ['x', 'y', 'width', 'height']) {
    if (!isNum(rect[k])) throw new Error(`${where}: rect.${k} must be a number`);
  }
  if (rect.width <= 0 || rect.height <= 0) throw new Error(`${where}: rect must have a positive width and height`);
}

/** Throws, naming the first problem, unless `doc` is a valid clicks.json; returns it otherwise. */
function validateClicks(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('clicks.json must be an object');
  if (doc.version !== VERSION) throw new Error(`clicks.json version must be ${VERSION}, got ${JSON.stringify(doc.version)}`);
  for (const k of ['width', 'height']) {
    if (!Number.isInteger(doc[k]) || doc[k] <= 0) throw new Error(`clicks.json ${k} must be a positive integer`);
  }
  if (!Array.isArray(doc.clicks)) throw new Error('clicks.json clicks must be an array');
  let last = -Infinity;
  doc.clicks.forEach((c, i) => {
    const where = `clicks[${i}]`;
    if (!c || typeof c !== 'object') throw new Error(`${where} must be an object`);
    if (!isNum(c.t) || c.t < 0) throw new Error(`${where}: t must be a non-negative number of seconds`);
    if (c.t < last) throw new Error(`${where}: t ${c.t} is before the previous click's ${last}; clicks must be in time order`);
    last = c.t;
    checkRect(c.rect, where);
    if (c.label !== undefined && typeof c.label !== 'string') throw new Error(`${where}: label must be a string`);
    if (c.typed !== undefined && typeof c.typed !== 'string') throw new Error(`${where}: typed must be a string`);
    if (c.hover !== undefined && typeof c.hover !== 'boolean') throw new Error(`${where}: hover must be a boolean`);
  });
  return doc;
}

/**
 * `elementRect` (getBoundingClientRect, CSS pixels in its own document) in recording pixels. `frameOffset` is where
 * that document's top-left sits in the workbench page, in CSS pixels (a webview's outer iframe plus its inner
 * #active-frame; {0,0} for the workbench page itself). `scale` is the page's devicePixelRatio. `origin` is where the
 * page's viewport sits in the recording, in recording pixels ({0,0} when the recorded region is the window itself).
 */
function toRecordingRect(elementRect, { frameOffset = { x: 0, y: 0 }, scale = 1, origin = { x: 0, y: 0 } } = {}) {
  checkRect(elementRect, 'toRecordingRect');
  return {
    x: Math.round((frameOffset.x + elementRect.x) * scale + origin.x),
    y: Math.round((frameOffset.y + elementRect.y) * scale + origin.y),
    width: Math.round(elementRect.width * scale),
    height: Math.round(elementRect.height * scale),
  };
}

/** The point a pointer aims for on `rect`: its centre. */
function target(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** A clicks.json document from `clicks` ({ t, rect, label? }), validated. */
function buildClicks({ width, height, clicks }) {
  return validateClicks({ version: VERSION, width, height, clicks: [...clicks].sort((a, b) => a.t - b.t) });
}

module.exports = { VERSION, validateClicks, toRecordingRect, target, buildClicks };
