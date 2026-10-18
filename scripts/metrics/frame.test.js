'use strict';
// Run: node --test scripts/metrics/frame.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  formatValue,
  renderRow,
  renderFrame,
  isoWeek,
  isCompletedWeek,
  freezeWeek,
  readFrozen,
  checkpoint,
  snapshotPath,
} = require('./frame.js');

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-frame-home-'));
}
function rmHome(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// A week safely in the past relative to "now" in every test below.
const PAST_WEEK = '2026-W01';
const FUTURE_NOW = new Date('2026-06-01T00:00:00Z');

test('isoWeek names the ISO week of an instant', () => {
  assert.equal(isoWeek('2026-10-01T10:00:00Z'), '2026-W40');
});

test('isCompletedWeek: a week ends at its Sunday 23:59:59 UTC', () => {
  assert.equal(isCompletedWeek('2026-W01', new Date('2026-06-01T00:00:00Z')), true);
  assert.equal(isCompletedWeek('2026-W52', new Date('2026-06-01T00:00:00Z')), false);
  assert.equal(isCompletedWeek('not-a-week', new Date()), false);
});

// --- AC1: a row renders value, n, window, definition and each gap; a paired metric renders
// adjacent; n < 5 renders counts with no percentage. -------------------------------------------

test('renderRow prints the value, n, window, definition and each gap', () => {
  const r = {
    key: 'land_rate',
    label: 'land rate',
    window: '2026-W40',
    n: 12,
    kind: 'percent',
    value: 50,
    count: 6,
    of: 12,
    definition: 'landed beads of the week / all dispatched beads of the week',
    gaps: ['pre-bw-vayz weeks have no sling events'],
  };
  const out = renderRow(r);
  assert.match(out, /^land rate: 50% \(n=12, 2026-W40\)/);
  assert.match(out, /definition: landed beads of the week/);
  assert.match(out, /gap: pre-bw-vayz weeks have no sling events/);
});

test('n < 5 renders a count, not a percentage', () => {
  const r = { key: 'x', label: 'land rate', window: '2026-W40', n: 2, kind: 'percent', value: 50, count: 1, of: 2, definition: 'd', gaps: [] };
  assert.equal(formatValue(r), '1/2');
  const big = { ...r, n: 5, count: 3, of: 5, value: 60 };
  assert.equal(formatValue(big), '60%');
});

test('a row with no value renders "no data" regardless of kind', () => {
  assert.equal(formatValue({ kind: 'percent', value: null, n: 1 }), 'no data');
  assert.equal(formatValue({ kind: 'duration', value: undefined }), 'no data');
});

test('a paired metric renders directly adjacent to its primary, and only once', () => {
  const rows = [
    { key: 'lead_time', label: 'lead time', window: '2026-W40', n: 9, kind: 'duration', value: 26, definition: 'first commit to deploy', gaps: [], pairKey: 'change_failure' },
    { key: 'other', label: 'other metric', window: '2026-W40', n: 9, kind: 'count', value: 3, definition: 'unrelated', gaps: [] },
    { key: 'change_failure', label: 'change failure rate', window: '2026-W40', n: 9, kind: 'percent', value: 10, count: 1, of: 9, definition: 'rollbacks / deploys', gaps: [] },
  ];
  const out = renderFrame(rows);
  const blocks = out.trim().split('\n\n');
  assert.equal(blocks.length, 3);
  assert.match(blocks[0], /^lead time:/);
  assert.match(blocks[1], /^change failure rate:/, 'the paired metric must follow its primary immediately');
  assert.match(blocks[2], /^other metric:/);
});

// --- AC2: a completed week is written once; rerunning after a definition change leaves the
// frozen week unchanged and labelled with its original definition version. ---------------------

test('freezeWeek writes a completed week once, and a later call with a changed definition or value is a no-op', () => {
  const home = tmpHome();
  try {
    const row = { key: 'land_rate', window: PAST_WEEK, kind: 'percent', value: 50, count: 6, of: 12, n: 12 };
    const first = freezeWeek(home, [row], 1, { now: FUTURE_NOW });
    assert.equal(first.added, 1);
    const frozen1 = readFrozen(home);
    assert.deepEqual(
      frozen1.map((r) => ({ week: r.week, key: r.key, value: r.value, definition_version: r.definition_version })),
      [{ week: PAST_WEEK, key: 'land_rate', value: 50, definition_version: 1 }],
    );

    // rerun after a "definition change": same key+week, different value and definition version
    const changed = { ...row, value: 90, count: 9 };
    const second = freezeWeek(home, [changed], 2, { now: FUTURE_NOW });
    assert.equal(second.added, 0, 'an already-frozen week+key is never rewritten');
    const frozen2 = readFrozen(home);
    assert.deepEqual(frozen2, frozen1, 'the frozen row is byte-for-byte unchanged');
    assert.equal(frozen2[0].value, 50, 'the original value survives a later definition change');
    assert.equal(frozen2[0].definition_version, 1, 'the original definition version survives');
  } finally {
    rmHome(home);
  }
});

test('freezeWeek never freezes a week still in progress', () => {
  const home = tmpHome();
  try {
    const currentWeek = isoWeek(FUTURE_NOW.toISOString());
    const row = { key: 'land_rate', window: currentWeek, kind: 'percent', value: 50, count: 1, of: 2, n: 2 };
    const r = freezeWeek(home, [row], 1, { now: FUTURE_NOW });
    assert.equal(r.added, 0);
    assert.equal(readFrozen(home).length, 0);
  } finally {
    rmHome(home);
  }
});

test('freezeWeek is idempotent: freezing the same input twice writes the identical file', () => {
  const home = tmpHome();
  try {
    const row = { key: 'k', window: PAST_WEEK, kind: 'count', value: 3, n: 3 };
    freezeWeek(home, [row], 1, { now: FUTURE_NOW });
    const after1 = fs.readFileSync(snapshotPath(home), 'utf8');
    freezeWeek(home, [row], 1, { now: FUTURE_NOW });
    const after2 = fs.readFileSync(snapshotPath(home), 'utf8');
    assert.equal(after1, after2);
  } finally {
    rmHome(home);
  }
});

// --- AC3: --checkpoint appends frozen weeks missing from docs/metrics/delivery-weeks.jsonl and
// changes no line already there. -----------------------------------------------------------------

test('checkpoint appends frozen weeks missing from the docs file and leaves existing lines untouched', () => {
  const home = tmpHome();
  const docsFile = path.join(home, 'docs', 'delivery-weeks.jsonl');
  try {
    freezeWeek(home, [{ key: 'a', window: '2026-W01', kind: 'count', value: 1, n: 1 }], 1, { now: FUTURE_NOW });
    const first = checkpoint(home, docsFile);
    assert.equal(first.added, 1);
    const afterFirst = fs.readFileSync(docsFile, 'utf8');
    assert.match(afterFirst, /"week":"2026-W01"/);

    // a second checkpoint with nothing new frozen must change nothing
    const second = checkpoint(home, docsFile);
    assert.equal(second.added, 0);
    assert.equal(fs.readFileSync(docsFile, 'utf8'), afterFirst, 're-running with no new frozen weeks must not touch the file');

    // freeze a second, later-completed week and checkpoint again: the first line must survive unchanged
    freezeWeek(home, [{ key: 'b', window: '2026-W02', kind: 'count', value: 2, n: 1 }], 1, { now: FUTURE_NOW });
    const third = checkpoint(home, docsFile);
    assert.equal(third.added, 1);
    const afterThird = fs.readFileSync(docsFile, 'utf8');
    assert.ok(afterThird.startsWith(afterFirst), 'the already-committed line is untouched, only appended to');
    assert.match(afterThird, /"week":"2026-W02"/);
  } finally {
    rmHome(home);
  }
});

test('checkpoint never rewrites a line already in the docs file, even if the snapshot disagrees with it', () => {
  const home = tmpHome();
  const docsFile = path.join(home, 'docs', 'delivery-weeks.jsonl');
  try {
    fs.mkdirSync(path.dirname(docsFile), { recursive: true });
    fs.writeFileSync(docsFile, JSON.stringify({ week: '2026-W01', key: 'a', value: 999 }) + '\n');
    freezeWeek(home, [{ key: 'a', window: '2026-W01', kind: 'count', value: 1, n: 1 }], 1, { now: FUTURE_NOW });
    const r = checkpoint(home, docsFile);
    assert.equal(r.added, 0);
    assert.match(fs.readFileSync(docsFile, 'utf8'), /"value":999/);
  } finally {
    rmHome(home);
  }
});
