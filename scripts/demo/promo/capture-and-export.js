'use strict';

/*
 * The inside-the-extension-host half of a promo shot run (src/test/demo/promoShot*.demo.ts, bw-vzhd.13): starts
 * the real-time recorder (bw-vzhd.11) over the already-positioned window when BW_PROMO_RECORD is set, and -- at
 * the end of the scenario, whether recorded or a dry run -- stops it and exports events.json (bw-vzhd.12/.16)
 * from the demo workspace's own bead comments.
 *
 * BW_DEMO_SCREEN_RECT/BW_DEMO_STORAGE are screen-helper.js's own mechanism (already used, unchanged, to move the
 * window into place before `index.ts`'s mocha suite starts); reusing them here means a promo shot never needs its
 * own window-placement math, only the physical rect screen-helper already computed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { startCapture, toOutputRegion } = require('./realtime-recorder');
const { buildEventLog, readWorkspaceComments } = require('./export-events');
const { getDxgiOutputs } = require('../screen-helper');

/**
 * The client area (x, y, width, height) screen-helper.js placed under the window's title bar, from the placement file,
 * which must say it is the size of `physical` (the take's picture): throws otherwise, rather than film the title.
 */
function clientAreaOf(placementFile, physical) {
  const placed = placementFile && fs.existsSync(placementFile) ? JSON.parse(fs.readFileSync(placementFile, 'utf8')) : undefined;
  const c = placed?.clientRect;
  if (!placed?.ok || !c) {
    throw new Error(`the window's client area was not placed (${placed?.reason ?? 'no placement file'}): cannot record below its title bar`);
  }
  const rect = { x: c.left, y: c.top, width: c.right - c.left, height: c.bottom - c.top };
  if (rect.width !== physical.width || rect.height !== physical.height) {
    throw new Error(`the window's client area is ${rect.width}x${rect.height}, not the picture's ${physical.width}x${physical.height}`);
  }
  return rect;
}

/**
 * Starts capturing the region screen-helper.js placed the demo window into, when `env.BW_PROMO_RECORD` is set;
 * returns undefined for a dry run (no ffmpeg process is ever started). Writes into `outDir`. The physical
 * virtual-desktop rect is mapped onto the DXGI output that holds it (bw-vzhd.20: ddagrab's offsets are per output).
 */
function maybeStartCapture(outDir, env = process.env, outputsFn = getDxgiOutputs) {
  if (!env.BW_PROMO_RECORD) return undefined;
  const rectEnv = env.BW_DEMO_SCREEN_RECT;
  if (!rectEnv) {
    throw new Error('BW_PROMO_RECORD is set but BW_DEMO_SCREEN_RECT is not: cannot find the window to record');
  }
  const { physical, client } = JSON.parse(rectEnv);
  // A client-area take (bw-dwuv) films what screen-helper.js measured under the window's title bar, not the rect it was given.
  const clientRect = client ? clientAreaOf(env.BW_DEMO_PLACEMENT_FILE, physical) : undefined;
  const from = clientRect ?? physical;
  const region = toOutputRegion(outputsFn(), from);
  return startCapture({ outDir, source: { kind: 'region', ...region }, width: physical.width, height: physical.height });
}

/**
 * Stops `capture` (if any: `maybeStartCapture`'s return) and writes `outDir/events.json` from `demo`'s own bead
 * comments. `recordingStart` is the reference `t=0` instant: for a real capture, `capture.stop()`'s own
 * recording-meta.json `startedAt` (so events line up with the footage); for a dry run, `scenarioStart` -- the ISO
 * timestamp the caller captured before doing anything else in the scenario. Returns the exported events array.
 */
/** `ids`, when given, limits events.json to the shot's own beads (readWorkspaceComments). */
async function finish(outDir, capture, demo, scenarioStart, ids) {
  let recordingStart = scenarioStart;
  if (capture) {
    const { metaFile } = await capture.stop();
    recordingStart = JSON.parse(fs.readFileSync(metaFile, 'utf8')).startedAt;
  }
  const events = buildEventLog(readWorkspaceComments(demo, ids), recordingStart);
  fs.writeFileSync(path.join(outDir, 'events.json'), `${JSON.stringify(events, null, 2)}\n`);
  return events;
}

module.exports = { maybeStartCapture, finish };
