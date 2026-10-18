'use strict';
// Run: node --test scripts/metrics/report.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readFiles } = require('./transcripts.js');
const { report, parseEvent, isoWeek, aiFrameRows, ratingReport } = require('./report.js');
const { formatValue, renderFrame } = require('./frame.js');

const fx = (n) => path.join(__dirname, 'fixtures', n);
const windows = () => readFiles(['single', 'two', 'resume1', 'resume2', 'stalls'].map((n) => fx(n + '.jsonl')));

const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const bead = (id, extra) => ({ id, title: 'SECRET-TITLE', description: 'SECRET-DESC', status: 'closed', metadata: {}, comment_count: 0, ...extra });

const store = () => ({
  beads: [
    bead('bw-aaaa', { started_at: '2026-10-01T09:00:00Z', closed_at: '2026-10-01T10:00:00Z' }),
    bead('bw-dddd', { started_at: '2026-10-01T08:00:00Z', closed_at: '2026-10-01T11:00:00Z' }),
    bead('bw-bbbb', { started_at: '2026-10-01T10:00:00Z', closed_at: '2026-10-02T12:00:00Z', metadata: { dispatch_sling: '{}', dispatch_retry_count: '2' }, comment_count: 7 }),
    bead('bw-eeee', { started_at: '2026-10-12T09:00:00Z', closed_at: '2026-10-12T10:00:00Z', metadata: { dispatch_session: 's', dispatch_retry_count: '0', failure_reason: 'rebase onto main failed' } }),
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
      'attempts/bead': '1.5', 'stalls/bead': '0.0', 'zero-turn': '0%',
    },
  );
  assert.deepEqual(
    { ...disp },
    {
      week: '2026-W40', path: 'dispatched', landed: '1', 'touches/bead': '4.0', unprompted: '1', stuck: '2', releases: '1', 'land rate': '50%',
      'verify fails': 'tests:1', 'h to ready': '2.0', 'h to closed': '26.0', 'denials/bead': '1.0', 'cost/bead': '2.00',
      'attempts/bead': '4.0', 'stalls/bead': '0.0', 'zero-turn': '0%',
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

const section = (text, head) => {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => l.trim().startsWith(head));
  const cells = (l) => l.trim().split(/\s{2,}/);
  const names = cells(lines[i]);
  const rows = [];
  for (let j = i + 1; j < lines.length && lines[j].trim(); j++) rows.push(Object.fromEntries(cells(lines[j]).map((c, k) => [names[k], c])));
  return rows;
};
const w42 = (out) => table(out).find((r) => r.week === '2026-W42');

test('attempts per landed bead: 1 + dispatch_retry_count + the larger of releases and extra claim sessions', () => {
  const out = report({ ...store(), windows: windows() });
  assert.equal(row(out, 'manual')['attempts/bead'], '1.5'); // aaaa 1; dddd 2 (released once, resumed in a second session)
  assert.equal(row(out, 'dispatched')['attempts/bead'], '4.0'); // bbbb: 1 + 2 retries + 1 release
  assert.equal(w42(out)['attempts/bead'], '1.0'); // eeee: no retries, no release
});

test('permission stalls per bead and the zero-turn share of windows', () => {
  const out = report({ ...store(), windows: windows() });
  assert.equal(w42(out)['stalls/bead'], '2.0'); // eeee: a permission prompt and a user rejection; its hook denial is not a stall
  assert.equal(row(out, 'manual')['stalls/bead'], '0.0');
  assert.equal(row(out, 'manual')['zero-turn'], '0%'); // aaaa and dddd windows all carry human turns
  assert.equal(w42(out)['zero-turn'], '0%'); // eeee has two pre-turns and no in-window turn: not zero
});

test('manual touches include the human turns before the claim, since the previous close', () => {
  const out = report({ beads: [bead('bw-eeee', { started_at: '2026-10-02T09:00:00Z', closed_at: '2026-10-02T10:00:00Z' })], comments: {}, windows: windows() });
  assert.equal(row(out, 'manual')['touches/bead'], '2.0'); // 0 in the window + 2 before the /bead
});

test('by-path summary and per-bead dispatched table, keyed by bead', () => {
  const out = report({ ...store(), windows: windows() });
  const paths = section(out, 'path  ');
  const disp = paths.find((r) => r.path === 'dispatched');
  assert.equal(disp.landed, '2');
  assert.equal(disp['attempts/bead'], '2.5');
  assert.equal(disp['stalls/bead'], '1.0'); // bbbb 0, eeee 2
  assert.equal(disp['reset causes'], 'rebase:1');
  assert.equal(paths.find((r) => r.path === 'manual').landed, '2');
  const beads = section(out, 'bead  ');
  assert.deepEqual(beads.map((r) => r.bead), ['bw-bbbb', 'bw-cccc', 'bw-eeee']);
  assert.deepEqual({ ...beads[0] }, { bead: 'bw-bbbb', landed: 'yes', attempts: '4', retries: '2', releases: '1', stalls: '0', denials: '1', 'human turns': '2' });
  assert.equal(beads[1].landed, 'no');
});

test('the AI-agent rows (bw-vayz, bw-vzgs) render through the frame with unchanged values', () => {
  const out = report({ ...store(), windows: windows() });
  const disp = row(out, 'dispatched');
  const rows = aiFrameRows({ ...store(), windows: windows() });

  const landRate = rows.find((r) => r.key === 'ai.land_rate');
  const hToClosed = rows.find((r) => r.key === 'ai.h_to_closed');
  assert.ok(landRate && hToClosed, 'both frame rows are produced for a dispatched week');
  assert.equal(formatValue(landRate), disp['land rate'], 'land rate through the frame matches the printed table');
  assert.equal(formatValue(hToClosed), disp['h to closed'], 'h to closed through the frame matches the printed table');

  // paired adjacency and the definition/gap lines the frame promises
  const framed = renderFrame(rows);
  const blocks = framed.trim().split('\n\n');
  const landBlock = blocks.find((b) => b.startsWith('land rate:'));
  const idx = blocks.indexOf(landBlock);
  assert.ok(blocks[idx + 1].startsWith('h to closed:'), 'h to closed renders directly beside its paired land rate');
  assert.match(landBlock, /definition: landed dispatched beads/);
  assert.match(landBlock, /gap: the manual path/);

  // a manual-only store produces no AI-agent frame rows (land rate is a dispatched-path metric)
  assert.deepEqual(aiFrameRows({ beads: [], comments: {}, windows: [] }), []);
});

test('reset causes bucket failure_reason into rebase, push, rerun, other and never print the text', () => {
  const mk = (id, reason) => bead(id, { started_at: '2026-10-03T09:00:00Z', closed_at: '2026-10-03T10:00:00Z', metadata: { dispatch_sling: '{}', failure_reason: reason } });
  const out = report({ beads: [mk('bw-ffff', 'SECRET git push rejected'), mk('bw-gggg', 'SECRET rebase conflict'), mk('bw-hhhh', 'SECRET gibberish'), mk('bw-jjjj', 'SECRET verify rerun needed')], comments: {}, windows: [] });
  assert.equal(section(out, 'path  ').find((r) => r.path === 'dispatched')['reset causes'], 'other:1 push:1 rebase:1 rerun:1');
  assert.ok(!/SECRET/.test(out));
});

test('experience rating: weekly distribution of dx_rating, dx_note listed per week, unrated merges counted as a gap (bw-gmcr)', () => {
  const merged = (id, rating, note) =>
    bead(id, { closed_at: '2026-10-03T10:00:00Z', metadata: { merged_commit: 'abc123', ...(rating !== undefined ? { dx_rating: String(rating) } : {}), ...(note !== undefined ? { dx_note: note } : {}) } });
  const beads = [
    merged('bw-r1', 5, 'went great'),
    merged('bw-r2', 4),
    merged('bw-r3'), // skipped the rating entirely
  ];
  const out = ratingReport(beads);
  const rows = section(out, 'week  ');
  assert.deepEqual(rows[0], { week: '2026-W40', merges: '3', rated: '2', avg: '4.5', 1: '0', 2: '0', 3: '0', 4: '1', 5: '1', unrated: '1' });
  assert.match(out, /gap: 1 of 3 merge\(s\) in 2026-W40 have no rating/);
  assert.match(out, /bw-r1: went great/);
  assert.ok(!/bw-r2:/.test(out), 'a merge with no note prints no note line');
});

test('experience rating: a bead closed without merged_commit (not a merge-queue landing) is excluded', () => {
  const out = ratingReport([bead('bw-s1', { closed_at: '2026-10-03T10:00:00Z', metadata: { dx_rating: '3' } })]);
  assert.equal(out, 'experience rating\nno merges\n');
});

test('experience rating: with no merges at all, report() still prints the section as a gap, not silently', () => {
  const out = report({ beads: [bead('bw-plain', { closed_at: '2026-10-03T10:00:00Z' })], comments: {}, windows: [] });
  assert.ok(out.includes('experience rating\nno merges'));
});
