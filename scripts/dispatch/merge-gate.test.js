'use strict';
// Run: node --test scripts/dispatch/merge-gate.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { targetIds, decide, hookOutput, noBranchWork, closeReasonOf } = require('./merge-gate.js');

const passed = JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [], at: 'x' });
const failed = JSON.stringify({ passed: false, label: 'dispatch-failed', reason: 'r', checks: [], at: 'x' });

test('targetIds finds beads in bd close commands', () => {
  assert.deepStrictEqual(targetIds('bd close bw-abcd --reason="ok"'), ['bw-abcd']);
  assert.deepStrictEqual(targetIds('bd close bw-abcd bw-efgh'), ['bw-abcd', 'bw-efgh']);
  assert.deepStrictEqual(targetIds('bd show bw-abcd'), []);
  assert.deepStrictEqual(targetIds('git commit -m "bd close bw-abcd"'), []);
});

test('denies a dispatched bead with no verify result', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-running'], metadata: {} });
  assert.strictEqual(d.allow, false);
  assert.match(d.reason, /bw-abcd/);
  assert.match(d.reason, /verify/);
});

test('denies a dispatched bead whose verify failed', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-failed'], metadata: { verify: failed } });
  assert.strictEqual(d.allow, false);
});

// bw-jvwf: a "Merged, unverified" bead (merge watcher stamped merged_unverified on its branch
// reaching main without dispatch-needs-merge) still has no passing verify, so an agent's bd close
// of it stays denied -- only the human's Confirm Merged… verb closes it (dispatchCommands.ts).
test('denies close of a merged-unverified bead: its verify still did not pass, so the human confirms, not an agent', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-failed'], metadata: { merged_unverified: 'abc123', verify: failed } });
  assert.strictEqual(d.allow, false);
  const noVerify = decide({ id: 'bw-abcd', labels: ['dispatch-failed'], metadata: { merged_unverified: 'abc123' } });
  assert.strictEqual(noVerify.allow, false);
});

test('denies on an unparseable verify result', () => {
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: 'nope' } });
  assert.strictEqual(d.allow, false);
});

test('allows a dispatched bead whose verify passed', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: passed } }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { verify: JSON.parse(passed) } }).allow, true);
});

test('allows a bead that was never dispatched', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['other'], metadata: {} }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd' }).allow, true);
});

const sling = '2026-10-05T12:00:00.000Z/r2';

// bw-eptd.6: dispatch-human is gone. A manual /bead claim is dispatch-running like a slung bead, so it is gated the
// same way: closed only once verify passed -- unless it has no branch work at all, so nothing to verify or merge.
test('a manual /bead claim (dispatch-running, no sling record) with branch work is gated until verify passes', () => {
  const m = { dispatch_session: 's1', git_branch: 'bead/bw-abcd', git_worktree_path: '/w' };
  const d = decide({ id: 'bw-abcd', labels: ['dispatch-running'], metadata: m });
  assert.strictEqual(d.allow, false);
  assert.strictEqual(d.rule, 'verify-not-passed');
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], metadata: { ...m, verify: passed } }).allow, true);
});

test('a dispatch-running bead with no branch work closes directly (main() supplies the fact from git); deny is the default', () => {
  const bead = { id: 'bw-abcd', labels: ['dispatch-running'], metadata: { git_branch: 'bead/bw-abcd', git_worktree_path: '/w' } };
  assert.strictEqual(decide(bead, { branchHasNoWork: true }).allow, true);
  assert.strictEqual(decide(bead, { branchHasNoWork: false }).allow, false);
  assert.strictEqual(decide(bead).allow, false);
});

test('noBranchWork: no git_branch recorded at all (a lazy manual claim never edited) means nothing to merge', () => {
  assert.strictEqual(noBranchWork({ id: 'bw-abcd', metadata: { git_repo_root: '/r' } }), true);
  assert.strictEqual(noBranchWork({ id: 'bw-abcd' }), true);
  assert.strictEqual(noBranchWork({ id: 'bw-abcd', metadata: { git_branch: 'bead/bw-abcd', git_worktree_path: path.join(__dirname, 'no-such-dir') } }), false);
});

test('a legacy dispatch-human label is gated like any other dispatch-* label', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-human'], metadata: { git_branch: 'bead/bw-abcd' } }).allow, false);
});

test('denies a bead with a sling record and no verify pass, whatever its label', () => {
  for (const labels of [['dispatch-running'], [], ['other']]) {
    const d = decide({ id: 'bw-abcd', labels, metadata: { dispatch_sling: sling, git_branch: 'bead/bw-abcd' } });
    assert.strictEqual(d.allow, false, JSON.stringify(labels));
    assert.match(d.reason, /bw-abcd/);
  }
});

// bw-kmdx: a close the gate used to refuse now asks the user; a push of main stays refused.
test('hookOutput can carry an ask decision; a deny stays the default', () => {
  const ask = JSON.parse(hookOutput('why', 'some-rule', 'ask'));
  assert.strictEqual(ask.hookSpecificOutput.permissionDecision, 'ask');
  assert.strictEqual(ask.hookSpecificOutput.updatedInput, undefined);
  assert.strictEqual(JSON.parse(hookOutput('why', 'some-rule')).hookSpecificOutput.permissionDecision, 'deny');
});

test('decide() and queueOnlyReason() name their answer: a close asks, so it is not refused outright', () => {
  const { queueOnlyReason } = require('./merge-gate.js');
  for (const d of [decide({ id: 'bw-abcd', labels: ['dispatch-running'], metadata: {} }), decide({ ...REVIEWED, metadata: { verify: passed } })]) {
    assert.strictEqual(d.decision, 'ask');
  }
  const r = queueOnlyReason('bd close bw-abcd --reason=x', { id: 'bw-abcd', metadata: { git_branch: 'bead/bw-abcd', git_worktree_path: '/nowhere' } });
  assert.strictEqual(r.decision, 'ask');
  assert.strictEqual(queueOnlyReason('git push origin main', null).decision, 'deny');
});

test('closeRequestFacts reads the close reason a session gave, in each spelling bd takes', () => {
  for (const c of ['bd close bw-abcd --reason="already fixed by abc1234"', "bd close bw-abcd --reason='already fixed by abc1234'",
    'bd close bw-abcd --reason "already fixed by abc1234"', 'bd close bw-abcd -r "already fixed by abc1234"', 'bd close bw-abcd --reason=already-fixed-by-abc1234']) {
    assert.match(closeReasonOf(c), /already[ -]fixed[ -]by[ -]abc1234/, c);
  }
  assert.strictEqual(closeReasonOf('bd close bw-abcd'), null);
});

test('hookOutput is a PreToolUse deny envelope, with a rule id appended', () => {
  const o = JSON.parse(hookOutput('why', 'some-rule'));
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /^why \[rule:merge-gate\/some-rule kit:(?:dev|[0-9a-f]{7})\]$/);
});

// bw-vzgs.1: every decide() denial carries a `rule` the main() dispatch loop passes to hookOutput,
// which appends a [rule:merge-gate/<rule> kit:<sha>] tag to the final permissionDecisionReason.
const RULE_TAG = /\[rule:merge-gate\/[\w-]+ kit:(?:dev|[0-9a-f]{7})\]$/;

test('decide() denials all carry a rule id, tagged onto the final hookOutput reason', () => {
  for (const d of [
    decide({ id: 'bw-abcd', labels: ['dispatch-running'], metadata: {} }),
    decide({ ...REVIEWED, metadata: { verify: passed } }),
  ]) {
    assert.strictEqual(d.allow, false);
    assert.ok(d.rule, 'denial should carry a rule slug');
    const o = JSON.parse(hookOutput(d.reason, d.rule));
    assert.match(o.hookSpecificOutput.permissionDecisionReason, RULE_TAG);
  }
});

// [review] criteria are approved at Merge (bw-puwb.1): review_approval must cover them.
const REVIEWED = { id: 'bw-abcd', labels: ['dispatch-needs-merge'], acceptance_criteria: '1. it works\n2. [review] looks right\n3. [review] reads well' };
const approval = (criteria) => JSON.stringify({ criteria, by: 'george', at: '2026-10-09T10:00:00.000Z' });

test('denies close and merge of a dispatched bead whose [review] criteria are unapproved, naming them', () => {
  for (const metadata of [{ verify: passed }, { verify: passed, review_approval: approval([2]) }, { verify: passed, review_approval: 'garbage' }]) {
    const d = decide({ ...REVIEWED, metadata });
    assert.strictEqual(d.allow, false, JSON.stringify(metadata));
    assert.match(d.reason, /\[review\]/);
    assert.match(d.reason, /3/);
  }
});

test('allows once review_approval covers every [review] criterion (string or parsed object)', () => {
  assert.strictEqual(decide({ ...REVIEWED, metadata: { verify: passed, review_approval: approval([2, 3]) } }).allow, true);
  assert.strictEqual(decide({ ...REVIEWED, metadata: { verify: passed, review_approval: JSON.parse(approval([3, 2, 1])) } }).allow, true);
});

test('a dispatched bead with no [review] criteria needs no review_approval; a never-dispatched one is not gated', () => {
  assert.strictEqual(decide({ id: 'bw-abcd', labels: ['dispatch-needs-merge'], acceptance_criteria: '1. a\n2. b', metadata: { verify: passed } }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: [], acceptance_criteria: '1. [review] x', metadata: {} }).allow, true);
});

// bw-rdcs.11: queue-only mode (opt-in, BW_QUEUE_ONLY=1). Only the merge queue advances main.
const { queueOnlyReason, queueOnlyEnabled } = require('./merge-gate.js');
const wt = { metadata: { git_branch: 'bead/bw-abcd' } };
const qReason = (c, b) => (queueOnlyReason(c, b) || {}).reason || '';

test('queueOnlyEnabled is off unless BW_QUEUE_ONLY is exactly 1', () => {
  assert.strictEqual(queueOnlyEnabled({}), false);
  assert.strictEqual(queueOnlyEnabled({ BW_QUEUE_ONLY: '0' }), false);
  assert.strictEqual(queueOnlyEnabled({ BW_QUEUE_ONLY: '1' }), true);
});

test('queue-only denies git push that could advance main', () => {
  for (const c of ['git push', 'git push origin', 'git push origin main', 'git push origin master', 'git push -u origin HEAD',
    'git push origin HEAD:main', 'git push origin bead/bw-abcd:main', 'git -C /x push origin main', 'git add . && git push', 'git push --all',
    'git push --force origin main', 'git push origin +main']) {
    assert.match(qReason(c, null), /merge queue/, c);
  }
});

test('queue-only allows pushes of other branches and non-push commands', () => {
  for (const c of ['git push origin bead/bw-abcd', 'git push -u origin feature/x', 'git status', 'bd dolt push', 'git commit -m "git push origin main"',
    'git log --oneline main']) {
    assert.strictEqual(queueOnlyReason(c, null), null, c);
  }
});

test('queue-only denies bd close of a bead that has a bead branch, allows one without', () => {
  assert.match(qReason('bd close bw-abcd --reason=x', wt), /Ready to merge/);
  assert.strictEqual(queueOnlyReason('bd close bw-abcd --reason=x', { metadata: {} }), null);
  assert.strictEqual(queueOnlyReason('bd close bw-abcd --reason=x', null), null);
});

// bw-vbmx: a bead whose branch never diverged from main (a read-only /bead session, or one whose
// squash-merge landed before the gate existed) has nothing for the queue to merge; bd-close-guard's
// own merged+clean checks already hold then, so queue-only must not block it at Ready to merge.
const os = require('node:os');
const { execFileSync } = require('node:child_process');

function git(args, cwd) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
}

function makeRepoWithWorktree(branch) {
  const repoRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-merge-gate-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'main'], repoRoot);
  git(['config', 'user.email', 'test@example.com'], repoRoot);
  git(['config', 'user.name', 'Test'], repoRoot);
  fs.writeFileSync(path.join(repoRoot, 'README.md'), 'x');
  git(['add', '.'], repoRoot);
  git(['commit', '-q', '-m', 'init'], repoRoot);
  const worktreePath = `${repoRoot}-wt`;
  git(['worktree', 'add', '-q', '-b', branch, worktreePath, 'main'], repoRoot);
  return { repoRoot, worktreePath: worktreePath.replace(/\\/g, '/') };
}

function removeRepoWithWorktree({ repoRoot, worktreePath }) {
  try { fs.rmSync(worktreePath, { recursive: true, force: true }); } catch { /* best effort */ }
  try { fs.rmSync(repoRoot, { recursive: true, force: true }); } catch { /* best effort */ }
}

test('queue-only allows bd close for a bead whose branch has zero commits beyond main and a clean worktree, denies once it has commits or is dirty', () => {
  const branch = 'bead/bw-abcd';
  const repo = makeRepoWithWorktree(branch);
  try {
    const bead = { id: 'bw-abcd', metadata: { git_repo_root: repo.repoRoot, git_worktree_path: repo.worktreePath, git_branch: branch } };

    assert.strictEqual(queueOnlyReason('bd close bw-abcd --reason=x', bead), null, 'zero commits beyond main, clean worktree');

    fs.writeFileSync(path.join(repo.worktreePath, 'untracked.txt'), 'wip');
    assert.match(qReason('bd close bw-abcd --reason=x', bead), /Ready to merge/, 'zero commits but dirty worktree');
    fs.rmSync(path.join(repo.worktreePath, 'untracked.txt'));

    fs.writeFileSync(path.join(repo.worktreePath, 'work.txt'), 'done');
    git(['add', '.'], repo.worktreePath);
    git(['commit', '-q', '-m', 'work'], repo.worktreePath);
    assert.match(qReason('bd close bw-abcd --reason=x', bead), /Ready to merge/, 'has commits beyond main');
  } finally {
    removeRepoWithWorktree(repo);
  }
});

// bw-cjbv: git merge is allowed in a bead worktree (HEAD on the bead branch) and refused where HEAD is the target branch.
test('bw-cjbv AC1: git merge of refs/beadweaver/main or another ref is allowed with HEAD on the bead branch', () => {
  const { mergeIntoProtectedReason } = require('./merge-gate.js');
  const repo = makeRepoWithWorktree('bead/bw-abcd');
  try {
    for (const c of ['git merge refs/beadweaver/main', 'git merge main', 'git merge --no-edit origin/other', 'git -c core.editor=true merge --continue', 'git merge --abort']) {
      assert.strictEqual(mergeIntoProtectedReason(c, repo.worktreePath), null, c);
    }
  } finally {
    removeRepoWithWorktree(repo);
  }
});

test('bw-cjbv AC2: git merge is refused where HEAD is main, also through -C and in a chain; abort/continue still pass there', () => {
  const { mergeIntoProtectedReason } = require('./merge-gate.js');
  const repo = makeRepoWithWorktree('bead/bw-abcd');
  try {
    for (const [c, cwd] of [['git merge bead/bw-abcd', repo.repoRoot], ['git -C ' + repo.repoRoot + ' merge bead/bw-abcd', repo.worktreePath], ['git add . && git merge --no-ff x', repo.repoRoot]]) {
      const r = mergeIntoProtectedReason(c, cwd);
      assert.ok(r, c);
      assert.strictEqual(r.decision, 'deny');
      assert.match(r.reason, /merge queue/);
    }
    assert.strictEqual(mergeIntoProtectedReason('git merge --abort', repo.repoRoot), null);
    assert.strictEqual(mergeIntoProtectedReason('git commit -m "git merge x"', repo.repoRoot), null);
  } finally {
    removeRepoWithWorktree(repo);
  }
});

test('bw-cjbv AC2: the hook process denies git merge on main without BW_QUEUE_ONLY (a dispatched session in another repo has no such setting)', () => {
  const { spawnSync } = require('node:child_process');
  const repo = makeRepoWithWorktree('bead/bw-abcd');
  try {
    const run = (cwd) => spawnSync(process.execPath, [require.resolve('./merge-gate.js')], {
      cwd, input: JSON.stringify({ tool_input: { command: 'git merge bead/bw-abcd' } }), env: { ...process.env, BW_QUEUE_ONLY: '' }, encoding: 'utf8',
    }).stdout;
    assert.strictEqual(JSON.parse(run(repo.repoRoot)).hookSpecificOutput.permissionDecision, 'deny');
    assert.strictEqual(run(repo.worktreePath), '');
  } finally {
    removeRepoWithWorktree(repo);
  }
});

test('the hook process denies git push only when BW_QUEUE_ONLY=1 (default off)', () => {
  const { spawnSync } = require('node:child_process');
  const run = (env) => spawnSync(process.execPath, [require.resolve('./merge-gate.js')], {
    input: JSON.stringify({ tool_input: { command: 'git push origin main' } }),
    env: { ...process.env, BW_QUEUE_ONLY: '', ...env }, encoding: 'utf8',
  }).stdout;
  assert.strictEqual(run({}), '');
  assert.strictEqual(JSON.parse(run({ BW_QUEUE_ONLY: '1' })).hookSpecificOutput.permissionDecision, 'deny');
});

// bw-jhhv.2: the gate loaded from the plugin (plugin/hooks/hooks.json, ${CLAUDE_PLUGIN_ROOT}) is the same
// script, denying the same way, once it is copied there by scripts/kit/build-plugin.js.
test('the gate loaded from the plugin denies git push main', () => {
  const { buildPlugin } = require('../kit/build-plugin.js');
  const { spawnSync } = require('node:child_process');
  buildPlugin(); // real kit/ and scripts/dispatch/, written to the repo's own plugin/ (gitignored build artifact)
  const gatePath = path.join(__dirname, '..', '..', 'plugin', 'hooks', 'merge-gate.js');
  assert.ok(fs.existsSync(gatePath), `${gatePath} should exist after buildPlugin()`);

  const run = (env) => spawnSync(process.execPath, [gatePath], {
    input: JSON.stringify({ tool_input: { command: 'git push origin main' } }),
    env: { ...process.env, BW_QUEUE_ONLY: '', ...env }, encoding: 'utf8',
  }).stdout;
  assert.strictEqual(run({}), '');
  const denied = JSON.parse(run({ BW_QUEUE_ONLY: '1' }));
  assert.strictEqual(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /merge queue/);
});

// bw-zfhd: main()'s per-bead loop (bd show -> queueOnlyReason -> decide -> deny JSON), end to end. The bd under test is a
// stub script BW_HANDOFF_BD points handoff.js's bd() at: it prints $BW_STUB_BEAD as `bd show --json` would, or fails.
// `gate` is what the stub `bw gates show close` prints (the Close gate's mode); 'fail' makes it exit 1, as an unbuilt bw would.
function runGateWithStubBd(command, { bead, stubFails = false, stubOutput, gate = 'human-before' } = {}) {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-merge-gate-stub-'));
  try {
    const stub = path.join(dir, 'bd.js');
    fs.writeFileSync(stub, 'if (process.env.BW_STUB_FAIL) { process.stderr.write("stub bd: store unreachable"); process.exit(1); }\n' +
      'process.stdout.write(process.env.BW_STUB_OUT);\n');
    const bw = path.join(dir, 'bw.js');
    fs.writeFileSync(bw, 'if (process.argv.slice(2, 5).join(" ") !== "gates show close" || process.env.BW_STUB_GATE === "fail") process.exit(1);\n' +
      'process.stdout.write(process.env.BW_STUB_GATE + "\\n");\n');
    return spawnSync(process.execPath, [require.resolve('./merge-gate.js')], {
      input: JSON.stringify({ tool_input: { command } }),
      env: {
        ...process.env, BW_QUEUE_ONLY: '1', BW_HANDOFF_BD: stub, BW_BIN: bw, BW_STUB_GATE: gate,
        BW_STUB_FAIL: stubFails ? '1' : '', BW_STUB_OUT: stubOutput !== undefined ? stubOutput : JSON.stringify([bead]),
      },
      encoding: 'utf8',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the hook process asks the user about bd close of a bead with a branch and work beyond main (queue-only-close-branch), naming the reason and the commits it leaves, and asks about one with nothing wrong too (close-needs-signoff)', () => {
  const branch = 'bead/bw-abcd';
  const repo = makeRepoWithWorktree(branch);
  try {
    fs.writeFileSync(path.join(repo.worktreePath, 'work.txt'), 'done');
    git(['add', '.'], repo.worktreePath);
    git(['commit', '-q', '-m', 'work'], repo.worktreePath);
    const withBranch = { id: 'bw-abcd', labels: [], metadata: { git_repo_root: repo.repoRoot, git_worktree_path: repo.worktreePath, git_branch: branch } };

    fs.writeFileSync(path.join(repo.worktreePath, 'loose.txt'), 'wip');
    const asked = runGateWithStubBd('bd close bw-abcd --reason="duplicate of bw-zzzz"', { bead: withBranch });
    const out = JSON.parse(asked.stdout);
    assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'ask');
    assert.strictEqual(out.hookSpecificOutput.updatedInput, undefined, 'the command runs as the session wrote it once approved');
    const why = out.hookSpecificOutput.permissionDecisionReason;
    assert.match(why, /\[rule:merge-gate\/queue-only-close-branch kit:/);
    assert.match(why, /bw-abcd has a bead branch/);
    assert.match(why, /duplicate of bw-zzzz/, 'the request carries the close reason');
    assert.match(why, /1 commit\b/, 'the request counts the unmerged commits');
    assert.match(why, /loose\.txt/, 'the request names the uncommitted changes');
    fs.rmSync(path.join(repo.worktreePath, 'loose.txt'));

    // bw-kmdx: with nothing wrong at all (a bead with no branch, never dispatched) the close still needs the user's sign-off.
    const noBranch = runGateWithStubBd('bd close bw-abcd --reason="fine to close"', { bead: { id: 'bw-abcd', labels: [], metadata: {} } });
    assert.strictEqual(noBranch.status, 0);
    const plain = JSON.parse(noBranch.stdout).hookSpecificOutput;
    assert.strictEqual(plain.permissionDecision, 'ask');
    assert.match(plain.permissionDecisionReason, /\[rule:merge-gate\/close-needs-signoff kit:/);
    assert.match(plain.permissionDecisionReason, /fine to close/);
    assert.match(plain.permissionDecisionReason, /propose closing a bead at any time/);
  } finally {
    removeRepoWithWorktree(repo);
  }
});

// bw-kmdx: this used to pin a fail-open (an unreadable bead was allowed, because a false denial blocks legitimate work). A close now
// needs the user's sign-off whatever the gate could read, so an unreadable bead asks too, without the facts it could not read; it
// is never denied, so a failing bd cannot block a close the user approves.
test('the hook process asks about bd close when bd show fails or returns no bead, naming the reason and what it could not read', () => {
  const cmd = 'bd close bw-abcd --reason="x y"';
  for (const [name, opts] of [['bd exits non-zero', { stubFails: true }], ['bd prints nothing', { stubOutput: '' }],
    ['bd prints not-JSON', { stubOutput: 'oops' }], ['bd prints an empty list', { stubOutput: '[]' }]]) {
    const r = runGateWithStubBd(cmd, opts);
    assert.strictEqual(r.status, 0, name);
    const o = JSON.parse(r.stdout).hookSpecificOutput;
    assert.strictEqual(o.permissionDecision, 'ask', name);
    assert.match(o.permissionDecisionReason, /bw-abcd.*"x y".*could not be read/, name);
  }
});

test('bw-ktag AC6: the merge gate picks the same main branch as the kit hooks in a repo with both main and master', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mg-both-'));
  try {
    const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'master');
    git('commit', '-q', '--allow-empty', '-m', 'a');
    git('branch', 'main');
    git('checkout', '-q', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'b'); // main is one ahead of master
    git('branch', 'bead/x'); // the bead's tip is on main, but beyond master
    const { branchHasNoWorkBeyondMain } = require('./merge-gate.js');
    const { resolveIntegrationBranch } = require('../../kit/hooks/lib/git-workspace.js');
    assert.strictEqual(resolveIntegrationBranch(dir), 'main');
    assert.strictEqual(branchHasNoWorkBeyondMain({ metadata: { git_worktree_path: dir, git_branch: 'bead/x' } }), true, 'measured against main, as the hooks do');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-kcwr AC1/AC2, amended by bw-kmdx: the hook half of an agent session closing a bead (permissions.ts no longer denies
// `bd close`). The hook reads the Close gate itself (`bw gates show close`): human-before asks for every close, in auto
// mode too; automatic is the user's sign-off in advance, so a close that leaves nothing behind runs without a prompt.
test('bw-kcwr AC1: a dispatched session can close a bead that needs no change (no verify, branch with nothing beyond main, clean worktree): silently when the Close gate is automatic, after the user\'s sign-off otherwise', () => {
  const branch = 'bead/bw-abcd';
  const repo = makeRepoWithWorktree(branch);
  try {
    const dispatched = { id: 'bw-abcd', labels: ['dispatch-running'], metadata: { dispatch_sling: '2026-11-30T00:00:00Z', git_repo_root: repo.repoRoot, git_worktree_path: repo.worktreePath, git_branch: branch } };
    const cmd = 'bd close bw-abcd --reason="already fixed by bw-xbbj: no change needed"';
    const auto = runGateWithStubBd(cmd, { bead: dispatched, gate: 'automatic' });
    assert.strictEqual(auto.status, 0);
    assert.strictEqual(auto.stdout, '', `automatic: the gate must stay silent, got: ${auto.stdout}`);
    for (const gate of ['human-before', 'fail', 'nonsense']) {
      const o = JSON.parse(runGateWithStubBd(cmd, { bead: dispatched, gate }).stdout).hookSpecificOutput;
      assert.strictEqual(o.permissionDecision, 'ask', gate);
      assert.match(o.permissionDecisionReason, /\[rule:merge-gate\/close-needs-signoff kit:/, gate);
    }
  } finally {
    removeRepoWithWorktree(repo);
  }
});

test('bw-kmdx: an unreadable bead asks even when the Close gate is automatic (what the close leaves behind is unknown)', () => {
  const o = JSON.parse(runGateWithStubBd('bd close bw-abcd --reason=x', { stubFails: true, gate: 'automatic' }).stdout).hookSpecificOutput;
  assert.strictEqual(o.permissionDecision, 'ask');
});

test('bw-kcwr AC2 (amended bw-kmdx): a dispatched bead whose branch has unmerged commits is never closed by a session unasked, verified or not, whatever the Close gate says: the user is asked', () => {
  const branch = 'bead/bw-abcd';
  const repo = makeRepoWithWorktree(branch);
  try {
    fs.writeFileSync(path.join(repo.worktreePath, 'work.txt'), 'done');
    git(['add', '.'], repo.worktreePath);
    git(['commit', '-q', '-m', 'work'], repo.worktreePath);
    const meta = { dispatch_sling: '2026-11-30T00:00:00Z', git_repo_root: repo.repoRoot, git_worktree_path: repo.worktreePath, git_branch: branch };
    for (const [name, metadata] of [['verify absent', meta], ['verify passed', { ...meta, verify: JSON.stringify({ passed: true }) }]]) {
      for (const gate of ['human-before', 'automatic']) {
        const r = runGateWithStubBd('bd close bw-abcd --reason=x', { bead: { id: 'bw-abcd', labels: ['dispatch-running'], metadata }, gate });
        const o = JSON.parse(r.stdout).hookSpecificOutput;
        assert.strictEqual(o.permissionDecision, 'ask', `${name}, ${gate}`);
        assert.match(o.permissionDecisionReason, /1 commit\b/, `${name}, ${gate}`);
      }
    }
  } finally {
    removeRepoWithWorktree(repo);
  }
});
