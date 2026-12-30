'use strict';
// Run: node --test scripts/metrics/session-alert.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { writeBreaches } = require('./alerts.js');
const { ageWords, activeBreachLines, hostSampleLines, run } = require('./session-alert.js');

function writeSamples(home, ...stamps) {
  const dir = path.join(home, 'metrics', 'host');
  fs.mkdirSync(dir, { recursive: true });
  for (const at of stamps) fs.appendFileSync(path.join(dir, `${at.slice(0, 10)}.jsonl`), JSON.stringify({ at }) + '\n');
}

/** A home where the host collector is current, so only breaches are printed. */
function tmpHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-alert-home-'));
  writeSamples(home, new Date().toISOString());
  return home;
}
function rmHome(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// --- bw-erfe AC2: no host sample in 24 hours is said at session start. -----------------------------

const NOW = Date.parse('2026-10-19T12:00:00.000Z');

function withEmptyHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-alert-empty-'));
  try {
    fn(home);
  } finally {
    rmHome(home);
  }
}

test('hostSampleLines: a home with no samples at all says so', () => {
  withEmptyHome((home) => {
    const lines = hostSampleLines(home, NOW, 'win32');
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^NO HOST SAMPLES in the last 24 hours \(none on record\)/);
  });
});

test('hostSampleLines: a newest sample older than 24 hours is named with its age', () => {
  withEmptyHome((home) => {
    writeSamples(home, '2026-10-16T09:00:00.000Z', '2026-10-17T11:00:00.000Z');
    fs.appendFileSync(path.join(home, 'metrics', 'host', '2026-10-17.jsonl'), '{"at":"2026-10-1'); // a torn last line
    assert.match(hostSampleLines(home, NOW, 'win32')[0], /\(last one 2 days ago\)/);
  });
});

test('hostSampleLines: a sample within 24 hours says nothing', () => {
  withEmptyHome((home) => {
    writeSamples(home, '2026-10-18T12:30:00.000Z');
    assert.deepEqual(hostSampleLines(home, NOW, 'win32'), []);
  });
});

test('hostSampleLines: says nothing off Windows, where no collector runs', () => {
  withEmptyHome((home) => assert.deepEqual(hostSampleLines(home, NOW, 'linux'), []));
});

test('run: prints the missing-samples line beside the breaches', () => {
  withEmptyHome((home) => {
    writeBreaches(home, '2026-10-19T11:00:00.000Z', [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]);
    const printed = [];
    const orig = console.log;
    console.log = (line) => printed.push(line);
    try {
      run(home, NOW, 'win32');
    } finally {
      console.log = orig;
    }
    assert.equal(printed.length, 2);
    assert.match(printed[1], /^NO HOST SAMPLES/);
  });
});

// --- ageWords -------------------------------------------------------------------------------------

test('ageWords: just now, minutes, hours, days', () => {
  const now = Date.parse('2026-10-19T12:00:00.000Z');
  assert.equal(ageWords('2026-10-19T12:00:00.000Z', now), 'just now');
  assert.equal(ageWords('2026-10-19T11:55:00.000Z', now), '5 minutes ago');
  assert.equal(ageWords('2026-10-19T11:59:00.000Z', now), '1 minute ago');
  assert.equal(ageWords('2026-10-19T09:00:00.000Z', now), '3 hours ago');
  assert.equal(ageWords('2026-10-19T11:00:00.000Z', now), '1 hour ago');
  assert.equal(ageWords('2026-10-17T12:00:00.000Z', now), '2 days ago');
  assert.equal(ageWords('2026-10-18T12:00:00.000Z', now), '1 day ago');
});

test('ageWords: unparseable as_of returns null', () => {
  assert.equal(ageWords('not a date'), null);
  assert.equal(ageWords(undefined), null);
});

// --- AC1: with breaches it prints each with its age; with none or a missing file it prints nothing;
// on any error it exits 0. -------------------------------------------------------------------------

test('activeBreachLines: with breaches, each line names the metric, value, threshold and age', () => {
  const home = tmpHome();
  try {
    const now = Date.parse('2026-10-19T12:00:00.000Z');
    writeBreaches(home, '2026-10-19T11:00:00.000Z', [
      { metric: 'ai.land_rate', value: 40, threshold: { min: 70 } },
      { metric: 'ai.h_to_closed', value: 60, threshold: { max: 48 } },
    ]);
    const lines = activeBreachLines(home, now);
    assert.deepEqual(lines, [
      'BREACH ai.land_rate: 40 (threshold >= 70) (1 hour ago)',
      'BREACH ai.h_to_closed: 60 (threshold <= 48) (1 hour ago)',
    ]);
  } finally {
    rmHome(home);
  }
});

test('activeBreachLines: an empty breach list prints nothing', () => {
  const home = tmpHome();
  try {
    writeBreaches(home, '2026-10-19T11:00:00.000Z', []);
    assert.deepEqual(activeBreachLines(home), []);
  } finally {
    rmHome(home);
  }
});

test('activeBreachLines: a missing breaches file prints nothing', () => {
  const home = tmpHome();
  try {
    assert.equal(fs.existsSync(path.join(home, 'metrics', 'breaches.json')), false);
    assert.deepEqual(activeBreachLines(home), []);
  } finally {
    rmHome(home);
  }
});

test('activeBreachLines: malformed JSON is swallowed, not thrown', () => {
  const home = tmpHome();
  try {
    fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'breaches.json'), 'not json');
    assert.deepEqual(activeBreachLines(home), []);
  } finally {
    rmHome(home);
  }
});

test('activeBreachLines: an unreadable breaches path (a directory, not a file) is swallowed, not thrown', () => {
  const home = tmpHome();
  try {
    fs.mkdirSync(path.join(home, 'metrics', 'breaches.json'), { recursive: true });
    assert.deepEqual(activeBreachLines(home), []);
  } finally {
    rmHome(home);
  }
});

test('run: prints each active breach line to stdout', () => {
  const home = tmpHome();
  try {
    writeBreaches(home, '2026-10-19T11:00:00.000Z', [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]);
    const printed = [];
    const orig = console.log;
    console.log = (line) => printed.push(line);
    try {
      run(home, Date.now()); // the home's host sample is stamped now
    } finally {
      console.log = orig;
    }
    assert.equal(printed.length, 1);
    assert.match(printed[0], /^BREACH ai\.land_rate: 40 \(threshold >= 70\) \(\d+ days ago\)$/);
  } finally {
    rmHome(home);
  }
});

test('run: a missing file prints nothing and never throws', () => {
  const home = tmpHome();
  try {
    assert.doesNotThrow(() => run(home));
  } finally {
    rmHome(home);
  }
});

// --- CLI: `node scripts/metrics/session-alert.js` exits 0 and prints breaches via BEADWEAVER_HOME --

test('CLI: breaches present, printed, exit 0', () => {
  const home = tmpHome();
  try {
    writeBreaches(home, '2026-10-19T11:00:00.000Z', [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]);
    const r = spawnSync(process.execPath, [path.join(__dirname, 'session-alert.js')], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^BREACH ai\.land_rate: 40 \(threshold >= 70\)/);
  } finally {
    rmHome(home);
  }
});

test('CLI: no breaches file, prints nothing, exit 0', () => {
  const home = tmpHome();
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'session-alert.js')], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
  } finally {
    rmHome(home);
  }
});

test('CLI: malformed breaches file, prints nothing, exit 0 -- "on any error it exits 0"', () => {
  const home = tmpHome();
  try {
    fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'breaches.json'), 'not json');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'session-alert.js')], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
  } finally {
    rmHome(home);
  }
});
