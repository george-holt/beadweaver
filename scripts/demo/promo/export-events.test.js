'use strict';
// Run: node --test scripts/demo/promo/export-events.test.js
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildEventLog, parseStoredEvent, contractKindsOf } = require('./export-events.js');

const START = '2026-10-18T08:00:00.000Z';

function ev(kind, at, over = {}) {
  return `bw-event ${JSON.stringify({ v: 1, at, kind, ...over })}`;
}

test('parseStoredEvent reads back a well-formed event and rejects anything else', () => {
  assert.deepStrictEqual(parseStoredEvent(ev('sling', START)), { v: 1, at: START, kind: 'sling' });
  assert.strictEqual(parseStoredEvent('a human note'), undefined);
  assert.strictEqual(parseStoredEvent('bw-event {not json'), undefined);
  assert.strictEqual(parseStoredEvent(`bw-event ${JSON.stringify({ v: 2, at: START, kind: 'sling' })}`), undefined, 'unknown version');
  assert.strictEqual(parseStoredEvent(`bw-event ${JSON.stringify({ v: 1, at: START, kind: 'bogus' })}`), undefined, 'unknown kind');
});

test('contractKindsOf maps each stored kind onto the footage contract kinds (bw-vzhd.5 EVENT_KINDS)', () => {
  assert.deepStrictEqual(contractKindsOf({ kind: 'sling' }), ['dispatched', 'running']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'state', to: 'needs-input' }), ['needs-input']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'state', to: 'merged' }), ['merged']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'verify', passed: true }), ['verify-pass']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'verify', passed: false }), ['verify-fail']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'conflict', files: ['a.ts'] }), ['conflict']);
  assert.deepStrictEqual(contractKindsOf({ kind: 'conflict-resolved', files: ['a.ts'] }), ['conflict-resolved']);
  // Not part of the contract: dropped, not mapped to anything.
  assert.deepStrictEqual(contractKindsOf({ kind: 'state', to: 'needs-merge' }), []);
  assert.deepStrictEqual(contractKindsOf({ kind: 'state', to: 'failed' }), []);
  assert.deepStrictEqual(contractKindsOf({ kind: 'verb', name: 'merge', prompted: false }), []);
  assert.deepStrictEqual(contractKindsOf({ kind: 'reconcile', rule: 'verify-lost-session' }), []);
  assert.deepStrictEqual(contractKindsOf({ kind: 'dependency-repair', context: 'session', ok: true, detail: '' }), []);
});

test('AC1 (red/green): kinds are mapped, t is seconds relative to the recording start, the log is sorted, and earlier events are dropped', () => {
  const beadComments = [
    [
      'bw-aaaa',
      [
        ev('sling', '2026-10-18T07:59:00.000Z'), // before the recording starts: dropped entirely
        ev('sling', START), // t = 0
        ev('verify', '2026-10-18T08:05:00.000Z', { attempt: 1, passed: true, failed: [] }), // t = 300
        ev('state', '2026-10-18T08:05:30.000Z', { to: 'merged' }), // t = 330
      ],
    ],
    [
      'bw-bbbb',
      [
        ev('sling', '2026-10-18T08:02:00.000Z'), // t = 120, interleaves with bw-aaaa above
      ],
    ],
  ];

  const events = buildEventLog(beadComments, START);

  assert.deepStrictEqual(
    events.map((e) => e.t),
    [...events.map((e) => e.t)].sort((a, b) => a - b),
    'sorted by t',
  );
  assert.deepStrictEqual(events, [
    { t: 0, kind: 'dispatched', beadId: 'bw-aaaa' },
    { t: 0, kind: 'running', beadId: 'bw-aaaa' },
    { t: 120, kind: 'dispatched', beadId: 'bw-bbbb' },
    { t: 120, kind: 'running', beadId: 'bw-bbbb' },
    { t: 300, kind: 'verify-pass', beadId: 'bw-aaaa' },
    { t: 330, kind: 'merged', beadId: 'bw-aaaa' },
  ]);
});

test('AC2: every one of the eight contract kinds is produced by some fixture', () => {
  const beadComments = [
    [
      'bw-cccc',
      [
        ev('sling', '2026-10-18T08:00:00.000Z'), // dispatched, running
        ev('state', '2026-10-18T08:01:00.000Z', { to: 'needs-input' }), // needs-input
        ev('verify', '2026-10-18T08:02:00.000Z', { attempt: 1, passed: false, failed: ['npm test'] }), // verify-fail
        ev('conflict', '2026-10-18T08:03:00.000Z', { files: ['a.ts'] }), // conflict
        ev('conflict-resolved', '2026-10-18T08:04:00.000Z', { files: ['a.ts'] }), // conflict-resolved
        ev('verify', '2026-10-18T08:05:00.000Z', { attempt: 2, passed: true, failed: [] }), // verify-pass
        ev('state', '2026-10-18T08:06:00.000Z', { to: 'merged' }), // merged
      ],
    ],
  ];

  const kinds = new Set(buildEventLog(beadComments, START).map((e) => e.kind));
  assert.deepStrictEqual(
    [...kinds].sort(),
    ['conflict', 'conflict-resolved', 'dispatched', 'merged', 'needs-input', 'running', 'verify-fail', 'verify-pass'].sort(),
  );
});

test('CLI: writes events.json from a demo workspace, reading every bead, mapping kinds, in sorted order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-export-events-'));
  try {
    const beads = [{ id: 'bw-dddd' }, { id: 'bw-eeee' }];
    const comments = {
      'bw-dddd': [ev('sling', START), ev('state', '2026-10-18T08:10:00.000Z', { to: 'merged' })],
      'bw-eeee': [ev('sling', '2026-10-18T08:05:00.000Z')],
    };
    const fakeBd = path.join(dir, 'fake-bd.js');
    fs.writeFileSync(
      fakeBd,
      `
      const args = process.argv.slice(2);
      const beads = ${JSON.stringify(beads)};
      const comments = ${JSON.stringify(comments)};
      if (args[0] === 'list') {
        console.log(JSON.stringify(beads));
      } else if (args[0] === 'comments') {
        console.log(JSON.stringify((comments[args[1]] || []).map((text) => ({ text }))));
      } else {
        throw new Error('unexpected bd args: ' + args.join(' '));
      }
      `,
    );
    const metaPath = path.join(dir, 'recording-meta.json');
    fs.writeFileSync(metaPath, JSON.stringify({ recordingStart: START }));
    const outPath = path.join(dir, 'events.json');
    const scriptPath = path.join(__dirname, 'export-events.js');

    execFileSync(process.execPath, [scriptPath, dir, metaPath, outPath], {
      env: { ...process.env, BW_EXPORT_EVENTS_BD: fakeBd },
      encoding: 'utf8',
    });

    const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.deepStrictEqual(written, [
      { t: 0, kind: 'dispatched', beadId: 'bw-dddd' },
      { t: 0, kind: 'running', beadId: 'bw-dddd' },
      { t: 300, kind: 'dispatched', beadId: 'bw-eeee' },
      { t: 300, kind: 'running', beadId: 'bw-eeee' },
      { t: 600, kind: 'merged', beadId: 'bw-dddd' },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: a missing recordingStart is rejected without writing anything', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-export-events-'));
  try {
    const metaPath = path.join(dir, 'recording-meta.json');
    fs.writeFileSync(metaPath, JSON.stringify({}));
    const outPath = path.join(dir, 'events.json');
    const scriptPath = path.join(__dirname, 'export-events.js');
    assert.throws(() => execFileSync(process.execPath, [scriptPath, dir, metaPath, outPath], { stdio: 'pipe' }));
    assert.strictEqual(fs.existsSync(outPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
