#!/usr/bin/env node
'use strict';
/**
 * Validates docs/metrics/backfill/bug-attribution.jsonl (bw-fukq) against the live bead store:
 * every row has the right shape, every bug in the store has exactly one row, and every
 * `caused_by` names a bead that actually exists.
 *
 *   node scripts/metrics/backfill/check-attribution.js             validate only (exit 0/1)
 *   node scripts/metrics/backfill/check-attribution.js --apply     after a human has reviewed
 *     docs/metrics/backfill/review.md: also writes each row's non-null caused_by to that bug's
 *     caused_by metadata (bd update --set-metadata), then reads every write back with
 *     `bd show --json` to confirm it stuck.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CONFIDENCES = new Set(['high', 'medium', 'low', 'none']);
const ID_RE = /^bw-[a-z0-9]{3,6}(?:\.\d+)*$/;
const FILE = path.join(__dirname, '..', '..', '..', 'docs', 'metrics', 'backfill', 'bug-attribution.jsonl');

function parseRows(text) {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch (e) {
        throw new Error(`line ${i + 1}: invalid JSON (${e.message})`);
      }
    });
}

/** Shape errors only; does not touch the store. One string per problem, empty when valid. */
function validateSchema(rows) {
  const errors = [];
  rows.forEach((r, i) => {
    const where = `row ${i + 1} (${r && r.bug})`;
    if (!r || typeof r.bug !== 'string' || !ID_RE.test(r.bug)) errors.push(`${where}: "bug" must be a bead id`);
    if (!(r.caused_by === null || (typeof r.caused_by === 'string' && ID_RE.test(r.caused_by)))) errors.push(`${where}: "caused_by" must be a bead id or null`);
    if (!CONFIDENCES.has(r.confidence)) errors.push(`${where}: "confidence" must be one of ${[...CONFIDENCES].join('|')}`);
    if (!(r.found_after_landing === true || r.found_after_landing === false || r.found_after_landing === null)) errors.push(`${where}: "found_after_landing" must be a boolean or null`);
    if (typeof r.reason !== 'string' || r.reason.trim() === '') errors.push(`${where}: "reason" must be a non-empty string`);
  });
  return errors;
}

/** Every bug id in the store has exactly one row, and no row names a bug that is not in the store. */
function checkCoverage(rows, bugIds) {
  const errors = [];
  const counts = new Map();
  for (const r of rows) counts.set(r.bug, (counts.get(r.bug) || 0) + 1);
  for (const id of bugIds) {
    const n = counts.get(id) || 0;
    if (n === 0) errors.push(`missing row for bug ${id}`);
    else if (n > 1) errors.push(`bug ${id} has ${n} rows, expected 1`);
  }
  const bugSet = new Set(bugIds);
  for (const r of rows) if (!bugSet.has(r.bug)) errors.push(`row for ${r.bug} does not name a bug currently in the store`);
  return errors;
}

/** Every non-null caused_by names a bead that exists (of any type). */
function checkCausedByExists(rows, allIds) {
  const set = new Set(allIds);
  const errors = [];
  for (const r of rows) {
    if (r.caused_by !== null && !set.has(r.caused_by)) errors.push(`${r.bug}: caused_by ${r.caused_by} is not an existing bead`);
  }
  return errors;
}

const MAX_BUFFER = 64 * 1024 * 1024;

function bd(args) {
  // bd is a .cmd shim on Windows; args are fixed words or ids from the store, never free text.
  const r = spawnSync('bd', args, { encoding: 'utf8', maxBuffer: MAX_BUFFER, shell: process.platform === 'win32' });
  return r;
}

function bdJson(args) {
  const r = bd(args);
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed (exit ${r.status}):\n${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout);
}

function validateAgainstStore(rows) {
  const bugs = bdJson(['list', '--type', 'bug', '--all', '-n', '0', '--json', '--brief']);
  const all = bdJson(['list', '--all', '-n', '0', '--json', '--brief']);
  return [...checkCoverage(rows, bugs.map((b) => b.id)), ...checkCausedByExists(rows, all.map((b) => b.id))];
}

/** Writes caused_by metadata for every row with one, reading each write back. Returns {applied, failed: [{bug, error}]}. */
function apply(rows) {
  const toApply = rows.filter((r) => r.caused_by !== null);
  let applied = 0;
  const failed = [];
  for (const r of toApply) {
    const up = bd(['update', r.bug, '--set-metadata', `caused_by=${r.caused_by}`]);
    if (up.status !== 0) {
      failed.push({ bug: r.bug, error: (up.stderr || up.stdout || '').trim() });
      continue;
    }
    let readBack;
    try {
      readBack = bdJson(['show', r.bug, '--json'])[0];
    } catch (e) {
      failed.push({ bug: r.bug, error: e.message });
      continue;
    }
    if (!readBack || !readBack.metadata || readBack.metadata.caused_by !== r.caused_by) {
      failed.push({ bug: r.bug, error: `read-back metadata.caused_by was ${JSON.stringify(readBack && readBack.metadata && readBack.metadata.caused_by)}, expected ${r.caused_by}` });
      continue;
    }
    applied++;
  }
  return { applied, failed, skipped: rows.length - toApply.length };
}

if (require.main === module) {
  const rows = parseRows(fs.readFileSync(FILE, 'utf8'));
  const schemaErrors = validateSchema(rows);
  if (schemaErrors.length) {
    console.error(`schema invalid (${schemaErrors.length}):\n  ${schemaErrors.join('\n  ')}`);
    process.exit(1);
  }
  const storeErrors = validateAgainstStore(rows);
  if (storeErrors.length) {
    console.error(`store validation failed (${storeErrors.length}):\n  ${storeErrors.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`schema valid: ${rows.length} rows, every bug in the store covered, every caused_by an existing bead`);
  if (process.argv.includes('--apply')) {
    const result = apply(rows);
    console.log(`applied caused_by metadata to ${result.applied} bug(s), skipped ${result.skipped} with no caused_by, ${result.failed.length} failed`);
    if (result.failed.length) {
      console.error(result.failed.map((f) => `  ${f.bug}: ${f.error}`).join('\n'));
      process.exit(1);
    }
  }
}

module.exports = { parseRows, validateSchema, checkCoverage, checkCausedByExists, apply };
