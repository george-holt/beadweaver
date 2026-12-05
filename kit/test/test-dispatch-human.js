#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for a manual claim joining the one lifecycle (bw-eptd.6, which replaced bw-zywh.4's
 * `dispatch-human`): with `dispatchHumanLabel` on, bd-claim.js stamps `dispatch-running` and
 * `dispatch_session` = the claiming session's id; bd-session-release.js and bd-abandon.js remove both, but only
 * when this session's own claim stamped them. Builds its own throwaway git+bd sandbox and runs the real scripts.
 * Re-runnable:
 *
 *   node kit/test/test-dispatch-human.js
 *
 * Contract: beadweaver docs/design/conventions.md (Manual claims join the lifecycle).
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const { wantsRunningLabel, RUNNING_LABEL, ownClaimStamp } = require(path.join(HOOKS_DIR, 'lib', 'dispatch-label'));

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
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'dh'],{ cwd: sandbox });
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

const dispatchLabels = (bead) => (bead.labels || []).filter((l) => l.startsWith('dispatch-')).sort();

function main() {
  record('wantsRunningLabel: only dispatchHumanLabel === true stamps; a dispatch-* label blocks it', () => {
    const none = { labels: ['x'] };
    assert.strictEqual(wantsRunningLabel(none, true), true);
    for (const off of [false, undefined, null, 'true', 1]) assert.strictEqual(wantsRunningLabel(none, off), false, String(off));
    assert.strictEqual(wantsRunningLabel({}, true), true);
    for (const l of ['dispatch-running', 'dispatch-waiting', 'dispatch-needs-merge', 'dispatch-queued']) {
      assert.strictEqual(wantsRunningLabel({ labels: [l] }, true), false, l);
    }
  });

  record('ownClaimStamp: only a dispatch-running bead whose dispatch_session is this session', () => {
    const mine = { labels: [RUNNING_LABEL], metadata: { dispatch_session: 's1' } };
    assert.strictEqual(ownClaimStamp(mine, 's1'), true);
    assert.strictEqual(ownClaimStamp(mine, 's2'), false);
    assert.strictEqual(ownClaimStamp({ labels: ['dispatch-waiting'], metadata: { dispatch_session: 's1' } }, 's1'), false);
    assert.strictEqual(ownClaimStamp({ labels: [RUNNING_LABEL] }, 's1'), false);
  });

  setup();
  try {
    record('1. claim with dispatchHumanLabel true stamps dispatch-running and dispatch_session, never dispatch-human', () => {
      setKitConfig({ dispatchHumanLabel: true });
      const id = createBead('absent');
      const sid = `s${++counter}`;
      const r = claim(id, sid);
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(id);
      assert.deepStrictEqual(dispatchLabels(bead), ['dispatch-running']);
      assert.strictEqual(bead.metadata.dispatch_session, sid);
      assert.strictEqual(bead.metadata.claude_session_id, sid);
      assert.ok(!Number.isNaN(Date.parse(bead.metadata.dispatch_started_at)), bead.metadata.dispatch_started_at);
      assert.strictEqual(bead.status, 'in_progress');
    });

    record('2. claim leaves a bead already carrying a dispatch-* label (and its dispatch_session) unchanged', () => {
      const id = createBead('dispatched', { labels: ['dispatch-running'] });
      runBd(['update', id, '--set-metadata', 'dispatch_session=dispatcher-session'], { cwd: sandbox });
      const r = claim(id, `s${++counter}`);
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(id);
      assert.deepStrictEqual(dispatchLabels(bead), ['dispatch-running']);
      assert.strictEqual(bead.metadata.dispatch_session, 'dispatcher-session');
    });

    record('3. release removes its own claim\'s dispatch-running and dispatch_session and keeps other labels', () => {
      const id = createBead('release me', { labels: ['keep'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.deepStrictEqual(dispatchLabels(showBead(id)), ['dispatch-running']);
      const r = release(id, sid);
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(id);
      assert.deepStrictEqual(dispatchLabels(bead), [], JSON.stringify(bead.labels));
      assert.ok(bead.labels.includes('keep'), JSON.stringify(bead.labels));
      assert.strictEqual(bead.metadata?.dispatch_session, undefined);
      assert.strictEqual(bead.status, 'open');
    });

    record('4. release leaves a dispatched bead\'s dispatch-running alone', () => {
      const id = createBead('dispatched release', { labels: ['dispatch-running'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.strictEqual(release(id, sid).code, 0);
      assert.deepStrictEqual(dispatchLabels(showBead(id)), ['dispatch-running']);
    });

    record('4b. abandon removes its own claim\'s dispatch-running and keeps other labels', () => {
      const id = createBead('abandon me', { labels: ['keep'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      assert.deepStrictEqual(dispatchLabels(showBead(id)), ['dispatch-running']);
      const r = run('bd-abandon.js', sid, [id, '--reason=premise contradicted']);
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(id);
      assert.deepStrictEqual(dispatchLabels(bead), [], JSON.stringify(bead.labels));
      assert.ok(bead.labels.includes('keep'), JSON.stringify(bead.labels));
      assert.strictEqual(bead.metadata?.dispatch_session, undefined);
    });

    record('4c. abandon leaves a dispatched bead\'s dispatch-running alone', () => {
      const id = createBead('dispatched abandon', { labels: ['dispatch-running'] });
      const sid = `s${++counter}`;
      assert.strictEqual(claim(id, sid).code, 0);
      const r = run('bd-abandon.js', sid, [id, '--reason=premise contradicted']);
      assert.strictEqual(r.code, 0, r.out);
      assert.deepStrictEqual(dispatchLabels(showBead(id)), ['dispatch-running']);
    });

    record('5. claim with dispatchHumanLabel false stamps nothing', () => {
      setKitConfig({ dispatchHumanLabel: false });
      const id = createBead('off');
      const r = claim(id, `s${++counter}`);
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(id);
      assert.deepStrictEqual(dispatchLabels(bead), [], JSON.stringify(bead.labels));
      assert.strictEqual(bead.metadata.dispatch_session, undefined);
    });

    record('5b. claim with no kit config stamps nothing (opt-in)', () => {
      fs.rmSync(path.join(sandbox, '.claude', 'kit', 'config.json'), { force: true });
      const id = createBead('noconfig');
      assert.strictEqual(claim(id, `s${++counter}`).code, 0);
      assert.deepStrictEqual(dispatchLabels(showBead(id)), []);
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
