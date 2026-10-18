#!/usr/bin/env node
'use strict';
/**
 * Report frame (bw-mjrs, epic bw-zttx): the honesty layer every delivery metric prints through --
 * a row carries its value, sample size, window, a one-line definition and its data gaps; a metric
 * with a speed/quality counterpart (`pairKey`) renders directly beside it; a value backed by too few
 * samples (n < 5) prints the raw count instead of a percentage, so a small sample never masquerades
 * as a rate.
 *
 * Freezing: a completed ISO week's rows, once written to the local snapshot
 * (`~/.beadweaver/metrics/delivery-weekly.jsonl`, or `BEADWEAVER_HOME`'s), are never recomputed --
 * a later call with a changed definition or value for the same week+key is a no-op, so a past number
 * cannot drift silently; the definition version it froze under is kept forever alongside it.
 * `checkpoint()` copies frozen weeks into a git-tracked file (`docs/metrics/delivery-weeks.jsonl`),
 * appending only what is missing there and never rewriting a line already committed, so a later
 * change to a frozen number shows up as a git diff, not a silent rewrite.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NO_DATA = 'no data';
const MIN_N_FOR_RATE = 5;

/** `BEADWEAVER_HOME`, else `~/.beadweaver` -- same convention as scripts/metrics/guards.js. */
function defaultHome() {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

function snapshotPath(home) {
  return path.join(home, 'metrics', 'delivery-weekly.jsonl');
}

// ---------------------------------------------------------------------------
// Rendering: one row = value, n, window, definition, gaps; pairs render adjacent.
// ---------------------------------------------------------------------------

/** The display text for a row's value: "no data" when there is none, a raw count ("num/of") in
 * place of a percentage when n < 5, else the formatted value for the row's kind. */
function formatValue(r) {
  if (r.value === null || r.value === undefined) return NO_DATA;
  switch (r.kind) {
    case 'percent':
      if (typeof r.n === 'number' && r.n < MIN_N_FOR_RATE && typeof r.count === 'number' && typeof r.of === 'number') {
        return `${r.count}/${r.of}`;
      }
      return `${Math.round(r.value)}%`;
    case 'duration':
      return `${r.value}h`;
    case 'number':
      return typeof r.decimals === 'number' ? r.value.toFixed(r.decimals) : String(r.value);
    case 'count':
    case 'raw':
    default:
      return String(r.value);
  }
}

/** One row, rendered as its value line plus a definition line and one line per gap. */
function renderRow(r) {
  const lines = [`${r.label}: ${formatValue(r)} (n=${r.n ?? NO_DATA}, ${r.window})`];
  lines.push(`  definition: ${r.definition}`);
  for (const gap of r.gaps || []) lines.push(`  gap: ${gap}`);
  return lines.join('\n');
}

/** Every row, each paired metric (`pairKey` naming another row's `key`) rendered directly after the
 * row that names it, never printed twice. */
function renderFrame(rows) {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const paired = new Set();
  const blocks = [];
  for (const r of rows) {
    if (paired.has(r.key)) continue;
    blocks.push(renderRow(r));
    if (r.pairKey && byKey.has(r.pairKey) && !paired.has(r.pairKey) && r.pairKey !== r.key) {
      blocks.push(renderRow(byKey.get(r.pairKey)));
      paired.add(r.pairKey);
    }
  }
  return blocks.join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------
// ISO week helpers (window identity for freezing).
// ---------------------------------------------------------------------------

/** ISO-8601 week of an instant, "YYYY-Www" (UTC) -- same definition as scripts/metrics/report.js. */
function isoWeek(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const year = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The instant (UTC) a "YYYY-Www" ISO week ends, or null if `weekStr` is not that shape. */
function weekEnd(weekStr) {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekStr);
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7; // Monday = 0
  const week1Monday = jan4.getTime() - jan4Day * 86400000;
  const monday = week1Monday + (week - 1) * 7 * 86400000;
  return new Date(monday + 6 * 86400000 + 86399999); // end of the week's Sunday, UTC
}

/** Whether `weekStr` ("YYYY-Www") has already ended as of `now`. */
function isCompletedWeek(weekStr, now = new Date()) {
  const end = weekEnd(weekStr);
  return end !== null && end.getTime() < now.getTime();
}

// ---------------------------------------------------------------------------
// Freezing: completed weeks, written once, never recomputed.
// ---------------------------------------------------------------------------

const freezeKey = (week, key) => `${week}\t${key}`;

function readFrozen(home) {
  let text;
  try {
    text = fs.readFileSync(snapshotPath(home), 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return rows;
}

/** Freezes every row of `rows` whose window is a completed ISO week, into `home`'s snapshot, under
 * `definitionVersion`. A (week, key) already present in the snapshot is left exactly as it was --
 * this call will not overwrite its value, count or definition version, however `rows` or
 * `definitionVersion` have changed since. Returns {file, added}. */
function freezeWeek(home, rows, definitionVersion, { now = new Date() } = {}) {
  const existing = readFrozen(home);
  const existingKeys = new Set(existing.map((r) => freezeKey(r.week, r.key)));
  const toFreeze = (rows || []).filter((r) => isCompletedWeek(r.window, now) && !existingKeys.has(freezeKey(r.window, r.key)));
  const file = snapshotPath(home);
  if (!toFreeze.length) return { file, added: 0 };
  const newRecords = toFreeze.map((r) => ({
    week: r.window,
    key: r.key,
    kind: r.kind,
    value: r.value ?? null,
    count: typeof r.count === 'number' ? r.count : null,
    of: typeof r.of === 'number' ? r.of : null,
    n: typeof r.n === 'number' ? r.n : null,
    definition_version: definitionVersion,
    frozen_at: now.toISOString(),
  }));
  const merged = existing.concat(newRecords).sort((a, b) => freezeKey(a.week, a.key).localeCompare(freezeKey(b.week, b.key)));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, merged.map((r) => JSON.stringify(r)).join('\n') + (merged.length ? '\n' : ''));
  return { file, added: newRecords.length };
}

// ---------------------------------------------------------------------------
// Checkpoint: copy frozen weeks into a git-tracked file, append-only.
// ---------------------------------------------------------------------------

function readJsonlFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { text: '', rows: [] };
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return { text, rows };
}

/** Appends to `docsFile` every row of `home`'s frozen-week snapshot that it does not already carry
 * (by week+key); every line already in `docsFile` is left byte-for-byte unchanged. Returns
 * {file, added}. */
function checkpoint(home, docsFile) {
  const frozen = readFrozen(home);
  const { text: existingText, rows: existingRows } = readJsonlFile(docsFile);
  const existingKeys = new Set(existingRows.map((r) => freezeKey(r.week, r.key)));
  const missing = frozen
    .filter((r) => !existingKeys.has(freezeKey(r.week, r.key)))
    .sort((a, b) => freezeKey(a.week, a.key).localeCompare(freezeKey(b.week, b.key)));
  if (!missing.length) return { file: docsFile, added: 0 };
  const prefix = existingText && !existingText.endsWith('\n') ? existingText + '\n' : existingText;
  const newText = prefix + missing.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.mkdirSync(path.dirname(docsFile), { recursive: true });
  fs.writeFileSync(docsFile, newText);
  return { file: docsFile, added: missing.length };
}

module.exports = {
  NO_DATA,
  MIN_N_FOR_RATE,
  defaultHome,
  snapshotPath,
  formatValue,
  renderRow,
  renderFrame,
  isoWeek,
  weekEnd,
  isCompletedWeek,
  readFrozen,
  freezeWeek,
  checkpoint,
};
