'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { analyse, parseLog } = require('./merge-times.js');

const at = (s) => new Date(Date.parse('2026-12-01T10:00:00.000Z') + s * 1000).toISOString();
const ev = (s, e) => `bw-event ${JSON.stringify({ v: 1, at: at(s), ...e })}`;
const step = (s, name, edge, outcome) => ev(s, { kind: 'step', step: name, edge, ...(outcome ? { outcome } : {}) });
const verb = (s, name) => ev(s, { kind: 'verb', name, prompted: false });
const commit = (id, s, subject) => ({ sha: `sha-${id}-${s}`, at: Date.parse(at(s)), subject: subject || `Title (${id})` });

/** request at 0, queue starts at 10, checks 12-50, squash from 51, commit at 55, pushed at 60, closed at 63. */
const landed = [
  ev(0, { kind: 'request', action: 'merge' }),
  verb(1, 'merge-review'),
  step(10, 're-verify', 'started'),
  step(12, 'rerun', 'started'),
  step(50, 'rerun', 'ended', 'passed'),
  step(50, 're-verify', 'ended', 'passed'),
  step(51, 'squash', 'started'),
  step(60, 'squash', 'ended', 'passed'),
  step(60, 'push', 'started'),
  step(60, 'push', 'ended', 'passed'),
  step(60, 'close', 'started'),
  step(63, 'close', 'ended', 'passed'),
].join('\n');

test('times a merge from the press to the close and splits it into steps that add up', () => {
  const r = analyse(new Map([['bw-aaaa', parseLog(landed)]]), [commit('bw-aaaa', 55)]);
  assert.equal(r.untimed.length, 0);
  const [m] = r.timed;
  assert.equal(m.total, 63);
  assert.equal(m.startKind, 'press');
  assert.deepEqual(m.steps, {
    'waiting in the queue': 10,
    'checks: preparation': 2,
    'check: rerun': 38,
    'between steps': 1,
    'merge itself (squash commit)': 4,
    'push (with kit reinstall)': 5,
    'close the bead': 3,
  });
});

test('starts at the last press before the land, and keeps the first press apart', () => {
  const failed = [verb(-500, 'merge'), step(-490, 're-verify', 'started'), step(-400, 're-verify', 'ended', 'failed')];
  const [m] = analyse(new Map([['bw-aaaa', parseLog([...failed, landed].join('\n'))]]), [commit('bw-aaaa', 55)]).timed;
  assert.equal(m.total, 63);
  assert.equal(m.fromFirstPress, 563);
});

test('a press is void once the bead went back to its session and was verified again', () => {
  const back = [
    [ev(-900, { kind: 'state', to: 'verifying', source: 'reported', cause: 'handoff' })],
    [ev(-900, { kind: 'step', step: 'Merge gate', edge: 'ended', outcome: 'held' })],
  ];
  for (const after of back) {
    const log = [verb(-1000, 'merge'), ...after, ...landed.split('\n').slice(2)].join('\n');
    const r = analyse(new Map([['bw-aaaa', parseLog(log)]]), [commit('bw-aaaa', 55)]);
    assert.equal(r.timed.length, 0);
    assert.equal(r.untimed[0].reason, 'no Merge press or Merge gate queueing recorded before the land');
    assert.equal(r.untimed[0].queueToMerged, 53);
  }
});

test('a batch land records no steps: it is timed from the press to the bead closing, with no split', () => {
  const beads = new Map([
    ['bw-aaaa', { closedAt: Date.parse(at(70)), closeReason: 'Merged to main in abc by the batch merge queue (squash).' }],
    ['bw-bbbb', { closedAt: Date.parse(at(70)), closeReason: 'Closed by hand' }],
  ]);
  const logs = new Map([['bw-aaaa', parseLog(verb(0, 'merge'))], ['bw-bbbb', parseLog(verb(0, 'merge'))]]);
  const r = analyse(logs, [commit('bw-aaaa', 55), commit('bw-bbbb', 55)], beads);
  assert.deepEqual(r.batch.map((m) => [m.id, m.total]), [['bw-aaaa', 70]]);
  assert.deepEqual(r.untimed.map((u) => u.id), ['bw-bbbb']);
});

test('counts a merge it cannot time, with the reason', () => {
  const logs = new Map([
    ['bw-bbbb', parseLog(verb(0, 'merge'))],
    ['bw-cccc', parseLog(landed.split('\n').slice(2).join('\n'))],
  ]);
  const r = analyse(logs, [commit('bw-aaaa', 55), commit('bw-bbbb', 55), commit('bw-cccc', 55)]);
  assert.deepEqual(r.untimed.map((u) => [u.id, u.reason]), [
    ['bw-aaaa', 'no event log for the bead'],
    ['bw-bbbb', 'no push recorded around the commit (not landed by the queue one bead at a time)'],
    ['bw-cccc', 'no Merge press or Merge gate queueing recorded before the land'],
  ]);
});

test('ignores kit reinstall commits and commits that name no bead', () => {
  const r = analyse(new Map(), [commit('bw-aaaa', 1, 'Reinstall the kit after Title (bw-aaaa)'), commit('x', 2, 'Initial commit')]);
  assert.equal(r.timed.length + r.untimed.length, 0);
  assert.equal(r.noBead, 1);
});

test('a merge the Merge gate queued by itself is timed from the gate and marked', () => {
  const log = landed.split('\n').slice(2);
  log.unshift(ev(5, { kind: 'step', step: 'Merge gate', edge: 'ended', outcome: 'queued' }));
  const [m] = analyse(new Map([['bw-aaaa', parseLog(log.join('\n'))]]), [commit('bw-aaaa', 55)]).timed;
  assert.equal(m.startKind, 'gate');
  assert.equal(m.total, 58);
});
