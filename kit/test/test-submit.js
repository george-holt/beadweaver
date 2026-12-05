#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-submit.js (bw-rdcs.20): a manual /bead session hands its finished bead
 * to the system. Builds a throwaway git+bd sandbox, claims real beads (with their worktrees) and runs the
 * real scripts. Re-runnable:
 *
 *   node kit/test/test-submit.js
 *
 * Contract: beadweaver docs/design/conventions.md (Handoff metadata, Manual claims join the lifecycle, Submit). A fresh
 * handoff is what the extension verifies (bw-eptd.6); since bw-xncg.1 the same write also moves the bead to
 * dispatch-verifying.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

let sandbox;
let tmp;
let counter = 0;

function createBead(title, acceptance = '1. It works.') {
  const args = ['create', `--title=${title}`, '--type=task', '--priority=2', `--acceptance=${acceptance}`, '--json'];
  return JSON.parse(runBd(args, { cwd: sandbox }).out).id;
}

const showBead = (id) => JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];

function run(script, sessionId, args, cwd, input) {
  try {
    return {
      code: 0,
      out: execFileSync('node', [path.join(HOOKS_DIR, script), ...args], {
        cwd,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
      }),
    };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

/** A claimed bead with its worktree; `commit` puts one commit on its branch. Returns {id, sid, wt}. */
function claimed({ commit = true, dirty = false } = {}) {
  const id = createBead(`bead ${++counter}`);
  const sid = `s${++counter}`;
  const c = run('bd-claim.js', sid, [id, '--with-workspace'], sandbox);
  assert.strictEqual(c.code, 0, c.out);
  const wt = showBead(id).metadata.git_worktree_path;
  git(['-C', wt, 'config', 'user.email', 'test@example.com']);
  git(['-C', wt, 'config', 'user.name', 'Test']);
  if (commit) {
    fs.writeFileSync(path.join(wt, `${id}.txt`), 'work\n');
    git(['-C', wt, 'add', '.']);
    git(['-C', wt, 'commit', '-q', '-m', `work ${id}`]);
  }
  if (dirty) fs.writeFileSync(path.join(wt, 'untracked.txt'), 'x\n');
  return { id, sid, wt };
}

const validHandoff = (over = {}) => ({
  outcome: 'done',
  summary: 'Did it',
  handoff: 'Review the one file',
  tests_touched: [],
  ac_evidence: [{ criterion: 1, met: true, evidence: 'ran it, it works' }],
  ...over,
});

function handoffFile(h) {
  const f = path.join(tmp, `h${++counter}.json`);
  fs.writeFileSync(f, JSON.stringify(h));
  return f;
}

const submit = (b, h, sid = b.sid) => run('bd-submit.js', sid, [b.id, handoffFile(h)], b.wt);

const dispatchLabels = (bead) => (bead.labels || []).filter((l) => l.startsWith('dispatch-')).sort();

/** Nothing about the bead changed: still owned, still dispatch-running, no handoff keys. */
function assertUntouched(b) {
  const bead = showBead(b.id);
  assert.strictEqual(bead.metadata.claude_session_id, b.sid, 'still owned');
  assert.deepStrictEqual(dispatchLabels(bead), ['dispatch-running']);
  assert.strictEqual(bead.metadata.handoff_at, undefined);
  assert.strictEqual(bead.metadata.outcome, undefined);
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

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function setup() {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'submit-handoffs-'));
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'submit-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'sb'],{ cwd: sandbox });
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, '.claude', 'kit', 'config.json'), JSON.stringify({ dispatchHumanLabel: true }));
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
  for (const dir of [sandbox, tmp]) {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 8) console.warn(`(cleanup) could not remove ${dir}: ${e.message}`);
        else sleep(500);
      }
    }
  }
}

function main() {
  setup();
  try {
    record('1. a valid done handoff: keys and handoff_at written, dispatch-running replaced by dispatch-verifying, ownership cleared', () => {
      const b = claimed();
      assert.deepStrictEqual(dispatchLabels(showBead(b.id)), ['dispatch-running']);
      const r = submit(b, validHandoff());
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(b.id);
      assert.deepStrictEqual(dispatchLabels(bead), ['dispatch-verifying'], 'the handoff enters Verifying at once (bw-xncg.1)');
      assert.strictEqual(bead.metadata.claude_session_id, undefined);
      assert.strictEqual(bead.metadata.dispatch_session, b.sid, "the claim's dispatch_session stays");
      assert.strictEqual(bead.metadata.outcome, 'done');
      assert.strictEqual(bead.metadata.summary, 'Did it');
      assert.strictEqual(bead.metadata.handoff, 'Review the one file');
      assert.ok(bead.metadata.ac_evidence, 'ac_evidence written');
      assert.ok(!Number.isNaN(Date.parse(bead.metadata.handoff_at)), bead.metadata.handoff_at);
      assert.strictEqual(bead.status, 'in_progress');
    });

    record('1b. a held bead keeps its labels; the handoff and handoff_at are still written (bw-xncg.1)', () => {
      const b = claimed();
      runBd(['update', b.id, '--add-label', 'hold'], { cwd: sandbox });
      const r = submit(b, validHandoff());
      assert.strictEqual(r.code, 0, r.out);
      const bead = showBead(b.id);
      assert.deepStrictEqual(dispatchLabels(bead), ['dispatch-running']);
      assert.ok((bead.labels || []).includes('hold'));
      assert.strictEqual(bead.metadata.outcome, 'done');
      assert.ok(!Number.isNaN(Date.parse(bead.metadata.handoff_at)), bead.metadata.handoff_at);
    });

    record('2a. refuses when the session does not own the bead', () => {
      const b = claimed();
      const r = submit(b, validHandoff(), 'someone-else');
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /does not own/);
      assertUntouched(b);
    });

    record('2b. refuses an outcome other than done', () => {
      const b = claimed();
      const blocked = validHandoff({
        outcome: 'blocked',
        ac_evidence: [{ criterion: 1, met: false, evidence: 'no', attempt: { command: 'npm test', exit: 1, output_tail: 'x' } }],
      });
      const r = submit(b, blocked);
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /only.*done|release/i);
      assertUntouched(b);
    });

    record('2c. refuses an invalid handoff (no evidence for the criterion)', () => {
      const b = claimed();
      const r = submit(b, validHandoff({ ac_evidence: [] }));
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /criterion 1/);
      assertUntouched(b);
    });

    record('2d. refuses a dirty worktree', () => {
      const b = claimed({ dirty: true });
      const r = submit(b, validHandoff());
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /clean worktree/);
      assertUntouched(b);
    });

    record('2e. refuses a branch with no commits beyond the integration branch', () => {
      const b = claimed({ commit: false });
      const r = submit(b, validHandoff());
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /no commits/);
      assertUntouched(b);
    });

    record('3. refuses a bead that carries no dispatch-* label: nothing would verify its handoff', () => {
      const b = claimed();
      runBd(['update', b.id, '--remove-label', 'dispatch-running'], { cwd: sandbox });
      const r = submit(b, validHandoff());
      assert.notStrictEqual(r.code, 0, r.out);
      assert.match(r.out, /dispatch-*/);
      assert.strictEqual(showBead(b.id).metadata.handoff_at, undefined);
    });

    record('4. after a submit the stop guard lets the session end', () => {
      const b = claimed();
      const before = run('bd-stop-guard.js', b.sid, [], b.wt, JSON.stringify({ session_id: b.sid, cwd: b.wt }));
      assert.match(before.out, /block/, 'owning session is blocked before submit');
      assert.strictEqual(submit(b, validHandoff()).code, 0);
      const after = run('bd-stop-guard.js', b.sid, [], b.wt, JSON.stringify({ session_id: b.sid, cwd: b.wt }));
      assert.doesNotMatch(after.out, /block/, after.out);
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
