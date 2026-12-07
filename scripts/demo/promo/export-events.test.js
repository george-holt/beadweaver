'use strict';
// Run: node --test scripts/demo/promo/export-events.test.js
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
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

  const events = buildEventLog(beadComments, START);
  const kinds = new Set(events.map((e) => e.kind));
  assert.deepStrictEqual(
    [...kinds].sort(),
    ['conflict', 'conflict-resolved', 'dispatched', 'merged', 'needs-input', 'running', 'verify-fail', 'verify-pass'].sort(),
  );
});

test('AC1 (red/green, bw-vzhd.16): consecutive identical state->merged events collapse to one, keeping the earlier t', () => {
  const beadComments = [
    [
      'bw-ffff',
      [
        ev('sling', START), // t = 0
        ev('verify', '2026-10-18T08:05:00.000Z', { attempt: 1, passed: true, failed: [] }), // t = 300
        ev('state', '2026-10-18T08:05:30.000Z', { to: 'merged' }), // t = 330, kept
        ev('state', '2026-10-18T08:05:31.000Z', { to: 'merged' }), // t = 331, duplicate: dropped
      ],
    ],
  ];

  const events = buildEventLog(beadComments, START);
  const merged = events.filter((e) => e.kind === 'merged');
  assert.strictEqual(merged.length, 1, 'duplicate state->merged collapses to one entry');
  assert.strictEqual(merged[0].t, 330, 'keeps the earlier t');
  assert.strictEqual(events.dropped, 1);
});

test('AC2 (bw-vzhd.16): a bead that legitimately re-enters a state (needs-input, running, needs-input again) keeps both entries', () => {
  const beadComments = [
    [
      'bw-gggg',
      [
        ev('state', '2026-10-18T08:01:00.000Z', { to: 'needs-input' }), // t = 60
        ev('sling', '2026-10-18T08:02:00.000Z'), // t = 120, re-dispatched: dispatched + running
        ev('state', '2026-10-18T08:03:00.000Z', { to: 'needs-input' }), // t = 180, legitimate re-entry
      ],
    ],
  ];

  const events = buildEventLog(beadComments, START);
  const needsInput = events.filter((e) => e.kind === 'needs-input');
  assert.deepStrictEqual(needsInput.map((e) => e.t), [60, 180]);
  assert.strictEqual(events.dropped, 0);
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

test('CLI: reports the dropped duplicate state event count on stderr', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-export-events-'));
  try {
    const beads = [{ id: 'bw-hhhh' }];
    const comments = {
      'bw-hhhh': [
        ev('sling', START),
        ev('state', '2026-10-18T08:05:00.000Z', { to: 'merged' }),
        ev('state', '2026-10-18T08:05:01.000Z', { to: 'merged' }),
      ],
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

    const result = spawnSync(process.execPath, [scriptPath, dir, metaPath, outPath], {
      env: { ...process.env, BW_EXPORT_EVENTS_BD: fakeBd },
      encoding: 'utf8',
    });
    assert.strictEqual(result.status, 0);
    assert.match(result.stderr, /Dropped 1 duplicate state event/);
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

test('bd() spawns with windowsHide (bw-vzhd.19): capture-and-export runs it inside the extension host, which has no console on Windows', () => {
  const src = fs.readFileSync(path.join(__dirname, 'export-events.js'), 'utf8');
  const call = /spawnSync\(cmd, \[\.\.\.pre, \.\.\.args\], \{[^}]*\}/.exec(src);
  assert.ok(call, 'bd() spawnSync call not found');
  assert.match(call[0], /windowsHide: true/);
});

test('bdCommand runs bd.exe directly, not through bd.js (bw-vzhd.19): bd.js re-spawns bd.exe without windowsHide, so a hidden node parent leaves bd.exe to open its own visible console', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-events-bd-'));
  const bin = path.join(dir, 'node_modules', '@beads', 'bd', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const f of [path.join(dir, 'bd.cmd'), path.join(bin, 'bd.js'), path.join(bin, 'bd.exe')]) fs.writeFileSync(f, '');
  const saved = { PATH: process.env.PATH, BD: process.env.BW_EXPORT_EVENTS_BD };
  process.env.PATH = dir;
  delete process.env.BW_EXPORT_EVENTS_BD;
  try {
    const { bdCommand } = require('./export-events.js');
    assert.deepStrictEqual(bdCommand(), [path.join(bin, 'bd.exe'), []]);
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.BD !== undefined) process.env.BW_EXPORT_EVENTS_BD = saved.BD;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-vzhd.22: a shot names its own beads, so the export reads only those -- not every bead in the ~100-bead
// "complex" workspace, one bd call each, while the shot's window waits.
test('readWorkspaceComments with ids reads only those beads and never lists the workspace', () => {
  const { readWorkspaceComments } = require('./export-events.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-export-events-'));
  const saved = process.env.BW_EXPORT_EVENTS_BD;
  try {
    const fakeBd = path.join(dir, 'fake-bd.js');
    fs.writeFileSync(
      fakeBd,
      `const args = process.argv.slice(2);
      if (args[0] === 'list') { process.stderr.write('listed the workspace'); process.exit(1); }
      if (args[0] === 'comments') { console.log(JSON.stringify([{ text: 'c-' + args[1] }])); } else { process.exit(1); }`,
    );
    process.env.BW_EXPORT_EVENTS_BD = fakeBd;
    assert.deepStrictEqual(readWorkspaceComments(dir, ['bw-eeee']), [['bw-eeee', ['c-bw-eeee']]]);
    // bw-phvr: `sling` is a line in the local journal since bw-kszn, so a take only has dispatched/running if it is read too.
    fs.mkdirSync(path.join(dir, '.beads', 'bw-events'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.beads', 'bw-events', 'bw-eeee.jsonl'), 'bw-event {"v":1,"kind":"sling"}\n');
    assert.deepStrictEqual(readWorkspaceComments(dir, ['bw-eeee']), [['bw-eeee', ['c-bw-eeee', 'bw-event {"v":1,"kind":"sling"}']]]);
  } finally {
    if (saved === undefined) delete process.env.BW_EXPORT_EVENTS_BD;
    else process.env.BW_EXPORT_EVENTS_BD = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
