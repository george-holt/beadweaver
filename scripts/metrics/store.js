#!/usr/bin/env node
'use strict';
/**
 * Bead store health (bw-wdyn, epic bw-kxaq):
 *
 *   node scripts/metrics/report.js            (or --store [repo]; `npm run metrics -- <repo>` prints it too)
 *
 * bw-vctn showed the Dolt store's size on disk and the time `dolt fsck` takes follow its commit count, not its data: a
 * store with a long history makes the backup push's pre-push integrity check time out. Three figures, so an old store
 * drifting away from a new one is seen before that:
 *   store.commits        commits in the store's history (`dolt log --oneline`, one line per commit)
 *   store.size_mb        bytes under the store directory, in MB (a plain walk, symlinks not followed)
 *   store.fsck_seconds   wall-clock seconds `dolt fsck` takes
 *
 * Read-only: only `dolt log` and `dolt fsck` are run, never a `dolt sql` (even a read-only `dolt sql` refreshes the
 * statistics directory and index caches, scripts/filter-bead-store.js). Every dolt call is bounded by a timeout
 * (STORE_TIMEOUT_S, env BW_STORE_TIMEOUT_S, default 120): a figure whose call timed out is reported as a gap with the
 * reason, except fsck, whose value is then the timeout itself (a lower bound that still breaches a lower limit).
 *
 * Thresholds: scripts/metrics/thresholds.json `store.*`, evaluated through alerts.js and merged into breaches.json by
 * report.js, so a breach reaches the session-start hook like every other.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const alerts = require('./alerts.js');
const { walkBytes } = require('./disk.js');

const KEY_COMMITS = 'store.commits';
const KEY_SIZE = 'store.size_mb';
const KEY_FSCK = 'store.fsck_seconds';
const STORE_KEYS = new Set([KEY_COMMITS, KEY_SIZE, KEY_FSCK]);
const DEFAULT_TIMEOUT_S = 120;

function timeoutS() {
  const n = Number(process.env.BW_STORE_TIMEOUT_S);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_S;
}

/** The Dolt database directory of a repo's bead store (the one holding `.dolt`), or null. `.beads/dolt/<db>` for the
 * bd server layout; `.beads/dolt` itself when that is the database. */
function storeDir(repoRoot) {
  const base = path.join(repoRoot, '.beads', 'dolt');
  let entries = [];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  // A database directory under the base wins over the base's own `.dolt`: the bd server's root has one too, with no
  // commits and no data (the live store, bw-ejdw), so measuring it reported 1 commit and 0.3 s on a 2.7 GB store.
  const db = entries.find((e) => e.isDirectory() && fs.existsSync(path.join(base, e.name, '.dolt')));
  if (db) return path.join(base, db.name);
  return fs.existsSync(path.join(base, '.dolt')) ? base : null;
}

/** Runs `dolt <args>` in `dir` bounded by `seconds`. `{ok, stdout, seconds, timedOut, error}`; `seconds` is wall-clock. */
function runDolt(dir, args, seconds) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync('dolt', args, { cwd: dir, encoding: 'utf8', timeout: seconds * 1000, maxBuffer: 1 << 28 });
  const elapsed = Number(process.hrtime.bigint() - t0) / 1e9;
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  if (r.error) return { ok: false, stdout: '', seconds: elapsed, timedOut, error: timedOut ? `did not finish within ${seconds}s` : r.error.message };
  if (r.status !== 0) return { ok: false, stdout: r.stdout || '', seconds: elapsed, timedOut: false, error: `exit ${r.status}: ${String(r.stderr || '').trim().split('\n')[0]}` };
  return { ok: true, stdout: r.stdout || '', seconds: elapsed, timedOut: false, error: null };
}

/** `{commits, sizeMb, fsckSeconds, gaps}` for the store at `dir`; a figure that could not be read is null with its reason in
 * `gaps` (keyed like the metrics). */
function collect(dir, { seconds = timeoutS() } = {}) {
  const gaps = {};
  let commits = null;
  const log = runDolt(dir, ['log', '--oneline'], seconds);
  if (log.ok) commits = log.stdout.split(/\r?\n/).filter((l) => l.trim()).length;
  else gaps[KEY_COMMITS] = `dolt log ${log.error}`;

  let sizeMb = null;
  const size = walkBytes(dir);
  if (size.bytes !== null) sizeMb = size.bytes / (1024 * 1024);
  else gaps[KEY_SIZE] = `could not read ${dir} (${size.error})`;

  let fsckSeconds = null;
  const fsck = runDolt(dir, ['fsck'], seconds);
  if (fsck.ok) fsckSeconds = fsck.seconds;
  else if (fsck.timedOut) {
    fsckSeconds = seconds;
    gaps[KEY_FSCK] = `dolt fsck ${fsck.error}; the value is the timeout, a lower bound`;
  } else gaps[KEY_FSCK] = `dolt fsck ${fsck.error}`;

  return { commits, sizeMb, fsckSeconds, gaps };
}

/** The three metrics in alerts.js's shape. A timed-out fsck keeps its (lower-bound) value so it can still breach. */
function alertMetrics(c, window = new Date().toISOString().slice(0, 10)) {
  const row = (key, label, value) => ({ key, label, window, value, gap: value === null ? c.gaps[key] || 'not collected' : null });
  return [row(KEY_COMMITS, 'store commits', c.commits), row(KEY_SIZE, 'store size (MB)', c.sizeMb), row(KEY_FSCK, 'store integrity check (s)', c.fsckSeconds)];
}

/** `{text, breaches, metrics}`: the printed section, and the breaches to merge (null when no threshold is configured). */
function storeReport(dir, thresholds, { weeksCollected = 0, seconds } = {}) {
  const lines = ['bead store'];
  if (!dir) {
    const metrics = alertMetrics({ commits: null, sizeMb: null, fsckSeconds: null, gaps: { [KEY_COMMITS]: 'no Dolt store found under .beads/dolt', [KEY_SIZE]: 'no Dolt store found under .beads/dolt', [KEY_FSCK]: 'no Dolt store found under .beads/dolt' } });
    lines.push('  no Dolt store found under .beads/dolt');
    const { text, breaches } = alerts.alertsReport(thresholds, metrics, { weeksCollected });
    return { text: lines.join('\n') + '\n' + text, breaches, metrics };
  }
  const c = collect(dir, seconds ? { seconds } : undefined);
  const fmt = (v, d) => (v === null ? 'unknown' : v.toFixed(d));
  lines.push(`  ${dir}`);
  lines.push(`  commits: ${c.commits === null ? 'unknown' : c.commits}`);
  lines.push(`  size on disk: ${fmt(c.sizeMb, 1)} MB`);
  lines.push(`  integrity-check seconds: ${fmt(c.fsckSeconds, 1)}`);
  for (const [k, g] of Object.entries(c.gaps)) lines.push(`  gap: ${k}: ${g}`);
  const metrics = alertMetrics(c);
  const { text, breaches } = alerts.alertsReport(thresholds, metrics, { weeksCollected });
  lines.push(text.trimEnd());
  return { text: lines.join('\n') + '\n', breaches, metrics, collected: c };
}

module.exports = { KEY_COMMITS, KEY_SIZE, KEY_FSCK, STORE_KEYS, DEFAULT_TIMEOUT_S, storeDir, runDolt, collect, alertMetrics, storeReport };
