'use strict';
// Run: node --test scripts/metrics/bdWrites.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bdWritesReport, analyse, writesIn, KEY_MEDIAN, KEY_P95 } = require('./bdWrites.js');
const { loadThresholds, writeBreaches } = require('./alerts.js');
const { activeBreachLines } = require('./session-alert.js');

const phase = (name) => ({ name, startMs: 0, durationMs: 5, result: 'ok' });
const sample = (at, beadId, names) => ({ v: 1, at, action: 'x', beadId, phases: names.map(phase) });
const landed = (id, closedAt) => ({ id, status: 'closed', closed_at: closedAt, metadata: { merged_commit: 'abc' } });

// Fixture: four landed beads since the first sample (2026-11-05). Writes: a=1, b=3, c=0 (sampled, reads only), d=0 (no sample).
// bw-old closed before the first sample and bw-open never landed: neither counts.
const SAMPLES = [
  sample('2026-11-05T09:00:00Z', 'bw-aaaa', ['bd update', 'bd show']),
  sample('2026-11-05T10:00:00Z', 'bw-bbbb', ['bd update', 'bd close', 'bd show']),
  sample('2026-11-05T11:00:00Z', 'bw-bbbb', ['bd create', 'git fetch', 'bd comments']),
  sample('2026-11-05T12:00:00Z', 'bw-cccc', ['bd show', 'bd list']),
  sample('2026-11-05T12:30:00Z', undefined, ['bd update']),
];
const BEADS = [
  landed('bw-aaaa', '2026-11-06T00:00:00Z'),
  landed('bw-bbbb', '2026-11-07T00:00:00Z'),
  landed('bw-cccc', '2026-11-08T00:00:00Z'),
  landed('bw-dddd', '2026-11-09T00:00:00Z'),
  landed('bw-old0', '2026-11-01T00:00:00Z'),
  { id: 'bw-open', status: 'in_progress', metadata: {} },
];

test('AC3: writes per landed bead are computed from a fixture: median and p95 of [1,3,0,0]', () => {
  assert.equal(writesIn(SAMPLES[1]), 2);
  assert.equal(writesIn(SAMPLES[2]), 1, 'git fetch and bd comments are not writes');
  const a = analyse(SAMPLES, BEADS);
  assert.deepEqual(a.perBead.map((x) => [x.id, x.writes]).sort(), [['bw-aaaa', 1], ['bw-bbbb', 3], ['bw-cccc', 0], ['bw-dddd', 0]]);
  assert.equal(a.n, 4);
  assert.equal(a.median, 0); // nearest rank of sorted [0,0,1,3]: the 2nd value
  assert.equal(a.p95, 3);
  assert.equal(a.noSample, 1);
});

test('the report prints the figure and its gaps', () => {
  const { text } = bdWritesReport(SAMPLES, BEADS, {});
  assert.match(text, /last 4 landed beads/);
  assert.match(text, /p95 3/);
  assert.match(text, /1 of 4 have no latency sample/);
});

test('no samples is a gap, not 0', () => {
  const { metrics } = bdWritesReport([], BEADS, {});
  assert.equal(metrics[0].value, null);
});

test('AC2: the checked-in thresholds name both keys, and a breach reaches the session-start lines', () => {
  const th = loadThresholds();
  assert.equal(typeof th[KEY_P95].max, 'number');
  assert.equal(typeof th[KEY_MEDIAN].max, 'number');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bdw-'));
  try {
    const many = Array.from({ length: 10 }, () => 'bd update');
    const { breaches } = bdWritesReport([sample('2026-11-05T09:00:00Z', 'bw-aaaa', many.concat(many, many, many))], [landed('bw-aaaa', '2026-11-06T00:00:00Z')], { [KEY_P95]: { max: 5 } });
    assert.equal(breaches.length, 1);
    writeBreaches(home, new Date().toISOString(), breaches);
    assert.equal(activeBreachLines(home, Date.now()).length, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AC1: report.js --bd-writes prints the section', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bdw-cli-'));
  try {
    fs.mkdirSync(path.join(home, 'metrics', 'latency'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'latency', '2026-11-05.jsonl'), SAMPLES.map((s) => JSON.stringify(s)).join('\n') + '\n');
    const beadsFile = path.join(home, 'beads.json');
    fs.writeFileSync(beadsFile, JSON.stringify(BEADS));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), '--bd-writes', '--beads-json', beadsFile], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /bd writes per landed bead/);
    assert.match(r.stdout, /median 0, p95 3/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
