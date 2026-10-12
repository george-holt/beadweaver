#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the Bead-owned Git workspace mechanism
 * (bd-claim.js, bd-session-release.js, bd-claim-guard.js, bd-stop-guard.js,
 * lib/git-workspace.js). Builds its own throwaway git+bd sandbox, runs
 * every scenario against the real scripts (not mocks), and tears the
 * sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { beadBranch, beadWorktreePath, retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runScriptStdin(script, stdinObj, env) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, script)], {
      encoding: 'utf8',
      input: JSON.stringify(stdinObj),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function showBead(sandbox, id) {
  const out = runBd(['show', id, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out)[0];
}

/*
 * Claim `title`/`issueType` as a fresh bead, make one commit in its
 * worktree, and (unless skipMerge) fast-forward-merge that branch into
 * master in the main sandbox checkout. Returns the bead id, its branch and
 * worktree path -- the common setup every retirement scenario below starts
 * from.
 */
function claimCommitMerge(sessionId, title, { skipMerge = false } = {}) {
  const id = createBead(sandbox, title, 'task');
  execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
  const bead = showBead(sandbox, id);
  const worktreePath = bead.metadata.git_worktree_path;
  const branch = bead.metadata.git_branch;

  fs.writeFileSync(path.join(worktreePath, 'work.txt'), `${title}\n`);
  git(['-C', worktreePath, 'add', 'work.txt']);
  git(['-C', worktreePath, 'commit', '-q', '-m', `work for ${id}`]);

  if (!skipMerge) {
    git(['-C', sandbox, 'checkout', '-q', 'master']);
    git(['-C', sandbox, 'merge', '-q', '--ff-only', branch]);
  }

  return { id, branch, worktreePath };
}

function release(id, sessionId) {
  execFileSync(
    'node',
    [
      path.join(HOOKS_DIR, 'bd-session-release.js'),
      id,
      '--done=x',
      '--remaining=y',
      '--verification=z',
      '--blocker=w',
    ],
    { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId } }
  );
}

function close(id) {
  runBd(['close', id, '--reason=test'], { cwd: sandbox });
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e.stack || e.message });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

let sandbox;

function setup() {
  // retireWorkspaces() (called in-process below, never spawned) reads this
  // process's OWN CLAUDE_CODE_SESSION_ID to decide whether IT is the bead's
  // closer -- real when run inside a live Claude Code session, unset when
  // run directly (e.g. CI's `npm run test:kit`). Scenario 16b needs some
  // value here to be meaningful; every spawned child below sets its own
  // explicit CLAUDE_CODE_SESSION_ID regardless, so this fallback never
  // leaks into any of them (bw-qbea).
  if (!process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = `kit-test-${process.pid}`;
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-ws-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  runBd(['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

/*
 * Best-effort only: the embedded Dolt server (and, on Windows, transient AV/
 * search-indexer scans of a just-written temp tree) can hold a file lock for
 * a bit after the last query even once stopped. Failing to remove the OS
 * temp directory is a hygiene issue, not a correctness one -- it must never
 * be conflated with a test-scenario failure, so this never throws.
 */
function teardown() {
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750); // give the server process time to actually exit and release its files
  } catch {
    /* best effort -- embedded Dolt server may already be down */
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
      const outside = fs.realpathSync(os.tmpdir());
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
        tool_input: { file_path: path.join(fs.realpathSync(os.tmpdir()), 'unrelated.txt') },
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
        tool_input: { file_path: path.join(fs.realpathSync(os.tmpdir()), 'unrelated-lazy.txt') },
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

    record('12. retirement: closed + merged + clean + released is retired', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R1', 'Retire me');
      release(id, 'session-R1');
      close(id);

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.strictEqual(retired.ancestorOf, 'master');
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(
        git(['-C', sandbox, 'branch', '--list', branch]).trim(),
        '',
        'branch should be deleted'
      );
    });

    record('13. sabotage: dirty worktree refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R2', 'Dirty worktree');
      release(id, 'session-R2');
      close(id);
      fs.writeFileSync(path.join(worktreePath, 'untracked.txt'), 'leftover\n');

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the dirty workspace to be skipped, not retired');
      assert.ok(skipped.reason.includes('uncommitted or untracked'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath), 'dirty worktree must survive the sweep');
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');

      // Clean up so it doesn't linger as unexplained state for later scenarios.
      fs.unlinkSync(path.join(worktreePath, 'untracked.txt'));
      retireWorkspaces(sandbox, { execute: true });
    });

    record('14. sabotage: unmerged branch refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R3', 'Unmerged branch', { skipMerge: true });
      release(id, 'session-R3');
      close(id);

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the unmerged workspace to be skipped, not retired');
      assert.ok(skipped.reason.includes('not an ancestor'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');
    });

    record('15. sabotage: open (unclosed) bead refuses retirement', () => {
      const { id, worktreePath } = claimCommitMerge('session-R4', 'Still open');
      release(id, 'session-R4');
      // Deliberately not closed.

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the still-open bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('is not closed'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      close(id); // leave it closed for good hygiene; branch is merged so this is a legitimate close
      retireWorkspaces(sandbox, { execute: true });
    });

    record("16. a DIFFERENT session's lingering tag refuses retirement", () => {
      const { id, worktreePath } = claimCommitMerge('session-R5', 'Never released');
      close(id); // closed while session-R5 still "owns" it -- claude_session_id was never cleared
      // Swept here by a real (different) session id, not session-R5's -- ambiguous, must skip.

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the differently-tagged bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('claude_session_id'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));
    });

    record(
      '16b. the SAME session closing without release still retires its own work (the common case)',
      () => {
        // CLAUDE.md's own "Session Completion" protocol goes straight from merge
        // to `bd close`, with release reserved for genuinely interrupted work --
        // so a closed bead almost always still carries its closer's session tag.
        // If mere presence of that tag blocked retirement, the sweep would be a
        // near-total no-op against real history (confirmed empirically against
        // this repo's own worktree backlog during machineTranslate-evkv). The
        // actor whose own tag it is can safely retire it.
        const realSessionId = process.env.CLAUDE_CODE_SESSION_ID;
        assert.ok(realSessionId, 'this test process must itself have a session id for the scenario to be meaningful');

        const { id, branch, worktreePath } = claimCommitMerge(realSessionId, 'Closed by the sweeping session itself');
        close(id); // no release call -- matches the documented normal completion path

        const result = retireWorkspaces(sandbox, { execute: true });
        const retired = result.retired.find((r) => r.beadId === id);
        assert.ok(retired, `expected ${id} to be retired by its own closer; skipped: ${JSON.stringify(result.skipped)}`);
        assert.ok(!fs.existsSync(worktreePath));
        assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');
      }
    );

    // bw-rdcs.7: squash merges never make the branch tip an ancestor; a
    // recorded merge commit (generic `merged_commit` metadata) on master counts.
    function squashToMaster(branch) {
      git(['-C', sandbox, 'checkout', '-q', 'master']);
      git(['-C', sandbox, 'merge', '--squash', branch]);
      git(['-C', sandbox, 'commit', '-q', '-m', `squash ${branch}`]);
      return git(['-C', sandbox, 'rev-parse', 'HEAD']).trim();
    }

    record('16c. squash-merged bead with merged_commit on master is retired (worktree and branch)', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-S1', 'Squashed retire', { skipMerge: true });
      release(id, 'session-S1');
      const sha = squashToMaster(branch);
      runBd(['update', id, '--set-metadata', `merged_commit=${sha}`], { cwd: sandbox });
      close(id);

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
    });

    record('16d. squash-merged bead WITHOUT merged_commit, or with one not on master, is not retired', () => {
      const a = claimCommitMerge('session-S2', 'Squashed no key', { skipMerge: true });
      release(a.id, 'session-S2');
      squashToMaster(a.branch);
      close(a.id);

      const b = claimCommitMerge('session-S3', 'Squashed bogus key', { skipMerge: true });
      release(b.id, 'session-S3');
      squashToMaster(b.branch);
      const branchOnlySha = git(['-C', sandbox, 'rev-parse', b.branch]).trim(); // real commit, not on master
      runBd(['update', b.id, '--set-metadata', `merged_commit=${branchOnlySha}`], { cwd: sandbox });
      close(b.id);

      const result = retireWorkspaces(sandbox, { execute: true });
      for (const x of [a, b]) {
        const skipped = result.skipped.find((s) => s.beadId === x.id);
        assert.ok(skipped && skipped.reason.includes('not an ancestor'), `${x.id}: ${JSON.stringify(skipped)}`);
        assert.ok(fs.existsSync(x.worktreePath), `${x.id} worktree must survive`);
        assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', x.branch]).trim(), '');
      }
    });

    record('17. the caller\'s own (current) worktree is never retired', () => {
      const { id, worktreePath } = claimCommitMerge('session-R6', 'Current worktree');
      release(id, 'session-R6');
      close(id);

      // Run the sweep as if invoked from inside the very worktree being
      // evaluated -- the real hazard this check exists for.
      const result = retireWorkspaces(worktreePath, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the current worktree to be skipped, not retired');
      assert.ok(skipped.reason.includes('current worktree'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      retireWorkspaces(sandbox, { execute: true }); // now safe to retire from outside it
    });

    record('17b. bw-ncrj: retiring a worktree never deletes through a directory junction', () => {
      const { id, worktreePath } = claimCommitMerge('session-R6b', 'Junction worktree');
      release(id, 'session-R6b');
      close(id);

      // A junctioned, git-ignored node_modules (what bw-rdcs workers were told to
      // create) keeps the worktree 'clean'; git worktree remove then followed it.
      const target = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-junction-target-'));
      try {
        fs.mkdirSync(path.join(target, 'sub'));
        fs.writeFileSync(path.join(target, 'a.txt'), 'a');
        fs.writeFileSync(path.join(target, 'sub', 'b.txt'), 'b');
        fs.appendFileSync(path.join(sandbox, '.git', 'info', 'exclude'), 'node_modules\n');
        fs.symlinkSync(target, path.join(worktreePath, 'node_modules'), 'junction');

        const result = retireWorkspaces(sandbox, { execute: true });
        assert.ok(result.retired.some((r) => r.beadId === id), JSON.stringify(result.skipped));
        assert.ok(!fs.existsSync(worktreePath), 'worktree should be gone');
        assert.ok(fs.existsSync(path.join(target, 'a.txt')), 'junction target file a.txt was deleted');
        assert.ok(fs.existsSync(path.join(target, 'sub', 'b.txt')), 'junction target file sub/b.txt was deleted');
      } finally {
        fs.rmSync(target, { recursive: true, force: true });
      }
    });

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
      }
    );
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
          tool_input: { file_path: path.join(fs.realpathSync(os.tmpdir()), 'unrelated2.txt') },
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
      '21. navigation-only Bash/PowerShell commands (cd/Set-Location) are exempt from confinement, even from the main checkout -- otherwise a confined session could never issue the command that moves it into its own worktree',
      () => {
        const bead11 = createBead(sandbox, 'Bead eleven', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead11, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-U' },
        });
        const bead11Wt = showBead(sandbox, bead11).metadata.git_worktree_path;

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
      }
    );

    record(
      '21b. a leading cd/Set-Location segment is the effective cwd for confinement; only the FIRST segment counts (machineTranslate-0pdg.25)',
      () => {
        const bead11b = createBead(sandbox, 'Bead eleven-b', 'task');
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead11b, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-U2' },
        });
        const wt = showBead(sandbox, bead11b).metadata.git_worktree_path;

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
      }
    );

    record('18. claiming with cwd inside ANOTHER bead\'s worktree uses the main repo root (beadweaver-6b0)', () => {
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
    });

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
    record('19. bw-exbx: a session owns two Beads; each worktree is open to it, the main checkout is not', () => {
      const sid = 'session-multi-owner';
      const a = createBead(sandbox, 'Multi owner A', 'task');
      const b = createBead(sandbox, 'Multi owner B', 'task');
      for (const id of [a, b]) {
        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid },
        });
      }
      assert.strictEqual(showBead(sandbox, a).metadata.claude_session_id, sid);
      assert.strictEqual(showBead(sandbox, b).metadata.claude_session_id, sid);
      const edit = (file) =>
        runScriptStdin('bd-claim-guard.js', { tool_name: 'Edit', session_id: sid, cwd: sandbox, tool_input: { file_path: file } });

      for (const id of [a, b]) {
        const wt = showBead(sandbox, id).metadata.git_worktree_path;
        assert.strictEqual(edit(path.join(wt, 'README.md')).stdout, '', `edit inside ${id}'s own worktree must be allowed`);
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
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
