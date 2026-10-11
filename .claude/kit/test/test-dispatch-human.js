#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the `dispatch-human` label (bw-zywh.4): bd-claim.js adds it on a
 * manual claim, bd-session-release.js removes it. Builds its own throwaway git+bd sandbox and runs
 * the real scripts. Re-runnable:
 *
 *   node kit/test/test-dispatch-human.js
 *
 * Contract: beadweaver docs/design/conventions.md (dispatch-human) and dispatch-views Q6/Q16.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { wantsHumanLabel, HUMAN_LABEL } = require(path.join(HOOKS_DIR, 'lib', 'dispatch-label'));

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

let sandbox;
let counter = 0;

function createBead(title, { labels = [] } = {}) {
  const args = ['create', `--title=${title}`, '--type=task', '--priority=2', '--json'];
  if (labels.length) args.push(`--labels=${labels.join(',')}`);
  return JSON.parse(runBd(args, { cwd: sandbox }).out).id;
}

function showBead(id) {
  return JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];
}

function run(script, sessionId, args) {
  try {
    return {
      code: 0,
      out: execFileSync('node', [path.join(HOOKS_DIR, script), ...args], {
        cwd: sandbox,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
      }),
    };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const claim = (id, sid) => run('bd-claim.js', sid, [id]);
const release = (id, sid) =>
  run('bd-session-release.js', sid, [id, '--done=d', '--remaining=r', '--verification=v', '--blocker=b']);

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

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'dispatch-human-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'dh'], { cwd: sandbox });
}

function setKitConfig(config) {
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, '.claude', 'kit', 'config.json'), JSON.stringify(config));
}

function teardown() {
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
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

function main() {
  record('wantsHumanLabel: only dispatchHumanLabel === true adds; dispatch-* label blocks it', () => {
    const none = { labels: ['x'] };
    assert.strictEqual(wantsHumanLabel(none, true), true);
    for (const off of [false, undefined, null, 'true', 1]) assert.strictEqual(wantsHumanLabel(none, off), false, String(off));
    assert.strictEqual(wantsHumanLabel({}, true), true);
    for (const l of ['dispatch-running', 'dispatch-needs-input', 'dispatch-failed', 'dispatch-needs-merge', HUMAN_LABEL]) {
      assert.strictEqual(wantsHumanLabel({ labels: [l] }, true), false, l);
    }
  });

  setup();
  try {
    record('1. claim with dispatchHumanLabel true adds dispatch-human', () => {
      setKitConfig({ dispatchHumanLabel: true });
      const id = createBead('absent');
      const r = claim(id, `s${++counter}`);
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(showBead(id).labels.includes('dispatch-human'), JSON.stringify(showBead(id).labels));
    });

    record('2. claim leaves a bead already carrying a dispatch-* label unchanged', () => {
      const id = createBead('dispatched', { labels: ['dispatch-running'] });
      const r = claim(id, `s${++counter}`);
      assert.strictEqual(r.code, 0, r.out);
      assert.deepStrictEqual(showBead(id).labels.sort(), ['dispatch-running']);
    });

    record('3. release removes dispatch-human and keeps other labels', () => {
      const id = createBead('release me', { labels: ['keep'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.ok(showBead(id).labels.includes('dispatch-human'));
      const r = release(id, sid);
      assert.strictEqual(r.code, 0, r.out);
      const labels = showBead(id).labels;
      assert.ok(!labels.includes('dispatch-human'), JSON.stringify(labels));
      assert.ok(labels.includes('keep'), JSON.stringify(labels));
    });

    record('4. release leaves another dispatch-* label alone', () => {
      const id = createBead('dispatched release', { labels: ['dispatch-running'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.strictEqual(release(id, sid).code, 0);
      assert.deepStrictEqual(showBead(id).labels.sort(), ['dispatch-running']);
    });

    record('4b. abandon removes dispatch-human and keeps other labels', () => {
      const id = createBead('abandon me', { labels: ['keep'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.ok(showBead(id).labels.includes('dispatch-human'));
      const r = run('bd-abandon.js', sid, [id, '--reason=premise contradicted']);
      assert.strictEqual(r.code, 0, r.out);
      const labels = showBead(id).labels;
      assert.ok(!labels.includes('dispatch-human'), JSON.stringify(labels));
      assert.ok(labels.includes('keep'), JSON.stringify(labels));
    });

    record('4c. abandon leaves another dispatch-* label alone', () => {
      const id = createBead('dispatched abandon', { labels: ['dispatch-running'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      const r = run('bd-abandon.js', sid, [id, '--reason=premise contradicted']);
      assert.strictEqual(r.code, 0, r.out);
      assert.deepStrictEqual(showBead(id).labels.sort(), ['dispatch-running']);
    });

    record('5. claim with dispatchHumanLabel false does not add the label', () => {
      setKitConfig({ dispatchHumanLabel: false });
      const id = createBead('off');
      const r = claim(id, `s${++counter}`);
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(!(showBead(id).labels || []).includes('dispatch-human'), JSON.stringify(showBead(id).labels));
    });

    record('5b. claim with no kit config does not add the label (opt-in)', () => {
      fs.rmSync(path.join(sandbox, '.claude', 'kit', 'config.json'), { force: true });
      const id = createBead('noconfig');
      assert.strictEqual(claim(id, `s${++counter}`).code, 0);
      assert.ok(!(showBead(id).labels || []).includes('dispatch-human'), JSON.stringify(showBead(id).labels));
    });

    record('6. claim with dispatchHumanLabel true adds the label', () => {
      setKitConfig({ dispatchHumanLabel: true });
      const id = createBead('on');
      assert.strictEqual(claim(id, `s${++counter}`).code, 0);
      assert.ok(showBead(id).labels.includes('dispatch-human'));
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
