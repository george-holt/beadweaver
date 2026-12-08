'use strict';

// bw-egej.12: the release check names every blocker, and passes only when none is present.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runChecks, format, EPICS, TRIAL_PASS } = require('./check.js');

/** Dependencies where everything passes; each test breaks one thing. */
function good(over = {}) {
  return {
    version: '0.1.0',
    beadStatus: () => 'closed',
    beadMetadata: () => TRIAL_PASS,
    readBreaches: () => ({ as_of: '2026-12-06T00:00:00Z', breaches: [{ metric: 'disk.free_pct', value: 5, threshold: 10 }] }),
    readCleanInstall: () => ({ version: '0.1.0', result: 'pass', at: '2026-12-05' }),
    repoVisibility: () => 'PUBLIC',
    readChangelog: () => '# Changelog\n\n## [0.1.0] - 2026-12-06\n\n- first\n',
    network: () => ({ ran: true, exit: 0 }),
    ...over,
  };
}

const failing = (deps) => runChecks(deps).results.filter((r) => !r.pass).map((r) => r.id);

test('everything present: allowed, every check passes', () => {
  const r = runChecks(good());
  assert.equal(r.allowed, true);
  assert.equal(r.results.length, 7);
  assert.match(format(r), /RELEASE ALLOWED/);
});

test('an open epic blocks and is named; each of the four is read', () => {
  const asked = [];
  const deps = good({ beadStatus: (id) => (asked.push(id), id === 'bw-qazu' ? 'in_progress' : 'closed') });
  const r = runChecks(deps);
  assert.deepEqual(r.results.filter((x) => !x.pass).map((x) => x.id), ['epics']);
  assert.match(r.results[0].reason, /bw-qazu is in_progress/);
  assert.deepEqual(asked, EPICS);
  assert.deepEqual(failing(good({ beadStatus: () => undefined })), ['epics']);
});

test('a latency breach blocks; a non-latency breach does not; no breaches file blocks', () => {
  const breach = { metric: 'latency.bd_write.actual_p95_ms', value: 161477.3, threshold: { max: 1000, reason: 'x' } };
  const deps = good({ readBreaches: () => ({ breaches: [breach] }) });
  assert.deepEqual(failing(deps), ['health']);
  assert.match(runChecks(deps).results[1].reason, /latency\.bd_write\.actual_p95_ms 161477 \(limit 1000\)/);
  assert.deepEqual(failing(good({ readBreaches: () => undefined })), ['health']);
});

test('clean install: missing, other version, failed all block', () => {
  assert.deepEqual(failing(good({ readCleanInstall: () => undefined })), ['clean-install']);
  assert.deepEqual(failing(good({ readCleanInstall: () => ({ version: '0.0.9', result: 'pass' }) })), ['clean-install']);
  assert.deepEqual(failing(good({ readCleanInstall: () => ({ version: '0.1.0', result: 'fail' }) })), ['clean-install']);
});

// bw-pmzq: the check reads what the sandbox runner (scripts/clean-windows) actually writes, not a file of its own.
test('clean install: a result saved by the runner is what the release check reads', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const lib = require('../clean-windows/lib');
  const { realDeps } = require('./check.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pmzq-'));
  const saved = process.env.BW_CLEAN_WINDOWS_DIR;
  process.env.BW_CLEAN_WINDOWS_DIR = dir;
  try {
    const deps = realDeps();
    assert.equal(deps.readCleanInstall(), undefined, 'no run saved yet');
    const at = '2026-12-07T21:46:33.434Z';
    lib.writeLastRun(dir, { at, passed: true, version: deps.version, runDir: 'x', problems: [] });
    const passing = { ...good(), version: deps.version, readCleanInstall: deps.readCleanInstall };
    assert.deepEqual(failing(passing), []);
    assert.match(runChecks(passing).results.find((r) => r.id === 'clean-install').reason, new RegExp(`passed on ${deps.version}`));
    lib.writeLastRun(dir, { at, passed: false, version: deps.version, runDir: 'x', problems: ['p'] });
    assert.deepEqual(failing(passing), ['clean-install']);
    lib.writeLastRun(dir, { at, passed: true, version: '0.0.1', runDir: 'x', problems: [] });
    assert.deepEqual(failing(passing), ['clean-install']);
  } finally {
    if (saved === undefined) delete process.env.BW_CLEAN_WINDOWS_DIR;
    else process.env.BW_CLEAN_WINDOWS_DIR = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('trial: unrecorded or a negative result blocks', () => {
  assert.deepEqual(failing(good({ beadMetadata: () => undefined })), ['trial']);
  assert.deepEqual(failing(good({ beadMetadata: () => 'stopped' })), ['trial']);
});

test('repo: private or missing blocks', () => {
  assert.deepEqual(failing(good({ repoVisibility: () => 'PRIVATE' })), ['repo']);
  assert.deepEqual(failing(good({ repoVisibility: () => undefined })), ['repo']);
});

test('changelog: no file, or no entry for this version (a longer version does not count) blocks', () => {
  assert.deepEqual(failing(good({ readChangelog: () => undefined })), ['changelog']);
  assert.deepEqual(failing(good({ readChangelog: () => '## [0.0.9]\n' })), ['changelog']);
  assert.deepEqual(failing(good({ readChangelog: () => '## 0.1.01\n' })), ['changelog']);
  assert.deepEqual(failing(good({ readChangelog: () => '## 0.1.0\n' })), []);
});

test('network: failing or absent script blocks', () => {
  assert.deepEqual(failing(good({ network: () => ({ ran: true, exit: 1 }) })), ['network']);
  assert.deepEqual(failing(good({ network: () => ({ ran: false }) })), ['network']);
});

test('every blocker is named at once, failures first, verdict last; a throwing dep is a fail', () => {
  const deps = good({
    repoVisibility: () => 'PRIVATE',
    readChangelog: () => undefined,
    network: () => {
      throw new Error('boom');
    },
  });
  const r = runChecks(deps);
  assert.equal(r.allowed, false);
  assert.deepEqual(failing(deps).sort(), ['changelog', 'network', 'repo']);
  const lines = format(r).split('\n');
  assert.ok(lines.slice(0, 3).every((l) => l.startsWith('FAIL')));
  assert.match(lines[lines.length - 1], /NOT ALLOWED: 3 blockers/);
  assert.match(format(r), /check threw: boom/);
});
