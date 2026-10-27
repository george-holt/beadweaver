#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-claim.js's claim-triggered retirement sweep, its workspace
 * placement rules, and bd-claim-guard.js's confinement of navigation commands and multi-bead
 * owners. Split out of test-bead-workspace-retire.js (bw-cbqz.1) so the retirement scenarios run
 * as three processes -- and so in parallel under kit/test/run-all.js -- instead of one ~250 s
 * file; every scenario here creates and uses only its own beads, with no dependency on the other
 * files. Builds its own throwaway git+bd sandbox, runs every scenario against the real scripts
 * (not mocks), and tears the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace-placement.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, git, runScriptStdin, createBead, showBead, makeRecorder } = H;
const { beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

let sandbox;
const claimCommitMerge = (sessionId, title, opts) => H.claimCommitMerge(sandbox, sessionId, title, opts);
const claimWithWorkspace = (sessionId, title) => H.claimWithWorkspace(sandbox, sessionId, title);
const release = (id, sessionId) => H.release(sandbox, id, sessionId);
const close = (id) => H.close(sandbox, id);
const discard = (worktreePath, branch) => H.discardWorkspace(sandbox, worktreePath, branch);

const { record, results } = makeRecorder();

function main() {
  sandbox = H.setup('bd-ws-placement-test-');
  try {
    record(
      '18. REACHABILITY: bd-claim.js retires eligible workspaces automatically; count stays bounded',
      () => {
        const { id: idA } = claimCommitMerge('session-R7', 'Auto-retired A');
        release(idA, 'session-R7');
        close(idA);

        const countBefore = git(['-C', sandbox, 'worktree', 'list', '--porcelain'])
          .split(/\r?\n\r?\n/)
          .filter((b) => b.trim()).length;

        const idB = createBead(sandbox, 'Claim that triggers the sweep', 'task');
        const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), idB, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-R8' },
        });

        const countAfter = git(['-C', sandbox, 'worktree', 'list', '--porcelain'])
          .split(/\r?\n\r?\n/)
          .filter((b) => b.trim()).length;

        assert.ok(
          out.includes('Retired 1 finished workspace') && out.includes(idA),
          `expected bd-claim.js's own output to report retiring ${idA}; got: ${out}`
        );
        assert.strictEqual(
          countAfter,
          countBefore, // idA's worktree removed, idB's worktree added -- net zero
          `worktree count should stay bounded across a claim/close cycle: before=${countBefore}, after=${countAfter}`
        );

        // idB is left open (never closed) -- not a retirement candidate at all, but discard its
        // workspace directly anyway so it doesn't sit around as dead weight for later scenarios.
        const idBMeta = showBead(sandbox, idB).metadata;
        discard(idBMeta.git_worktree_path, idBMeta.git_branch);
      }
    );

    record(
      '21. navigation-only Bash/PowerShell commands (cd/Set-Location) are exempt from confinement, even from the main checkout -- otherwise a confined session could never issue the command that moves it into its own worktree',
      () => {
        // Setup only -- this scenario asserts on bd-claim-guard.js's confinement behavior, not on
        // bd-claim.js's own sweep/placement behavior, so claimWithWorkspace() skips bd-claim.js's
        // sweep (see its comment in bead-workspace-helpers.js).
        const { branch: bead11Branch, worktreePath: bead11Wt } = claimWithWorkspace('session-U', 'Bead eleven');

        // The exact shape that was denied live (machineTranslate-0pdg's own
        // confinement work): a PowerShell Set-Location into the just-created
        // worktree, run while cwd is still the main checkout, followed by a
        // harmless Get-Location to confirm it landed.
        const setLocation = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'PowerShell',
          session_id: 'session-U',
          cwd: sandbox,
          tool_input: { command: `Set-Location "${bead11Wt}"; Get-Location` },
        });
        assert.strictEqual(setLocation.stdout, '', 'a bare Set-Location must never be confined');

        // Bash's cd, single command, no chaining.
        const bareCd = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U',
          cwd: sandbox,
          tool_input: { command: `cd "${bead11Wt}"` },
        });
        assert.strictEqual(bareCd.stdout, '', 'a bare cd must never be confined');

        // A cd chained with a real command is confined against the cd's
        // TARGET, not against input.cwd (machineTranslate-0pdg.25): the
        // chained command's real cwd is the navigated path, so this is
        // confinement by construction. Reversed from the earlier assertion
        // that this shape must be denied -- a subagent's shell cwd resets on
        // every tool call, so `cd <worktree> && <cmd>` is the only way an
        // unattended agent can ever run anything inside its worktree.
        const cdThenWrite = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U',
          cwd: sandbox,
          tool_input: { command: `cd "${bead11Wt}" && ls` },
        });
        assert.strictEqual(
          cdThenWrite.stdout,
          '',
          'a cd into the owned worktree chained with a command is confined to that worktree, so allowed'
        );

        // bead11 is left open -- discard its workspace directly (see scenario 18's comment).
        discard(bead11Wt, bead11Branch);
      }
    );

    record(
      '21b. a leading cd/Set-Location segment is the effective cwd for confinement; only the FIRST segment counts (machineTranslate-0pdg.25)',
      () => {
        // Setup only -- see scenario 21's comment.
        const { branch: bead11bBranch, worktreePath: wt } = claimWithWorkspace('session-U2', 'Bead eleven-b');

        // PowerShell shape, from the main checkout: allowed.
        const psIntoWorktree = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'PowerShell',
          session_id: 'session-U2',
          cwd: sandbox,
          tool_input: { command: `Set-Location "${wt}"; Get-ChildItem` },
        });
        assert.strictEqual(psIntoWorktree.stdout, '', 'Set-Location into the owned worktree then a command is allowed');

        // Leading cd back OUT to the main checkout, run from inside the
        // worktree: the command's real cwd is the main checkout -- denied.
        const cdOutToMain = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U2',
          cwd: wt,
          tool_input: { command: `cd "${sandbox}" && ls` },
        });
        assert.strictEqual(
          JSON.parse(cdOutToMain.stdout).hookSpecificOutput.permissionDecision,
          'deny',
          'a leading cd to the main checkout is confined against the main checkout'
        );

        // Only the first segment is honored as the effective cwd; a later
        // navigation segment could move the real cwd somewhere unchecked, so
        // its presence makes the whole command deniable.
        const cdThenEscape = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U2',
          cwd: sandbox,
          tool_input: { command: `cd "${wt}" && cd .. && ls` },
        });
        assert.strictEqual(
          JSON.parse(cdThenEscape.stdout).hookSpecificOutput.permissionDecision,
          'deny',
          'a navigation segment after the first is never honored and denies the command'
        );

        // A first segment carrying a shell-escape construct gets no rewrite:
        // falls back to input.cwd (the main checkout) and is denied.
        const cdWithSubshell = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U2',
          cwd: sandbox,
          tool_input: { command: `cd "$(echo ${wt})" && ls` },
        });
        assert.strictEqual(
          JSON.parse(cdWithSubshell.stdout).hookSpecificOutput.permissionDecision,
          'deny',
          'a first segment with command substitution is not treated as a navigation target'
        );

        // Read-only cwd queries (pwd/Get-Location) after the leading cd are
        // not navigation: they never move the cwd, so they must not trip
        // the later-navigation denial (machineTranslate-0pdg.26).
        const cdThenPwd = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U2',
          cwd: sandbox,
          tool_input: { command: `cd "${wt}" && pwd && ls` },
        });
        assert.strictEqual(cdThenPwd.stdout, '', 'pwd after the leading cd is a read, not navigation, so allowed');

        // Relative target resolves against input.cwd.
        const relative = path.relative(sandbox, wt).split(path.sep).join('/');
        const cdRelative = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-U2',
          cwd: sandbox,
          tool_input: { command: `cd ${relative} && ls` },
        });
        assert.strictEqual(cdRelative.stdout, '', 'a relative leading cd resolves against input.cwd');

        // bead11b is left open -- discard its workspace directly (see scenario 18's comment).
        discard(wt, bead11bBranch);
      }
    );

    record('18b. claiming with cwd inside ANOTHER bead\'s worktree uses the main repo root (beadweaver-6b0)', () => {
      // The /bead -> /clear -> /bead loop starts the next claim with cwd
      // still in the previous bead's worktree. The new workspace must land
      // under the main checkout, never nested inside that worktree (which
      // retirement would later delete).
      const outer = createBead(sandbox, 'Outer bead', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), outer, '--with-workspace'], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-V' },
      });
      const outerWt = showBead(sandbox, outer).metadata.git_worktree_path;
      const norm = (p) => path.resolve(p).replace(/\\/g, '/').toLowerCase();

      // Lazy claim (the default): records the main root, not the worktree.
      const lazy = createBead(sandbox, 'Lazy bead claimed from a worktree', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), lazy], {
        cwd: outerWt,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-W' },
      });
      assert.strictEqual(norm(showBead(sandbox, lazy).metadata.git_repo_root), norm(sandbox));

      // Eager claim: the worktree is created under the main checkout.
      const eager = createBead(sandbox, 'Eager bead claimed from a worktree', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), eager, '--with-workspace'], {
        cwd: outerWt,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-X18' },
      });
      const eagerWt = showBead(sandbox, eager).metadata.git_worktree_path;
      assert.strictEqual(norm(eagerWt), norm(beadWorktreePath(sandbox, eager)));
      assert.ok(fs.existsSync(eagerWt), 'eager worktree should exist on disk');

      // outer and eager are left open -- discard their workspaces directly (scenario 18's
      // comment); lazy never got a workspace, so there is nothing to discard for it.
      discard(outerWt, showBead(sandbox, outer).metadata.git_branch);
      discard(eagerWt, showBead(sandbox, eager).metadata.git_branch);
    });

    record('19b. bw-exbx: a session owns two Beads; each worktree is open to it, the main checkout is not', () => {
      const sid = 'session-multi-owner';
      // Setup only -- see scenario 21's comment.
      const claims = [claimWithWorkspace(sid, 'Multi owner A'), claimWithWorkspace(sid, 'Multi owner B')];
      const [a, b] = claims.map((c) => c.id);
      assert.strictEqual(showBead(sandbox, a).metadata.claude_session_id, sid);
      assert.strictEqual(showBead(sandbox, b).metadata.claude_session_id, sid);
      const edit = (file) =>
        runScriptStdin('bd-claim-guard.js', { tool_name: 'Edit', session_id: sid, cwd: sandbox, tool_input: { file_path: file } });

      for (const c of claims) {
        assert.strictEqual(edit(path.join(c.worktreePath, 'README.md')).stdout, '', `edit inside ${c.id}'s own worktree must be allowed`);
      }

      // A repo in which no owned Bead has a workspace is not this gate's to guess about.
      const otherRepo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-ws-other-')).split(path.sep).join('/');
      git(['init', '-q', '-b', 'master', otherRepo]);
      assert.strictEqual(edit(path.join(otherRepo, 'f.txt')).stdout, '', 'edit in a repo no owned Bead has touched');
      fs.rmSync(otherRepo, { recursive: true, force: true });

      const denied = JSON.parse(edit(path.join(sandbox, 'README.md')).stdout).hookSpecificOutput;
      assert.strictEqual(denied.permissionDecision, 'deny');
      assert.ok(
        denied.permissionDecisionReason.includes(a) && denied.permissionDecisionReason.includes(b),
        'deny must name both owned Beads: ' + denied.permissionDecisionReason
      );

      // Both left open -- discard directly (see scenario 18's comment).
      for (const c of claims) discard(c.worktreePath, c.branch);
    });
  } finally {
    H.teardown(sandbox);
  }

  process.exit(H.finish(results));
}

main();
