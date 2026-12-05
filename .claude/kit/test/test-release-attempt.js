#!/usr/bin/env node
'use strict';

/*
 * bw-phxb.8: bd-session-release.js refuses a --blocker that claims a capability gap ("cannot run",
 * "needs a human", "real window"...) unless --attempt="<command> exit <n>" is also given, so a manual
 * release cannot say "cannot verify" without the attempt (the dispatched handoff already requires one,
 * bw-cemq). Builds a throwaway git+bd sandbox and runs the real scripts. Re-runnable:
 *
 *   node kit/test/test-release-attempt.js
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

let sandbox;
let counter = 0;

function createBead(title) {
  return JSON.parse(runBd(['create', `--title=${title}`, '--type=task', '--priority=2', '--json'], { cwd: sandbox }).out).id;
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

const release = (id, sid, blocker, extra = []) =>
  run('bd-session-release.js', sid, [id, '--done=d', '--remaining=r', '--verification=v', `--blocker=${blocker}`, ...extra]);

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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'release-attempt-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ra'],{ cwd: sandbox });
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

function claimed() {
  const id = createBead(`b${++counter}`);
  const sid = `s${++counter}`;
  const r = run('bd-claim.js', sid, [id]);
  assert.strictEqual(r.code, 0, r.out);
  return { id, sid };
}

function main() {
  setup();
  try {
    const CLAIMS = [
      "I can't drive the VS Code UI",
      'cannot run the extension host here',
      'Cannot verify without a real window',
      'needs a human to click through it',
      'unable to run the demo',
    ];
    for (const blocker of CLAIMS) {
      record(`1. capability claim without --attempt is refused, bead stays owned: ${blocker}`, () => {
        const { id, sid } = claimed();
        const r = release(id, sid, blocker);
        assert.notStrictEqual(r.code, 0, r.out);
        assert.ok(/--attempt/.test(r.out), r.out);
        assert.ok(/npm run demo:capture/.test(r.out) && /npm test/.test(r.out), 'names the validation commands: ' + r.out);
        assert.strictEqual(showBead(id).metadata.claude_session_id, sid, 'still owned after refusal');
      });
    }

    record('2. capability claim with --attempt="<command> exit <n>" releases', () => {
      const { id, sid } = claimed();
      const r = release(id, sid, "can't drive the VS Code UI", ['--attempt=npm run demo:capture exit 1']);
      assert.strictEqual(r.code, 0, r.out);
      const notes = showBead(id).notes || '';
      assert.ok(notes.includes('Attempt: npm run demo:capture exit 1'), notes);
    });

    record('2b. a malformed --attempt (no "exit <n>") is refused', () => {
      const { id, sid } = claimed();
      const r = release(id, sid, 'cannot run the suite', ['--attempt=I tried']);
      assert.notStrictEqual(r.code, 0, r.out);
      assert.ok(/exit/.test(r.out), r.out);
    });

    record('3. a non-capability blocker releases without --attempt', () => {
      const { id, sid } = claimed();
      const r = release(id, sid, "waiting on the human's approval of the design");
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(!/Attempt:/.test(showBead(id).notes || ''));
    });
  } finally {
    teardown();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
