'use strict';
// Run: node --test scripts/metrics/report.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readFiles } = require('./transcripts.js');
const { report, parseEvent, isoWeek } = require('./report.js');

const fx = (n) => path.join(__dirname, 'fixtures', n);
const windows = () => readFiles(['single', 'two', 'resume1', 'resume2'].map((n) => fx(n + '.jsonl')));

const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const bead = (id, extra) => ({ id, title: 'SECRET-TITLE', description: 'SECRET-DESC', status: 'closed', metadata: {}, comment_count: 0, ...extra });

const store = () => ({
  beads: [
    bead('bw-aaaa', { started_at: '2026-10-01T09:00:00Z', closed_at: '2026-10-01T10:00:00Z' }),
    bead('bw-dddd', { started_at: '2026-10-01T08:00:00Z', closed_at: '2026-10-01T11:00:00Z' }),
    bead('bw-bbbb', { started_at: '2026-10-01T10:00:00Z', closed_at: '2026-10-02T12:00:00Z', metadata: { dispatch_sling: '{}' }, comment_count: 7 }),
    bead('bw-cccc', { status: 'in_progress', started_at: '2026-10-01T10:00:00Z', closed_at: undefined, metadata: { dispatch_session: 's' }, comment_count: 1 }),
  ],
  comments: {
    'bw-bbbb': [
      ev({ at: '2026-10-01T10:00:00Z', kind: 'sling' }),
      ev({ at: '2026-10-01T10:30:00Z', kind: 'verify', attempt: 1, passed: false, failed: ['tests'] }),
      ev({ at: '2026-10-01T11:30:00Z', kind: 'verify', attempt: 2, passed: true, failed: [] }),
      ev({ at: '2026-10-01T12:00:00Z', kind: 'state', to: 'needs-merge' }),
      ev({ at: '2026-10-01T12:10:00Z', kind: 'verb', name: 'merge', prompted: true }),
      ev({ at: '2026-10-01T12:20:00Z', kind: 'verb', name: 'relaunch', prompted: false }),
      ev({ at: '2026-10-01T12:30:00Z', kind: 'reconcile', rule: 'x' }),
      'SECRET-COMMENT a plain human comment',
    ],
    'bw-cccc': [ev({ at: '2026-10-01T10:00:00Z', kind: 'sling' })],
  },
});

/** Rows of the printed table as {header: cell}, split on runs of 2+ spaces (cells hold single spaces only). */
function table(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  const cells = (l) => l.trim().split(/\s{2,}/);
  const head = cells(lines.find((l) => /^week\s/.test(l.trim())));
  return lines.filter((l) => /^\d{4}-W\d\d\s/.test(l.trim())).map((l) => Object.fromEntries(cells(l).map((c, i) => [head[i], c])));
}
const row = (text, p) => table(text).find((r) => r.path === p);

test('isoWeek names the ISO week of an instant', () => {
  assert.equal(isoWeek('2026-10-01T10:00:00Z'), '2026-W40');
  assert.equal(isoWeek('2027-01-01T00:00:00Z'), '2026-W53');
});

test('parseEvent follows the documented format and skips anything else', () => {
  assert.deepEqual(parseEvent(ev({ at: 'a', kind: 'sling' })), { v: 1, at: 'a', kind: 'sling' });
  assert.equal(parseEvent('hello'), undefined);
  assert.equal(parseEvent('bw-event {nope'), undefined);
  assert.equal(parseEvent('bw-event ' + JSON.stringify({ v: 2, at: 'a', kind: 'sling' })), undefined);
  assert.equal(parseEvent('bw-event ' + JSON.stringify({ v: 1, at: 'a', kind: 'weird' })), undefined);
});

test('both paths side by side, one row each per ISO week', () => {
  const out = report({ ...store(), windows: windows() });
  const manual = row(out, 'manual');
  const disp = row(out, 'dispatched');
  assert.deepEqual(
    { ...manual },
    {
      week: '2026-W40', path: 'manual', landed: '2', 'touches/bead': '2.0', unprompted: 'no data', stuck: 'no data', releases: '1', 'land rate': 'no data',
      'verify fails': 'no data', 'h to ready': 'no data', 'h to closed': '2.0', 'denials/bead': '1.0', 'cost/bead': '1.40',
    },
  );
  assert.deepEqual(
    { ...disp },
    {
      week: '2026-W40', path: 'dispatched', landed: '1', 'touches/bead': '4.0', unprompted: '1', stuck: '2', releases: '1', 'land rate': '50%',
      'verify fails': 'tests:1', 'h to ready': '2.0', 'h to closed': '26.0', 'denials/bead': '1.0', 'cost/bead': '2.00',
    },
  );
});

test('with no event comments the event columns say no data and the transcript columns stay correct', () => {
  const s = store();
  const out = report({ beads: s.beads, comments: {}, windows: windows() });
  const d = row(out, 'dispatched');
  for (const c of ['touches/bead', 'unprompted', 'stuck', 'verify fails', 'h to ready']) assert.equal(d[c], 'no data', c);
  assert.equal(d.releases, '1');
  assert.equal(d['denials/bead'], '1.0');
  assert.equal(d['cost/bead'], '2.00');
  assert.equal(d['h to closed'], '26.0');
  assert.equal(row(out, 'manual')['touches/bead'], '2.0');
});

test('output carries no transcript text, bead title, description or comment text', () => {
  const out = report({ ...store(), windows: windows() });
  assert.ok(!/SECRET/.test(out), 'fixture text leaked into the report');
  assert.ok(!/Claimed|released|Denied/.test(out), 'tool result text leaked into the report');
});

test('a bead with no transcript window has no cost, not zero', () => {
  const out = report({ beads: [bead('bw-zzzz', { closed_at: '2026-10-01T10:00:00Z', started_at: '2026-10-01T09:00:00Z' })], comments: {}, windows: [] });
  const m = row(out, 'manual');
  assert.equal(m['cost/bead'], 'no data');
  assert.equal(m['denials/bead'], 'no data');
  assert.equal(m['touches/bead'], 'no data');
});
