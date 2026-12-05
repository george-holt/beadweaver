#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-abandon.js: the cheap-abandon path for a
 * Bead whose premise was found contradicted before real work started, as
 * distinct from bd-session-release.js's four-field checkpoint. Builds its
 * own throwaway git+bd sandbox, runs the real script (not mocks), and tears
 * the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-abandon.js
 *
 * Exits non-zero if any scenario fails. See machineTranslate-0pdg.7.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const { beadBranch, beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function showBead(sandbox, id) {
  const out = runBd(['show', id, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out)[0];
}

/* bd-claim.js defaults to a LAZY claim (machineTranslate-0pdg.6): no
 * worktree/branch is created until the first edit inside the repo, or
 * --with-workspace is passed. Scenarios that need an actual worktree to test
 * removal against pass { eager: true }. */
function claim(sandbox, id, sessionId, { eager = false } = {}) {
  const args = [id];
  if (eager) args.push('--with-workspace');
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), ...args], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
}

/* Runs from `cwd` (defaults to the sandbox) so scenarios can exercise the
 * "abandon from inside the bead's own worktree" case. */
function abandon(sandbox, id, sessionId, reasonArg, { cwd = sandbox } = {}) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-abandon.js'), id, ...reasonArg], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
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
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-abandon-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ab'],{ cwd: sandbox });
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
    record('1. refuses an empty/missing reason, makes no bd call', () => {
      const id = createBead(sandbox, 'No reason given', 'task');
      claim(sandbox, id, 'session-1');
      const before = showBead(sandbox, id);

      const noFlag = abandon(sandbox, id, 'session-1', []);
      assert.notStrictEqual(noFlag.code, 0, 'must fail without --reason at all');

      const emptyFlag = abandon(sandbox, id, 'session-1', ['--reason=']);
      assert.notStrictEqual(emptyFlag.code, 0, 'must fail on an empty --reason');
      assert.ok(emptyFlag.stderr.toLowerCase().includes('reason'), emptyFlag.stderr);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, before.status, 'refused abandon must not touch status');
      assert.strictEqual(
        after.metadata.claude_session_id,
        before.metadata.claude_session_id,
        'refused abandon must not clear ownership'
      );
    });

    record('2. not owned by this session: refuses, does not touch the bead', () => {
      const id = createBead(sandbox, 'Owned by someone else', 'task');
      claim(sandbox, id, 'session-owner');
      const before = showBead(sandbox, id);

      const result = abandon(sandbox, id, 'session-impostor', ['--reason=premise was wrong']);
      assert.notStrictEqual(result.code, 0, 'must refuse for a session that does not own the bead');
      assert.ok(result.stderr.includes(id), result.stderr);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.metadata.claude_session_id, before.metadata.claude_session_id);
      assert.strictEqual(after.status, 'in_progress');
    });

    record('3. clean, commitless worktree: workspace removed, bead open+unowned, reason recorded', () => {
      const id = createBead(sandbox, 'Never started', 'task');
      claim(sandbox, id, 'session-3', { eager: true });
      const bead = showBead(sandbox, id);
      const wtPath = bead.metadata.git_worktree_path;
      const branch = bead.metadata.git_branch;
      assert.ok(fs.existsSync(wtPath), 'sanity: worktree must exist before abandoning');

      const reasonText =
        'Premise: 0pdg.6 already landed -- Contradicted by: bd show machineTranslate-0pdg.6 (status: open)';
      const result = abandon(sandbox, id, 'session-3', [`--reason=${reasonText}`]);
      assert.strictEqual(result.code, 0, result.stderr);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open', 'bead must return to open');
      // metadata may be entirely absent once every key is unset -- see
      // scenario 7's comment.
      const afterMeta = after.metadata || {};
      assert.strictEqual(afterMeta.claude_session_id, undefined, 'session ownership must be cleared');
      assert.ok(after.notes && after.notes.includes(reasonText), 'notes must contain the reason verbatim');
      assert.strictEqual(afterMeta.git_worktree_path, undefined, 'worktree metadata must be cleared');
      assert.strictEqual(afterMeta.git_branch, undefined, 'branch metadata must be cleared');

      assert.ok(!fs.existsSync(wtPath), 'worktree directory must actually be gone');
      assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch must actually be gone');
    });

    record('4. dirty worktree (uncommitted change): NOT removed, reason still recorded, bead still released', () => {
      const id = createBead(sandbox, 'Started but wrong', 'task');
      claim(sandbox, id, 'session-4', { eager: true });
      const bead = showBead(sandbox, id);
      const wtPath = bead.metadata.git_worktree_path;
      const branch = bead.metadata.git_branch;
      fs.writeFileSync(path.join(wtPath, 'wip.txt'), 'work in progress\n');

      const result = abandon(sandbox, id, 'session-4', ['--reason=premise was wrong, had already started poking around']);
      assert.strictEqual(result.code, 0, result.stderr);
      assert.ok(result.stdout.toLowerCase().includes('not removed'), result.stdout);
      assert.ok(result.stdout.toLowerCase().includes('uncommitted') || result.stdout.toLowerCase().includes('untracked'), result.stdout);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open', 'ownership release must not depend on workspace disposition');
      assert.strictEqual(after.metadata.claude_session_id, undefined);
      assert.strictEqual(after.metadata.git_worktree_path, wtPath, 'worktree metadata must survive when the worktree is kept');
      assert.strictEqual(after.metadata.git_branch, branch);

      assert.ok(fs.existsSync(wtPath), 'dirty worktree must survive');
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch must survive');
    });

    record('5. branch with a real commit beyond master: NOT removed, reason still recorded', () => {
      const id = createBead(sandbox, 'Actually did some work', 'task');
      claim(sandbox, id, 'session-5', { eager: true });
      const bead = showBead(sandbox, id);
      const wtPath = bead.metadata.git_worktree_path;
      const branch = bead.metadata.git_branch;
      fs.writeFileSync(path.join(wtPath, 'real-work.txt'), 'actual progress\n');
      git(['-C', wtPath, 'add', '.']);
      git(['-C', wtPath, 'commit', '-q', '-m', 'real progress before the premise turned out false']);

      const result = abandon(sandbox, id, 'session-5', ['--reason=premise was wrong after all, but there is a commit here']);
      assert.strictEqual(result.code, 0, result.stderr);
      assert.ok(result.stdout.toLowerCase().includes('not removed'), result.stdout);
      assert.ok(result.stdout.toLowerCase().includes('commits beyond'), result.stdout);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open');
      assert.strictEqual(after.metadata.claude_session_id, undefined);
      assert.strictEqual(after.metadata.git_worktree_path, wtPath);
      assert.strictEqual(after.metadata.git_branch, branch);

      assert.ok(fs.existsSync(wtPath), 'worktree holding a real commit must survive');
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');
    });

    record('6. abandon run from inside the bead\'s own current worktree: NOT removed, reported', () => {
      const id = createBead(sandbox, 'Abandoning from inside', 'task');
      claim(sandbox, id, 'session-6', { eager: true });
      const bead = showBead(sandbox, id);
      const wtPath = bead.metadata.git_worktree_path;
      const branch = bead.metadata.git_branch;

      const result = abandon(sandbox, id, 'session-6', ['--reason=premise was wrong, realized while standing in the worktree'], {
        cwd: wtPath,
      });
      assert.strictEqual(result.code, 0, result.stderr);
      assert.ok(result.stdout.toLowerCase().includes('not removed'), result.stdout);
      assert.ok(result.stdout.toLowerCase().includes('current worktree'), result.stdout);

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open');
      assert.strictEqual(after.metadata.claude_session_id, undefined);
      assert.strictEqual(after.metadata.git_worktree_path, wtPath);
      assert.strictEqual(after.metadata.git_branch, branch);
      assert.ok(fs.existsSync(wtPath));
    });

    record('7. non-implementation Bead (no recorded worktree): abandon still clears ownership cleanly', () => {
      const id = createBead(sandbox, 'An epic', 'epic');
      claim(sandbox, id, 'session-7');
      const before = showBead(sandbox, id);
      assert.strictEqual(before.metadata.git_worktree_path, undefined, 'sanity: non-implementation types get no workspace');

      const result = abandon(sandbox, id, 'session-7', ['--reason=premise was wrong, this was never going to need a workspace anyway']);
      assert.strictEqual(result.code, 0, result.stderr);
      assert.ok(!result.stdout.toLowerCase().includes('not removed'), 'nothing to report when there was never a workspace');

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open');
      // bd omits `metadata` entirely once every key on the Bead has been
      // unset, rather than returning an empty object -- both mean "no
      // ownership", so this must not crash on an absent metadata field.
      assert.strictEqual((after.metadata || {}).claude_session_id, undefined);
    });

    record('8. bd-session-release.js is unchanged: still refuses a checkpoint missing a field', () => {
      const id = createBead(sandbox, 'Genuinely parked work', 'task');
      claim(sandbox, id, 'session-8');

      let threw = false;
      try {
        execFileSync(
          'node',
          [
            path.join(HOOKS_DIR, 'bd-session-release.js'),
            id,
            '--done=wrote something',
            '--remaining=more to do',
            '--verification=ran tests',
            // --blocker deliberately omitted
          ],
          { cwd: sandbox, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-8' } }
        );
      } catch (e) {
        threw = true;
        assert.ok((e.stderr || '').toLowerCase().includes('blocker'), e.stderr);
      }
      assert.ok(threw, 'release must still refuse a checkpoint missing --blocker');

      const after = showBead(sandbox, id);
      assert.strictEqual(after.metadata.claude_session_id, 'session-8', 'refused release must not clear ownership');
      assert.strictEqual(after.status, 'in_progress');
    });

    record('9. reclaiming after abandon creates a fresh workspace (deterministic path reused)', () => {
      const id = createBead(sandbox, 'Reclaimed after abandon', 'task');
      claim(sandbox, id, 'session-9a', { eager: true });
      const first = showBead(sandbox, id);
      const wtPath = first.metadata.git_worktree_path;
      const branch = first.metadata.git_branch;

      abandon(sandbox, id, 'session-9a', ['--reason=premise was wrong']);
      assert.ok(!fs.existsSync(wtPath), 'sanity: clean commitless workspace should have been removed');

      const out = claim(sandbox, id, 'session-9b', { eager: true });
      assert.ok(out.includes('created'), 'reclaim after a fully-removed workspace should create fresh, not reuse');

      const second = showBead(sandbox, id);
      assert.strictEqual(second.metadata.git_worktree_path, wtPath, 'deterministic path is the same as before');
      assert.strictEqual(second.metadata.git_branch, branch);
      assert.ok(fs.existsSync(wtPath));
    });

    record('10. LAZY CLAIM (the new common case, machineTranslate-0pdg.6): abandon before any workspace exists at all', () => {
      const id = createBead(sandbox, 'Never even lazily touched', 'task');
      claim(sandbox, id, 'session-10'); // default lazy claim -- no worktree, no branch
      const before = showBead(sandbox, id);
      assert.strictEqual(before.metadata.git_worktree_path, undefined, 'sanity: lazy claim records no worktree');
      assert.strictEqual(before.metadata.git_branch, undefined, 'sanity: lazy claim records no branch');

      const result = abandon(sandbox, id, 'session-10', [
        '--reason=premise was wrong, found out before ever touching a file',
      ]);
      assert.strictEqual(result.code, 0, result.stderr);
      assert.ok(!result.stdout.toLowerCase().includes('not removed'), 'nothing to report when no workspace ever existed');

      const after = showBead(sandbox, id);
      assert.strictEqual(after.status, 'open');
      assert.strictEqual((after.metadata || {}).claude_session_id, undefined);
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
