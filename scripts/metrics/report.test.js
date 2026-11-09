'use strict';
// Run: node --test scripts/metrics/report.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readFiles } = require('./transcripts.js');
const { commentsFromExport, report, parseEvent, isoWeek, aiFrameRows, ratingReport, regimeDates, regimeOf, regimeAgentGroups, augmentBugsWithAttribution, baselineSections, renderBaseline, verifyCauses, renderVerifyCauses } = require('./report.js');
const { formatValue, renderFrame } = require('./frame.js');
const { runEventLoop } = require('./report.js');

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

test('commentsFromExport maps each listed bead to its comment texts and drops rows bd list does not know (memories)', () => {
  const row = (o) => JSON.stringify(o);
  const jsonl = [
    row({ id: 'bw-aaaa', comments: [{ id: 'c1', issue_id: 'bw-aaaa', author: 'x', text: 'first', created_at: 't1' }, { id: 'c2', issue_id: 'bw-aaaa', author: 'x', text: 'second', created_at: 't2' }] }),
    row({ id: 'bw-bbbb' }),
    row({ id: 'bw-cccc', comments: [] }),
    row({ _type: 'memory', key: 'a-memory', value: 'v' }),
    row({ id: 'bw-mem', comments: [{ text: 'not a listed bead' }] }),
    '',
  ].join('\n');
  const beads = [{ id: 'bw-aaaa', comment_count: 2 }, { id: 'bw-bbbb', comment_count: 0 }, { id: 'bw-cccc', comment_count: 0 }];
  assert.deepStrictEqual(commentsFromExport(jsonl, beads), { 'bw-aaaa': ['first', 'second'] });
});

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

test('stuck counts only reconcile rules that rescue a stuck bead, not routine flips, cleanup or migrations (bw-jbnb.14)', () => {
  const s = store();
  const routine = ['session-waiting', 'session-busy', 'retry-cleanup', 'mark-cleanup-pending', 'migrate-waiting', 'migrate-retrying', 'migrate-manual'];
  const rescue = ['verify-handoff', 'verify-lost-session', 'status-matches-label', 'un-park', 'resume-verify', 'submitted-verify'];
  s.comments['bw-bbbb'] = [
    ev({ at: '2026-10-01T10:00:00Z', kind: 'sling' }),
    ...[...routine, ...rescue].map((rule, n) => ev({ at: `2026-10-01T11:${String(n).padStart(2, '0')}:00Z`, kind: 'reconcile', rule })),
  ];
  // no unprompted verbs: stuck is the rescue rules alone
  assert.equal(row(report({ ...s, windows: windows() }), 'dispatched').stuck, String(rescue.length));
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

test('verifyCauses groups one week\'s failed handoff checks by cause, summing to the report\'s count', () => {
  const vf = (at, reason, failed = ['handoff']) => ev({ at, kind: 'verify', attempt: 1, passed: false, failed, ...(reason === undefined ? {} : { reason }) });
  const disp = (id, extra) => bead(id, { started_at: '2026-10-20T09:00:00Z', closed_at: '2026-10-21T10:00:00Z', metadata: { dispatch_session: 's' }, ...extra });
  const data = {
    beads: [disp('bw-ffff'), disp('bw-gggg'), disp('bw-hhhh', { closed_at: '2026-10-01T10:00:00Z' }), disp('bw-jjjj', { status: 'in_progress', closed_at: undefined })],
    comments: {
      'bw-ffff': [
        vf('2026-10-20T10:00:00Z', "handoff: no handoff: the recorded handoff (written 2026-10-20T08:00:00Z) predates this session's start (2026-10-20T09:00:00Z) -- it is from an earlier attempt"),
        vf('2026-10-20T11:00:00Z', 'handoff: no handoff: this session (started x) wrote none; the outcome on the bead is from an earlier attempt'),
        vf('2026-10-20T12:00:00Z', 'handoff: session asked: SECRET-QUESTION?'),
        vf('2026-10-20T13:00:00Z', 'rebase: rebase onto main conflicts in: a.ts', ['rebase']),
      ],
      'bw-gggg': [
        vf('2026-10-20T10:00:00Z', 'handoff: no handoff written: the session exited with status 1 without writing one'),
        vf('2026-10-20T11:00:00Z', 'handoff: outcome is blocked: SECRET'),
        vf('2026-10-20T12:00:00Z', undefined),
      ],
      'bw-hhhh': [vf('2026-10-01T10:00:00Z', 'handoff: session asked: other week')],
      'bw-jjjj': [vf('2026-10-20T10:00:00Z', 'handoff: session asked: unlanded')],
    },
  };
  const r = verifyCauses(data, { week: '2026-W43' });
  assert.equal(r.total, 6);
  assert.deepEqual(
    r.causes.map(({ cause, count, beads }) => ({ cause, count, beads })),
    [
      { cause: 'stale handoff (earlier attempt)', count: 2, beads: ['bw-ffff'] },
      { cause: 'blocked', count: 1, beads: ['bw-gggg'] },
      { cause: 'exited without handoff', count: 1, beads: ['bw-gggg'] },
      { cause: 'no reason recorded', count: 1, beads: ['bw-gggg'] },
      { cause: 'question (needs-input)', count: 1, beads: ['bw-ffff'] },
    ],
  );
  assert.deepEqual([r.causes[0].first, r.causes[0].last], ['2026-10-20T10:00:00Z', '2026-10-20T11:00:00Z']);
  // `since` keeps only the events at or after it.
  const later = verifyCauses(data, { week: '2026-W43', since: '2026-10-20T12:00:00Z' });
  assert.deepEqual(later.causes.map((c) => [c.cause, c.count]), [['no reason recorded', 1], ['question (needs-input)', 1]]);
  // The same week's report row counts the same total.
  assert.equal(table(report(data)).find((x) => x.week === '2026-W43' && x.path === 'dispatched')['verify fails'], 'handoff:6 rebase:1');
  const text = renderVerifyCauses(r);
  assert.ok(!/SECRET/.test(text), 'reason text leaked into the breakdown');
  assert.match(text, /stale handoff \(earlier attempt\)\s+2/);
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

test('per-bead dispatched table: a bead with no transcript window says no data, not 0 (bw-zttx.1)', () => {
  const disp = (id) => bead(id, { started_at: '2026-10-20T09:00:00Z', closed_at: '2026-10-20T10:00:00Z', metadata: { dispatch_session: 's' } });
  const win = { beadId: 'bw-gggg', startTs: '2026-10-20T09:00:00Z', humanTurns: 0, preTurns: 0, hookDenials: 0, permissionStalls: 0, closedBy: null };
  const out = report({ beads: [disp('bw-ffff'), disp('bw-gggg')], comments: {}, windows: [win] });
  const [none, zero] = section(out, 'bead  ');
  for (const c of ['releases', 'stalls', 'denials', 'human turns']) {
    assert.equal(none[c], 'no data', `bw-ffff ${c}`);
    assert.equal(zero[c], '0', `bw-gggg ${c}`);
  }
  // attempts and retries come from metadata, so a window-less dispatched bead still has them
  assert.deepEqual([none.attempts, none.retries], ['1', '0']);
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

test('a branch that adds nothing to main is its own reset cause, empty, not other (bw-zttx.2)', () => {
  const mk = (id, reason) => bead(id, { started_at: '2026-10-03T09:00:00Z', closed_at: '2026-10-03T10:00:00Z', metadata: { dispatch_sling: '{}', failure_reason: reason } });
  const out = report({ beads: [mk('bw-kkkk', 'merge queue could not land bw-kkkk: bead/bw-kkkk adds nothing to main'), mk('bw-mmmm', 'merge queue could not land bw-mmmm: bead/bw-mmmm adds nothing to main'), mk('bw-nnnn', 'SECRET gibberish')], comments: {}, windows: [] });
  assert.equal(section(out, 'path  ').find((r) => r.path === 'dispatched')['reset causes'], 'empty:2 other:1');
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

// ---------------------------------------------------------------------------
// Baseline (bw-urbg): regime split and reconstructed-value marking.
// ---------------------------------------------------------------------------

/** A small store spanning all three regimes: bw-m1 manual, before any dispatch; bw-d1 dispatched
 * but merged by hand (no merged_commit), between first dispatch and first merged_commit; bw-q1
 * (the first dispatch AND the first merged_commit) and bw-q2, both through the merge queue; and
 * two bugs closed in the merge-queue era, one with live caused_by, one without. */
function regimeStore() {
  return {
    beads: [
      bead('bw-m1', { started_at: '2026-10-01T09:00:00Z', closed_at: '2026-10-02T09:00:00Z' }),
      bead('bw-d1', { started_at: '2026-10-06T00:00:00Z', closed_at: '2026-10-07T00:00:00Z', metadata: { dispatch_sling: '2026-10-06T00:00:00Z/r1' } }),
      bead('bw-q1', { started_at: '2026-10-05T00:00:00Z', closed_at: '2026-10-10T00:00:00Z', metadata: { dispatch_sling: '2026-10-05T00:00:00Z/r1', merged_commit: 'queuecommit1' } }),
      bead('bw-q2', { started_at: '2026-10-11T00:00:00Z', closed_at: '2026-10-12T00:00:00Z', metadata: { dispatch_sling: '2026-10-11T00:00:00Z/r1', merged_commit: 'queuecommit2' } }),
      bead('bw-bug1', { type: 'bug', started_at: '2026-10-11T00:00:00Z', closed_at: '2026-10-12T00:00:00Z', metadata: {} }),
      bead('bw-bug2', { type: 'bug', started_at: '2026-10-11T00:00:00Z', closed_at: '2026-10-12T00:00:00Z', metadata: { caused_by: 'bw-live-cause' } }),
    ],
    comments: {},
    windows: [],
  };
}

test('regimeDates finds the first dispatch and first merged_commit from the store', () => {
  const dates = regimeDates(regimeStore().beads);
  assert.equal(dates.firstDispatch, '2026-10-05T00:00:00Z');
  assert.equal(dates.firstMergedCommit, '2026-10-10T00:00:00Z');
});

test('regimeOf classifies an instant into manual-only, early dispatch or merge queue, and null stays null', () => {
  const dates = { firstDispatch: '2026-10-05T00:00:00Z', firstMergedCommit: '2026-10-10T00:00:00Z' };
  assert.equal(regimeOf('2026-10-01T00:00:00Z', dates), 'manual-only');
  assert.equal(regimeOf('2026-10-06T00:00:00Z', dates), 'early dispatch');
  assert.equal(regimeOf('2026-10-10T00:00:00Z', dates), 'merge queue'); // the boundary instant itself is in the new regime
  assert.equal(regimeOf('2026-10-12T00:00:00Z', dates), 'merge queue');
  assert.equal(regimeOf(null, dates), null);
});

test('regimeAgentGroups buckets each bead by its own regime, not a blended average', () => {
  const s = regimeStore();
  const dates = regimeDates(s.beads);
  const groups = regimeAgentGroups(s, dates);
  assert.deepEqual(groups.get('manual-only\tmanual').map((a) => a.id), ['bw-m1']);
  assert.deepEqual(groups.get('early dispatch\tdispatched').map((a) => a.id), ['bw-d1']);
  assert.deepEqual(groups.get('merge queue\tdispatched').map((a) => a.id).sort(), ['bw-q1', 'bw-q2']);
  // the two bugs close in the merge-queue era but were never dispatched -- they land on the manual path, same regime
  assert.deepEqual(groups.get('merge queue\tmanual').map((a) => a.id).sort(), ['bw-bug1', 'bw-bug2']);
});

test('augmentBugsWithAttribution fills caused_by from the backfill only when the store has none, and never mutates its input', () => {
  const beads = regimeStore().beads;
  const before = JSON.stringify(beads);
  const rows = [
    { bug: 'bw-bug1', caused_by: 'bw-q1', confidence: 'medium', found_after_landing: true, reason: 'x' },
    { bug: 'bw-bug2', caused_by: 'bw-should-not-apply', confidence: 'high', found_after_landing: true, reason: 'x' },
  ];
  const { beads: out, reconstructedCount } = augmentBugsWithAttribution(beads, rows);
  assert.equal(out.find((b) => b.id === 'bw-bug1').metadata.caused_by, 'bw-q1');
  assert.equal(out.find((b) => b.id === 'bw-bug2').metadata.caused_by, 'bw-live-cause'); // a live value always wins
  assert.equal(reconstructedCount, 1);
  assert.equal(JSON.stringify(beads), before); // the input is read, never written
});

test("augmentBugsWithAttribution recognises a bug by bd's own `issue_type` field, not just `type`", () => {
  const beads = [bead('bw-realbug', { issue_type: 'bug', metadata: {} })];
  const rows = [{ bug: 'bw-realbug', caused_by: 'bw-cause', confidence: 'low', found_after_landing: null, reason: 'x' }];
  const { beads: out, reconstructedCount } = augmentBugsWithAttribution(beads, rows);
  assert.equal(out[0].metadata.caused_by, 'bw-cause');
  assert.equal(reconstructedCount, 1);
});

test('baselineSections splits every metric at the regime dates and marks backfilled DORA values reconstructed', () => {
  const s = regimeStore();
  const dates = regimeDates(s.beads);
  const backfill = {
    deploys: [{ at: '2026-10-11T00:00:00Z', commit: null, source: 'reconstructed' }],
    attribution: [{ bug: 'bw-bug1', caused_by: 'bw-q1', confidence: 'medium', found_after_landing: true, reason: 'x' }],
  };
  const liveDeploys = [{ at: '2026-10-15T00:00:00Z', commit: 'queuecommit1', source: 'activation' }];
  const sections = baselineSections({ ...s, deploys: liveDeploys, repoDir: __dirname }, backfill, dates);

  assert.deepEqual(sections.map((sec) => sec.regime), ['manual-only', 'early dispatch', 'merge queue']);

  const manualOnly = sections.find((sec) => sec.regime === 'manual-only');
  assert.equal(manualOnly.rows.filter((r) => r.key === 'ai.land_rate').length, 0, 'no dispatched work landed in manual-only, so no land-rate row');
  assert.ok(manualOnly.rows.some((r) => r.key === 'flow.cycle_time' && r.window === 'manual-only'));

  const earlyDispatch = sections.find((sec) => sec.regime === 'early dispatch');
  const earlyLandRate = earlyDispatch.rows.find((r) => r.key === 'ai.land_rate');
  assert.equal(earlyLandRate.window, 'early dispatch');

  const mergeQueue = sections.find((sec) => sec.regime === 'merge queue');
  const doraRows = mergeQueue.rows.filter((r) => r.key && r.key.startsWith('dora.'));
  assert.equal(doraRows.length, 4);
  assert.ok(doraRows.every((r) => r.gaps.some((g) => /reconstructed from transcripts/.test(g))), 'every DORA row in the regime with a reconstructed deploy carries that gap');
  const cfr = doraRows.find((r) => r.key === 'dora.change_failure_rate');
  assert.ok(cfr.gaps.some((g) => /reconstructed \(reviewed\) attribution/.test(g)));

  // the early-dispatch regime's deploys are all live (none reconstructed) -- no false marker
  const earlyDoraRows = earlyDispatch.rows.filter((r) => r.key && r.key.startsWith('dora.'));
  assert.ok(earlyDoraRows.every((r) => !r.gaps.some((g) => /reconstructed/.test(g))));
});

test('renderBaseline heads with the reproduce command, lists every regime, and leaks no bead text', () => {
  const s = regimeStore();
  const dates = regimeDates(s.beads);
  const sections = baselineSections({ ...s, deploys: [], repoDir: __dirname }, { deploys: [], attribution: [] }, dates);
  const text = renderBaseline(sections, { reproduceCmd: 'npm run metrics -- --baseline .' });
  assert.ok(text.startsWith('Reproduce: `npm run metrics -- --baseline .`'));
  assert.match(text, /## manual-only/);
  assert.match(text, /## early dispatch/);
  assert.match(text, /## merge queue/);
  assert.ok(!/SECRET/.test(text));
});

test('renderBaseline prints a configured threshold\'s bound and reason directly beside the metric it was set from', () => {
  const s = regimeStore();
  const dates = regimeDates(s.beads);
  const sections = baselineSections({ ...s, deploys: [], repoDir: __dirname }, { deploys: [], attribution: [] }, dates);
  const thresholds = { 'ai.land_rate': { min: 70, reason: 'SECRET-but-not-really a reasoned threshold' } };
  const text = renderBaseline(sections, { reproduceCmd: 'npm run metrics -- --baseline .', thresholds });
  const lines = text.split('\n');
  const landRateLine = lines.findIndex((l) => l.startsWith('land rate:'));
  assert.ok(landRateLine >= 0, 'land rate row is present');
  const blockEnd = lines.findIndex((l, i) => i > landRateLine && l.trim() === '');
  const block = lines.slice(landRateLine, blockEnd).join('\n');
  assert.match(block, /threshold: >= 70 -- SECRET-but-not-really a reasoned threshold/);

  // no thresholds configured: no threshold line anywhere, and the default {} needs no caller-supplied arg
  const plain = renderBaseline(sections, { reproduceCmd: 'npm run metrics -- --baseline .' });
  assert.ok(!/threshold:/.test(plain));
});

test('AC3: the event-loop delay line is part of the metrics output (bw-cztr)', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-report-eventloop-'));
  try {
    const dir = path.join(home, 'metrics', 'event-loop');
    fs.mkdirSync(dir, { recursive: true });
    const sample = { v: 1, at: new Date().toISOString(), p50: 10.2, p99: 55.5, max: 120, count: 3000, commit: 'abc1234' };
    fs.writeFileSync(path.join(dir, `${sample.at.slice(0, 10)}.jsonl`), JSON.stringify(sample) + '\n');
    assert.match(runEventLoop(home), /^event-loop delay \(last 24 h\): 1 window\(s\), 3000 observations, median p50 10\.2 ms, worst p99 55\.5 ms/);
    assert.equal(runEventLoop(path.join(home, 'absent')), 'event-loop delay (last 24 h): no samples');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), '--event-loop'], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /event-loop delay \(last 24 h\): 1 window\(s\)/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
