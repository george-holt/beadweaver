#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the Bead-owned Git workspace mechanism's claim/release/confinement
 * behaviour (bd-claim.js, bd-session-release.js, bd-claim-guard.js, bd-stop-guard.js,
 * lib/git-workspace). Builds its own throwaway git+bd sandbox, runs every scenario against the
 * real scripts (not mocks), and tears the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace.js
 *
 * Exits non-zero if any scenario fails.
 *
 * Retirement/sweep and workspace-placement scenarios live in the siblings
 * test-bead-workspace-retire.js, test-bead-workspace-retire-edges.js and
 * test-bead-workspace-placement.js (bw-cbqz.1) instead: those are each self-contained (their own beads, no reuse
 * of this file's bead1/bead2/bead6), so splitting them into their own process lets the two run
 * concurrently rather than serially in one ~30-scenario file (bw-jkmb). This file's own scenarios
 * stay together because they build on each other through one shared sandbox and shared bead
 * variables (bead1 through bead7; bead6 especially, reused by the confinement/exclusion scenarios
 * near the end) and so cannot be split further without their own sandboxes.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, runBd, git, runScriptStdin, createBead, showBead, makeRecorder } = H;
const { beadBranch, beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

let sandbox;
const claimCommitMerge = (sessionId, title, opts) => H.claimCommitMerge(sandbox, sessionId, title, opts);
const release = (id, sessionId) => H.release(sandbox, id, sessionId);
const close = (id) => H.close(sandbox, id);

const { record, results } = makeRecorder();

function main() {
  sandbox = H.setup('bd-ws-test-');
  try {
    let bead1, bead2, bead3, bead4, bead5, bead6, bead7;

    record('1. --with-workspace claim creates dedicated branch/worktree, recorded in metadata', () => {
      bead1 = createBead(sandbox, 'Bead one', 'task');
      const r = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead1, '--with-workspace'], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-A-real' },
      });
      const bead = showBead(sandbox, bead1);
      assert.strictEqual(bead.metadata.claude_session_id, 'session-A-real');
      assert.strictEqual(bead.metadata.git_branch, beadBranch(bead1));
      const expectedPath = beadWorktreePath(sandbox, bead1);
      assert.strictEqual(bead.metadata.git_worktree_path, expectedPath);
      assert.ok(fs.existsSync(expectedPath), 'worktree directory should exist on disk');
      const wt = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      assert.ok(wt.includes(expectedPath), 'git should have the worktree registered');
      assert.ok(r.includes('created'), 'stdout should say the workspace was created');
      // bw-nakg: the worktree is pinned to the main store, so a bd there that cannot ask git never starts its own server.
      assert.ok(fs.existsSync(path.join(sandbox, '.beads', 'metadata.json')), 'sandbox is a bd store');
      assert.strictEqual(
        fs.readFileSync(path.join(expectedPath, '.beads', 'redirect'), 'utf8'),
        path.join(sandbox, '.beads').replace(/\\/g, '/') + '\n',
        'worktree .beads/redirect points at the main .beads',
      );
    });

    record('2. second independent Bead gets a different worktree', () => {
      bead2 = createBead(sandbox, 'Bead two', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead2, '--with-workspace'], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-B' },
      });
      const b1 = showBead(sandbox, bead1);
      const b2 = showBead(sandbox, bead2);
      assert.notStrictEqual(b1.metadata.git_worktree_path, b2.metadata.git_worktree_path);
      assert.notStrictEqual(b1.metadata.git_branch, b2.metadata.git_branch);
      assert.ok(fs.existsSync(b2.metadata.git_worktree_path));
    });

    record('3. release clears session ownership but keeps branch/worktree', () => {
      const before = showBead(sandbox, bead1);
      const out = execFileSync(
        'node',
        [
          path.join(HOOKS_DIR, 'bd-session-release.js'),
          bead1,
          '--done=wrote thing',
          '--remaining=nothing',
          '--verification=manual',
          '--blocker=test done',
        ],
        { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-A-real' } }
      );
      const after = showBead(sandbox, bead1);
      assert.strictEqual(after.metadata.claude_session_id, undefined);
      assert.strictEqual(after.metadata.git_worktree_path, before.metadata.git_worktree_path);
      assert.strictEqual(after.metadata.git_branch, before.metadata.git_branch);
      assert.strictEqual(
        after.status,
        'open',
        'release must return the Bead to open, not leave it in_progress -- `bd ready` excludes ' +
          'in_progress, so a released Bead stuck there is invisible to every later scan (machineTranslate-m37)'
      );
      assert.ok(fs.existsSync(after.metadata.git_worktree_path), 'worktree must still exist after release');
      assert.ok(out.includes('preserved'));
    });

    record('4. fresh session reclaim reuses the existing worktree', () => {
      const before = showBead(sandbox, bead1);
      const wtListBefore = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      const occurrencesBefore = wtListBefore.split(before.metadata.git_worktree_path).length - 1;
      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead1], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-C' },
      });
      const after = showBead(sandbox, bead1);
      assert.strictEqual(after.metadata.claude_session_id, 'session-C');
      assert.strictEqual(after.metadata.git_worktree_path, before.metadata.git_worktree_path);
      assert.strictEqual(after.metadata.git_branch, before.metadata.git_branch);
      assert.ok(out.includes('reused'), 'claim should report reuse, not creation');
      const wtListAfter = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      const occurrencesAfter = wtListAfter.split(before.metadata.git_worktree_path).length - 1;
      assert.strictEqual(occurrencesAfter, occurrencesBefore, 'no duplicate worktree entry should appear');
    });

    record('5. closed Bead: Stop hook permits exit', () => {
      runBd(['close', bead1, '--reason=test'], { cwd: sandbox });
      const out = runScriptStdin('bd-stop-guard.js', { session_id: 'session-C', cwd: sandbox });
      assert.strictEqual(out.stdout, '', 'no block output expected');
    });

    record('6. open owned Bead: Stop hook still blocks exit', () => {
      const out = runScriptStdin('bd-stop-guard.js', { session_id: 'session-B', cwd: sandbox });
      const parsed = JSON.parse(out.stdout);
      assert.strictEqual(parsed.decision, 'block');
      assert.ok(parsed.reason.includes(bead2));
    });

    record('7. partial/retried claim reconciles instead of duplicating', () => {
      bead3 = createBead(sandbox, 'Bead three', 'task');
      const branch = beadBranch(bead3);
      const wtPath = beadWorktreePath(sandbox, bead3);
      // Simulate "worktree created, Bead metadata never written" -- the
      // exact partial-failure shape bd-claim.js must recover from.
      git(['-C', sandbox, 'worktree', 'add', '-b', branch, wtPath, 'master']);
      assert.strictEqual((showBead(sandbox, bead3).metadata || {}).git_worktree_path, undefined);

      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead3], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-D' },
      });
      assert.ok(out.includes('reused'));
      const bead = showBead(sandbox, bead3);
      assert.strictEqual(bead.metadata.git_worktree_path, wtPath);
      assert.strictEqual(bead.metadata.git_branch, branch);
      const wtList = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      assert.strictEqual(wtList.split(wtPath).length - 1, 1, 'exactly one worktree entry for this path');
    });

    record('8. conflicting workspace ownership fails safely', () => {
      bead4 = createBead(sandbox, 'Bead four', 'task');
      const wtPath = beadWorktreePath(sandbox, bead4);
      // A worktree already sits at bead4's deterministic path, but under an
      // unrelated branch -- metadata/reality mismatch, must be refused.
      git(['-C', sandbox, 'worktree', 'add', '-b', 'some-unrelated-branch', wtPath, 'master']);

      let threw = false;
      try {
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead4], {
          cwd: sandbox,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-E' },
        });
      } catch (e) {
        threw = true;
        assert.ok((e.stderr || '').includes('registered under branch'));
      }
      assert.ok(threw, 'claim must fail, not silently adopt the mismatched worktree');
      const bead = showBead(sandbox, bead4);
      assert.strictEqual((bead.metadata || {}).git_worktree_path, undefined, 'Bead must be left untouched');
      assert.strictEqual(bead.status, 'open');
    });

    record('9a. non-Beads directory: hooks are no-ops', () => {
      const outside = fs.realpathSync(require('os').tmpdir());
      const stop = runScriptStdin('bd-stop-guard.js', { session_id: 'session-Z', cwd: outside });
      assert.strictEqual(stop.stdout, '');
      const guard = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-Z',
        cwd: outside,
        tool_input: { file_path: path.join(outside, 'whatever.txt') },
      });
      assert.strictEqual(guard.stdout, '');
    });

    record('9b. non-implementation Bead type: claim only tags session, no workspace', () => {
      bead5 = createBead(sandbox, 'A decision', 'decision');
      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead5], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-F' },
      });
      assert.ok(!out.includes('Workspace'));
      const bead = showBead(sandbox, bead5);
      assert.strictEqual(bead.metadata.claude_session_id, 'session-F');
      assert.strictEqual(bead.metadata.git_worktree_path, undefined);
      assert.strictEqual(bead.metadata.git_branch, undefined);
    });

    record('10. absolute paths correct end-to-end; Edit confinement enforced', () => {
      bead6 = createBead(sandbox, 'Bead six', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead6, '--with-workspace'], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-G' },
      });
      const bead = showBead(sandbox, bead6);
      const wtPath = bead.metadata.git_worktree_path;
      // Platform-specific absolute-path shape: a drive letter on Windows, a
      // leading slash everywhere else (bw-qbea).
      if (process.platform === 'win32') {
        assert.ok(/^[A-Za-z]:\//.test(wtPath), `expected an absolute Windows-style path, got ${wtPath}`);
      } else {
        assert.ok(wtPath.startsWith('/'), `expected an absolute POSIX path, got ${wtPath}`);
      }
      assert.ok(fs.existsSync(wtPath));

      // Edit inside the main checkout, outside the worktree -> denied.
      const insideRepo = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-G',
        cwd: sandbox,
        tool_input: { file_path: path.join(sandbox, 'README.md') },
      });
      const parsedDeny = JSON.parse(insideRepo.stdout);
      assert.strictEqual(parsedDeny.hookSpecificOutput.permissionDecision, 'deny');
      assert.ok(parsedDeny.hookSpecificOutput.permissionDecisionReason.includes(bead6));

      // Edit inside the assigned worktree -> allowed.
      const insideWorktree = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-G',
        cwd: sandbox,
        tool_input: { file_path: path.join(wtPath, 'README.md') },
      });
      assert.strictEqual(insideWorktree.stdout, '');

      // Edit to a completely unrelated path -> allowed (never even evaluated against this repo).
      const unrelated = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-G',
        cwd: sandbox,
        tool_input: { file_path: path.join(fs.realpathSync(require('os').tmpdir()), 'unrelated.txt') },
      });
      assert.strictEqual(unrelated.stdout, '');
    });

    record(
      '11. short-id claim then full-id reclaim reconcile to the same workspace (regression, machineTranslate-rs61)',
      () => {
        bead7 = createBead(sandbox, 'Bead seven', 'task');
        const shortId = bead7.replace(/^[^-]+-/, '');
        assert.notStrictEqual(shortId, bead7, 'short id must actually differ from the full id for this test to be meaningful');

        const out1 = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), shortId, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-H' },
        });
        assert.ok(out1.includes('created'));
        const expectedBranch = beadBranch(bead7);
        const expectedPath = beadWorktreePath(sandbox, bead7);
        const afterShortClaim = showBead(sandbox, bead7);
        assert.strictEqual(
          afterShortClaim.metadata.git_branch,
          expectedBranch,
          'workspace must be keyed by the canonical bead id, not the short id used to claim'
        );
        assert.strictEqual(afterShortClaim.metadata.git_worktree_path, expectedPath);

        execFileSync(
          'node',
          [
            path.join(HOOKS_DIR, 'bd-session-release.js'),
            bead7,
            '--done=x',
            '--remaining=y',
            '--verification=z',
            '--blocker=w',
          ],
          { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-H' } }
        );

        const out2 = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead7], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-I' },
        });
        assert.ok(out2.includes('reused'), 'full-id reclaim should reuse the existing workspace, not create a new one');
        const afterFullClaim = showBead(sandbox, bead7);
        assert.strictEqual(afterFullClaim.metadata.git_worktree_path, expectedPath);
        assert.strictEqual(afterFullClaim.metadata.git_branch, expectedBranch);

        const wt = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
        assert.strictEqual(wt.split(expectedPath).length - 1, 1, 'exactly one worktree entry should exist for this bead');
      }
    );

    record('11b. lazy default: claim tags ownership without creating a worktree or branch', () => {
      const id = createBead(sandbox, 'Bead nine', 'task');
      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-L' },
      });
      const bead = showBead(sandbox, id);
      assert.strictEqual(bead.metadata.claude_session_id, 'session-L');
      assert.strictEqual(bead.status, 'in_progress', 'claim must still set status so bd ready excludes it');
      assert.strictEqual(bead.metadata.git_worktree_path, undefined, 'no worktree should be recorded by default');
      assert.strictEqual(bead.metadata.git_branch, undefined, 'no branch should be recorded by default');
      assert.strictEqual(
        bead.metadata.git_repo_root,
        sandbox,
        'repo root must be stamped so the guard can react to a first edit without looking anything up itself'
      );
      assert.ok(!fs.existsSync(beadWorktreePath(sandbox, id)), 'no worktree directory should exist on disk');
      const wt = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      assert.ok(!wt.includes(beadBranch(id)), 'git should not have created a worktree for this bead');
      assert.ok(out.includes('not created yet'), 'stdout should say the workspace is lazy');
    });

    record('11c. claim refuses a pre-existing dirty worktree, naming the dirty paths', () => {
      const id = createBead(sandbox, 'Bead ten', 'task');
      const branch = beadBranch(id);
      const wtPath = beadWorktreePath(sandbox, id);
      // Simulate a workspace some earlier lazy trigger (or a dead session)
      // left behind with unowned WIP still sitting in it.
      git(['-C', sandbox, 'worktree', 'add', '-b', branch, wtPath, 'master']);
      fs.writeFileSync(path.join(wtPath, 'leftover.txt'), "someone else's WIP\n");

      let threw = false;
      try {
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id], {
          cwd: sandbox,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-M' },
        });
      } catch (e) {
        threw = true;
        const stderr = e.stderr || '';
        assert.ok(stderr.includes('uncommitted'), stderr);
        assert.ok(stderr.includes('leftover.txt'), stderr);
      }
      assert.ok(threw, 'claim must refuse a dirty pre-existing worktree');
      const bead = showBead(sandbox, id);
      assert.strictEqual((bead.metadata || {}).claude_session_id, undefined, 'Bead must not be claimed when refused');
      assert.strictEqual(bead.status, 'open');

      // Clean up so it doesn't linger as unexplained state for later scenarios.
      fs.unlinkSync(path.join(wtPath, 'leftover.txt'));
      git(['-C', sandbox, 'worktree', 'remove', wtPath]);
      git(['-C', sandbox, 'branch', '-D', branch]);
    });

    record('11d. lazy trigger: first Edit inside the bead repo creates the workspace transparently', () => {
      const id = createBead(sandbox, 'Bead eleven', 'task');
      execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id], {
        cwd: sandbox,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-N' },
      });
      assert.strictEqual(showBead(sandbox, id).metadata.git_worktree_path, undefined, 'sanity: still lazy before any edit');

      const expectedBranch = beadBranch(id);
      const expectedPath = beadWorktreePath(sandbox, id);

      // An edit unrelated to this bead's repo must not trigger creation.
      const unrelated = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-N',
        cwd: sandbox,
        tool_input: { file_path: path.join(fs.realpathSync(require('os').tmpdir()), 'unrelated-lazy.txt') },
      });
      assert.strictEqual(unrelated.stdout, '');
      assert.ok(!fs.existsSync(expectedPath), 'an unrelated edit must not create the workspace');

      const firstEdit = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-N',
        cwd: sandbox,
        tool_input: { file_path: path.join(sandbox, 'README.md') },
      });
      const parsed = JSON.parse(firstEdit.stdout);
      assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'deny');
      assert.ok(
        parsed.hookSpecificOutput.permissionDecisionReason.includes(expectedPath),
        'denial must point at the newly created worktree'
      );

      assert.ok(fs.existsSync(expectedPath), 'worktree should now exist on disk, created by the guard');
      const wt = git(['-C', sandbox, 'worktree', 'list', '--porcelain']);
      assert.ok(
        wt.includes(expectedPath) && wt.includes(expectedBranch),
        'git should have the worktree registered under the same deterministic id-derived path/branch bd-claim.js would use'
      );

      const beadAfter = showBead(sandbox, id);
      assert.strictEqual(beadAfter.metadata.git_worktree_path, expectedPath, 'metadata should now record the worktree');
      assert.strictEqual(beadAfter.metadata.git_branch, expectedBranch);

      // Retry inside the now-existing worktree -> allowed.
      const retry = runScriptStdin('bd-claim-guard.js', {
        tool_name: 'Edit',
        session_id: 'session-N',
        cwd: sandbox,
        tool_input: { file_path: path.join(expectedPath, 'README.md') },
      });
      assert.strictEqual(retry.stdout, '');
    });

    record(
      '19. EXCLUSION (machineTranslate-0pdg.9): all six confinement/exclusion rows produce the required decision',
      () => {
        // bead6 (session-G) already has a worktree from scenario 10 -- reused
        // here as the "owned" bead for the cross-worktree rows.
        const bead6Record = showBead(sandbox, bead6);

        const bead8 = createBead(sandbox, 'Bead eight', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead8, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-J' },
        });
        const bead8Wt = showBead(sandbox, bead8).metadata.git_worktree_path;

        // Row: bead X | bead Y's worktree -> DENY, naming both beads.
        const crossOwn = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-G',
          cwd: sandbox,
          tool_input: { file_path: path.join(bead8Wt, 'foo.txt') },
        });
        const crossOwnReason = JSON.parse(crossOwn.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.ok(crossOwnReason.includes(bead8), 'must name the target bead');
        assert.ok(crossOwnReason.includes(bead6), 'must name the bead this session actually owns');

        // Row: nothing owned | any bead worktree -> DENY, naming the owning bead + re-claim command.
        const noneOwnsForeign = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-K',
          cwd: sandbox,
          tool_input: { file_path: path.join(bead8Wt, 'foo.txt') },
        });
        const noneReason = JSON.parse(noneOwnsForeign.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.ok(noneReason.includes(bead8), 'must name the worktree-owning bead');
        assert.ok(noneReason.includes('bd-claim.js'), 'must give the re-claim command');

        // Row: nothing owned | main checkout -> ALLOW (must stay permissive for untracked work).
        const noneOwnsMain = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-K',
          cwd: sandbox,
          tool_input: { file_path: path.join(sandbox, 'README.md') },
        });
        assert.strictEqual(noneOwnsMain.stdout, '');

        // Row: bead X | X's own worktree -> ALLOW.
        const ownWorktree = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-J',
          cwd: sandbox,
          tool_input: { file_path: path.join(bead8Wt, 'foo.txt') },
        });
        assert.strictEqual(ownWorktree.stdout, '');

        // Row: bead X | outside the repo entirely -> ALLOW regardless of ownership.
        const outsideRepo = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-G',
          cwd: sandbox,
          tool_input: { file_path: path.join(fs.realpathSync(require('os').tmpdir()), 'unrelated2.txt') },
        });
        assert.strictEqual(outsideRepo.stdout, '');

        // Row: bead X | main checkout, outside X's worktree -> DENY (CONFINEMENT,
        // scenario 10's case, reconfirmed here with a second bead so this
        // scenario is self-contained evidence of all six rows together).
        assert.ok(bead6Record.metadata.git_worktree_path, 'sanity: bead6 must still have its recorded worktree');
        const stillConfined = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-G',
          cwd: sandbox,
          tool_input: { file_path: path.join(sandbox, 'README.md') },
        });
        const confinedReason = JSON.parse(stillConfined.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.ok(confinedReason.includes(bead6));
      }
    );
    record(
      '20. Bash/PowerShell confinement (the original gap: Bash never had confinement or exclusion at all): mirrors 10/11d/19 keyed off cwd instead of a file path, with bd queries exempt',
      () => {
        const bead9 = createBead(sandbox, 'Bead nine', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead9, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-S' },
        });
        const bead9Wt = showBead(sandbox, bead9).metadata.git_worktree_path;

        // bd queries are exempt even from a session that owns a confined
        // Bead, run from the main checkout -- this is the "work item
        // analysis" phase that must stay available while a worktree isn't
        // ready or isn't where the command is running.
        const bdQueryFromMainCheckout = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-S',
          cwd: sandbox,
          tool_input: { command: `bd show ${bead9}` },
        });
        assert.strictEqual(bdQueryFromMainCheckout.stdout, '', 'a bd query must never be confined');

        // CONFINEMENT: a non-bd command with cwd in the main checkout, while
        // this session owns bead9 whose worktree already exists -> denied,
        // pointing at the worktree (the exact incident this fix addresses).
        const commandInMainCheckout = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-S',
          cwd: sandbox,
          tool_input: { command: 'ls' },
        });
        const mainCheckoutReason = JSON.parse(commandInMainCheckout.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.strictEqual(
          JSON.parse(commandInMainCheckout.stdout).hookSpecificOutput.permissionDecision,
          'deny'
        );
        assert.ok(mainCheckoutReason.includes(bead9Wt), 'denial must point at the existing worktree');

        // CONFINEMENT: the same command with cwd inside the bead's own
        // worktree -> allowed.
        const commandInOwnWorktree = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-S',
          cwd: bead9Wt,
          tool_input: { command: 'ls' },
        });
        assert.strictEqual(commandInOwnWorktree.stdout, '');

        // EXCLUSION: cwd inside a FOREIGN bead's worktree (bead6, owned by
        // session-G, from scenario 10) -> denied, naming both beads.
        const commandInForeignWorktree = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-S',
          cwd: showBead(sandbox, bead6).metadata.git_worktree_path,
          tool_input: { command: 'ls' },
        });
        const foreignReason = JSON.parse(commandInForeignWorktree.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.ok(foreignReason.includes(bead6), 'must name the worktree-owning bead');
        assert.ok(foreignReason.includes(bead9), 'must name the bead this session actually owns');

        // LAZY TRIGGER (mirrors 11d): a Bash command is what creates the
        // workspace transparently on first touch, not just Edit/Write.
        const bead10 = createBead(sandbox, 'Bead ten', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead10], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-T' },
        });
        assert.strictEqual(
          showBead(sandbox, bead10).metadata.git_worktree_path,
          undefined,
          'sanity: still lazy before any edit or command'
        );
        const expectedPath = beadWorktreePath(sandbox, bead10);
        assert.ok(!fs.existsSync(expectedPath), 'sanity: workspace does not exist yet');

        const lazyTrigger = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-T',
          cwd: sandbox,
          tool_input: { command: 'ls' },
        });
        const lazyReason = JSON.parse(lazyTrigger.stdout).hookSpecificOutput.permissionDecisionReason;
        assert.strictEqual(JSON.parse(lazyTrigger.stdout).hookSpecificOutput.permissionDecision, 'deny');
        assert.ok(lazyReason.includes(expectedPath), 'denial must point at the newly created worktree');
        assert.ok(fs.existsSync(expectedPath), 'a Bash command must create the workspace, same as an Edit would');

        // A bd query run from that same session/repo, before ever retrying
        // in the new worktree, must still be unaffected.
        const bdQueryAfterLazyCreate = runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Bash',
          session_id: 'session-T',
          cwd: sandbox,
          tool_input: { command: `bd ready` },
        });
        assert.strictEqual(bdQueryAfterLazyCreate.stdout, '');
      }
    );

    record(
      '21. a headless dispatched session (session id == the bead\'s dispatch_session) works in its own bead worktree; manual sessions stay confined (bw-rdcs.15)',
      () => {
        const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));
        const { resolveWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
        const guard = (tool, session, cwd, extra = {}) =>
          runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd, ...extra });
        const decision = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow');

        // A dispatched bead as the launcher leaves it: worktree recorded,
        // dispatch_session stamped, claude_session_id NOT set (bw-rdcs.2).
        const dispatched = createBead(sandbox, 'Dispatched bead', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), dispatched, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-launcher' },
        });
        const wt = showBead(sandbox, dispatched).metadata.git_worktree_path;
        runBd(['update', dispatched, '--unset-metadata', 'claude_session_id', '--set-metadata', 'dispatch_session=dispatch-D1'], { cwd: sandbox });
        guardCache.bumpInvalidation(resolveWorkspace(sandbox).workspaceDir);

        // The dispatched session: Bash and Edit inside its own worktree.
        assert.strictEqual(decision(guard('Bash', 'dispatch-D1', wt, { tool_input: { command: 'ls' } })), 'allow', 'dispatched Bash in own worktree');
        assert.strictEqual(
          decision(guard('Edit', 'dispatch-D1', sandbox, { tool_input: { file_path: path.join(wt, 'handoff.json') } })),
          'allow',
          'dispatched Edit in own worktree'
        );

        // A manual session with another id is still excluded from that worktree.
        assert.strictEqual(decision(guard('Bash', 'session-not-dispatch', wt, { tool_input: { command: 'ls' } })), 'deny', 'other session in the dispatched worktree');

        // The dispatch id earns nothing outside its own bead: another bead's worktree is still excluded.
        const otherWt = showBead(sandbox, bead6).metadata.git_worktree_path;
        assert.strictEqual(decision(guard('Bash', 'dispatch-D1', otherWt, { tool_input: { command: 'ls' } })), 'deny', 'dispatched session in a foreign worktree');

        // A manual owner of a bead is confined exactly as before.
        const ownedWt = showBead(sandbox, bead6).metadata.git_worktree_path;
        assert.strictEqual(decision(guard('Edit', 'session-G', sandbox, { tool_input: { file_path: path.join(sandbox, 'README.md') } })), 'deny', 'manual owner in main checkout');
        assert.ok(ownedWt);

        // The dispatched session can end: it owns no bead, so the stop guard allows.
        const stop = runScriptStdin('bd-stop-guard.js', { session_id: 'dispatch-D1', cwd: wt });
        assert.strictEqual(stop.stdout, '', 'stop guard must not block a dispatched session');

        // And no hook cleared dispatch_session.
        assert.strictEqual(showBead(sandbox, dispatched).metadata.dispatch_session, 'dispatch-D1');
      }
    );

    record(
      '22. a dispatch_session change made by a direct `bd update --set-metadata` (not bd-claim.js, ' +
        'the shape src/dispatch/launcher.ts uses) self-heals a worktreeIndex cached stale before it, ' +
        'with no explicit bumpInvalidation around that write (bw-uhqx)',
      () => {
        const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));
        const { resolveWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
        const guard = (tool, session, cwd, extra = {}) =>
          runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd, ...extra });
        const decision = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow');
        const workspaceDir = resolveWorkspace(sandbox).workspaceDir;

        const relaunched = createBead(sandbox, 'Relaunched bead', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), relaunched, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-launcher-2' },
        });
        const wt = showBead(sandbox, relaunched).metadata.git_worktree_path;
        runBd(
          ['update', relaunched, '--unset-metadata', 'claude_session_id', '--set-metadata', 'dispatch_session=dispatch-OLD'],
          { cwd: sandbox }
        );

        // A hook call that would have cached a worktreeIndex entry while dispatch_session still
        // reads dispatch-OLD -- the "hook call in between" the AC calls for. bumpInvalidation here
        // only forces THIS call to re-fetch live (the same technique scenario 21 uses to force a
        // fresh read); it is not standing in for the fix under test.
        guardCache.bumpInvalidation(workspaceDir);
        guard('Edit', 'session-bystander-2', sandbox, { tool_input: { file_path: path.join(sandbox, 'README.md') } });

        // The relaunch itself: a direct `bd update --set-metadata`, exactly the shape
        // src/dispatch/launcher.ts uses, with deliberately NO bumpInvalidation call around it --
        // that gap is exactly what bw-uhqx is about. The cache from the step above still says
        // dispatch-OLD.
        runBd(['update', relaunched, '--set-metadata', 'dispatch_session=dispatch-NEW'], { cwd: sandbox });

        // The relaunched session's own Bash call in its own worktree must NOT be denied, even
        // though nothing told the cache about the write above.
        assert.strictEqual(
          decision(guard('Bash', 'dispatch-NEW', wt, { tool_input: { command: 'ls' } })),
          'allow',
          'a dispatch_session set by a direct `bd update --set-metadata` must not be denied by a worktreeIndex cached stale before it'
        );

        // The self-heal drops the whole cached entry, not just this one field: a fresh call from a
        // genuinely foreign session is still correctly excluded afterward.
        assert.strictEqual(
          decision(guard('Bash', 'session-not-dispatch-2', wt, { tool_input: { command: 'ls' } })),
          'deny',
          "a non-dispatcher session is still excluded from the relaunched bead's worktree"
        );

        // bw-dpzc AC3: the exemption does not widen to a session matching only a now-stale
        // dispatch_session -- dispatch-OLD lost ownership the moment dispatch-NEW was stamped.
        assert.strictEqual(
          decision(guard('Bash', 'dispatch-OLD', wt, { tool_input: { command: 'ls' } })),
          'deny',
          'a session matching only the PREVIOUS dispatch_session is denied once a newer one is stamped'
        );
      }
    );

    record(
      '23. the same relaunch self-heal (scenario 22) covers Edit/Write, not only Bash (bw-dpzc AC2)',
      () => {
        const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));
        const { resolveWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
        const guard = (tool, session, cwd, extra = {}) =>
          runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd, ...extra });
        const decision = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow');
        const workspaceDir = resolveWorkspace(sandbox).workspaceDir;

        const relaunched = createBead(sandbox, 'Relaunched bead for Edit', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), relaunched, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-launcher-3' },
        });
        const wt = showBead(sandbox, relaunched).metadata.git_worktree_path;
        runBd(
          ['update', relaunched, '--unset-metadata', 'claude_session_id', '--set-metadata', 'dispatch_session=dispatch-OLD3'],
          { cwd: sandbox }
        );

        // Prime the worktreeIndex cache with dispatch_session=dispatch-OLD3 via an Edit call this
        // time (scenario 22 primed with Edit too, but only ever exercised Bash afterward -- this
        // scenario is the Edit/Write half of AC2, run against its OWN relaunch so it is red on
        // pre-bw-uhqx code, not merely riding scenario 22's already-healed cache).
        guardCache.bumpInvalidation(workspaceDir);
        guard('Edit', 'session-bystander-3', sandbox, { tool_input: { file_path: path.join(sandbox, 'README.md') } });

        runBd(['update', relaunched, '--set-metadata', 'dispatch_session=dispatch-NEW3'], { cwd: sandbox });

        // The relaunched session's own Edit inside its own worktree must not be denied by the
        // worktreeIndex cached stale (dispatch-OLD3) before the direct `bd update` above.
        assert.strictEqual(
          decision(guard('Edit', 'dispatch-NEW3', wt, { tool_input: { file_path: path.join(wt, 'handoff.json') } })),
          'allow',
          'an Edit from the relaunched session must not be denied by a worktreeIndex cached stale before the relaunch'
        );

        // Still excluded: a bystander, and the now-stale previous id.
        assert.strictEqual(
          decision(guard('Edit', 'session-not-dispatch-3', wt, { tool_input: { file_path: path.join(wt, 'other.txt') } })),
          'deny',
          "a non-dispatcher session's Edit is still excluded from the relaunched bead's worktree"
        );
        assert.strictEqual(
          decision(guard('Edit', 'dispatch-OLD3', wt, { tool_input: { file_path: path.join(wt, 'other.txt') } })),
          'deny',
          "an Edit from the session matching only the PREVIOUS dispatch_session is denied"
        );
      }
    );

    record(
      '24. a dispatch_session-mismatch deny names both ids and points at the cockpit relaunch, ' +
        'not bd-claim.js (forbidden to a dispatched session); manual claude_session_id denials are ' +
        'unchanged (bw-dpzc AC4)',
      () => {
        const guard = (tool, session, cwd, extra = {}) =>
          runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd, ...extra });
        const output = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null);

        const dispatched = createBead(sandbox, 'Dispatched bead for deny message', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), dispatched, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-launcher-4' },
        });
        const wt = showBead(sandbox, dispatched).metadata.git_worktree_path;
        runBd(
          ['update', dispatched, '--unset-metadata', 'claude_session_id', '--set-metadata', 'dispatch_session=dispatch-D4'],
          { cwd: sandbox }
        );

        const dispatchedOut = output(guard('Bash', 'intruder-session', wt, { tool_input: { command: 'ls' } }));
        assert.strictEqual(dispatchedOut.permissionDecision, 'deny');
        const dispatchedReason = dispatchedOut.permissionDecisionReason;
        assert.ok(dispatchedReason.includes(dispatched), 'names the bead id');
        assert.ok(dispatchedReason.includes('dispatch-D4'), 'names the bead\'s dispatch_session id');
        assert.ok(dispatchedReason.includes('intruder-session'), 'names the caller\'s own session id');
        assert.ok(!dispatchedReason.includes('bd-claim.js'), 'never tells a dispatched-bead intruder to run bd-claim.js');
        assert.ok(/relaunch/i.test(dispatchedReason) && /cockpit/i.test(dispatchedReason), 'points at a cockpit relaunch instead');

        // A manually-claimed (claude_session_id) bead's deny message is unchanged: still names the
        // bd-claim.js remedy, since a non-dispatched session CAN run it.
        const ownedWt = showBead(sandbox, bead6).metadata.git_worktree_path;
        const manualOut = output(guard('Bash', 'intruder-session-2', ownedWt, { tool_input: { command: 'ls' } }));
        assert.strictEqual(manualOut.permissionDecision, 'deny');
        assert.ok(manualOut.permissionDecisionReason.includes('bd-claim.js'), 'manual-ownership denial keeps the bd-claim.js remedy');
      }
    );

    record(
      "25. a worktree's own .claude/kit/ content (what a rebase onto main would change) has no bearing on " +
        'this guard\'s decision, for either tool shape (bw-dpzc AC2(c)): every kit hook command resolves and runs ' +
        'through the MAIN CHECKOUT via git-common-dir (docs/decisions.md "Kit self-protection"), never a ' +
        "worktree's own copy, and bd-claim-guard.js never reads kit-config.js (0 references) -- so there is no " +
        'live mechanism for this to regress, and this is a regression/invariant test, not a bug repro: nothing ' +
        'here is expected to go red on current main',
      () => {
        const guard = (tool, session, cwd, extra = {}) =>
          runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd, ...extra });
        const decision = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow');

        const dispatched = createBead(sandbox, 'Bead for the worktree-kit-drift invariant', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), dispatched, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-launcher-5' },
        });
        const wt = showBead(sandbox, dispatched).metadata.git_worktree_path;
        runBd(
          ['update', dispatched, '--unset-metadata', 'claude_session_id', '--set-metadata', 'dispatch_session=dispatch-D5'],
          { cwd: sandbox }
        );

        // Simulates what a rebase onto main would change in the worktree: arbitrary new/changed files under
        // the worktree's OWN .claude/kit/, including a config.json (the one file bd-claim-guard.js's own
        // dependencies, kit-config.js, read cwd-relative) -- with a value that, if it were consulted, would
        // flip this guard's own idFormat enforcement, so a real dependency would show up immediately.
        fs.mkdirSync(path.join(wt, '.claude', 'kit'), { recursive: true });
        fs.writeFileSync(path.join(wt, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat: 'nonsense-should-be-unread' }));
        fs.writeFileSync(path.join(wt, '.claude', 'kit', 'bd-claim-guard.js'), "process.stdout.write('{}'); process.exit(1);\n");

        assert.strictEqual(
          decision(guard('Bash', 'dispatch-D5', wt, { tool_input: { command: 'ls' } })),
          'allow',
          "the dispatched session's own Bash call is unaffected by the worktree's own .claude/kit/ content"
        );
        assert.strictEqual(
          decision(guard('Edit', 'dispatch-D5', wt, { tool_input: { file_path: path.join(wt, 'handoff.json') } })),
          'allow',
          "the dispatched session's own Edit call is unaffected by the worktree's own .claude/kit/ content"
        );
        assert.strictEqual(
          decision(guard('Bash', 'session-not-dispatch-5', wt, { tool_input: { command: 'ls' } })),
          'deny',
          "a foreign session is still excluded, unaffected by the worktree's own .claude/kit/ content"
        );
      }
    );

    record('12. a bead branch checked out in the main checkout is named plainly, with the two ways out (bw-axzc.3)', () => {
      const id = createBead(sandbox, 'Bead checked out in main', 'task');
      git(['-C', sandbox, 'checkout', '-b', beadBranch(id)]);
      try {
        let stderr = '';
        try {
          execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
            cwd: sandbox,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-checkout' },
          });
          assert.fail('claim must refuse while the branch is checked out in the main checkout');
        } catch (e) {
          stderr = e.stderr || '';
        }
        assert.ok(stderr.includes(`${beadBranch(id)} is checked out in ${sandbox.replace(/\\/g, '/')}`), stderr);
        assert.ok(stderr.includes('switch it to another branch, or use Open bead worktree'), stderr);
        assert.ok(!/already checked out|already used by worktree/i.test(stderr), "git's own text must not surface: " + stderr);
      } finally {
        git(['-C', sandbox, 'checkout', 'master']);
      }
    });
  } finally {
    H.teardown(sandbox);
  }

  process.exit(H.finish(results));
}

main();
