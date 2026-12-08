#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-close-guard.js: the gate that refuses to
 * close a Bead whose branch has not reached the integration branch. Builds
 * its own throwaway git+bd sandbox, drives the real script over stdin the
 * way Claude Code does, and tears the sandbox down. Re-runnable:
 *
 *   node kit/test/test-close-guard.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd, resolveWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const { beadBranch, locateWorkspace, createWorkspace } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));
const EPIC_CLOSE_STATE = path.join(os.tmpdir(), `epic-close-test-${process.pid}.json`);
process.env.BD_EPIC_CLOSE_STATE = EPIC_CLOSE_STATE;
const { confirmEpicClose } = require(path.join(HOOKS_DIR, 'lib', 'epic-close-state'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runGuard(command, cwd) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-close-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command } }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function runGuardAs(sessionId, command, cwd) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-close-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: sessionId, tool_name: 'Bash', cwd, tool_input: { command } }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function assertAllowed(result, why) {
  assert.strictEqual(result.stdout, '', `expected no denial (${why}), got: ${result.stdout}`);
}

function assertDenied(result, decision = 'deny') {
  assert.notStrictEqual(result.stdout, '', `expected ${decision}, got none`);
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, decision);
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

/* bw-kmdx: a close that would leave work behind (unmerged commits, uncommitted changes) waits for the user's yes. */
function assertAsks(result) {
  return assertDenied(result, 'ask');
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

/*
 * Claims `id` with a workspace WITHOUT spawning bd-claim.js (bw-zary, mirroring
 * bead-workspace-helpers.js's claimWithWorkspace): bd-claim.js unconditionally runs the workspace
 * retirement sweep on every call, which is pure setup overhead here -- this file tests
 * bd-close-guard.js, never bd-claim.js itself, and none of its ~12 call sites inspects claim()'s
 * return value. Pass { implementation: false } for a non-implementation-type Bead (e.g. a
 * decision), which bd-claim.js would give no workspace at all.
 */
function claim(sandbox, id, { implementation = true } = {}) {
  const sessionId = `session-${id}`;
  const metadataArgs = ['--set-metadata', `claude_session_id=${sessionId}`];
  if (implementation) {
    const loc = locateWorkspace(id, sandbox);
    const created = createWorkspace(loc);
    metadataArgs.push(
      '--set-metadata',
      `git_worktree_path=${created.worktreePath}`,
      '--set-metadata',
      `git_branch=${created.branch}`
    );
  }
  runBd(['update', id, '--claim', ...metadataArgs], { cwd: sandbox });
  // Matches bd-claim.js's own guard-cache invalidation side effect (see claimWithWorkspace's
  // comment in bead-workspace-helpers.js); this file's own guard under test never reads that
  // cache, but staying faithful to bd-claim.js's real effects avoids relying on that fact.
  const resolved = resolveWorkspace(sandbox);
  if (resolved.status === 'workspace') guardCache.bumpInvalidation(resolved.workspaceDir);
}

function release(sandbox, id) {
  return execFileSync(
    'node',
    [
      path.join(HOOKS_DIR, 'bd-session-release.js'),
      id,
      '--done=test',
      '--remaining=none',
      '--verification=none',
      '--blocker=test fixture',
    ],
    { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: `session-${id}` } }
  );
}

/* Put a commit on the Bead's own branch so it genuinely diverges from master. */
function commitOnBeadBranch(sandbox, id, filename) {
  const wt = path.join(sandbox, '.beads', 'worktrees', id);
  fs.writeFileSync(path.join(wt, filename), 'work\n');
  git(['-C', wt, 'add', '.']);
  git(['-C', wt, 'commit', '-q', '-m', `work for ${id}`]);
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-close-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cg'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

/* Best effort, exactly as in test-bead-workspace.js: a leftover temp tree is
 * a hygiene problem, never a scenario failure, so this never throws. */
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
    let unmerged, merged, noBranch, goneBranch, second;

    record('1. unmerged branch: close asks the user, naming Bead, close reason, branch and the commits left behind (bw-kmdx)', () => {
      unmerged = createBead(sandbox, 'Unmerged work', 'task');
      claim(sandbox, unmerged);
      commitOnBeadBranch(sandbox, unmerged, 'unmerged.txt');

      const reason = assertAsks(runGuard(`bd close ${unmerged} --reason="already fixed by abc1234"`, sandbox));
      assert.ok(reason.includes(unmerged), 'the request must name the Bead');
      assert.ok(reason.includes('already fixed by abc1234'), 'the request must carry the close reason the session gave');
      assert.ok(reason.includes(beadBranch(unmerged)), 'the request must name the branch');
      assert.match(reason, /1 commit\b/, 'the request must count the commits the close would leave behind');
      assert.ok(reason.includes(`work for ${unmerged}`), 'the request must show the unmerged commit subject');
      assert.ok(reason.includes('master'), 'the request must name the integration branch');
    });

    record('2. merged branch: close is allowed', () => {
      merged = createBead(sandbox, 'Merged work', 'task');
      claim(sandbox, merged);
      commitOnBeadBranch(sandbox, merged, 'merged.txt');
      git(['-C', sandbox, 'merge', '--no-edit', '-q', beadBranch(merged)]);

      assertAllowed(runGuard(`bd close ${merged} --reason="done"`, sandbox), 'branch is an ancestor of master');
    });

    record('3. Bead with no branch metadata: close is allowed', () => {
      noBranch = createBead(sandbox, 'A task', 'task'); // unclaimed: no branch metadata recorded
      assertAllowed(runGuard(`bd close ${noBranch}`, sandbox), 'no git_branch recorded');
    });

    record('4. branch recorded but gone from the repo: close is allowed, not crashed', () => {
      goneBranch = createBead(sandbox, 'Cleaned up', 'task');
      claim(sandbox, goneBranch);
      commitOnBeadBranch(sandbox, goneBranch, 'gone.txt');
      release(sandbox, goneBranch); // release keeps the workspace; remove it by hand
      const wt = path.join(sandbox, '.beads', 'worktrees', goneBranch);
      git(['-C', sandbox, 'worktree', 'remove', '--force', wt]);
      git(['-C', sandbox, 'branch', '-D', beadBranch(goneBranch)]);

      const result = runGuard(`bd close ${goneBranch}`, sandbox);
      assert.strictEqual(result.code, 0, 'guard must not crash on a missing branch');
      assertAllowed(result, 'branch no longer exists');
    });

    record('5. no master or main: close is allowed, not crashed', () => {
      const orphan = fs
        .mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-close-nomaster-'))
        .replace(/\\/g, '/');
      try {
        git(['init', '-q', '-b', 'trunk', orphan]);
        git(['-C', orphan, 'config', 'user.email', 'test@example.com']);
        git(['-C', orphan, 'config', 'user.name', 'Test']);
        fs.writeFileSync(path.join(orphan, 'README.md'), 'orphan\n');
        git(['-C', orphan, 'add', '.']);
        git(['-C', orphan, 'commit', '-q', '-m', 'init']);
        initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'nm'],{ cwd: orphan });

        const result = runGuard(`bd close ${unmerged}`, orphan);
        assert.strictEqual(result.code, 0, 'guard must not crash without master/main');
        assertAllowed(result, 'no identifiable integration branch');
      } finally {
        try {
          runBd(['dolt', 'stop'], { cwd: orphan });
          sleep(750);
        } catch {
          /* best effort */
        }
        try {
          fs.rmSync(orphan, { recursive: true, force: true });
        } catch {
          /* best effort */
        }
      }
    });

    record('6. multi-Bead close: one unmerged Bead makes the call ask and is named', () => {
      second = createBead(sandbox, 'Second unmerged', 'task');
      claim(sandbox, second);
      commitOnBeadBranch(sandbox, second, 'second.txt');

      const reason = assertAsks(runGuard(`bd close ${merged} ${second}`, sandbox));
      assert.ok(reason.includes(second), 'the unmerged Bead must be named');
      assert.ok(!reason.includes(`${merged}: branch`), 'the merged Bead must not be reported as unmerged');
    });

    record('7. non-Beads directory: guard is a no-op', () => {
      const outside = fs.realpathSync(os.tmpdir());
      assertAllowed(runGuard(`bd close ${unmerged}`, outside), 'no Beads workspace here');
    });

    record('8. commands that are not a close are ignored', () => {
      assertAllowed(runGuard(`bd show ${unmerged}`, sandbox), 'not a close');
      assertAllowed(runGuard('bd list --status=open', sandbox), 'not a close');
      assertAllowed(
        runGuard(`bd update ${unmerged} --notes="a bd close on a bead is denied when unmerged"`, sandbox),
        'prose mentioning the words is not a close'
      );
      assertAllowed(runGuard('bd close --help', sandbox), 'no Bead id present');
    });

    record('9. close still guarded through flags, quoting and chaining', () => {
      const quoted = assertAsks(runGuard(`bd close "${unmerged}" --suggest-next`, sandbox));
      assert.ok(quoted.includes(unmerged));

      const chained = assertAsks(runGuard(`git status && bd close ${unmerged}`, sandbox));
      assert.ok(chained.includes(unmerged));

      // -C consumes its value: the path must not be mistaken for a Bead id,
      // and the real id after it must still be caught.
      const withDir = assertAsks(runGuard(`bd close -C ${sandbox} ${unmerged}`, sandbox));
      assert.ok(withDir.includes(unmerged));
    });

    record('10. the request lifts once the branch is merged', () => {
      assertAsks(runGuard(`bd close ${unmerged}`, sandbox));
      git(['-C', sandbox, 'merge', '--no-edit', '-q', beadBranch(unmerged)]);
      assertAllowed(runGuard(`bd close ${unmerged}`, sandbox), 'branch now merged');
    });

    let dirty, dirtyWt;

    record('11. dirty worktree (uncommitted, unstaged file): close asks the user, naming Bead, close reason and the changes (bw-kmdx)', () => {
      dirty = createBead(sandbox, 'Dirty worktree', 'task');
      claim(sandbox, dirty);
      dirtyWt = path.join(sandbox, '.beads', 'worktrees', dirty);
      fs.writeFileSync(path.join(dirtyWt, 'wip.txt'), 'work in progress\n');

      const reason = assertAsks(runGuard(`bd close ${dirty} --reason="duplicate of bw-zzzz"`, sandbox));
      assert.ok(reason.includes(dirty), 'the request must name the Bead');
      assert.ok(reason.includes('duplicate of bw-zzzz'), 'the request must carry the close reason the session gave');
      assert.ok(reason.toLowerCase().includes('uncommitted'), 'the request must say what the close leaves behind');
      assert.ok(reason.includes('wip.txt'), 'the request must name the uncommitted file');
    });

    record('11b. unmerged commits and uncommitted changes are named in one request (bw-kmdx)', () => {
      const both = createBead(sandbox, 'Both', 'task');
      claim(sandbox, both);
      commitOnBeadBranch(sandbox, both, 'committed.txt');
      fs.writeFileSync(path.join(sandbox, '.beads', 'worktrees', both, 'loose.txt'), 'x\n');
      const reason = assertAsks(runGuard(`bd close ${both} -r "no longer needed"`, sandbox));
      assert.match(reason, /1 commit\b/);
      assert.ok(reason.includes('loose.txt'));
      assert.ok(reason.includes('no longer needed'));
    });

    record('11c. the ask never changes the command: no updatedInput, so an approved close runs as the session wrote it (bw-kmdx)', () => {
      const id = createBead(sandbox, 'Unchanged', 'task');
      claim(sandbox, id);
      fs.writeFileSync(path.join(sandbox, '.beads', 'worktrees', id, 'wip.txt'), 'x\n');
      const parsed = JSON.parse(runGuard(`bd close ${id} --reason="keep this reason"`, sandbox).stdout);
      assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'ask');
      assert.strictEqual(parsed.hookSpecificOutput.updatedInput, undefined);
    });

    record('12. denial lifts once the change is committed and merged', () => {
      git(['-C', dirtyWt, 'add', '.']);
      git(['-C', dirtyWt, 'commit', '-q', '-m', `wip for ${dirty}`]);
      // A commit makes the branch diverge from master, which the branch-merge
      // check (not this scenario's target) would now also deny on -- merge it
      // so only the dirty-worktree check's behavior is being observed here.
      git(['-C', sandbox, 'merge', '--no-edit', '-q', beadBranch(dirty)]);
      assertAllowed(runGuard(`bd close ${dirty}`, sandbox), 'worktree is clean and branch is merged');
    });

    record('13. worktree already removed: close is allowed, not crashed', () => {
      const goneWt = createBead(sandbox, 'Worktree cleaned up', 'task');
      claim(sandbox, goneWt);
      release(sandbox, goneWt);
      const wt = path.join(sandbox, '.beads', 'worktrees', goneWt);
      git(['-C', sandbox, 'worktree', 'remove', '--force', wt]);

      const result = runGuard(`bd close ${goneWt}`, sandbox);
      assert.strictEqual(result.code, 0, 'guard must not crash on a missing worktree');
      assertAllowed(result, 'worktree no longer exists');
    });

    record('14. multi-Bead close: one dirty Bead makes the call ask, a clean one is not reported', () => {
      const clean = createBead(sandbox, 'Clean sibling', 'task');
      claim(sandbox, clean); // branch identical to master, worktree untouched -- clean

      const other = createBead(sandbox, 'Dirty sibling', 'task');
      claim(sandbox, other);
      const otherWt = path.join(sandbox, '.beads', 'worktrees', other);
      // Not wip.txt: an earlier scenario merged a wip.txt into master with this same content, so on a filesystem with
      // no CRLF conversion (Linux) rewriting it changes nothing and the worktree is clean.
      fs.writeFileSync(path.join(otherWt, `wip-${other}.txt`), 'work in progress\n');

      const reason = assertAsks(runGuard(`bd close ${clean} ${other}`, sandbox));
      assert.ok(reason.includes(other), 'the dirty Bead must be named');
      assert.ok(!reason.includes(`${clean}:`), 'the clean Bead must not be reported as dirty');
    });

    record('15. untracked file counts as dirty', () => {
      const untracked = createBead(sandbox, 'Untracked file only', 'task');
      claim(sandbox, untracked);
      const wt = path.join(sandbox, '.beads', 'worktrees', untracked);
      fs.writeFileSync(path.join(wt, 'new-file.txt'), 'brand new, never added\n');

      const reason = assertAsks(runGuard(`bd close ${untracked}`, sandbox));
      assert.ok(reason.includes(untracked));
    });

    record('16. already-closed Bead: re-close is denied, naming the existing close reason', () => {
      const alreadyClosed = createBead(sandbox, 'A task', 'task');
      runBd(['close', alreadyClosed, '--reason=first close reason'], { cwd: sandbox });

      const reason = assertDenied(runGuard(`bd close ${alreadyClosed} --reason="second close reason"`, sandbox));
      assert.ok(reason.includes(alreadyClosed), 'denial must name the Bead');
      assert.ok(reason.includes('first close reason'), 'denial must name the existing close reason');
      assert.ok(!reason.includes('second close reason'), 'denial must not claim the new reason took effect');

      // Confirm bd itself really did no-op: close_reason is unchanged.
      const bead = JSON.parse(runBd(['show', alreadyClosed, '--json'], { cwd: sandbox }).out)[0];
      assert.strictEqual(bead.close_reason, 'first close reason', 'bd close on a closed Bead must not overwrite close_reason');
    });

    // bw-ewts: ids named inside a quoted --reason are prose, not close targets.
    record('16b. closing an open Bead with a --reason naming a closed Bead is allowed', () => {
      const closedB = createBead(sandbox, 'Already-closed cited bead', 'task');
      runBd(['close', closedB, '--reason=first'], { cwd: sandbox });
      const openA = createBead(sandbox, 'Open task', 'task');

      assertAllowed(runGuard(`bd close ${openA} --reason="see ${closedB} present in the tree"`, sandbox), 'double-quoted reason');
      assertAllowed(runGuard(`bd close ${openA} --reason='see ${closedB} present'`, sandbox), 'single-quoted reason');
      assertAllowed(runGuard(`bd close ${openA} --reason "see ${closedB} present"`, sandbox), 'space-separated reason');
      assertAllowed(runGuard(`bd close ${openA} -r "see ${closedB} present"`, sandbox), 'short flag');
      assertDenied(runGuard(`bd close ${closedB} --reason="see ${openA}"`, sandbox)); // real target still denied
    });

    // bw-rdcs.7: a squash merge never makes the branch tip an ancestor, so a
    // recorded merge commit (generic `merged_commit` metadata) must count.
    function squashMergeToMaster(id) {
      git(['-C', sandbox, 'checkout', '-q', 'master']);
      git(['-C', sandbox, 'merge', '--squash', beadBranch(id)]);
      git(['-C', sandbox, 'commit', '-q', '-m', `squash ${id}`]);
      return git(['-C', sandbox, 'rev-parse', 'HEAD']).trim();
    }
    function recordMergedCommit(id, sha) {
      runBd(['update', id, '--set-metadata', `merged_commit=${sha}`], { cwd: sandbox });
    }

    record('17. squash-merged Bead with merged_commit on master: close is allowed', () => {
      const id = createBead(sandbox, 'Squashed work', 'task');
      claim(sandbox, id);
      commitOnBeadBranch(sandbox, id, 'squashed.txt');
      const sha = squashMergeToMaster(id);
      assertAsks(runGuard(`bd close ${id}`, sandbox)); // no key yet: behaves as before
      recordMergedCommit(id, sha);
      assertAllowed(runGuard(`bd close ${id}`, sandbox), 'recorded merge commit is on master');
    });

    record('18. merged_commit NOT on master does not count', () => {
      const id = createBead(sandbox, 'Fake merge commit', 'task');
      claim(sandbox, id);
      commitOnBeadBranch(sandbox, id, 'fake.txt');
      const wt = path.join(sandbox, '.beads', 'worktrees', id);
      const tip = git(['-C', wt, 'rev-parse', 'HEAD']).trim();
      recordMergedCommit(id, tip); // a real commit, but only on the bead branch
      assertAsks(runGuard(`bd close ${id}`, sandbox));
      recordMergedCommit(id, '0123456789abcdef0123456789abcdef01234567'); // unknown object
      assertAsks(runGuard(`bd close ${id}`, sandbox));
    });

    record('19. closing an epic is denied until the human confirms it, scoped to that epic and that session (bw-tvqe.14)', () => {
      const epic = createBead(sandbox, 'An epic', 'epic');
      const reason = assertDenied(runGuardAs('sess-a', `bd close ${epic}`, sandbox));
      assert.match(reason, /explicit user yes/);
      assert.match(reason, new RegExp(`confirm epic ${epic}`));

      assertDenied(runGuardAs('sess-b', `bd close ${epic}`, sandbox)); // a different session's confirmation does not carry

      confirmEpicClose('sess-a', epic);
      assertAllowed(runGuardAs('sess-a', `bd close ${epic}`, sandbox), 'confirmed for this session');
      assertDenied(runGuardAs('sess-b', `bd close ${epic}`, sandbox)); // still not confirmed for sess-b

      const otherEpic = createBead(sandbox, 'Another epic', 'epic');
      assertDenied(runGuardAs('sess-a', `bd close ${otherEpic}`, sandbox)); // confirming one epic does not confirm another
    });

    record('20. a non-epic close needs no confirmation, with or without a session id', () => {
      const dec1 = createBead(sandbox, 'A task', 'task'); // unclaimed: no branch metadata, isolates this check from the branch/worktree checks above
      assertAllowed(runGuard(`bd close ${dec1}`, sandbox), 'no session id, not an epic');
      const dec2 = createBead(sandbox, 'Another task', 'task');
      assertAllowed(runGuardAs('sess-c', `bd close ${dec2}`, sandbox), 'has a session id, still not an epic');
    });

    // bw-kcwr AC3: local main lags origin/main when the queue lands from a temporary folder (bw-aury).
    record('21. a branch already on origin/<main> or the landed ref counts as merged although local main is behind', () => {
      for (const ref of ['refs/remotes/origin/master', 'refs/beadweaver/master']) {
        const id = createBead(sandbox, `Landed upstream ${ref}`, 'task');
        claim(sandbox, id);
        commitOnBeadBranch(sandbox, id, `landed-${path.basename(ref)}.txt`);
        const tip = git(['-C', sandbox, 'rev-parse', beadBranch(id)]).trim();
        assert.ok(!git(['-C', sandbox, 'branch', '--contains', tip, '--list', 'master']).trim(), 'local master must be behind the branch');
        assertAsks(runGuard(`bd close ${id}`, sandbox)); // nothing has landed it yet, so the user is asked (bw-kmdx)
        git(['-C', sandbox, 'update-ref', ref, tip]);
        assertAllowed(runGuard(`bd close ${id}`, sandbox), `branch tip is on ${ref}`);
        git(['-C', sandbox, 'update-ref', '-d', ref]);
      }
    });

    record('22. a stale origin/<main> that does not hold the branch tip does not count', () => {
      const id = createBead(sandbox, 'Not landed anywhere', 'task');
      claim(sandbox, id);
      commitOnBeadBranch(sandbox, id, 'not-landed.txt');
      git(['-C', sandbox, 'update-ref', 'refs/remotes/origin/master', git(['-C', sandbox, 'rev-parse', 'master']).trim()]);
      try {
        assertAsks(runGuard(`bd close ${id}`, sandbox)); // still unmerged: the user is asked (bw-kmdx)
      } finally {
        git(['-C', sandbox, 'update-ref', '-d', 'refs/remotes/origin/master']);
      }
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
