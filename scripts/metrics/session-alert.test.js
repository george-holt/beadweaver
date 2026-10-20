'use strict';
// Run: node --test scripts/metrics/session-alert.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { writeBreaches } = require('./alerts.js');
const { ageWords, activeBreachLines, run } = require('./session-alert.js');

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-alert-home-'));
}
function rmHome(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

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
    const now = Date.parse('2026-10-19T12:00:00.000Z');
    const printed = [];
    const orig = console.log;
    console.log = (line) => printed.push(line);
    try {
      run(home, now);
    } finally {
      console.log = orig;
    }
    assert.deepEqual(printed, ['BREACH ai.land_rate: 40 (threshold >= 70) (1 hour ago)']);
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
