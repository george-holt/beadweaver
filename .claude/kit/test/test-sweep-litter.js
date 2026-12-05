#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the litter passes of lib/git-workspace.js's
 * retireWorkspaces (bw-wcph): failed retirements are reported with the git
 * error, unregistered directories under .beads/worktrees and merged-but-
 * undeleted bead branches are retired, and closed beads that still carry a
 * workspace record for something already gone have it cleared.
 *
 * Builds a throwaway git+bd sandbox. Re-runnable:
 *
 *   node kit/test/test-sweep-litter.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const { retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function createBead(title, closed) {
  const id = JSON.parse(runBd(['create', `--title=${title}`, '--type=task', '--json'], { cwd: sandbox }).out).id;
  if (closed) runBd(['close', id, '--reason=done'], { cwd: sandbox });
  return id;
}

function claim(id) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'litter-session' },
  });
}

function metadataOf(id) {
  return JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0].metadata || {};
}

function branchExists(branch) {
  try {
    git(['-C', sandbox, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

const wtDir = (id) => path.join(sandbox, '.beads', 'worktrees', id);
const sweep = (execute = true) => retireWorkspaces(sandbox, { execute });
const find = (list, id) => list.find((e) => e.beadId === id);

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
let outside;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-litter-test-')).replace(/\\/g, '/');
  outside = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-litter-outside-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cc'],{ cwd: sandbox });
  fs.mkdirSync(path.join(sandbox, '.beads', 'worktrees'), { recursive: true });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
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
  for (const dir of [sandbox, outside]) {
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
    record('1. a worktree git refuses to remove is reported as a failure carrying the git error', () => {
      const id = createBead('Locked', false);
      claim(id);
      git(['-C', sandbox, 'merge', '--no-edit', '-q', `bead/${id}`]);
      runBd(['close', id, '--reason=done'], { cwd: sandbox });
      runBd(['update', id, '--unset-metadata', 'claude_session_id'], { cwd: sandbox });
      git(['-C', sandbox, 'worktree', 'lock', wtDir(id)]);

      const r = sweep();
      const s = find(r.skipped, id);
      assert.ok(s, `expected a skip for ${id}: ${JSON.stringify(r.skipped)}`);
      assert.strictEqual(s.failed, true, 'a refused removal is a failure, not a routine skip');
      assert.ok(/lock/i.test(s.reason), `reason must carry git's error: ${s.reason}`);
      assert.ok(fs.existsSync(wtDir(id)), 'the worktree must be left in place');

      git(['-C', sandbox, 'worktree', 'unlock', wtDir(id)]);
      const again = sweep();
      assert.ok(find(again.retired, id), `the next sweep retries it: ${JSON.stringify(again.skipped)}`);
    });

    record('2. an unregistered directory of a closed bead is removed, and a junction in it is not followed', () => {
      const id = createBead('Orphan dir', true);
      fs.mkdirSync(path.join(wtDir(id), 'sub'), { recursive: true });
      fs.writeFileSync(path.join(wtDir(id), 'sub', 'file.txt'), 'x');
      fs.writeFileSync(path.join(outside, 'keep.txt'), 'must survive');
      fs.symlinkSync(outside, path.join(wtDir(id), 'node_modules'), 'junction');

      const r = sweep();
      assert.ok(find(r.retired, id), `expected ${id} retired: ${JSON.stringify(r.skipped)}`);
      assert.ok(!fs.existsSync(wtDir(id)), 'directory must be gone');
      assert.ok(fs.existsSync(path.join(outside, 'keep.txt')), 'the junction target must be untouched');
    });

    record('3. an empty unregistered directory is removed whatever its bead is', () => {
      const id = createBead('Empty dir, open bead', false);
      fs.mkdirSync(wtDir(id), { recursive: true });
      const r = sweep();
      assert.ok(find(r.retired, id), JSON.stringify(r.skipped));
      assert.ok(!fs.existsSync(wtDir(id)));
    });

    record('4. an unregistered directory with content of an open bead is skipped with a reason', () => {
      const id = createBead('Orphan dir, open bead', false);
      fs.mkdirSync(wtDir(id), { recursive: true });
      fs.writeFileSync(path.join(wtDir(id), 'work.txt'), 'unsaved work');
      const r = sweep();
      const s = find(r.skipped, id);
      assert.ok(s && /not closed/i.test(s.reason), JSON.stringify(r.skipped));
      assert.ok(fs.existsSync(path.join(wtDir(id), 'work.txt')), 'content must survive');
    });

    record('5. an unregistered directory whose branch holds unmerged commits is skipped', () => {
      const id = createBead('Orphan dir, unmerged', true);
      git(['-C', sandbox, 'checkout', '-q', '-b', `bead/${id}`]);
      fs.writeFileSync(path.join(sandbox, 'unmerged.txt'), 'u');
      git(['-C', sandbox, 'add', '.']);
      git(['-C', sandbox, 'commit', '-q', '-m', 'unmerged work']);
      git(['-C', sandbox, 'checkout', '-q', 'master']);
      fs.mkdirSync(wtDir(id), { recursive: true });
      fs.writeFileSync(path.join(wtDir(id), 'f.txt'), 'x');

      const r = sweep();
      const s = find(r.skipped, id);
      assert.ok(s && /not an ancestor/i.test(s.reason), JSON.stringify(r.skipped));
      assert.ok(fs.existsSync(wtDir(id)));
      assert.ok(branchExists(`bead/${id}`), 'the unmerged branch must survive');
    });

    record('6. a merged bead branch with no worktree is deleted; unmerged and open-bead branches are kept', () => {
      const merged = createBead('Merged branch', true);
      git(['-C', sandbox, 'branch', `bead/${merged}`, 'master']);
      const openBead = createBead('Open branch', false);
      git(['-C', sandbox, 'branch', `bead/${openBead}`, 'master']);

      const r = sweep();
      assert.ok(find(r.retired, merged), JSON.stringify(r.skipped));
      assert.ok(!branchExists(`bead/${merged}`), 'merged branch must be deleted');
      assert.ok(branchExists(`bead/${openBead}`), 'branch of an open bead must stay');
    });

    record('7. dry run changes nothing but reports what it would retire', () => {
      const id = createBead('Dry run', true);
      git(['-C', sandbox, 'branch', `bead/${id}`, 'master']);
      fs.mkdirSync(wtDir(id), { recursive: true });
      fs.writeFileSync(path.join(wtDir(id), 'f.txt'), 'x');

      const r = sweep(false);
      assert.ok(find(r.retired, id), JSON.stringify(r.skipped));
      assert.ok(fs.existsSync(wtDir(id)) && branchExists(`bead/${id}`), 'nothing may be removed');
      sweep(true); // leave no litter for later scenarios
    });

    record('8. a closed bead recording a workspace that no longer exists has the record cleared', () => {
      const id = createBead('Ghost record', true);
      runBd(['update', id, '--set-metadata', `git_worktree_path=${wtDir(id)}`, '--set-metadata', `git_branch=bead/${id}`,
        '--set-metadata', `git_repo_root=${sandbox}`], { cwd: sandbox });

      const r = sweep();
      assert.ok(find(r.retired, id), JSON.stringify(r.skipped));
      assert.deepStrictEqual(Object.keys(metadataOf(id)).filter((k) => k.startsWith('git_')), []);
    });

    record('9. an open bead recording a workspace keeps its record', () => {
      const id = createBead('Live record', false);
      runBd(['update', id, '--set-metadata', `git_worktree_path=${wtDir(id)}`], { cwd: sandbox });
      sweep();
      assert.strictEqual(metadataOf(id).git_worktree_path, wtDir(id));
    });

    record('10. bd-retire-workspaces.js prints a refused removal as FAILED with the git error, and kinds for litter', () => {
      const locked = createBead('Locked again', false);
      claim(locked);
      git(['-C', sandbox, 'merge', '--no-edit', '-q', `bead/${locked}`]);
      runBd(['close', locked, '--reason=done'], { cwd: sandbox });
      runBd(['update', locked, '--unset-metadata', 'claude_session_id'], { cwd: sandbox });
      git(['-C', sandbox, 'worktree', 'lock', wtDir(locked)]);
      const orphan = createBead('Orphan for CLI', true);
      fs.mkdirSync(wtDir(orphan), { recursive: true });
      fs.writeFileSync(path.join(wtDir(orphan), 'f.txt'), 'x');

      const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-retire-workspaces.js'), '--execute'], {
        cwd: sandbox,
        encoding: 'utf8',
      });
      assert.ok(new RegExp(`FAILED: ${locked}.*lock`, 's').test(out), out);
      assert.ok(new RegExp(`RETIRED: ${orphan}.*directory`).test(out), out);
      git(['-C', sandbox, 'worktree', 'unlock', wtDir(locked)]);
    });

    record('11. bw-eptx: one sweep lists closed beads with one bd list, not one per workspace metadata key', () => {
      const id = createBead('Ghost record, counted', true);
      runBd(['update', id, '--set-metadata', `git_worktree_path=${wtDir(id)}`, '--set-metadata', `git_branch=bead/${id}`],
        { cwd: sandbox });

      // bd-common and git-workspace bind execFileSync at require time, so count through fresh copies.
      const cp = require('child_process');
      const libs = ['bd-common', 'git-workspace'].map((m) => require.resolve(path.join(HOOKS_DIR, 'lib', m)));
      const realExecFileSync = cp.execFileSync;
      const bdLists = [];
      cp.execFileSync = (file, args, opts) => {
        if (/(^|[\\/])bd(\.exe)?$/i.test(file) && args[0] === 'list') bdLists.push(args.join(' '));
        return realExecFileSync(file, args, opts);
      };
      let r;
      try {
        for (const m of libs) delete require.cache[m];
        r = require(libs[1]).retireWorkspaces(sandbox, { execute: true });
      } finally {
        cp.execFileSync = realExecFileSync;
        for (const m of libs) delete require.cache[m];
      }
      assert.ok(find(r.retired, id), `the ghost record is still found and cleared: ${JSON.stringify(r.skipped)}`);
      assert.strictEqual(bdLists.length, 1, `bd list calls in one sweep:\n${bdLists.join('\n')}`);
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

main();
