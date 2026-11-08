#!/usr/bin/env node
'use strict';

/*
 * bw-dfys.1: the claim guard's shell-edit rule is scoped to a session that owns a bead and has an escape
 * hatch. Real bd-claim-guard.js, copied into a throwaway git+bd sandbox so it governs that sandbox (the
 * rule's "inside the repo" is the governing repo, as for the kit-protection checks). The rule's catches and
 * false-positive guards are the corpus (kit/test/corpus/guards.jsonl); these scenarios cover the two scope
 * conditions the corpus cannot vary per run:
 *
 *   node kit/test/test-claim-shell-edit.js
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const H = require('./bead-workspace-helpers');

const OWNER = 'shell-edit-owner';
const NOBODY = 'shell-edit-nobody';
const COMMAND = "sed -i 's/foo/bar/g' src/x.ts";

const { record, results } = H.makeRecorder();

function runGuard(sandbox, session, env = {}) {
  const guard = path.join(sandbox, '.claude', 'kit', 'hooks', 'bd-claim-guard.js');
  const { execFileSync } = require('child_process');
  const base = { ...process.env, CLAUDE_CODE_SESSION_ID: session };
  delete base.BW_SHELL_WRITES;
  let stdout = '';
  try {
    stdout = execFileSync('node', [guard], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: session, tool_name: 'Bash', cwd: sandbox, tool_input: { command: COMMAND } }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...base, ...env },
    });
  } catch (e) {
    stdout = e.stdout || '';
  }
  if (!stdout.trim()) return { denied: false, reason: '' };
  const out = JSON.parse(stdout).hookSpecificOutput;
  return { denied: out.permissionDecision === 'deny', reason: out.permissionDecisionReason || '' };
}

const sandbox = H.setup('bd-shell-edit-');
try {
  // The guard that runs must live in the sandbox, or it governs this repo instead (see the header).
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.cpSync(H.HOOKS_DIR, path.join(sandbox, '.claude', 'kit', 'hooks'), { recursive: true });
  const id = H.createBead(sandbox, 'Owned bead', 'task');
  H.runBd(['update', id, '--set-metadata', `claude_session_id=${OWNER}`], { cwd: sandbox });

  record('AC4 baseline: a session that owns a bead is denied sed -i, with the Edit/Write pointer and rule id', () => {
    const r = runGuard(sandbox, OWNER);
    assert.ok(r.denied, 'expected a denial');
    assert.match(r.reason, /Edit\/Write/);
    assert.match(r.reason, /\[rule:claim-guard\/shell-edit /);
  });

  record('AC4: a session that owns no bead is unaffected by the same command', () => {
    assert.strictEqual(runGuard(sandbox, NOBODY).denied, false);
  });

  record('AC4: BW_SHELL_WRITES=allow in the session environment turns the rule off for that session', () => {
    assert.strictEqual(runGuard(sandbox, OWNER, { BW_SHELL_WRITES: 'allow' }).denied, false);
    assert.strictEqual(runGuard(sandbox, OWNER).denied, true, 'the hatch must not outlive the environment it was set in');
  });
} finally {
  H.teardown(sandbox);
}
process.exit(H.finish(results));
