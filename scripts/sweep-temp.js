#!/usr/bin/env node
'use strict';
/**
 * Lists, and with --apply deletes, the %TEMP%\bw-* folders that test, demo and harness runs left behind (bw-qtsp).
 * See docs/testing.md, "Temp workspaces".
 *
 *   node scripts/sweep-temp.js [--age <hours>; default 24] [--apply] [--root <dir>; default os.tmpdir()]
 *
 * A folder is a candidate only if nothing in it (any file or folder, links not followed) was written within the age
 * window, and its path appears in no running process's command line (a live demo's --user-data-dir, a test's
 * workspace argument). Without --apply nothing is deleted. Folders it always leaves: KEEP below.
 *
 *   sweep({ root, ageMs, now, commandLines, apply }) -> { candidates, totalBytes, deleted, failed, skipped: { recent, inUse, kept } }
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { removeDir } = require('./temp-workspace.js');

const HOUR = 3600 * 1000;
// Kept on purpose across runs: the extest storage template every driven demo copies (scripts/demo/run-extest.js).
const KEEP = new Set(['bw-extest-template']);

function parseArgs(argv) {
  const a = { ageMs: 24 * HOUR, apply: false, root: os.tmpdir() };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--apply') a.apply = true;
    else if (k === '--age') {
      const h = Number(argv[++i]);
      if (!Number.isFinite(h) || h < 0) throw new Error(`--age takes a number of hours, got ${argv[i]}`);
      a.ageMs = h * HOUR;
    } else if (k === '--root') a.root = path.resolve(argv[++i]);
    else throw new Error(`unknown argument ${k}; usage: [--age <hours>] [--apply] [--root <dir>]`);
  }
  return a;
}

/** Total file bytes and the newest mtime under `dir` (itself included); symlinks and junctions are not followed. */
function walk(dir) {
  let bytes = 0;
  let newest = 0;
  const stack = [dir];
  while (stack.length) {
    const p = stack.pop();
    let st;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue; // gone mid-walk
    }
    newest = Math.max(newest, st.mtimeMs);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      let names = [];
      try {
        names = fs.readdirSync(p);
      } catch {}
      for (const n of names) stack.push(path.join(p, n));
    } else bytes += st.size;
  }
  return { bytes, newest };
}

const norm = (p) => p.replace(/\\/g, '/').toLowerCase();

/** Whether `dir` (or a path inside it) appears in any of `commandLines`, either slash style, any case. */
function inUse(dir, commandLines) {
  const needle = norm(dir);
  for (const line of commandLines) {
    const hay = norm(line);
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
      const next = hay[i + needle.length];
      if (next === undefined || !/[a-z0-9_.-]/.test(next)) return true;
    }
  }
  return false;
}

/** Every running process's command line; throws if they cannot be read (so --apply never runs blind). */
function runningCommandLines() {
  const r =
    process.platform === 'win32'
      ? spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true })
      : spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`could not list running processes: ${r.error ? r.error.message : r.stderr}`);
  return r.stdout.split(/\r?\n/).filter((l) => l.trim() !== '');
}

function sweep({ root = os.tmpdir(), ageMs = 24 * HOUR, now = Date.now(), commandLines = runningCommandLines(), apply = false } = {}) {
  const out = { candidates: [], totalBytes: 0, deleted: [], failed: [], skipped: { recent: [], inUse: [], kept: [] } };
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (!e.name.startsWith('bw-') || !e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    if (KEEP.has(e.name)) {
      out.skipped.kept.push({ path: dir });
      continue;
    }
    const { bytes, newest } = walk(dir);
    const entry = { path: dir, bytes, ageMs: now - newest };
    if (now - newest < ageMs) out.skipped.recent.push(entry);
    else if (inUse(dir, commandLines)) out.skipped.inUse.push(entry);
    else {
      out.candidates.push(entry);
      out.totalBytes += bytes;
    }
  }
  if (apply) {
    for (const c of out.candidates) (removeDir(c.path, { warn: () => {} }) ? out.deleted : out.failed).push(c.path);
  }
  return out;
}

const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e3).toFixed(1)} kB`);

function main() {
  const args = parseArgs(process.argv.slice(2));
  const r = sweep(args);
  for (const c of r.candidates) console.log(`${fmtBytes(c.bytes).padStart(9)}  ${(c.ageMs / HOUR).toFixed(0).padStart(4)} h  ${c.path}`);
  const n = r.candidates.length;
  console.log(`\n${n} folder${n === 1 ? '' : 's'} in ${args.root} older than ${args.ageMs / HOUR} h and in no running process's command line: ${fmtBytes(r.totalBytes)}`);
  console.log(`left alone: ${r.skipped.recent.length} written within ${args.ageMs / HOUR} h, ${r.skipped.inUse.length} in use, ${r.skipped.kept.length} kept on purpose (${[...KEEP].join(', ')})`);
  if (!args.apply) {
    console.log('nothing deleted; rerun with --apply to delete them');
    return 0;
  }
  console.log(`deleted ${r.deleted.length}${r.failed.length ? `; could not delete ${r.failed.length}:\n  ${r.failed.join('\n  ')}` : ''}`);
  return r.failed.length ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}

module.exports = { sweep, parseArgs, inUse, walk, KEEP };
