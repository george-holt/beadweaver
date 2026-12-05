#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-start.js: the single entry point behind the
 * global /bead command (resolve the id from the argument or the top of
 * `bd ready`, claim it via bd-claim.js, print `bd show`). Builds its own
 * throwaway git+bd sandbox and runs the real scripts (not mocks). Re-runnable:
 *
 *   node kit/test/test-bd-start.js
 *
 * bd-start always exits 0 and reports in text: its consumer is a prompt, where
 * a non-zero exit from an inline command aborts the whole slash command and
 * hides the reason. Exits non-zero here if any scenario fails. See bw-yty.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function createBead(title, { type = 'task', priority = 2 } = {}) {
  const out = runBd(['create', `--title=${title}`, `--type=${type}`, `--priority=${priority}`, '--json'], {
    cwd: sandbox,
  }).out;
  return JSON.parse(out).id;
}

function showBead(id) {
  return JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];
}

function owner(id) {
  const m = showBead(id).metadata;
  return m && m.claude_session_id;
}

function start(sessionId, ...args) {
  try {
    return {
      code: 0,
      out: execFileSync('node', [path.join(HOOKS_DIR, 'bd-start.js'), ...args], {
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

let sandbox;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-start-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'st'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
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
  setup();
  try {
    record('1. with an id: claims that bead and prints its bd show text', () => {
      const id = createBead('Explicit target');
      const r = start('s1', id);
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(r.out.includes(`Argument given: ${id}`), r.out);
      assert.ok(r.out.includes(`Claimed ${id}`), r.out);
      assert.ok(r.out.includes('Explicit target'), 'bd show output missing: ' + r.out);
      assert.strictEqual(owner(id), 's1');
    });

    record('2. with no id: claims the top of bd ready (highest priority) and says it was not the user choice', () => {
      const low = createBead('Low priority', { priority: 3 });
      const high = createBead('High priority', { priority: 0 });
      const r = start('s2');
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(r.out.includes(`No argument given; top of \`bd ready\` is ${high}`), r.out);
      assert.strictEqual(owner(high), 's2');
      assert.ok(!owner(low), 'must not claim the lower one');
    });

    record('3. an already-owned different bead: a second bead is claimed too (no one-bead-per-worker rule, bw-exbx)', () => {
      const other = createBead('Another one');
      const r = start('s2', other); // s2 already owns the high-priority bead from scenario 2
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(r.out.includes(`Claimed ${other}`), r.out);
      assert.strictEqual(owner(other), 's2', 'second bead must be claimed by the same session');
    });

    record('4. an epic id: not claimed, and the output says so', () => {
      const epic = createBead('An epic', { type: 'epic' });
      const r = start('s3', epic);
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(!owner(epic), 'epic must not be claimed: ' + r.out);
      assert.ok(/epic|container/i.test(r.out), r.out);
    });

    record('5. a closed bead: refused with a clear message', () => {
      const id = createBead('Already done');
      runBd(['close', id, '--reason=test'], { cwd: sandbox });
      const r = start('s4', id);
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(/closed/i.test(r.out), r.out);
    });

    const kitConfig = path.join(sandbox, '.claude', 'kit', 'config.json');
    record('5b. the kit config key submit:true makes the printed ending Submit (bw-rdcs.20)', () => {
      fs.mkdirSync(path.dirname(kitConfig), { recursive: true });
      fs.writeFileSync(kitConfig, JSON.stringify({ submit: true }));
      const id = createBead('Submit ending');
      const r = start('s6', id);
      assert.strictEqual(r.code, 0, r.out);
      assert.match(r.out, /Ending for this repo: Submit/, r.out);
      assert.match(r.out, /bd-submit\.js/, r.out);
      assert.doesNotMatch(r.out, /bd-merge\.js/, r.out);
    });

    record('5c. with the key absent (or not true) the printed ending is Merge, with no bd-merge.js', () => {
      for (const config of [null, { submit: false }, { submit: 'true' }]) {
        if (config === null) fs.rmSync(kitConfig, { force: true });
        else fs.writeFileSync(kitConfig, JSON.stringify(config));
        const id = createBead('Merge ending');
        const r = start(`s7-${id}`, id);
        assert.strictEqual(r.code, 0, r.out);
        assert.match(r.out, /Ending for this repo: Merge/, r.out);
        assert.doesNotMatch(r.out, /bd-merge\.js/, r.out);
        assert.doesNotMatch(r.out, /bd-submit\.js/, r.out);
      }
    });

    record('6. no id and nothing ready: clear message, claims nothing', () => {
      const open = JSON.parse(runBd(['list', '--status=open', '--json'], { cwd: sandbox }).out);
      for (const b of open) runBd(['close', b.id, '--reason=test'], { cwd: sandbox });
      const r = start('s5');
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(/nothing claimable/i.test(r.out), r.out);
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
