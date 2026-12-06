'use strict';

/*
 * bw-rjqy: the recorded target branch (`targetBranch` in <BEADWEAVER_HOME>/projects/<name>.json) at the script tier, against
 * real git: the one resolver (kit/hooks/lib/main-branch.js), the merge gate's push guard and its close check, and the handoff's
 * commits-beyond base. Run: node --test scripts/dispatch/target-branch.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { projectKey, projectSettingsFile } = require('../../kit/hooks/lib/project-key.js');
const { resolveMainBranch, resolveMainBranchAsync, defaultBranch, recordedTargetBranch, targetBranchProblem, comparableRef } = require('../../kit/hooks/lib/main-branch.js');
const { pushTouchesMain, queueOnlyReason, branchHasNoWorkBeyondMain } = require('./merge-gate.js');
const { resolveIntegrationBranch } = require('../../kit/hooks/lib/git-workspace.js');
const { inspectBranch } = require('../../kit/hooks/lib/handoff.js');

const TARGET = 'gholt/report-generator';

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

/** A repo named `proj` under a scratch dir, default branch main, plus a local branch TARGET one commit ahead of main; BEADWEAVER_HOME is a sibling dir. */
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-target-script-')));
  const repo = path.join(root, 'proj');
  const home = path.join(root, 'home');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 'T'], ['commit.gpgsign', 'false']]) git(repo, 'config', k, v);
  const commit = (cwd, file) => {
    fs.writeFileSync(path.join(cwd, file), file);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', file);
  };
  commit(repo, 'root');
  git(repo, 'branch', TARGET);
  git(repo, 'checkout', '-q', TARGET);
  commit(repo, 'feature');
  git(repo, 'checkout', '-q', 'main');
  const prev = process.env.BEADWEAVER_HOME;
  process.env.BEADWEAVER_HOME = home;
  t.after(() => {
    if (prev === undefined) delete process.env.BEADWEAVER_HOME; else process.env.BEADWEAVER_HOME = prev;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const file = projectSettingsFile(home, projectKey(repo));
  const record = (settings) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings));
  };
  return { root, repo, home, file, record, commit };
}

test('resolver: none recorded behaves as before; recorded, the target comes first, from a worktree too', async (t) => {
  const f = fixture(t);
  assert.strictEqual(resolveMainBranch(f.repo), 'main');
  assert.strictEqual(recordedTargetBranch(f.repo), null);
  f.record({ mode: 'shared' });
  assert.strictEqual(resolveMainBranch(f.repo), 'main', 'a settings file without a target changes nothing');
  f.record({ targetBranch: '   ' });
  assert.strictEqual(resolveMainBranch(f.repo), 'main', 'a blank target is none');
  fs.writeFileSync(f.file, '{ not json');
  assert.strictEqual(resolveMainBranch(f.repo), 'main', 'an unreadable file is none');

  f.record({ targetBranch: TARGET });
  assert.strictEqual(resolveMainBranch(f.repo), TARGET);
  assert.strictEqual(await resolveMainBranchAsync(f.repo), TARGET);
  assert.strictEqual(defaultBranch(f.repo), 'main', 'the default branch is still reachable');
  const wt = path.join(f.root, 'wt-bw-a');
  git(f.repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, TARGET);
  assert.strictEqual(resolveMainBranch(wt), TARGET, 'a bead worktree reads its project, not its own folder name');
  assert.strictEqual(fs.readdirSync(f.repo).includes('.beadweaver'), false, 'nothing is written into the repo');
});

test('a recorded target that exists nowhere is reported by name; a remote-tracking-only one counts as existing', (t) => {
  const f = fixture(t);
  f.record({ targetBranch: 'nope/gone' });
  assert.strictEqual(resolveMainBranch(f.repo), 'nope/gone', 'never silently replaced by the default');
  assert.match(targetBranchProblem(f.repo), /"nope\/gone" does not exist locally or on origin/);
  f.record({ targetBranch: TARGET });
  assert.strictEqual(targetBranchProblem(f.repo), null);
  f.record({});
  assert.strictEqual(targetBranchProblem(f.repo), null, 'none recorded, nothing to refuse');

  git(f.repo, 'update-ref', 'refs/remotes/origin/only-remote', git(f.repo, 'rev-parse', 'main'));
  f.record({ targetBranch: 'only-remote' });
  assert.strictEqual(targetBranchProblem(f.repo), null);
  assert.strictEqual(comparableRef(f.repo, 'only-remote'), 'origin/only-remote');
  assert.strictEqual(comparableRef(f.repo, 'main'), 'main');
});

test('handoff: commits beyond the target are counted against the target, not main', (t) => {
  const f = fixture(t);
  f.record({ targetBranch: TARGET });
  const wt = path.join(f.root, 'wt-bw-b');
  git(f.repo, 'worktree', 'add', '-q', '-b', 'bead/bw-b', wt, TARGET);
  assert.strictEqual(inspectBranch(wt, comparableRef(wt, resolveMainBranch(wt))).ahead, 0, 'a fresh bead branch has nothing beyond the target');
  assert.strictEqual(inspectBranch(wt, 'main').ahead, 1, 'control: against main it would already look one ahead');
  f.commit(wt, 'work');
  assert.strictEqual(inspectBranch(wt, comparableRef(wt, resolveMainBranch(wt))).ahead, 1);
});

test('merge gate: a push naming the target is guarded as main is; without a target nothing changes', () => {
  assert.strictEqual(pushTouchesMain(['origin', TARGET], TARGET), true);
  assert.strictEqual(pushTouchesMain(['origin', `refs/heads/${TARGET}`], TARGET), true);
  assert.strictEqual(pushTouchesMain(['origin', `HEAD:${TARGET}`], TARGET), true);
  assert.strictEqual(pushTouchesMain(['origin', `+bead/bw-a:${TARGET}`], TARGET), true);
  assert.strictEqual(pushTouchesMain(['origin', 'main'], TARGET), true, 'main stays guarded');
  assert.strictEqual(pushTouchesMain(['origin', 'bead/bw-a'], TARGET), false, 'a bead branch is free');
  assert.strictEqual(pushTouchesMain(['origin', `feature/${TARGET}`], TARGET), false, 'only the exact branch');
  assert.strictEqual(pushTouchesMain(['origin', TARGET]), false, 'no target recorded: it is just a branch');
});

test('merge gate: queueOnlyReason reads the recorded target from the repo it runs in', (t) => {
  const f = fixture(t);
  const push = `git push origin ${TARGET}`;
  assert.strictEqual(queueOnlyReason(push, null, f.repo), null, 'not recorded: not guarded');
  f.record({ targetBranch: TARGET });
  const r = queueOnlyReason(push, null, f.repo);
  assert.strictEqual(r.rule, 'queue-only-push-main');
  assert.match(r.reason, new RegExp(`push of ${TARGET}`));
  assert.strictEqual(queueOnlyReason('git push origin bead/bw-a', null, f.repo), null);
});

test('close check: a bead branch that reached the target (and not main) counts as having no work left; one beyond it does not', (t) => {
  const f = fixture(t);
  f.record({ targetBranch: TARGET });
  const wt = path.join(f.root, 'wt-bw-c');
  git(f.repo, 'worktree', 'add', '-q', '-b', 'bead/bw-c', wt, TARGET);
  const bead = { id: 'bw-c', metadata: { git_worktree_path: wt, git_branch: 'bead/bw-c' } };
  assert.strictEqual(resolveIntegrationBranch(wt), TARGET, 'the kit workspace library resolves the target too');
  assert.strictEqual(branchHasNoWorkBeyondMain(bead), true, 'at the target and clean: nothing to merge');
  f.commit(wt, 'work');
  assert.strictEqual(branchHasNoWorkBeyondMain(bead), false, 'commits beyond the target');
  git(f.repo, 'merge', '-q', '--ff-only', 'bead/bw-c'); // main takes the work: still not the target
  assert.strictEqual(branchHasNoWorkBeyondMain(bead), false, 'reaching main is not reaching the target');
  git(f.repo, 'checkout', '-q', TARGET);
  git(f.repo, 'merge', '-q', '--ff-only', 'bead/bw-c');
  assert.strictEqual(branchHasNoWorkBeyondMain(bead), true, 'reaching the target is');
});
