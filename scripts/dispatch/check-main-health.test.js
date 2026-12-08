'use strict';
// Run: node --test scripts/dispatch/check-main-health.test.js
// Builds a throwaway git+bd repo per docs/testing.md ("never against bw-demo, a real repo, or the
// live bead store") and runs the real script end to end against it -- the "isolated repo" the
// bead's acceptance criteria ask for.

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runBd } = require('../../kit/hooks/lib/bd-common');
const { initStore } = require('../../kit/test/prepared-store');
const { main, redMainAcceptance } = require('./check-main-health.js');

function git(args, cwd) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

function setup() {
  if (!process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = `check-main-health-test-${process.pid}`;
  const sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-red-main-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'main'], sandbox);
  git(['config', 'user.email', 'test@example.com'], sandbox);
  git(['config', 'user.name', 'Test'], sandbox);
  git(['config', 'beads.role', 'contributor'], sandbox);
  fs.writeFileSync(path.join(sandbox, 'run-tests.js'), FIXTURE);
  git(['add', '.'], sandbox);
  git(['commit', '-q', '-m', 'init'], sandbox);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'],{ cwd: sandbox });
  return sandbox;
}

function teardown(sandbox) {
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
  } catch {
    /* best effort -- embedded Dolt server may already be down */
  }
  try {
    fs.rmSync(sandbox, { recursive: true, force: true });
  } catch {
    /* best effort on Windows: a just-exited dolt server can briefly hold a file lock */
  }
}

/** Writes test-results/timings.json (the shape src/test/suite/reporter.ts writes) then exits 0/1 by FIXTURE_FAIL. */
const FIXTURE = `
const fs = require('fs');
const path = require('path');
const fail = process.env.FIXTURE_FAIL === '1';
const dir = path.join(__dirname, 'test-results');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'timings.json'), JSON.stringify({
  tests: [{ title: 'Suite failing test', suite: 'Suite', durationMs: 1, state: fail ? 'failed' : 'passed' }],
}));
process.exit(fail ? 1 : 0);
`;

function openBeadsFor(sandbox, title) {
  const { out } = runBd(['list', '--metadata-field', `red_main_test=${title}`, '--json'], { cwd: sandbox });
  return JSON.parse(out || '[]');
}

test('a failing test files exactly one open bead naming the test and the commit; a repeat updates it', () => {
  const sandbox = setup();
  try {
    const report = path.join(sandbox, 'test-results', 'timings.json');
    process.env.FIXTURE_FAIL = '1';

    main(['--repo', sandbox, '--report', report, '--cmd', 'node run-tests.js', '--commit', 'deadbeef']);
    let beads = openBeadsFor(sandbox, 'Suite failing test');
    assert.strictEqual(beads.length, 1, 'exactly one bead filed');
    assert.strictEqual(beads[0].metadata.red_main_commit, 'deadbeef');
    assert.match(beads[0].title, /Suite failing test/);
    const firstId = beads[0].id;

    main(['--repo', sandbox, '--report', report, '--cmd', 'node run-tests.js', '--commit', 'cafef00d']);
    beads = openBeadsFor(sandbox, 'Suite failing test');
    assert.strictEqual(beads.length, 1, 'the second run updates, not duplicates');
    assert.strictEqual(beads[0].id, firstId);
    assert.strictEqual(beads[0].metadata.red_main_commit, 'cafef00d');
  } finally {
    delete process.env.FIXTURE_FAIL;
    teardown(sandbox);
  }
});

test('a filed bead has the default acceptance criterion; found again with none it gains it, with its own it keeps them (bw-ndcu)', () => {
  const sandbox = setup();
  try {
    const report = path.join(sandbox, 'test-results', 'timings.json');
    process.env.FIXTURE_FAIL = '1';
    const run = (sha) => main(['--repo', sandbox, '--report', report, '--cmd', 'node run-tests.js', '--commit', sha]);
    const expected = redMainAcceptance('Suite failing test');

    run('deadbeef');
    let bead = openBeadsFor(sandbox, 'Suite failing test')[0];
    assert.strictEqual(bead.acceptance_criteria, expected);

    runBd(['update', bead.id, '--acceptance', 'Custom criteria.'], { cwd: sandbox });
    run('cafef00d');
    bead = openBeadsFor(sandbox, 'Suite failing test')[0];
    assert.strictEqual(bead.acceptance_criteria, 'Custom criteria.', 'existing criteria kept');

    runBd(['update', bead.id, '--acceptance', ' '], { cwd: sandbox });
    run('f00dcafe');
    bead = openBeadsFor(sandbox, 'Suite failing test')[0];
    assert.strictEqual(bead.acceptance_criteria, expected, 'a bead with none gains the criterion');
  } finally {
    delete process.env.FIXTURE_FAIL;
    teardown(sandbox);
  }
});

test('a green run files nothing', () => {
  const sandbox = setup();
  try {
    const report = path.join(sandbox, 'test-results', 'timings.json');
    process.env.FIXTURE_FAIL = '0';

    main(['--repo', sandbox, '--report', report, '--cmd', 'node run-tests.js', '--commit', 'deadbeef']);
    const all = JSON.parse(runBd(['list', '--all', '--json'], { cwd: sandbox }).out || '[]');
    assert.strictEqual(all.length, 0, 'no bead filed for a green run');
  } finally {
    delete process.env.FIXTURE_FAIL;
    teardown(sandbox);
  }
});

test('a failing command with no fresh report files one synthetic test named after the command', () => {
  const sandbox = setup();
  try {
    const missingReport = path.join(sandbox, 'test-results', 'nonexistent.json');

    main(['--repo', sandbox, '--report', missingReport, '--cmd', 'node -e "process.exit(1)"', '--commit', 'deadbeef']);
    const all = JSON.parse(runBd(['list', '--all', '--json'], { cwd: sandbox }).out || '[]');
    assert.strictEqual(all.length, 1);
    assert.strictEqual(all[0].metadata.red_main_test, 'command failed: node -e "process.exit(1)"');
  } finally {
    teardown(sandbox);
  }
});
