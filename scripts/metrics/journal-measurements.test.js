'use strict';
// Run: node --test scripts/metrics/journal-measurements.test.js
// bw-puau: measurement values (first_commit_at, dx_rating, dx_note, ...) are journaled, not bead metadata. The metrics
// scripts lay the journal back over their bead rows, so a report gives the same figures from the journal as it gave from metadata.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recordMeasurement } = require('../../kit/hooks/lib/local-events');
const { withMeasurements, beadsDirOf } = require('./local-events.js');
const flow = require('./flow.js');
const dora = require('./dora.js');
const report = require('./report.js');

function beadsDir() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-metrics-measures-'));
  const dir = path.join(repo, '.beads');
  fs.mkdirSync(dir, { recursive: true });
  return { repo, dir };
}

/** The fixture of report.test.js's experience-rating test, as bead rows: ratings and notes in `metadata`. */
const closed = (id, metadata) => ({ id, status: 'closed', closed_at: '2026-10-03T10:00:00Z', metadata: { merged_commit: 'abc123', ...metadata } });
const FIXTURE = [
  closed('bw-r1', { dx_rating: '5', dx_note: 'smooth' }),
  closed('bw-r2', { dx_rating: '3' }),
  closed('bw-r3', { dx_rating: '4', dx_note: 'slow verify' }),
  closed('bw-r4', {}),
];

/** The same rows with every measurement moved out of `metadata` and into the journal under `dir`. */
function moveToJournal(rows, dir) {
  return rows.map((row) => {
    const metadata = { ...row.metadata };
    for (const key of ['dx_rating', 'dx_note', 'first_commit_at', 'branch_commit_count']) {
      if (key in metadata) {
        recordMeasurement(dir, row.id, key, metadata[key]);
        delete metadata[key];
      }
    }
    return { ...row, metadata };
  });
}

test('the experience-rating report gives the same figures from the journal as from bead metadata (AC2)', () => {
  const { dir } = beadsDir();
  const fromMetadata = report.ratingReport(FIXTURE);
  const stripped = moveToJournal(FIXTURE, dir);
  assert.ok(stripped.every((r) => !('dx_rating' in r.metadata)), 'the rows no longer carry the values');
  assert.notStrictEqual(report.ratingReport(stripped), fromMetadata, 'without the journal the figures differ (the test would pass vacuously otherwise)');
  const fromJournal = report.ratingReport(withMeasurements(stripped, dir));
  assert.strictEqual(fromJournal, fromMetadata);
  assert.match(fromJournal, /smooth/);
});

test('flow lead time and the dora report give the same figures from the journal as from bead metadata (AC2)', () => {
  const { dir } = beadsDir();
  const rows = [
    { id: 'bw-f1', issue_type: 'task', status: 'closed', started_at: '2026-10-01T09:00:00Z', closed_at: '2026-10-01T12:00:00Z', metadata: { merged_commit: 'A', first_commit_at: '2026-10-01T09:30:00Z', handoff_at: '2026-10-01T10:30:00Z' } },
  ];
  const stripped = moveToJournal(rows, dir);
  const viaJournal = withMeasurements(stripped, dir);
  assert.deepStrictEqual(viaJournal, rows, 'laying the journal over the stripped rows restores exactly the original rows');
  const lead = (beads) => flow.report({ beads, comments: {}, windows: [] });
  assert.deepStrictEqual(lead(viaJournal), lead(rows));
  assert.notDeepStrictEqual(lead(stripped), lead(rows), 'flow reads first_commit_at, so it differs without the journal');
  const lt = (beads) => dora.report({ deploys: [], beads, repoDir: dir });
  assert.deepStrictEqual(lt(viaJournal), lt(rows));
});

test('a bead with no journal record keeps its own metadata, and an unset removes the key (fallback, AC2)', () => {
  const { dir } = beadsDir();
  recordMeasurement(dir, 'bw-a', 'dx_rating', '2');
  recordMeasurement(dir, 'bw-a', 'dx_rating', '5');
  recordMeasurement(dir, 'bw-gone', 'dx_note', null);
  const rows = withMeasurements(
    [
      { id: 'bw-a', metadata: { dx_rating: '1', merged_commit: 'x' } },
      { id: 'bw-old', metadata: { dx_rating: '4' } },
      { id: 'bw-gone', metadata: { dx_note: 'stale' } },
    ],
    dir,
  );
  assert.deepStrictEqual(rows[0].metadata, { dx_rating: '5', merged_commit: 'x' }, 'the newest journal record wins');
  assert.deepStrictEqual(rows[1].metadata, { dx_rating: '4' }, 'not converted: the bead value stands');
  assert.deepStrictEqual(rows[2].metadata, {}, 'unset');
});

test('the metrics scripts find the journal through a worktree redirect', () => {
  const main = beadsDir();
  const wt = beadsDir();
  fs.writeFileSync(path.join(wt.dir, 'redirect'), path.relative(wt.dir, main.dir));
  assert.strictEqual(beadsDirOf(wt.repo), main.dir);
});
