#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for subagent owner ids (bw-tbxz), porting ~/.claude's bw-pmty/bw-tewe
 * pattern to this kit: a subagent inherits its parent's CLAUDE_CODE_SESSION_ID, so the bare session
 * id alone cannot tell parallel subagent workers apart. A subagent's owner id is
 * `<session>:<agent_id>` (lib/bd-common.js's getOwnerId/ownerFromEnv/ownerSession); the wrapper
 * scripts (claim, session-release, abandon, merge, start, submit) stamp and check that composite id
 * when BD_AGENT_ID is set (ownerFromEnv reads it from the environment); bd-claim-guard.js injects
 * BD_AGENT_ID into a subagent's wrapper command from the hook input's `agent_id` field
 * (ownerInjection) and denies a command that tries to set it by hand; bd-stop-guard.js is
 * unchanged -- it queries by the bare session id, so a bead tagged with a composite owner id is
 * invisible to it (exact-match metadata query), which is the intended behavior, not a gap.
 *
 *   node kit/test/test-subagent-owner.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const {
  HOOKS_DIR,
  runBd,
  createBead,
  showBead,
  makeRecorder,
  setup,
  teardown,
  finish,
} = require('./bead-workspace-helpers');

const { getOwnerId, ownerFromEnv, ownerSession } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));

/* bd-submit.js needs a bead with acceptance criteria; the shared helper's createBead doesn't take one. */
function createBeadWithAcceptance(sandbox, title, acceptance) {
  const out = runBd(['create', `--title=${title}`, '--type=task', `--acceptance=${acceptance}`, '--json'], {
    cwd: sandbox,
  }).out;
  return JSON.parse(out).id;
}

function owner(sandbox, id) {
  const m = showBead(sandbox, id).metadata;
  return m && m.claude_session_id;
}

/* Runs a kit wrapper script as a real child process with explicit env (session/agent). */
function runWrapper(script, args, cwd, env) {
  try {
    return {
      code: 0,
      out: execFileSync('node', [path.join(HOOKS_DIR, script), ...args], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...env },
      }),
    };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

/* Runs a PreToolUse-style hook (bd-claim-guard.js, bd-stop-guard.js) with JSON on stdin, as a real hook sees it. */
function runHook(script, hookInput, env) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, script)], {
      encoding: 'utf8',
      input: JSON.stringify(hookInput),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return out ? JSON.parse(out) : null;
  } catch (e) {
    throw new Error(`${script} crashed: ${e.stderr || e.message}`);
  }
}

const isDeny = (o) => !!(o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === 'deny');
const isAllowWithRewrite = (o) => !!(o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === 'allow');

const { record, results } = makeRecorder();
let sandbox;

function main() {
  sandbox = setup('bd-subagent-owner-test-');
  try {
    // --- lib/bd-common.js: getOwnerId / ownerFromEnv / ownerSession (AC1 foundation) ---

    record('1a. getOwnerId: session + agent_id on the hook input composes <session>:<agent>', () => {
      assert.strictEqual(getOwnerId({ session_id: 'S1', agent_id: 'A1' }), 'S1:A1');
    });

    record('1b. getOwnerId: no agent_id falls back to the bare session id', () => {
      assert.strictEqual(getOwnerId({ session_id: 'S1' }), 'S1');
    });

    record('1c. ownerFromEnv: CLAUDE_CODE_SESSION_ID + BD_AGENT_ID composes <session>:<agent>', () => {
      assert.strictEqual(ownerFromEnv({ CLAUDE_CODE_SESSION_ID: 'S1', BD_AGENT_ID: 'A1' }), 'S1:A1');
    });

    record('1d. ownerFromEnv: no BD_AGENT_ID falls back to the bare session id', () => {
      assert.strictEqual(ownerFromEnv({ CLAUDE_CODE_SESSION_ID: 'S1' }), 'S1');
      assert.strictEqual(ownerFromEnv({}), '');
    });

    record('1e. ownerSession: strips everything from the first colon onward', () => {
      assert.strictEqual(ownerSession('S1:A1'), 'S1');
      assert.strictEqual(ownerSession('S1'), 'S1');
      assert.strictEqual(ownerSession(''), '');
    });

    // --- AC1: claim/release/abandon/merge/start/submit stamp and check <session>:<agent> ---

    record('2. bd-claim.js: BD_AGENT_ID set stamps claude_session_id as <session>:<agent>', () => {
      const id = createBead(sandbox, 'claim composite', 'task');
      const r = runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S2', BD_AGENT_ID: 'A2' });
      assert.strictEqual(r.code, 0, r.out);
      assert.strictEqual(owner(sandbox, id), 'S2:A2');
    });

    record('3. bd-claim.js: a different agent under the SAME session is treated as another claimant', () => {
      const id = createBead(sandbox, 'claim composite contention', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S3', BD_AGENT_ID: 'A1' });
      const r = runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S3', BD_AGENT_ID: 'A2' });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.ok(/already claimed/i.test(r.out), r.out);
      assert.strictEqual(owner(sandbox, id), 'S3:A1', 'ownership must stay with the first agent');
    });

    record('4. bd-session-release.js: releases under the matching composite owner', () => {
      const id = createBead(sandbox, 'release composite', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S4', BD_AGENT_ID: 'A1' });
      const r = runWrapper(
        'bd-session-release.js',
        [id, '--done=x', '--remaining=y', '--verification=z', '--blocker=w'],
        sandbox,
        { CLAUDE_CODE_SESSION_ID: 'S4', BD_AGENT_ID: 'A1' }
      );
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(!owner(sandbox, id), 'ownership must be cleared');
    });

    record('5. bd-session-release.js: the bare session id (no BD_AGENT_ID) does not own a composite-tagged bead', () => {
      const id = createBead(sandbox, 'release composite mismatch', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S5', BD_AGENT_ID: 'A1' });
      const r = runWrapper(
        'bd-session-release.js',
        [id, '--done=x', '--remaining=y', '--verification=z', '--blocker=w'],
        sandbox,
        { CLAUDE_CODE_SESSION_ID: 'S5' } // no BD_AGENT_ID: this is the bare parent session
      );
      assert.notStrictEqual(r.code, 0, r.out);
      assert.ok(/does not currently own/i.test(r.out), r.out);
      assert.strictEqual(owner(sandbox, id), 'S5:A1', 'ownership must be untouched');
    });

    record('6. bd-abandon.js: abandons under the matching composite owner', () => {
      const id = createBead(sandbox, 'abandon composite', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S6', BD_AGENT_ID: 'A1' });
      const r = runWrapper('bd-abandon.js', [id, '--reason=premise contradicted, see x:1'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S6',
        BD_AGENT_ID: 'A1',
      });
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(!owner(sandbox, id), 'ownership must be cleared');
    });

    record('7. bd-abandon.js: the bare session id (no BD_AGENT_ID) does not own a composite-tagged bead', () => {
      const id = createBead(sandbox, 'abandon composite mismatch', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S7', BD_AGENT_ID: 'A1' });
      const r = runWrapper('bd-abandon.js', [id, '--reason=premise contradicted, see x:1'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S7',
      });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.strictEqual(owner(sandbox, id), 'S7:A1', 'ownership must be untouched');
    });

    record('8. bd-merge.js: merges when invoked under the matching composite owner', () => {
      const id = createBead(sandbox, 'merge composite', 'task');
      runWrapper('bd-claim.js', [id, '--with-workspace'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S8',
        BD_AGENT_ID: 'A1',
      });
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      execFileSync('git', ['-C', wt, 'config', 'user.email', 'test@example.com']);
      execFileSync('git', ['-C', wt, 'config', 'user.name', 'Test']);
      // A filename unique to this bead -- NOT 'work.txt': once this scenario merges, master (and
      // every later scenario's worktree, branched from it) carries whatever this commits, so a
      // name reused across scenarios would make a later "no diff" look like nothing changed.
      fs.writeFileSync(path.join(wt, `${id}.txt`), 'work\n');
      execFileSync('git', ['-C', wt, 'add', `${id}.txt`]);
      execFileSync('git', ['-C', wt, 'commit', '-q', '-m', `work ${id}`]);
      const r = runWrapper('bd-merge.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S8', BD_AGENT_ID: 'A1' });
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(/Merged/.test(r.out), r.out);
    });

    record('9. bd-merge.js: refuses under the bare session id when the owner is a composite id', () => {
      const id = createBead(sandbox, 'merge composite mismatch', 'task');
      runWrapper('bd-claim.js', [id, '--with-workspace'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S9',
        BD_AGENT_ID: 'A1',
      });
      const r = runWrapper('bd-merge.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S9' });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.ok(/does not own/i.test(r.out), r.out);
    });

    record('10. bd-start.js: with BD_AGENT_ID set, claims under the composite owner id', () => {
      const id = createBead(sandbox, 'start composite', 'task');
      const r = runWrapper('bd-start.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S10', BD_AGENT_ID: 'A1' });
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(/Claimed/.test(r.out), r.out);
      assert.strictEqual(owner(sandbox, id), 'S10:A1');
    });

    record('11. bd-submit.js: submits when invoked under the matching composite owner', () => {
      const id = createBeadWithAcceptance(sandbox, 'submit composite', '1. It works.');
      // bw-eptd.6: Submit needs the claim's dispatch-running stamp, which dispatchHumanLabel turns on.
      const config = path.join(sandbox, '.claude', 'kit', 'config.json');
      fs.mkdirSync(path.dirname(config), { recursive: true });
      fs.writeFileSync(config, JSON.stringify({ dispatchHumanLabel: true }));
      runWrapper('bd-claim.js', [id, '--with-workspace'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S11',
        BD_AGENT_ID: 'A1',
      });
      assert.strictEqual(showBead(sandbox, id).metadata.dispatch_session, 'S11:A1', 'the composite owner is the claim\'s session');
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      execFileSync('git', ['-C', wt, 'config', 'user.email', 'test@example.com']);
      execFileSync('git', ['-C', wt, 'config', 'user.name', 'Test']);
      fs.writeFileSync(path.join(wt, `${id}.txt`), 'work\n');
      execFileSync('git', ['-C', wt, 'add', `${id}.txt`]);
      execFileSync('git', ['-C', wt, 'commit', '-q', '-m', `work ${id}`]);
      const handoff = {
        outcome: 'done',
        summary: 'did it',
        handoff: 'see the one file',
        tests_touched: [],
        ac_evidence: [{ criterion: 1, met: true, evidence: 'ran it, it works' }],
      };
      const handoffPath = path.join(wt, 'handoff.json');
      fs.writeFileSync(handoffPath, JSON.stringify(handoff));
      const r = runWrapper('bd-submit.js', [id, handoffPath], wt, { CLAUDE_CODE_SESSION_ID: 'S11', BD_AGENT_ID: 'A1' });
      assert.strictEqual(r.code, 0, r.out);
      assert.ok(/Submitted/.test(r.out), r.out);
    });

    record('12. bd-submit.js: refuses under the bare session id when the owner is a composite id', () => {
      const id = createBeadWithAcceptance(sandbox, 'submit composite mismatch', '1. It works.');
      runWrapper('bd-claim.js', [id, '--with-workspace'], sandbox, {
        CLAUDE_CODE_SESSION_ID: 'S12',
        BD_AGENT_ID: 'A1',
      });
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      const handoffPath = path.join(wt, 'handoff.json');
      fs.writeFileSync(handoffPath, JSON.stringify({ outcome: 'done' }));
      const r = runWrapper('bd-submit.js', [id, handoffPath], wt, { CLAUDE_CODE_SESSION_ID: 'S12' });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.ok(/does not own/i.test(r.out), r.out);
    });

    // --- AC2: bd-claim-guard.js rewrites a subagent's kit wrapper command, denies a hand-set one ---

    record('13. bd-claim-guard.js: rewrites a subagent Bash wrapper call to set BD_AGENT_ID', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S13',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'node .claude/kit/hooks/bd-claim.js bw-xxxx' },
      });
      assert.ok(isAllowWithRewrite(out), JSON.stringify(out));
      const rewritten = out.hookSpecificOutput.updatedInput.command;
      assert.strictEqual(rewritten, "export BD_AGENT_ID='A1'; node .claude/kit/hooks/bd-claim.js bw-xxxx");
    });

    record('14. bd-claim-guard.js: rewrites a subagent PowerShell wrapper call using $env: syntax', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S14',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'PowerShell',
        tool_input: { command: 'node .claude/kit/hooks/bd-session-release.js bw-xxxx --done=a --remaining=b --verification=c --blocker=d' },
      });
      assert.ok(isAllowWithRewrite(out), JSON.stringify(out));
      const rewritten = out.hookSpecificOutput.updatedInput.command;
      assert.ok(rewritten.startsWith("$env:BD_AGENT_ID='A1'; node"), rewritten);
    });

    record('15. bd-claim-guard.js: the main agent (no agent_id) gets no rewrite', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S15',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'node .claude/kit/hooks/bd-claim.js bw-xxxx' },
      });
      assert.ok(!out || !out.hookSpecificOutput || out.hookSpecificOutput.permissionDecision !== 'allow', JSON.stringify(out));
    });

    record('16. bd-claim-guard.js: a command not naming a bead wrapper is left untouched', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S16',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'ls' },
      });
      assert.ok(!out, JSON.stringify(out));
    });

    record('17. bd-claim-guard.js: denies a wrapper command that sets BD_AGENT_ID by hand', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S17',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: "export BD_AGENT_ID=spoofed; node .claude/kit/hooks/bd-claim.js bw-xxxx" },
      });
      assert.ok(isDeny(out), JSON.stringify(out));
      assert.match(out.hookSpecificOutput.permissionDecisionReason, /BD_AGENT_ID/);
    });

    record('18. bd-claim-guard.js: a free-text mention of BD_AGENT_ID (not an assignment) is not denied', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S18',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'node .claude/kit/hooks/bd-abandon.js bw-xxxx --reason="mentions BD_AGENT_ID in prose"' },
      });
      assert.ok(isAllowWithRewrite(out), JSON.stringify(out));
    });

    record('19. bd-claim-guard.js: denies rather than rewrites when the agent id is unsafe', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S19',
        agent_id: 'a;rm -rf /',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'node .claude/kit/hooks/bd-claim.js bw-xxxx' },
      });
      assert.ok(isDeny(out), JSON.stringify(out));
    });

    record('20. bd-claim-guard.js: denies rather than rewrites when the command itself has a shell escape', () => {
      const out = runHook('bd-claim-guard.js', {
        session_id: 'S20',
        agent_id: 'A1',
        cwd: sandbox,
        tool_name: 'Bash',
        tool_input: { command: 'node .claude/kit/hooks/bd-claim.js $(echo bw-xxxx)' },
      });
      assert.ok(isDeny(out), JSON.stringify(out));
    });

    // --- AC3: the stop guard sees only beads tagged with the bare session id ---

    record('21. bd-stop-guard.js: allows the parent to stop while a bead is owned only under a composite id', () => {
      const id = createBead(sandbox, 'stop guard composite', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S21', BD_AGENT_ID: 'A1' });
      const out = runHook('bd-stop-guard.js', { session_id: 'S21', cwd: sandbox }, {});
      assert.ok(!out, `expected allow (no output), got ${JSON.stringify(out)}`);
      assert.strictEqual(owner(sandbox, id), 'S21:A1', 'the composite claim must still be in place');
    });

    record('22. bd-stop-guard.js: still blocks the parent for its OWN bare-session-owned bead', () => {
      const id = createBead(sandbox, 'stop guard bare', 'task');
      runWrapper('bd-claim.js', [id], sandbox, { CLAUDE_CODE_SESSION_ID: 'S22' });
      const out = runHook('bd-stop-guard.js', { session_id: 'S22', cwd: sandbox }, {});
      assert.ok(out && out.decision === 'block', JSON.stringify(out));
    });
  } finally {
    teardown(sandbox);
  }

  process.exit(finish(results));
}

main();
