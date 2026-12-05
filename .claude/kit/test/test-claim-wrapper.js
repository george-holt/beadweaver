#!/usr/bin/env node
'use strict';

/*
 * bw-kyqc: a session that owns a bead with a worktree must still be able to claim ANOTHER bead.
 * The claim wrapper (`node <path>bd-claim.js <id>`, bare) runs from the main checkout, where
 * bd-claim-guard.js denies everything else once the session owns a bead with a worktree, so it has
 * to be exempt for any bead id, not only an already-owned one. Anything chained onto it, or any
 * other command, stays denied there.
 *
 *   node kit/test/test-claim-wrapper.js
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

function guard(sessionId, cwd, tool, input) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: sessionId, cwd, tool_name: tool, tool_input: input }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
    });
    return out ? JSON.parse(out).hookSpecificOutput : null;
  } catch (e) {
    throw new Error(`guard crashed: ${e.stderr || e.message}`);
  }
}

function createBead(sandbox, title) {
  return JSON.parse(runBd(['create', `--title=${title}`, '--type=task', '--json'], { cwd: sandbox }).out).id;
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-claimwrap-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 't@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'T']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'x\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cw'],{ cwd: sandbox });
}

function teardown() {
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
  } catch {
    /* best effort */
  }
  try {
    fs.rmSync(sandbox, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

function main() {
  setup();
  try {
    const sid = 'session-claimwrap';
    const a = createBead(sandbox, 'Owned with a worktree');
    const b = createBead(sandbox, 'To be claimed next');
    execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), a, '--with-workspace'], {
      cwd: sandbox,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid },
    });
    const bash = (command) => guard(sid, sandbox, 'Bash', { command });
    const isDeny = (o) => !!o && o.permissionDecision === 'deny';

    record('1. precondition: an ordinary command in the main checkout is denied while a bead with a worktree is owned', () => {
      assert.ok(isDeny(bash('ls')), 'expected deny for ls');
    });

    record('2. the bare claim wrapper for a NOT-yet-owned bead is allowed in the main checkout', () => {
      const out = bash(`node .claude/kit/hooks/bd-claim.js ${b}`);
      assert.ok(!isDeny(out), `claim wrapper was denied: ${out && out.permissionDecisionReason}`);
    });

    record('3. the claim wrapper with --with-workspace is allowed too', () => {
      const out = bash(`node ~/.claude/hooks/bd-claim.js ${b} --with-workspace`);
      assert.ok(!isDeny(out), `claim wrapper was denied: ${out && out.permissionDecisionReason}`);
    });

    record('4. a command chained onto the claim wrapper is still denied', () => {
      assert.ok(isDeny(bash(`node .claude/kit/hooks/bd-claim.js ${b}; touch x`)), 'chained with ;');
      assert.ok(isDeny(bash(`node .claude/kit/hooks/bd-claim.js ${b} && touch x`)), 'chained with &&');
    });

    record('5. a different script named like the wrapper is still denied', () => {
      assert.ok(isDeny(bash(`node some/other-bd-claim.js.sh ${b}`)), 'lookalike');
      assert.ok(isDeny(bash(`node evil.js ${b}`)), 'unrelated script');
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

main();
