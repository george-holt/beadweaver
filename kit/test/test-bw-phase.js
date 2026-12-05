#!/usr/bin/env node
'use strict';

/*
 * Tests for kit/scripts/bw-phase.js (bw-ajwn.2): self-reported phase events.
 *   node kit/test/test-bw-phase.js
 * Exits non-zero if any scenario fails.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(REPO_ROOT, 'kit', 'scripts', 'bw-phase.js');
const bwPhase = require(SCRIPT);
const { runBd } = require(path.join(REPO_ROOT, 'kit', 'hooks', 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

// A deliberately separate reimplementation of src/dispatch/events.ts's parseEvent (not a require
// of it -- kit/ installs standalone into other repos with no src/dispatch/ of their own, same
// reasoning bw-phase.js's own header gives). Used so the round-trip check below isn't just
// re-checking bw-phase.js's own formatEvent against itself: this is the "shared fixture" AC1 asks
// for, a parser built independently from the one the production event log uses.
const FIXTURE_EVENT_PREFIX = 'bw-event ';
const FIXTURE_EVENT_VERSION = 1;
const FIXTURE_PHASES = new Set(['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'rebase', 'handoff']);
function parseEventFixture(text) {
  if (typeof text !== 'string' || !text.startsWith(FIXTURE_EVENT_PREFIX)) return undefined;
  let body;
  try {
    body = JSON.parse(text.slice(FIXTURE_EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  if (body.v !== FIXTURE_EVENT_VERSION || typeof body.at !== 'string' || body.kind !== 'phase') return undefined;
  if (typeof body.phase !== 'string' || !FIXTURE_PHASES.has(body.phase)) return undefined;
  return body;
}

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runScript(args, cwd) {
  const r = spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

// bw-kszn: phase events are lines in the bead's local log (<beads dir>/bw-events/<id>.jsonl), not Dolt comments.
function localLines(id, cwd) {
  const file = path.join(cwd, '.beads', 'bw-events', `${id}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

function lastComment(id, cwd) {
  const lines = localLines(id, cwd);
  return { text: lines[lines.length - 1] };
}

function commentCount(id, cwd) {
  return localLines(id, cwd).length;
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

// --- pure-function scenarios (no bd involved) -------------------------------

function runPureTests() {
  record('parseArgs separates id, phase and --ac/--behavior/--name', () => {
    const { id, phase, flags } = bwPhase.parseArgs(['bw-1', 'red', '--ac', '3', '--behavior', '2', '--name', 'parses negative durations']);
    assert.strictEqual(id, 'bw-1');
    assert.strictEqual(phase, 'red');
    assert.deepStrictEqual(flags, { ac: '3', behavior: '2', name: 'parses negative durations' });
  });

  record('buildEvent carries only the flags that were given, ac/behavior as numbers', () => {
    assert.deepStrictEqual(bwPhase.buildEvent('scope', {}), { kind: 'phase', phase: 'scope' });
    assert.deepStrictEqual(bwPhase.buildEvent('green', { ac: '3', behavior: '2' }), { kind: 'phase', phase: 'green', ac: 3, behavior: 2 });
    assert.deepStrictEqual(bwPhase.buildEvent('red', { name: 'x' }), { kind: 'phase', phase: 'red', name: 'x' });
  });

  record('formatEvent output parses with the shared fixture parser', () => {
    const text = bwPhase.formatEvent(bwPhase.buildEvent('handoff', {}));
    const parsed = parseEventFixture(text);
    assert.ok(parsed, `fixture parser rejected: ${text}`);
    assert.strictEqual(parsed.kind, 'phase');
    assert.strictEqual(parsed.phase, 'handoff');
  });
}

// --- bd-backed scenarios -----------------------------------------------------

let sandbox;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-phase-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'main', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'bp'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750);
  } catch {
    /* best effort */
  }
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === 8) {
        console.warn(`(cleanup) could not remove sandbox ${sandbox}: ${e.message} -- leaving it behind`);
        return;
      }
      sleep(500);
    }
  }
}

function createBead(title) {
  const out = runBd(['create', `--title=${title}`, '--type=task', '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function runBdBackedTests() {
  record('AC1: a red/green phase with --ac/--behavior/--name writes a comment the shared fixture parses', () => {
    const id = createBead('Fixture bead');
    const r = runScript([id, 'red', '--ac', '3', '--behavior', '2', '--name', 'parses negative durations'], sandbox);
    assert.strictEqual(r.code, 0, r.err);

    const comment = lastComment(id, sandbox);
    const parsed = parseEventFixture(comment.text);
    assert.ok(parsed, `shared fixture parser rejected the written comment: ${comment.text}`);
    assert.strictEqual(parsed.phase, 'red');
    assert.strictEqual(parsed.ac, 3);
    assert.strictEqual(parsed.behavior, 2);
    assert.strictEqual(parsed.name, 'parses negative durations');
  });

  record('AC1: a plain phase with no flags writes a comment with no ac/behavior/name', () => {
    const id = createBead('Plain phase bead');
    const r = runScript([id, 'scope'], sandbox);
    assert.strictEqual(r.code, 0, r.err);

    const comment = lastComment(id, sandbox);
    const parsed = parseEventFixture(comment.text);
    assert.ok(parsed, `shared fixture parser rejected the written comment: ${comment.text}`);
    assert.strictEqual(parsed.phase, 'scope');
    assert.strictEqual('ac' in parsed, false);
    assert.strictEqual('behavior' in parsed, false);
    assert.strictEqual('name' in parsed, false);
  });

  record('AC1: a bad phase exits non-zero and writes no comment', () => {
    const id = createBead('Bad phase bead');
    const before = commentCount(id, sandbox);
    const r = runScript([id, 'not-a-real-phase'], sandbox);
    assert.notStrictEqual(r.code, 0);
    assert.strictEqual(commentCount(id, sandbox), before, 'no comment should have been written');
  });

  record('AC1: a missing id exits non-zero', () => {
    const r = runScript([], sandbox);
    assert.notStrictEqual(r.code, 0);
  });

  record('AC1: a missing phase (id only) exits non-zero', () => {
    const id = createBead('Id only bead');
    const r = runScript([id], sandbox);
    assert.notStrictEqual(r.code, 0);
  });

  record('bw-kszn: a phase starts no Dolt comment: the bead has no bd comments, only a local line', () => {
    const id = createBead('No Dolt comment bead');
    const r = runScript([id, 'scope'], sandbox);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(JSON.parse(runBd(['comments', id, '--json'], { cwd: sandbox }).out || '[]').length, 0);
    assert.strictEqual(commentCount(id, sandbox), 1);
  });

  record('AC1: a failed local write (bw-events is a file, not a directory) warns on stderr and exits 0', () => {
    const noWorkspace = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-phase-noproject-'));
    try {
      // A `.beads` here stops the walk-up (an ancestor's own .beads would otherwise take the write); its bw-events cannot be created.
      fs.mkdirSync(path.join(noWorkspace, '.beads'));
      fs.writeFileSync(path.join(noWorkspace, '.beads', 'bw-events'), 'not a directory');
      const r = runScript(['bw-whatever', 'scope'], noWorkspace);
      assert.strictEqual(r.code, 0, `expected a bd failure to still exit 0, got ${r.code}: ${r.err}`);
      assert.ok(r.err.length > 0, 'expected a warning on stderr');
    } finally {
      fs.rmSync(noWorkspace, { recursive: true, force: true });
    }
  });
}

// --- AC3: the kit installer places this script at .claude/kit/scripts/bw-phase.js ------------

function runInstallTest() {
  record('AC3: the real kit, installed fresh, places bw-phase.js at .claude/kit/scripts/bw-phase.js', () => {
    const repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-phase-install-'));
    try {
      const installer = path.join(REPO_ROOT, 'scripts', 'kit', 'install.js');
      const r = spawnSync('node', [installer, repo], { encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stderr);
      const installed = path.join(repo, '.claude', 'kit', 'scripts', 'bw-phase.js');
      assert.ok(fs.existsSync(installed), `expected ${installed} to exist after install`);
      assert.strictEqual(fs.readFileSync(installed, 'utf8'), fs.readFileSync(SCRIPT, 'utf8'));
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
}

function main() {
  runPureTests();
  setup();
  try {
    runBdBackedTests();
  } finally {
    teardown();
  }
  runInstallTest();

  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  process.exit(results.some((r) => !r.ok) ? 1 : 0);
}

main();
