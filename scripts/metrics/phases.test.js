'use strict';
// Run: node --test scripts/metrics/phases.test.js
const test = require('node:test');
const assert = require('node:assert');
const {
  phasesReport,
  renderReport,
  parseEvent,
  eventsFromComments,
  timelineEntries,
  phaseDurationEntries,
  rebaseAndRetryCounts,
  hasNoReportedPhases,
  median,
  p90,
} = require('./phases.js');

const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const phase = (at, name, extra) => ev({ at, kind: 'phase', phase: name, ...extra });
const step = (at, name, edge, extra) => ev({ at, kind: 'step', step: name, edge, ...extra });
const bead = (id) => ({ id });
const run = (bead, at, failed, durationMs = 1000) => ({ bead, at, failed, durationMs, passed: failed ? 0 : 1, skipped: 0 });

// ---------------------------------------------------------------------------
// Fixture: a bead moving cleanly through scope -> red -> green (ac1.1), backed by real runs, plus
// a second AC's red/green pair with NO backing runs at all -- the regrettable pattern this module
// exists to catch. Also one rebase, one merge retry (two re-verify attempts) and a long `refactor`.
// ---------------------------------------------------------------------------

const BEAD_A = 'bw-aaaa'; // clean + violations, all in one bead
const BEAD_B = 'bw-bbbb'; // steps only, no phase reports at all -- "agents not reporting"
const BEAD_C = 'bw-cccc'; // no events whatsoever -- never touched, not "not reporting"

function fixture() {
  const beadAEvents = [
    phase('2026-10-20T00:00:00Z', 'scope'),
    phase('2026-10-20T00:10:00Z', 'red', { ac: 1, behavior: 1 }), // backed by the 00:10:30 failing run
    phase('2026-10-20T00:15:00Z', 'green', { ac: 1, behavior: 1 }), // backed: same run falls in the window before it too
    phase('2026-10-20T00:15:00Z', 'red', { ac: 2, behavior: 1 }), // unbacked: no failing run ever recorded for this red (its window is [00:15, 00:45))
    phase('2026-10-20T00:45:00Z', 'green', { ac: 2, behavior: 1 }), // unbacked from the green side too (no failing run in [00:15, 00:45))
    phase('2026-10-20T00:45:00Z', 'refactor'), // runs long: 3h to the next entry (rebase), over the 2h default threshold
    phase('2026-10-20T03:45:00Z', 'rebase'),
    step('2026-10-20T03:50:00Z', 're-verify', 'started'),
    step('2026-10-20T03:51:00Z', 're-verify', 'ended', { outcome: 'failed' }),
    step('2026-10-20T03:55:00Z', 're-verify', 'started'), // second attempt: one merge retry
    step('2026-10-20T03:56:00Z', 're-verify', 'ended', { outcome: 'passed' }),
    phase('2026-10-20T04:00:00Z', 'handoff'), // still open: nothing follows it
  ];
  const beadARuns = [
    run(BEAD_A, '2026-10-20T00:10:30Z', 1, 1000), // the only run on this bead: backs ac1.1's red and its green
  ];
  const beadBEvents = [step('2026-10-20T01:00:00Z', 'verify', 'started'), step('2026-10-20T01:05:00Z', 'verify', 'ended', { outcome: 'passed' })];

  return {
    beads: [bead(BEAD_A), bead(BEAD_B), bead(BEAD_C)],
    comments: { [BEAD_A]: beadAEvents, [BEAD_B]: beadBEvents },
    runs: [...beadARuns],
  };
}

// --- AC1: on a fixture of events and runs, each pattern is detected with the right counts. ------

test('parseEvent/eventsFromComments: phase and step events round-trip; an unknown phase or a foreign comment is skipped', () => {
  assert.equal(parseEvent('a human note'), undefined);
  assert.equal(parseEvent(ev({ kind: 'phase', phase: 'not-a-phase', at: '2026-10-20T00:00:00Z' })), undefined);
  const events = eventsFromComments(['a human note', phase('2026-10-20T00:00:00Z', 'scope'), step('2026-10-20T00:01:00Z', 'rebase', 'started')]);
  assert.deepEqual(events.map((e) => e.kind), ['phase', 'step']);
});

test('timelineEntries/phaseDurationEntries: a phase\'s duration runs to the next entry (phase, step or test run); the last is open', () => {
  const events = eventsFromComments([phase('2026-10-20T00:00:00Z', 'scope'), phase('2026-10-20T00:10:00Z', 'red', { ac: 1, behavior: 1 })]);
  const runs = [run(BEAD_A, '2026-10-20T00:05:00Z', 1, 60000)]; // started 00:04, inside the scope phase
  const entries = timelineEntries(events, runs);
  assert.deepEqual(entries.map((e) => e.kind), ['phase', 'test-run', 'phase']);
  const durations = phaseDurationEntries(entries);
  assert.equal(durations[0].phase, 'scope');
  assert.equal(durations[0].durationMs, Date.parse('2026-10-20T00:04:00Z') - Date.parse('2026-10-20T00:00:00Z'), 'scope ends when the test run starts, not when red is reported');
  assert.equal(durations[1].phase, 'red');
  assert.equal(durations[1].durationMs, undefined, 'the last phase has nothing after it: open');
});

test('phasesReport detects every pattern, with the right counts, over the fixture', () => {
  const result = phasesReport(fixture());

  // median/p90 per phase: scope has one closed sample, red has two (ac1.1: ~30s; ac2.1: 30m).
  assert.equal(result.phaseDurations.scope.n, 1);
  assert.equal(result.phaseDurations.scope.medianMs, Date.parse('2026-10-20T00:10:00Z') - Date.parse('2026-10-20T00:00:00Z'));
  assert.equal(result.phaseDurations.red.n, 2);
  assert.equal(result.phaseDurations.handoff.n, 0, 'the last phase on the bead is still open: no sample');

  // greens without a failing run before them: only ac2.1's green (ac1.1 is backed by the 00:10:30 failing run).
  assert.equal(result.greensWithoutFailingRun.length, 1);
  assert.deepEqual(result.greensWithoutFailingRun[0], { bead: BEAD_A, ac: 2, behavior: 1, at: '2026-10-20T00:45:00Z' });

  // reds without any failing run in their own window: only ac2.1's red (ac1.1's red is backed by the same run).
  assert.equal(result.redsWithoutFailingRun.length, 1);
  assert.deepEqual(result.redsWithoutFailingRun[0], { bead: BEAD_A, ac: 2, behavior: 1, at: '2026-10-20T00:15:00Z' });

  // phases over the default 2h threshold: only the 3h refactor.
  assert.equal(result.phasesOverThreshold.length, 1);
  assert.equal(result.phasesOverThreshold[0].phase, 'refactor');
  assert.equal(result.phasesOverThreshold[0].bead, BEAD_A);
  assert.equal(result.phasesOverThreshold[0].durationMs, 3 * 3600000);

  // rebase/merge retry counts: one reported rebase, one merge retry (two re-verify attempts, first is not a retry).
  assert.deepEqual(result.rebaseRetryCounts, [{ bead: BEAD_A, rebases: 1, mergeRetries: 1 }]);

  // beads with no reported phases: only bw-bbbb (has steps, zero phase events); bw-cccc has no events at all and is not flagged.
  assert.deepEqual(result.beadsWithNoReportedPhases, [BEAD_B]);
});

test('phasesOverThreshold respects a custom --threshold-ms', () => {
  const result = phasesReport(fixture(), { thresholdMs: 10 * 60 * 1000 }); // 10m: ac2.1's red (30m) and the refactor (3h) now both qualify; scope's exact 10m does not (strictly over, not at)
  const phasesFlagged = result.phasesOverThreshold.map((o) => o.phase).sort();
  assert.deepEqual(phasesFlagged, ['red', 'refactor'].sort());
});

test('a green with nothing before it (no earlier phase report) is checked against an open-ended window, not skipped', () => {
  const comments = { [BEAD_A]: [phase('2026-10-20T00:00:00Z', 'green', { ac: 1, behavior: 1 })] };
  const runsBacked = { beads: [bead(BEAD_A)], comments, runs: [run(BEAD_A, '2026-10-19T12:00:00Z', 1, 60000)] };
  const runsUnbacked = { beads: [bead(BEAD_A)], comments, runs: [] };
  assert.equal(phasesReport(runsBacked).greensWithoutFailingRun.length, 0, 'a failing run any time before the first-ever green still backs it');
  assert.equal(phasesReport(runsUnbacked).greensWithoutFailingRun.length, 1);
});

test('a red with nothing after it (still open) is checked against an open-ended window, not skipped', () => {
  const comments = { [BEAD_A]: [phase('2026-10-20T00:00:00Z', 'red', { ac: 1, behavior: 1 })] };
  const runsBacked = { beads: [bead(BEAD_A)], comments, runs: [run(BEAD_A, '2026-10-21T12:00:00Z', 1, 60000)] };
  const runsUnbacked = { beads: [bead(BEAD_A)], comments, runs: [] };
  assert.equal(phasesReport(runsBacked).redsWithoutFailingRun.length, 0, 'a failing run any time after the still-open red still backs it');
  assert.equal(phasesReport(runsUnbacked).redsWithoutFailingRun.length, 1);
});

test('rebaseAndRetryCounts: a rebase step with no matching phase still counts; a single re-verify is not a retry', () => {
  const events = eventsFromComments([step('2026-10-20T00:00:00Z', 'rebase', 'started'), step('2026-10-20T00:01:00Z', 'rebase', 'ended'), step('2026-10-20T00:02:00Z', 're-verify', 'started')]);
  assert.deepEqual(rebaseAndRetryCounts(events), { rebases: 1, mergeRetries: 0 });
});

test('hasNoReportedPhases: true only when steps exist with zero phase reports; false with neither or with both', () => {
  assert.equal(hasNoReportedPhases(eventsFromComments([step('2026-10-20T00:00:00Z', 'verify', 'started')])), true);
  assert.equal(hasNoReportedPhases(eventsFromComments([])), false, 'no events at all is not "not reporting"');
  assert.equal(hasNoReportedPhases(eventsFromComments([step('2026-10-20T00:00:00Z', 'verify', 'started'), phase('2026-10-20T00:01:00Z', 'scope')])), false);
});

test('median/p90: standard definitions over a small sample', () => {
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  assert.equal(p90([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 9);
  assert.equal(p90([]), null);
});

test('renderReport prints every pattern\'s section with its count', () => {
  const text = renderReport(phasesReport(fixture()));
  assert.match(text, /phase durations \(median \/ p90, n\):/);
  assert.match(text, /greens with no failing run before them: 1/);
  assert.match(text, /reds with no failing run at all: 1/);
  assert.match(text, /phases over 2\.0h: 1/);
  assert.match(text, /rebase\/merge retry counts per bead: 1/);
  assert.match(text, /beads with no reported phases \(agents not reporting\): 1/);
});
