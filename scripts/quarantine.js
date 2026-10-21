'use strict';
/**
 * Quarantine list for recurring test failures (bw-hgax, from bw-fgxs's test-placement decision,
 * docs/drafts/test-placement/decision.md, recommendation A step 1). test/quarantine.json lists known
 * failing tests: `{ test, tier, bead, reason? }`. Every runner still runs a quarantined test; a
 * failing title that CONTAINS an entry's `test` (substring, so one entry covers a suite's tests and an
 * e2e failure's varying message) in that entry's tier is reported as quarantined instead of failed,
 * and does not fail the run. runs.jsonl records them under `quarantined` (scripts/test-log.js).
 * An entry of the run's tier whose bead is closed fails the run, so the list cannot rot: the fix
 * landed (remove the entry) or the bead was closed without one (reopen or re-own it).
 * See docs/testing.md, "Quarantine list".
 *
 * BW_QUARANTINE_FILE overrides the list's path and BW_QUARANTINE_BEAD_STATUS (a JSON object of
 * bead id -> status) replaces the `bd show` lookup -- both exist only so a meta-test can drive a
 * runner against a fixture list without touching the live bead store.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DEFAULT_FILE = path.join(__dirname, '..', 'test', 'quarantine.json');

function listFile(env = process.env) {
  return env.BW_QUARANTINE_FILE ? path.resolve(env.BW_QUARANTINE_FILE) : DEFAULT_FILE;
}

/** The list's entries; [] when the file does not exist. Throws, naming the file, on a malformed list. */
function loadEntries(file = listFile()) {
  if (!fs.existsSync(file)) return [];
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`quarantine list ${file} is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(entries)) throw new Error(`quarantine list ${file} must be a JSON array of entries`);
  for (const e of entries) {
    for (const key of ['test', 'tier', 'bead']) {
      if (typeof e?.[key] !== 'string' || !e[key].trim()) {
        throw new Error(`quarantine list ${file}: entry ${JSON.stringify(e)} needs a non-empty "${key}"`);
      }
    }
  }
  return entries;
}

/** `npm run test:all` runs the unit and integration suites in one tier named "all". */
function appliesTo(entry, tier) {
  return entry.tier === tier || (tier === 'all' && (entry.tier === 'unit' || entry.tier === 'integration'));
}

/** Splits a run's failing titles into still-failing and quarantined (`{ test: <title>, bead }`). */
function partition(tier, failingTests, entries) {
  const failing = [];
  const quarantined = [];
  for (const title of failingTests) {
    const entry = entries.find((e) => appliesTo(e, tier) && title.includes(e.test));
    if (entry) quarantined.push({ test: title, bead: entry.bead });
    else failing.push(title);
  }
  return { failing, quarantined };
}

/**
 * bead id -> status, from BW_QUARANTINE_BEAD_STATUS or `bd show <ids> --json`. An empty Map when bd
 * cannot answer (not installed, as on CI; no bead store): the closed-bead check is then skipped with a
 * warning rather than failing a run for a reason that has nothing to do with its tests.
 */
function beadStatuses(ids, { cwd = path.join(__dirname, '..'), env = process.env, log = console } = {}) {
  if (env.BW_QUARANTINE_BEAD_STATUS) return new Map(Object.entries(JSON.parse(env.BW_QUARANTINE_BEAD_STATUS)));
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  try {
    // seed-bw-demo.js's BD: on Windows the real bd.exe behind npm's bd.cmd shim, which execFileSync cannot start.
    const out = execFileSync(env.BW_BD_BIN || require('./seed-bw-demo.js').BD, ['show', ...unique, '--json'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
    return new Map(JSON.parse(out).map((b) => [b.id, b.status]));
  } catch (e) {
    log.warn(`quarantine: could not read bead status (${e.message.split('\n')[0]}); closed-bead check skipped`);
    return new Map();
  }
}

/** Entries of `tier` whose bead's status is "closed". An unknown status is not closed. */
function closedEntries(tier, entries, statuses) {
  return entries.filter((e) => appliesTo(e, tier) && statuses.get(e.bead) === 'closed');
}

/**
 * The run's final exit status, from the runner's own `status` and the run line scripts/test-log.js's
 * appendRun returned or wrote (`line.failed` already excludes quarantined failures). Prints the
 * quarantined failures with their beads, and every closed-bead entry, which fails the run. A non-zero
 * status becomes 0 only when the line shows the run's failures were all quarantined; with no line
 * (the runner died before its summary) it stands.
 */
function settle({ tier, status, line, entries, statuses, cwd, log = console }) {
  let list = entries;
  if (!list) {
    try {
      list = loadEntries();
    } catch (e) {
      log.error(e.message);
      return 1;
    }
  }
  const quarantined = line?.quarantined ?? [];
  if (quarantined.length) {
    log.log(`quarantined: ${quarantined.length} known failure(s), not failing the run (test/quarantine.json):`);
    for (const q of quarantined) log.log(`  ${q.test}  [${q.bead}]`);
  }
  let result = status;
  if (result !== 0 && line && line.failed === 0 && quarantined.length > 0) result = 0;
  const own = list.filter((e) => appliesTo(e, tier));
  const closed = closedEntries(tier, own, statuses ?? beadStatuses(own.map((e) => e.bead), { cwd, log }));
  for (const e of closed) {
    log.error(`quarantine entry "${e.test}" (${e.tier}) names ${e.bead}, which is closed: remove the entry if the fix landed, or give it an open bead`);
  }
  if (closed.length) result = result || 1;
  return result;
}

/** The run line a child runner wrote to `file` (BW_RUN_RESULT_FILE), or undefined if it wrote none. */
function readResultFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

module.exports = { DEFAULT_FILE, listFile, loadEntries, appliesTo, partition, beadStatuses, closedEntries, settle, readResultFile };
