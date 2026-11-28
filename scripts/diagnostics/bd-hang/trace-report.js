#!/usr/bin/env node
'use strict';

/*
 * Reads a bd call trace (BEADWEAVER_TRACE, Chrome Trace Event JSON left unterminated) and says which bd calls never ended
 * and what issued them (bw-qvwf). Frames in `issuedBy` point into the minified dist/extension.js; this maps them back to
 * src/ with its sourcemap.
 *
 *   node scripts/diagnostics/bd-hang/trace-report.js <trace.json> [--map dist/extension.js.map] [--json]
 */

const fs = require('node:fs');
const path = require('node:path');

/** Parses the unterminated array the tracer writes. */
function readTrace(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/,\s*$/, '');
  return JSON.parse(text.endsWith(']') ? text : `${text}]`);
}

/** `name (file:line:col)` -> `name (src/file.ts:line)` through the sourcemap when it has the position. */
function resolveFrame(frame, tracer) {
  const m = /^(?:(.*?) \()?(.*?):(\d+):(\d+)\)?$/.exec(frame);
  if (!m || !tracer) return frame;
  const pos = tracer.originalPositionFor({ line: Number(m[3]), column: Number(m[4]) - 1 });
  if (!pos.source) return frame;
  return `${pos.name ?? m[1] ?? '?'} (${pos.source.replace(/^.*?(src[\\/])/, '$1')}:${pos.line})`;
}

/** Every bd call in `events`: its args, begin time, end time (undefined: never ended), parent chain and pid. */
function bdCalls(events, tracer) {
  const byId = new Map();
  for (const e of events) if (e.ph === 'b' && e.id) byId.set(e.id, { ...e, ended: undefined, pidOfChild: [] });
  for (const e of events) {
    if (e.ph === 'e' && byId.has(e.id)) byId.get(e.id).ended = e.ts;
    if (e.ph === 'i' && e.name === 'bd spawned' && e.args && byId.has(e.args.parent)) byId.get(e.args.parent).pidOfChild.push(e.args.pid);
  }
  const chain = (e) => {
    const out = [];
    for (let p = e; p && p.args && p.args.parent && out.length < 8; ) {
      p = byId.get(p.args.parent);
      if (p) out.push(`${p.name} ${JSON.stringify(p.args.trigger ?? p.args.args ?? '')}`);
    }
    return out;
  };
  return [...byId.values()]
    .filter((e) => e.cat === 'bd')
    .map((e) => ({
      call: (e.args.args ?? []).join(' '),
      startUs: e.ts,
      endUs: e.ended,
      neverEnded: e.ended === undefined,
      pids: e.pidOfChild,
      parents: chain(e),
      // the tracer's own frames (execBd, issuedBy, spawnBd: bdBackend.ts lines 940-980) say nothing about who called
      issuedBy: (e.args.issuedBy ?? []).map((f) => resolveFrame(f, tracer)).filter((f) => !/bdBackend\.ts:9[4-8]\d/.test(f)),
    }));
}

function main() {
  const argv = process.argv.slice(2);
  const file = argv.find((a) => !a.startsWith('--'));
  if (!file) throw new Error('usage: trace-report.js <trace.json> [--map <extension.js.map>] [--json]');
  const mapFile = argv.includes('--map') ? argv[argv.indexOf('--map') + 1] : path.join(__dirname, '..', '..', '..', 'dist', 'extension.js.map');
  let tracer;
  try {
    const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');
    const map = new TraceMap(JSON.parse(fs.readFileSync(mapFile, 'utf8')));
    tracer = { originalPositionFor: (p) => originalPositionFor(map, p) };
  } catch (e) {
    console.error(`no sourcemap (${e.message}); frames stay as bundled`);
  }
  const calls = bdCalls(readTrace(file), tracer);
  if (argv.includes('--json')) return console.log(JSON.stringify(calls, null, 2));
  const open = calls.filter((c) => c.neverEnded);
  console.log(`${calls.length} bd calls traced; ${open.length} never ended`);
  // the backend's plumbing frames (bdBackend, bdServe, async ticks) say nothing about who asked: key on the frames beyond them
  const key = (c) => `${c.call.split(' ').slice(0, 2).join(' ')}  <-  ${c.issuedBy.filter((f) => !/bdBackend\.ts|bdServe\.ts|processTicks/.test(f)).slice(0, 4).join(' <- ')}`;
  const groups = new Map();
  for (const c of calls) groups.set(key(c), [...(groups.get(key(c)) ?? []), c]);
  for (const [k, cs] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${String(cs.length).padStart(6)} calls, ${cs.filter((c) => c.neverEnded).length} never ended: ${k}`);
  }
  for (const c of open.slice(0, 10)) {
    console.log(`\nnever ended: bd ${c.call} (started +${(c.startUs / 1e6).toFixed(2)} s, os pid ${c.pids.join(',') || '?'})\n  issued by: ${c.issuedBy.join('\n             ')}\n  under: ${c.parents.join(' < ') || '(no enclosing span)'}`);
  }
}

if (require.main === module) main();

module.exports = { readTrace, bdCalls, resolveFrame };
