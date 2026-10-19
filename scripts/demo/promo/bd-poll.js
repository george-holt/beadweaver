'use strict';

/*
 * Small `bd` read helpers shared by the promo shot demo scripts (src/test/demo/promoShot*.demo.ts, bw-vzhd.13),
 * the same shape as mergeCleanup.demo.ts's/reviewAtMerge.demo.ts's own inline copies: real-time polling of bd
 * state from inside the extension host while a scenario runs.
 */

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node directly on Windows. */
function bdCommand() {
  if (process.platform !== 'win32') return { cmd: 'bd', pre: [] };
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
      return { cmd: process.execPath, pre: [js] };
    }
  }
  return { cmd: 'bd', pre: [] };
}

function bd(cwd, ...args) {
  const { cmd, pre } = bdCommand();
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

async function show(cwd, id) {
  const v = JSON.parse(await bd(cwd, 'show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}

async function hasLabel(cwd, id, label) {
  return ((await show(cwd, id)).labels ?? []).includes(label);
}

/** Every stored event (src/dispatch/events.ts's `bw-event {...}` shape) recorded as a comment on `id`. */
async function storedEvents(cwd, id) {
  const rows = JSON.parse(await bd(cwd, 'comments', id, '--json'));
  return rows
    .map((r) => (typeof r.text === 'string' && r.text.startsWith('bw-event ') ? r.text.slice('bw-event '.length) : undefined))
    .map((t) => {
      try {
        return t === undefined ? undefined : JSON.parse(t);
      } catch {
        return undefined;
      }
    })
    .filter((e) => e !== undefined);
}

/** Whether `id` carries a stored event comment of the given `kind` (e.g. 'conflict', 'verify'). */
async function hasEventKind(cwd, id, kind) {
  return (await storedEvents(cwd, id)).some((e) => e.kind === kind);
}

/** Whether `id` carries a stored `state` event comment transitioning `to` the given state (e.g. 'merged', 'needs-input'). */
async function hasStateTo(cwd, id, to) {
  return (await storedEvents(cwd, id)).some((e) => e.kind === 'state' && e.to === to);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `pred` every 500ms until it is true, or throws naming `what` after `ms` (default 3 minutes). */
async function until(what, pred, ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) return;
    } catch {
      // bd briefly locked: try again
    }
    await sleep(1500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

module.exports = { bd, show, hasLabel, hasEventKind, hasStateTo, until, sleep };
