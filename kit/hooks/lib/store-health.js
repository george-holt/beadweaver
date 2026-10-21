'use strict';

/*
 * Bead store health (bw-tcdq): the checks the 2026-10-19 incident lacked. The
 * repo's Dolt database directory (.beads/dolt/beadweaver) vanished; the
 * restarted server served an empty root repo, every bd call failed with
 * `database "beadweaver" not found`, and nothing said "the database is gone,
 * here is how to restore it" -- or, in embedded mode, bd reads a removed
 * database back as an empty store with exit 0 (reproduced on bd 1.3.1), which
 * is worse: nothing fails at all.
 *
 *   databaseCheck(whereOut)   -- is the database bd will open there on disk?
 *   emptyStoreCheck(...)      -- or was it re-created empty (embedded bd does)?
 *   classifyStoreError(text)  -- bd's "database missing" vs "server down"
 *   keepServerLog(log, dir)   -- copy the Dolt server log aside, a generation
 *                                per server start, so a restart cannot erase
 *                                the history that explains an incident
 *
 * Runbook: docs/runbooks/bead-store-recovery.md (the steps RECOVERY names).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// How much of the log's start identifies its generation: past the first line, which a restart on the
// same port repeats verbatim, into the timestamped lines that follow it.
const HEAD_BYTES = 4096;

const RECOVERY =
  'Recover: (1) copy .beads/issues.jsonl aside -- it can hold writes newer than the restore point; ' +
  '(2) `bd bootstrap --dry-run` to see the plan, then `bd bootstrap --yes` to clone the store back from ' +
  'the Dolt remote (refs/dolt/data); (3) compare `bd count` with the copy; (4) `bd import <the copy>` ' +
  're-applies the rows newer than the restore point (import skips rows that are not newer).';

/*
 * The directory of the database bd will open, from `bd where`'s output
 * ("<.beads>\n  database: <data dir>") and that workspace's metadata.json
 * (`dolt_database`). Returns { missing, dir, database } or null when the
 * answer is unknown (no data-dir line, no database name, a remote server) --
 * unknown is never reported as missing.
 */
function databaseCheck(whereOut) {
  const lines = String(whereOut || '').split(/\r?\n/);
  const beadsDir = (lines[0] || '').trim();
  const dataLine = lines.find((l) => /^\s*database:\s*/.test(l));
  if (!beadsDir || !dataLine) return null;
  const dataDir = dataLine.replace(/^\s*database:\s*/, '').trim();
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(beadsDir, 'metadata.json'), 'utf8'));
  } catch {
    return null;
  }
  // An external server's data directory is not on this machine to check.
  if (!meta || typeof meta.dolt_database !== 'string' || !meta.dolt_database || meta.dolt_server_host) return null;
  const dir = path.join(dataDir, meta.dolt_database);
  return { missing: !fs.existsSync(dir), dir, database: meta.dolt_database };
}

/* Non-blank lines of the passive JSONL export bd keeps beside the store (export.auto), or 0. */
function exportRows(beadsDir) {
  try {
    return fs
      .readFileSync(path.join(beadsDir, 'issues.jsonl'), 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim()).length;
  } catch {
    return 0;
  }
}

/*
 * The other half of "missing": embedded bd re-creates a removed database as
 * an EMPTY one on its next call (reproduced, bd 1.3.1), after which the
 * directory exists again. An empty store beside an export that still holds
 * rows is that state. `countOut` is `bd count --json`'s stdout. Returns
 * { exportRows } or null.
 */
function emptyStoreCheck(beadsDir, countOut) {
  let count;
  try {
    count = JSON.parse(countOut).count;
  } catch {
    return null;
  }
  const rows = exportRows(beadsDir);
  return count === 0 && rows > 0 ? { exportRows: rows } : null;
}

/*
 * Copy the export aside before a write to the empty store re-exports over it:
 * on 2026-10-19 it was the only copy holding the newest writes. Returns the
 * copy's path, or null.
 */
function preserveExport(beadsDir, archiveDir) {
  try {
    fs.mkdirSync(archiveDir, { recursive: true });
    const copy = path.join(archiveDir, `issues.${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    fs.copyFileSync(path.join(beadsDir, 'issues.jsonl'), copy);
    return copy;
  } catch {
    return null;
  }
}

function emptyStoreWarning(check, copy) {
  return (
    `Bead store warning: bd reads this project's store as EMPTY (0 issues) while .beads/issues.jsonl still holds ` +
    `${check.exportRows} rows -- the database was most likely removed and silently re-created. Do not write to ` +
    `the store until it is restored: a write re-exports the empty store over issues.jsonl. ` +
    (copy ? `The export was copied to ${copy}. ` : '') +
    RECOVERY
  );
}

/* bd's wording (bd 1.3.1, reproduced in a scratch store): 'database-missing', 'unreachable' or null. */
function classifyStoreError(text) {
  const t = String(text || '');
  if (/database "[^"]*" not found/i.test(t)) return 'database-missing';
  if (/Dolt server unreachable|connection refused|actively refused|i\/o timeout/i.test(t)) return 'unreachable';
  return null;
}

/* The warning both hooks give for a missing database, naming where it should be and how to restore it. */
function missingDatabaseWarning(check) {
  return (
    `Bead store warning: the Dolt database "${check.database}" is MISSING (${check.dir} does not exist). ` +
    'This is not "server down": bd will read an empty store or fail every call with ' +
    `database "${check.database}" not found, until it is restored. ${RECOVERY}`
  );
}

/*
 * Copy the Dolt server log into `archiveDir`, one file per server start, so a
 * truncating restart cannot take the pre-restart history with it. bd 1.3.1
 * appended across an auto-restart of a per-repo server in a scratch store,
 * but the 2026-10-19 live log held only the post-restart start, so this does
 * not rely on either. A new generation is a log that shrank below what was
 * archived or whose first bytes no longer match. Only the new tail is
 * appended, so calling this on every Stop costs a stat and a small read.
 * Keeps the newest `keep` generations. Best effort: returns false on any
 * error, never throws. Residual: a truncation that regrows past the archived
 * size between two calls, while that archive still held only the repeated
 * first line, reads as the same generation.
 */
function keepServerLog(logFile, archiveDir, keep = 10) {
  try {
    if (!fs.existsSync(logFile)) return false;
    fs.mkdirSync(archiveDir, { recursive: true });
    const indexFile = path.join(archiveDir, 'index.json');
    let index = {};
    try {
      index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    } catch {
      index = {};
    }

    const size = fs.statSync(logFile).size;
    const fd = fs.openSync(logFile, 'r');
    const read = (start, len) => {
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, start);
      return buf.subarray(0, n);
    };
    const fingerprint = (len) => crypto.createHash('sha1').update(read(0, len)).digest('hex');
    try {
      // Same generation: the log has not shrunk and still starts with the bytes already archived.
      const copied = index.copied || 0;
      const same = index.current && size >= copied && fingerprint(Math.min(copied, HEAD_BYTES)) === index.head;
      if (!same) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        index = { current: `dolt-server.${stamp}.log`, copied: 0 };
      }
      if (size > index.copied) {
        fs.appendFileSync(path.join(archiveDir, index.current), read(index.copied, size - index.copied));
        index.copied = size;
      }
      index.head = fingerprint(Math.min(index.copied, HEAD_BYTES));
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(indexFile, JSON.stringify(index, null, 2));

    const generations = fs
      .readdirSync(archiveDir)
      .filter((f) => /^dolt-server\..+\.log$/.test(f))
      .sort();
    for (const old of generations.slice(0, Math.max(0, generations.length - keep))) {
      if (old !== index.current) fs.rmSync(path.join(archiveDir, old), { force: true });
    }
    return true;
  } catch {
    return false;
  }
}

/* The database name a bd "not found" failure names, or null. */
function missingDatabaseName(text) {
  const m = /database "([^"]*)" not found/i.exec(String(text || ''));
  return m ? m[1] : null;
}

module.exports = {
  RECOVERY,
  databaseCheck,
  emptyStoreCheck,
  preserveExport,
  emptyStoreWarning,
  classifyStoreError,
  missingDatabaseName,
  missingDatabaseWarning,
  keepServerLog,
};
