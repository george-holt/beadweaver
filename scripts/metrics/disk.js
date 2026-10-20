#!/usr/bin/env node
'use strict';
/**
 * Disk footprint (bw-ezas, epic bw-zttx): nothing warned before a developer's drive filled up
 * (docs/design/delivery-metrics.md "Disk" has the full list of locations and the baseline that
 * motivated this). `npm run metrics -- --disk` prints free space on the project's drive and the
 * size and bead-worktree breakdown of every location named there; `alertMetrics()` feeds the same
 * three numbers through the existing thresholds/breaches pipeline (scripts/metrics/alerts.js) that
 * the AI-agent metrics already use.
 *
 * Sizing (`sizeOf`): `robocopy <dir> <unused> /L /S /E /NJH /NFL /NDL /BYTES /XJ` on Windows --
 * list-only (nothing is ever copied or deleted), multithreaded internally, fast enough to walk this
 * project's ~100GB footprint well inside AC4's 3-minute budget; `walkBytes()` (a plain recursive
 * `fs.readdirSync`/`fs.statSync` walk) elsewhere, and as the fallback robocopy itself exercises when
 * it is missing or errors. Both skip a symlink or junction without following it or counting its
 * size -- a worktree's own `.vscode-test` junction into the main checkout (bw-ncrj) is never added
 * on top of the main `.vscode-test` location this report already counts, and neither walk can loop
 * forever down a cyclic link. Only `walkBytes()` runs in `npm run test:scripts` (CI is Linux); a
 * fixture tree with a junction, measured both ways, confirmed the two agree (see disk.test.js).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { defaultHome } = require('./frame.js');

/** A closed bead's worktree still on disk this long after close is a leak (AC2): nothing retires
 * it automatically for a bead merged outside the kit's own claim-time sweep (bd-retire-workspaces.js),
 * or one a human is still poking at just after merge -- 24h gives that a wide margin. */
const LEAK_AGE_MS = 24 * 60 * 60 * 1000;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------------------
// Sizing.
// ---------------------------------------------------------------------------

/** Total bytes under `dir` via `robocopy /L`, or `null` if robocopy is missing, errors (status >=
 * 8 is a real robocopy failure; 0-7 are its own "success" bit flags), or its summary line can't be
 * parsed -- the caller falls back to `walkBytes()` either way, so a gap is never reported just
 * because this fast path didn't apply. The destination is a path robocopy never actually creates
 * or writes to under `/L`. */
function robocopyBytes(dir) {
  const dest = path.join(os.tmpdir(), `bw-disk-rc-${process.pid}-${Date.now()}`);
  let r;
  try {
    r = spawnSync('robocopy', [dir, dest, '/L', '/S', '/E', '/NJH', '/NFL', '/NDL', '/BYTES', '/XJ'], { encoding: 'utf8' });
  } catch {
    return null;
  }
  if (!r || r.error || r.status === null || r.status >= 8) return null;
  const m = /Bytes\s*:\s*(\d+)/.exec(r.stdout || '');
  return m ? Number(m[1]) : null;
}

/** Recursive size in bytes of real files under `dir`; a symlink or junction entry is skipped, never
 * followed and never added in. `{bytes: null, error}` when `dir` itself can't be read (missing,
 * permission denied) -- a read failure on an entry found deeper in the walk is skipped instead of
 * aborting the whole thing, same as a tool like `du` would. */
function walkBytes(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return { bytes: null, error: e.code || String(e.message) };
  }
  let bytes = 0;
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const sub = walkBytes(p);
      if (sub.bytes !== null) bytes += sub.bytes;
    } else {
      try {
        bytes += fs.statSync(p).size;
      } catch {
        /* vanished mid-walk; skip */
      }
    }
  }
  return { bytes, error: null };
}

/** `{bytes, error}` for everything under `dir` -- robocopy when it can run (Windows only), else
 * the plain walk. */
function sizeOf(dir) {
  if (process.platform === 'win32') {
    const fast = robocopyBytes(dir);
    if (fast !== null) return { bytes: fast, error: null };
  }
  return walkBytes(dir);
}

/** Free/total bytes for the drive holding `dir`. `fs.statfsSync` isn't available on every
 * platform/Node build; a throw there is a gap, not a crash. */
function freeSpace(dir) {
  try {
    const st = fs.statfsSync(dir);
    const totalBytes = st.blocks * st.bsize;
    const freeBytes = st.bavail * st.bsize;
    return { totalBytes, freeBytes, freePct: totalBytes > 0 ? (100 * freeBytes) / totalBytes : null, error: null };
  } catch (e) {
    return { totalBytes: null, freeBytes: null, freePct: null, error: e.code || String(e.message) };
  }
}

// ---------------------------------------------------------------------------
// Locations (docs/design/delivery-metrics.md "Disk" has the full list and the Why per location).
// ---------------------------------------------------------------------------

/** `ctx = {repoRoot, home, tmp, demoDir, claudeHome}` (`home`, `demoDir` and `claudeHome` fall
 * back to the real conventions -- `frame.defaultHome()`, `bw-demo` as a sibling of `repoRoot`
 * (docs/testing.md), and `os.homedir()` -- when not given, so a caller only has to override what a
 * test actually needs to point elsewhere). A `kind: 'glob'` location's `dir` is a parent
 * enumerated one immediate subdirectory at a time (each measured and summed); a `kind: 'single'`
 * location's `dir` is measured directly. */
function locations(ctx = {}) {
  const repoRoot = ctx.repoRoot || process.cwd();
  const home = ctx.home || defaultHome();
  const tmp = ctx.tmp || os.tmpdir();
  const demoDir = ctx.demoDir || path.join(path.dirname(repoRoot), 'bw-demo');
  const claudeHome = ctx.claudeHome || os.homedir();
  return [
    {
      key: 'temp_bw', label: '%TEMP%\\bw-*', kind: 'glob', dir: tmp, match: (n) => n.startsWith('bw-'),
      definition: 'temp folders named bw-* left by sealed test/session runs (leak fixed by bw-qtsp)',
    },
    {
      key: 'worktrees', label: 'bead worktrees', kind: 'glob', dir: path.join(repoRoot, '.beads', 'worktrees'), match: () => true,
      definition: 'one folder per bead branch under .beads/worktrees (src/dispatch/beadWorkspaces.ts)',
    },
    {
      key: 'tts_venv', label: '~/.beadweaver/tts-venv', kind: 'single', dir: path.join(home, 'tts-venv'),
      definition: 'the promo narration venv (epic bw-vzhd)',
    },
    {
      key: 'claude_projects', label: '~/.claude/projects', kind: 'glob', dir: path.join(claudeHome, '.claude', 'projects'), match: () => true,
      definition: 'Claude Code transcript projects, including clean-install harness folders',
    },
    {
      key: 'vscode_test', label: 'main .vscode-test', kind: 'single', dir: path.join(repoRoot, '.vscode-test'),
      definition: "npm test's downloaded VS Code binaries, in the main checkout",
    },
    {
      key: 'temp_claude', label: '%TEMP%\\claude', kind: 'single', dir: path.join(tmp, 'claude'),
      definition: 'Claude Code scratchpads',
    },
    {
      key: 'vscode_test_cache', label: '~/.beadweaver/vscode-test-cache', kind: 'single', dir: path.join(home, 'vscode-test-cache'),
      definition: 'cached VS Code downloads for demo/extest runs',
    },
    {
      key: 'node_modules', label: 'main node_modules', kind: 'single', dir: path.join(repoRoot, 'node_modules'),
      definition: "the main checkout's own dependencies",
    },
    {
      key: 'git', label: '.git', kind: 'single', dir: path.join(repoRoot, '.git'),
      definition: "the main checkout's git object store",
    },
    {
      key: 'bw_demo', label: 'bw-demo', kind: 'single', dir: demoDir,
      definition: 'the manual test workspace, a sibling directory (docs/testing.md)',
    },
    {
      key: 'docs_demos', label: 'docs/demos', kind: 'single', dir: path.join(repoRoot, 'docs', 'demos'),
      definition: 'committed demo screenshots/recordings',
    },
  ];
}

/** One location, measured: adds `bytes`, `count` (immediate entries for a glob location; 1 or 0 --
 * present or absent -- for a single one), `gap` (why `bytes` is null, or why some of a glob's
 * entries are missing from it -- never silently folded into a smaller total) and, for a glob
 * location, `items` (`[{name, path, bytes, error}]`, one per matched entry). */
function measureLocation(loc) {
  if (loc.kind === 'single') {
    if (!fs.existsSync(loc.dir)) return { ...loc, bytes: null, count: 0, gap: `${loc.dir} does not exist` };
    const { bytes, error } = sizeOf(loc.dir);
    return { ...loc, bytes, count: bytes === null ? 0 : 1, gap: error ? `could not read ${loc.dir} (${error})` : null };
  }
  let entries;
  try {
    entries = fs.readdirSync(loc.dir, { withFileTypes: true });
  } catch (e) {
    return { ...loc, bytes: null, count: null, items: [], gap: `${loc.dir} does not exist or could not be read (${e.code || e.message})` };
  }
  const items = entries
    .filter((ent) => ent.isDirectory() && loc.match(ent.name))
    .map((ent) => {
      const p = path.join(loc.dir, ent.name);
      const { bytes, error } = sizeOf(p);
      return { name: ent.name, path: p, bytes, error };
    });
  const unreadable = items.filter((i) => i.error);
  const bytes = sum(items.map((i) => i.bytes || 0));
  return {
    ...loc,
    bytes,
    count: items.length,
    items,
    gap: unreadable.length ? `${unreadable.length} of ${items.length} entries under ${loc.dir} could not be read (${unreadable.map((i) => i.name).join(', ')})` : null,
  };
}

// ---------------------------------------------------------------------------
// Worktrees by bead status, and the leak list (AC2).
// ---------------------------------------------------------------------------

/** `items` (a measured 'worktrees' location's own `items`) split by the bead each worktree
 * belongs to -- the worktree's directory name is the bead id, by convention
 * (src/dispatch/beadWorkspaces.ts), so no git or bd call is needed here to make the link; a name
 * matching no bead in `beadsById` (a `Map(id -> {status, closed_at})`, built by the caller from
 * `bd list --all --json`) is grouped under `'no bead'`. `leaks`: ids of closed-bead worktrees whose
 * bead has been closed more than 24h (by its own `closed_at`, not the folder's mtime -- a folder's
 * mtime moves for reasons that have nothing to do with being a leak, e.g. `npm ci` inside it). */
function worktreeBreakdown(items, beadsById, now = Date.now()) {
  const byStatus = new Map();
  const leaks = [];
  for (const item of items || []) {
    const bead = beadsById.get(item.name);
    const status = bead ? bead.status : 'no bead';
    byStatus.set(status, (byStatus.get(status) || []).concat(item));
    if (bead && bead.status === 'closed' && bead.closed_at) {
      const ageMs = now - Date.parse(bead.closed_at);
      if (!Number.isNaN(ageMs) && ageMs > LEAK_AGE_MS) leaks.push(item.name);
    }
  }
  const byStatusOut = {};
  for (const [status, its] of byStatus) byStatusOut[status] = { count: its.length, bytes: sum(its.map((i) => i.bytes || 0)) };
  return { byStatus: byStatusOut, leaks: leaks.sort() };
}

// ---------------------------------------------------------------------------
// Report, alert metrics, rendering.
// ---------------------------------------------------------------------------

/** `ctx = {repoRoot, home, tmp, demoDir, beadsById, now}` -- `beadsById` defaults to an empty Map
 * (every worktree then reports as 'no bead') and `now` to `Date.now()`; this module never calls
 * `bd` or `git` itself, so a caller (report.js's CLI glue, or a test) supplies both. */
function report(ctx = {}) {
  const { beadsById = new Map(), now = Date.now() } = ctx;
  const locs = locations(ctx);
  const measured = locs.map(measureLocation);
  const worktreeLoc = measured.find((m) => m.key === 'worktrees');
  const worktrees = worktreeBreakdown(worktreeLoc && worktreeLoc.items, beadsById, now);
  const free = freeSpace(ctx.repoRoot || process.cwd());
  return { locations: measured, worktrees, free };
}

/** This run's disk metrics in scripts/metrics/alerts.js's shape ({key, label, window, value,
 * gap}) -- the keys a human can set in thresholds.json (docs/design/delivery-metrics.md "Disk").
 * `disk.temp_bw_bytes` ships with no default bound: the size worth alerting on is this developer's
 * own call, not something a baseline run can set for them (unlike free space and leaked worktrees,
 * where the bound at hand simply follows from what "a leak" or "nearly full" mean). */
function alertMetrics(data, now = new Date()) {
  const window = now.toISOString().slice(0, 10);
  const tempBw = data.locations.find((l) => l.key === 'temp_bw');
  return [
    { key: 'disk.free_pct', label: 'free space', window, value: data.free.freePct, gap: data.free.error ? `could not read free space (${data.free.error})` : null },
    { key: 'disk.leaked_worktrees', label: 'leaked worktrees', window, value: data.worktrees.leaks.length, gap: null },
    { key: 'disk.temp_bw_bytes', label: '%TEMP%\\bw-* size', window, value: tempBw ? tempBw.bytes : null, gap: tempBw && tempBw.gap ? tempBw.gap : null },
  ];
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
function fmtBytes(n) {
  if (n === null || n === undefined) return 'unknown';
  let v = n;
  let i = 0;
  while (Math.abs(v) >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${UNITS[i]}`;
}

/** The `--disk` report text: free space, then every location with its size, count, definition and
 * any gap, with the worktree location also broken down by bead status and its leak list. */
function render(data) {
  const lines = [];
  const { free } = data;
  lines.push(
    free.error || free.freePct === null
      ? `free space: unknown${free.error ? ` (${free.error})` : ''}`
      : `free space: ${fmtBytes(free.freeBytes)} of ${fmtBytes(free.totalBytes)} (${free.freePct.toFixed(1)}%)`,
  );
  for (const loc of data.locations) {
    lines.push('');
    lines.push(`${loc.label}: ${loc.gap && loc.bytes === null ? 'unknown' : fmtBytes(loc.bytes)}, ${loc.count === null ? 'unknown' : loc.count} folder(s)`);
    lines.push(`  definition: ${loc.definition}`);
    if (loc.gap) lines.push(`  gap: ${loc.gap}`);
    if (loc.key === 'worktrees') {
      for (const status of Object.keys(data.worktrees.byStatus).sort()) {
        const { count, bytes } = data.worktrees.byStatus[status];
        lines.push(`    ${status}: ${count} (${fmtBytes(bytes)})`);
      }
      if (data.worktrees.leaks.length) {
        lines.push(`  leak: closed-bead worktree(s) still on disk >24h after close: ${data.worktrees.leaks.join(', ')}`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

module.exports = {
  LEAK_AGE_MS,
  sizeOf,
  walkBytes,
  robocopyBytes,
  freeSpace,
  locations,
  measureLocation,
  worktreeBreakdown,
  report,
  alertMetrics,
  fmtBytes,
  render,
};
