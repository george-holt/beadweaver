#!/usr/bin/env node
'use strict';

/*
 * Converts the bead store to its new shape in one pass (bw-akng, epic bw-kxaq; docs/design/data-placement.md):
 *
 *   node scripts/store/convert.js --rehearse <copy>   # on a COPY of the repo's .beads; the agent's run
 *   node scripts/store/convert.js --live              # in this repo; the user's run, after the cockpit is closed
 *
 * Steps (the same for both): export every bead; refuse if a session runs or an open bead's worktree is unclean; archive
 * the bd `events` audit table (not carried by an export); write one journal record per value the placement table moved off
 * the bead; drop those keys from the export; archive the old store directory; init a fresh store and import the
 * stripped export; export again and compare with the first export. The old store directory is moved, never deleted:
 * the report prints how to put it back. The live run does not push anything: overwriting refs/dolt/data on the remote
 * is the user's step (store guard, no force-push from a session), then `bd dolt push`.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');
const lib = require('./convert-lib');
const { beadsDirOf, recordMeasurement } = require('../../kit/hooks/lib/local-events');

/** The store directories bd keeps under `.beads` (server mode uses `dolt`, embedded mode `embeddeddolt`). */
const STORE_DIRS = ['dolt', 'embeddeddolt'];

class Refused extends Error {}

function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Real bd/git runners. On Windows bd is an npm `.cmd` shim, which needs a shell, so arguments are quoted for it. */
function realDeps() {
  const opts = (cwd) => ({ cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const quote = (a) => (/^[A-Za-z0-9_./:\\=-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);
  return {
    bd: (args, cwd) => (process.platform === 'win32' ? execSync(['bd', ...args.map(quote)].join(' '), opts(cwd)) : execFileSync('bd', args, opts(cwd))),
    git: (args, cwd) => execFileSync('git', args, opts(cwd)),
    dolt: (args, cwd) => execFileSync('dolt', args, opts(cwd)),
    now: () => new Date(),
    clock: () => Date.now(),
  };
}

/** Windows answers EPERM/EBUSY for a moment after the process that held a store file exits; wait it out (up to ~15 s). */
function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (attempt >= 30 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

/**
 * A fresh import leaves its write journal in the store (bw-vctn: 363 MB before GC, 8 MB after), so collect it. Embedded
 * mode runs `dolt gc` in the database directory; server mode (the live store) runs CALL DOLT_GC() through bd.
 */
function reclaim(deps, dir, beadsDir, log) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(beadsDir, 'metadata.json'), 'utf8'));
    if (meta.dolt_mode === 'embedded' && deps.dolt) deps.dolt(['gc'], path.join(beadsDir, 'embeddeddolt', meta.dolt_database));
    else if (meta.dolt_mode === 'server') deps.bd(['sql', 'CALL DOLT_GC()'], dir);
  } catch (err) {
    log(`garbage collection skipped: ${String(err.message).split('\n')[0]}`);
  }
}

/**
 * The rows of the bd `events` audit table. `bd sql` reads it in server mode; in embedded mode bd refuses `sql`
 * ("not yet supported in embedded mode"), so the `dolt` CLI reads the embedded database directly.
 */
function readAuditRows(deps, dir, beadsDir) {
  const query = 'SELECT * FROM events';
  try {
    return JSON.parse(deps.bd(['sql', '--json', query], dir) || '[]');
  } catch (err) {
    if (!/embedded mode/.test(String(err.stderr || err.message))) throw err;
    const meta = JSON.parse(fs.readFileSync(path.join(beadsDir, 'metadata.json'), 'utf8'));
    const out = deps.dolt(['sql', '-r', 'json', '-q', query], path.join(beadsDir, 'embeddeddolt', meta.dolt_database));
    return (JSON.parse(out || '{"rows":[]}').rows) || [];
  }
}

/**
 * Runs the conversion in `dir` (a repo root, or a copy of one: the directory that holds `.beads`). `mode` is `rehearse`
 * or `live`. Returns the report; throws `Refused` (nothing written) when a live run finds a session or an unclean worktree.
 */
function convert({ mode, dir, placement, deps, log = () => {} }) {
  const started = deps.clock();
  const beadsDir = beadsDirOf(dir);
  const journalKeys = lib.journalKeysOf(placement);
  const stamp = deps.now().toISOString().replace(/[:.]/g, '-');
  const archiveDir = path.join(beadsDir, `store-archive-${stamp}`);

  // 1. Export (read only).
  fs.mkdirSync(archiveDir, { recursive: true });
  const exportTo = (file) => {
    deps.bd(['export', '--all', '-o', file], dir);
    return lib.parseJsonl(fs.readFileSync(file, 'utf8'));
  };
  const oldRows = exportTo(path.join(archiveDir, 'export-before.jsonl'));
  const isMemory = (row) => row && row._type === 'memory';
  const oldIssues = oldRows.filter((r) => !isMemory(r));
  const oldMemories = oldRows.filter(isMemory);

  // 2. Quiet? A live run refuses; a rehearsal on a copy reports what the live run would do.
  const gitStatus = (wt) => {
    try {
      return deps.git(['status', '--porcelain'], wt).trim();
    } catch {
      return ''; // a worktree that is gone cannot be unclean
    }
  };
  const blockers = lib.quiescenceBlockers(oldIssues, gitStatus);
  if (mode === 'live' && blockers.length > 0) {
    fs.rmSync(archiveDir, { recursive: true, force: true });
    throw new Refused(`Refusing to convert the live store:\n  ${blockers.join('\n  ')}\nStop the sessions and commit or discard the worktrees, then run it again.`);
  }

  const sizeBefore = STORE_DIRS.reduce((n, d) => n + dirSize(path.join(beadsDir, d)), 0);

  // 3. Archive the bd audit table.
  const auditFile = path.join(archiveDir, 'audit-events.jsonl');
  const auditRows = readAuditRows(deps, dir, beadsDir);
  fs.writeFileSync(auditFile, lib.toJsonl(auditRows));
  log(`archived ${auditRows.length} audit rows to ${auditFile}`);

  // 4. Journal records, then the stripped export.
  const { records, stripped } = lib.planConversion(oldIssues, journalKeys);
  for (const r of records) recordMeasurement(beadsDir, r.id, r.key, r.value, r.at);
  const strippedFile = path.join(archiveDir, 'export-for-import.jsonl');
  fs.writeFileSync(strippedFile, lib.toJsonl([...stripped, ...oldMemories]));

  // 5. Archive the old store (moved, never deleted), then build the fresh one.
  const storeArchive = path.join(archiveDir, 'old-store');
  const moved = [];
  fs.mkdirSync(storeArchive, { recursive: true });
  for (const d of STORE_DIRS) {
    const from = path.join(beadsDir, d);
    if (fs.existsSync(from)) {
      renameWithRetry(from, path.join(storeArchive, d));
      moved.push(d);
    }
  }
  const prefix = oldIssues.length > 0 ? String(oldIssues[0].id).split('-')[0] : path.basename(dir);
  deps.bd(['init', '--prefix', prefix, '--non-interactive', '--quiet'], dir);
  deps.bd(['import', strippedFile], dir);
  reclaim(deps, dir, beadsDir, log);

  // 6. Compare.
  const newRows = exportTo(path.join(archiveDir, 'export-after.jsonl'));
  const newIssues = newRows.filter((r) => !isMemory(r));
  const differences = lib.compareExports(oldIssues, newIssues, journalKeys);
  const memoriesKept = newRows.filter(isMemory).length === oldMemories.length;
  if (!memoriesKept) differences.push({ id: '(memories)', field: 'memories', detail: `${oldMemories.length} -> ${newRows.filter(isMemory).length}` });

  const sizeAfter = STORE_DIRS.reduce((n, d) => n + dirSize(path.join(beadsDir, d)), 0);
  const restore = moved.map((d) => `  remove .beads/${d}, then move ${path.join(storeArchive, d)} back to ${path.join(beadsDir, d)}`);
  return {
    mode,
    beads: oldIssues.length,
    beadsAfter: newIssues.length,
    journalRecords: records.length,
    auditRows: auditRows.length,
    auditFile,
    differences,
    liveBlockers: blockers,
    sizeBefore,
    sizeAfter,
    seconds: (deps.clock() - started) / 1000,
    archiveDir,
    storeArchive,
    restore,
  };
}

function formatReport(r) {
  const lines = [
    `Store conversion (${r.mode}): ${r.beads} beads -> ${r.beadsAfter} beads`,
    `  journal records written: ${r.journalRecords}`,
    `  audit table archived: ${r.auditRows} rows -> ${r.auditFile}`,
    `  store size: ${mb(r.sizeBefore)} before, ${mb(r.sizeAfter)} after`,
    `  duration: ${r.seconds.toFixed(1)} s`,
    r.differences.length === 0
      ? '  differences between the old and new exports (apart from the moved keys): 0'
      : `  DIFFERENCES: ${r.differences.length}\n${r.differences
          .slice(0, 20)
          .map((d) => `    ${d.id} ${d.field}: ${d.detail}`)
          .join('\n')}`,
    r.mode === 'rehearse'
      ? `  a live run would ${r.liveBlockers.length === 0 ? 'proceed' : `refuse (${r.liveBlockers.length} blocker(s)):\n    ${r.liveBlockers.join('\n    ')}`}`
      : '  next: overwrite refs/dolt/data on the remote yourself, then `bd dolt push` and compare `bd list` counts',
    `  old store archived at ${r.storeArchive}`,
    '  to put the old store back:',
    ...r.restore,
  ];
  return lines.join('\n');
}

function main(argv) {
  const rehearse = argv.indexOf('--rehearse');
  const live = argv.includes('--live');
  if ((rehearse < 0) === !live || (rehearse >= 0 && live)) {
    console.error('usage: node scripts/store/convert.js --rehearse <copy-of-repo-dir> | --live');
    return 2;
  }
  const dir = live ? process.cwd() : path.resolve(argv[rehearse + 1] || '');
  if (!fs.existsSync(path.join(dir, '.beads'))) {
    console.error(`no .beads directory in ${dir}`);
    return 2;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { METADATA_PLACEMENT } = require('../../out/backend/dataPlacement'); // npm run compile:tests first
  try {
    const report = convert({ mode: live ? 'live' : 'rehearse', dir, placement: METADATA_PLACEMENT, deps: realDeps(), log: console.log });
    console.log(formatReport(report));
    return report.differences.length === 0 ? 0 : 1;
  } catch (err) {
    console.error(err.message);
    return err instanceof Refused ? 3 : 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { convert, formatReport, realDeps, Refused, STORE_DIRS };
