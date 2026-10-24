'use strict';

/*
 * Times every bd call a promo shot's extension host makes (bw-tvbc): a `bd` put first on PATH that runs the real one,
 * passing arguments, stdio and exit code through, and appends one JSON line per call -- { start, ms, args, exit } --
 * to a log. Used to compare store modes (embedded vs server, scripts/demo-workspace.js) under the same load; the
 * extension spawns bd by name through a shell (src/backend/bdBackend.ts), so the shim sees every product call. The
 * shot's own polling (bd-poll.js) and event export (export-events.js) find the real bd.exe beside the npm bd.cmd and
 * so bypass it: what is measured is the product's calls. Each call pays one extra node start-up (~50 ms here),
 * the same in both modes.
 *
 *   timingShimDir(log)          a temp dir holding the shim; prepend it to PATH
 *   readCalls(log)              the logged calls
 *   summarize(calls)            { calls, meanMs, medianMs, p90Ms, maxInFlight }
 *   shotTiming(events, calls)   first dispatched -> last merged (events.json's t, seconds), plus summarize(calls)
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempWorkspace } = require('../../temp-workspace.js');
const { bdCommand } = require('./bd-poll.js');

/** `real` ({ cmd, pre }) is the bd the shim runs; resolved from PATH before the shim is put on it. */
function timingShimDir(log, real = bdCommand()) {
  const dir = tempWorkspace('bw-bd-timing-');
  const config = path.join(dir, 'bd-timing.json');
  fs.writeFileSync(config, JSON.stringify({ log, cmd: real.cmd, pre: real.pre }));
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'bd.cmd'), `@"${process.execPath}" "${__filename}" "${config}" %*\r\n@exit /b %errorlevel%\r\n`);
  } else {
    const sh = path.join(dir, 'bd');
    fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${__filename}" "${config}" "$@"\n`);
    fs.chmodSync(sh, 0o755);
  }
  return dir;
}

function readCalls(log) {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

const round = (n) => Math.round(n);

function summarize(calls) {
  if (calls.length === 0) return { calls: 0, meanMs: 0, medianMs: 0, p90Ms: 0, maxInFlight: 0 };
  const ms = calls.map((c) => c.ms).sort((a, b) => a - b);
  const at = (q) => ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)]; // nearest rank
  // Peak overlap: +1 at each start, -1 at each end, ends before starts at the same instant.
  const edges = calls.flatMap((c) => [[c.start, 1], [c.start + c.ms, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let maxInFlight = 0;
  for (const [, d] of edges) maxInFlight = Math.max(maxInFlight, (now += d));
  return { calls: calls.length, meanMs: round(ms.reduce((a, b) => a + b, 0) / ms.length), medianMs: at(0.5), p90Ms: at(0.9), maxInFlight };
}

function shotTiming(events, calls) {
  const first = events.find((e) => e.kind === 'dispatched');
  const merged = events.filter((e) => e.kind === 'merged');
  const last = merged[merged.length - 1];
  return {
    firstDispatchedToLastMergedS: first && last ? Math.round((last.t - first.t) * 10) / 10 : undefined,
    merged: merged.length,
    bd: summarize(calls),
  };
}

function main([config, ...args]) {
  const { log, cmd, pre } = JSON.parse(fs.readFileSync(config, 'utf8'));
  const start = Date.now();
  const r = spawnSync(cmd, [...pre, ...args], { stdio: 'inherit', windowsHide: true });
  const exit = r.status ?? 1;
  try {
    fs.appendFileSync(log, `${JSON.stringify({ start, ms: Date.now() - start, args: args.slice(0, 3), exit })}\n`);
  } catch {
    // the measurement must never fail the product's own call
  }
  process.exit(exit);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { timingShimDir, readCalls, summarize, shotTiming };
