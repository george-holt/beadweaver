#!/usr/bin/env node
'use strict';

/*
 * bw-dfys.2: the claim guard's shell-write-outside denial names the target and ends with the rule id, and
 * only a session that owns a bead is denied. Catches and false-positive guards are the corpus
 * (kit/test/corpus/guards.jsonl); this covers the message and the ownership scope:
 *
 *   node kit/test/test-claim-shell-write-outside.js
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const H = require('./bead-workspace-helpers');

const OWNER = 'swo-owner';
const NOBODY = 'swo-nobody';
const COMMAND = 'mv a.js ../../../../scratch-mb.js';

const { record, results } = H.makeRecorder();

function runGuard(sandbox, session, command) {
  const guard = path.join(sandbox, '.claude', 'kit', 'hooks', 'bd-claim-guard.js');
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: session };
  delete env.BW_SHELL_WRITES;
  let stdout = '';
  try {
    stdout = execFileSync('node', [guard], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: session, tool_name: 'Bash', cwd: sandbox, tool_input: { command } }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
  } catch (e) {
    stdout = e.stdout || '';
  }
  if (!stdout.trim()) return { denied: false, reason: '' };
  const out = JSON.parse(stdout).hookSpecificOutput;
  return { denied: out.permissionDecision === 'deny', reason: out.permissionDecisionReason || '' };
}

const sandbox = H.setup('bd-swo-');
try {
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.cpSync(H.HOOKS_DIR, path.join(sandbox, '.claude', 'kit', 'hooks'), { recursive: true });
  const id = H.createBead(sandbox, 'Owned bead', 'task');
  H.runBd(['update', id, '--set-metadata', `claude_session_id=${OWNER}`], { cwd: sandbox });

  record('AC1: the denial names the target and ends with the rule id', () => {
    const r = runGuard(sandbox, OWNER, COMMAND);
    assert.ok(r.denied, 'expected a denial');
    assert.match(r.reason, /scratch-mb\.js/);
    assert.match(r.reason, /\[rule:claim-guard\/shell-write-outside [^\]]*\]\s*$/);
  });

  record('AC1: a session that owns no bead is unaffected', () => {
    assert.strictEqual(runGuard(sandbox, NOBODY, COMMAND).denied, false);
  });

  record('AC2: a move inside the worktree is allowed for the owner', () => {
    assert.strictEqual(runGuard(sandbox, OWNER, 'mv a.js b.js').denied, false);
  });
} finally {
  H.teardown(sandbox);
}
process.exit(H.finish(results));
