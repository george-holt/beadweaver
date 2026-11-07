'use strict';
// Run: node --test scripts/quarantine.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadEntries, partition, closedEntries, settle, DEFAULT_FILE } = require('./quarantine.js');

const ENTRIES = [
  { test: 'pickBead drives the real quick pick', tier: 'unit', bead: 'bw-kqwm' },
  { test: 'verifyFinishedSession chain', tier: 'integration', bead: 'bw-ggse' },
  { test: 'test-bd-submit.js', tier: 'kit', bead: 'bw-majd' },
];

function writeList(entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-quarantine-'));
  const file = path.join(dir, 'quarantine.json');
  fs.writeFileSync(file, JSON.stringify(entries));
  return { dir, file };
}

function capture() {
  const lines = [];
  return { lines, log: { log: (m) => lines.push(m), error: (m) => lines.push(m), warn: (m) => lines.push(m) } };
}

test('partition: a failing title containing an entry of the same tier is quarantined, with that entry\'s bead', () => {
  const r = partition('unit', ['pickBead drives the real quick pick (bw-reme.10) Down then Enter', 'a real regression'], ENTRIES);
  assert.deepStrictEqual(r.failing, ['a real regression']);
  assert.deepStrictEqual(r.quarantined, [{ test: 'pickBead drives the real quick pick (bw-reme.10) Down then Enter', bead: 'bw-kqwm' }]);
});

test('partition: an entry of another tier does not quarantine the title', () => {
  const r = partition('script', ['test-bd-submit.js'], ENTRIES);
  assert.deepStrictEqual(r.failing, ['test-bd-submit.js']);
  assert.deepStrictEqual(r.quarantined, []);
});

test('partition: tier "all" (npm run test:all) honours unit and integration entries', () => {
  const r = partition('all', ['pickBead drives the real quick pick x', 'verifyFinishedSession chain: y', 'test-bd-submit.js'], ENTRIES);
  assert.deepStrictEqual(r.failing, ['test-bd-submit.js']);
  assert.deepStrictEqual(r.quarantined.map((q) => q.bead), ['bw-kqwm', 'bw-ggse']);
});

test('loadEntries: a missing list is empty; a malformed entry throws, naming the file and the entry', () => {
  assert.deepStrictEqual(loadEntries(path.join(os.tmpdir(), 'bw-no-such-quarantine.json')), []);
  const { dir, file } = writeList([{ test: 'x', tier: 'unit' }]);
  try {
    assert.throws(() => loadEntries(file), (e) => e.message.includes(file) && e.message.includes('bead'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('closedEntries: only entries of the run\'s tier whose bead is closed', () => {
  const statuses = new Map([['bw-kqwm', 'closed'], ['bw-ggse', 'closed'], ['bw-majd', 'open']]);
  assert.deepStrictEqual(closedEntries('unit', ENTRIES, statuses).map((e) => e.bead), ['bw-kqwm']);
  assert.deepStrictEqual(closedEntries('kit', ENTRIES, statuses), []);
  // An unknown status (bd unavailable, e.g. CI) is not "closed".
  assert.deepStrictEqual(closedEntries('unit', ENTRIES, new Map()), []);
});

// AC1: only quarantined failures -> exit 0, and the summary names each quarantined failure with its bead.
test('settle: a failed run whose failures are all quarantined becomes exit 0 and prints them with their bead ids', () => {
  const { lines, log } = capture();
  const line = { failed: 0, quarantined: [{ test: 'pickBead drives the real quick pick x', bead: 'bw-kqwm' }] };
  const status = settle({ tier: 'unit', status: 1, line, entries: ENTRIES, statuses: new Map(), log });
  assert.strictEqual(status, 0);
  const out = lines.join('\n');
  assert.match(out, /quarantined: 1/);
  assert.match(out, /pickBead drives the real quick pick x.*bw-kqwm/);
});

test('settle: a real failure beside a quarantined one still fails the run', () => {
  const { log } = capture();
  const line = { failed: 1, quarantined: [{ test: 'pickBead drives the real quick pick x', bead: 'bw-kqwm' }] };
  assert.strictEqual(settle({ tier: 'unit', status: 1, line, entries: ENTRIES, statuses: new Map(), log }), 1);
});

test('settle: a non-zero exit with no run line (the runner crashed) is never forgiven', () => {
  const { log } = capture();
  assert.strictEqual(settle({ tier: 'unit', status: 1, line: undefined, entries: ENTRIES, statuses: new Map(), log }), 1);
});

// AC2: an entry whose bead is closed fails the run, naming the entry.
test('settle: an entry of this tier whose bead is closed fails an otherwise green run, naming the entry', () => {
  const { lines, log } = capture();
  const status = settle({ tier: 'kit', status: 0, line: { failed: 0, quarantined: [] }, entries: ENTRIES, statuses: new Map([['bw-majd', 'closed']]), log });
  assert.strictEqual(status, 1);
  assert.match(lines.join('\n'), /test-bd-submit\.js.*bw-majd.*closed/);
});

test('settle: the closed-bead override reads BW_QUARANTINE_BEAD_STATUS when no statuses are given', () => {
  const { lines, log } = capture();
  const prev = process.env.BW_QUARANTINE_BEAD_STATUS;
  try {
    process.env.BW_QUARANTINE_BEAD_STATUS = JSON.stringify({ 'bw-majd': 'closed' });
    assert.strictEqual(settle({ tier: 'kit', status: 0, line: { failed: 0, quarantined: [] }, entries: ENTRIES, log }), 1);
    assert.match(lines.join('\n'), /bw-majd/);
  } finally {
    if (prev === undefined) delete process.env.BW_QUARANTINE_BEAD_STATUS;
    else process.env.BW_QUARANTINE_BEAD_STATUS = prev;
  }
});

// AC4: the checked-in list is well formed. It no longer pins a minimum size or one entry per tier: entries leave
// as their beads close (settle() fails a run that still lists one), so a shrinking list is the point (bw-gdjt
// removed the kit tier's last entry, test-bd-submit.js, once bw-majd closed).
test('the checked-in test/quarantine.json loads and every entry names a test, a tier and a bead', () => {
  const entries = loadEntries(DEFAULT_FILE);
  for (const e of entries) {
    for (const key of ['test', 'tier', 'bead']) assert.ok(typeof e[key] === 'string' && e[key], `${JSON.stringify(e)} lacks ${key}`);
  }
});
