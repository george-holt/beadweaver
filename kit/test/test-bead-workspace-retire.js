#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the Bead-owned Git workspace mechanism's retirement/sweep
 * behaviour and workspace-placement rules (lib/git-workspace's retireWorkspaces, bd-claim.js).
 * Split out of test-bead-workspace.js (bw-jkmb): every scenario here creates and uses only its
 * own beads (via claimCommitMerge), with no dependency on the other file's bead1/bead2/bead6, so
 * the two files run as independent processes -- and so in parallel -- instead of one long serial
 * suite. Builds its own throwaway git+bd sandbox, runs every scenario against the real scripts
 * (not mocks), and tears the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace-retire.js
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
const { retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

let sandbox;
const claimCommitMerge = (sessionId, title, opts) => H.claimCommitMerge(sandbox, sessionId, title, opts);
const claimWithWorkspace = (sessionId, title) => H.claimWithWorkspace(sandbox, sessionId, title);
const release = (id, sessionId) => H.release(sandbox, id, sessionId);
const close = (id) => H.close(sandbox, id);
const discard = (worktreePath, branch) => H.discardWorkspace(sandbox, worktreePath, branch);

const { record, results } = makeRecorder();

// bw-rdcs.7: squash merges never make the branch tip an ancestor; a
// recorded merge commit (generic `merged_commit` metadata) on master counts.
function squashToMaster(branch) {
  git(['-C', sandbox, 'checkout', '-q', 'master']);
  git(['-C', sandbox, 'merge', '--squash', branch]);
  git(['-C', sandbox, 'commit', '-q', '-m', `squash ${branch}`]);
  return git(['-C', sandbox, 'rev-parse', 'HEAD']).trim();
}

function main() {
  sandbox = H.setup('bd-ws-retire-test-');
  try {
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

      // Clean up so it doesn't linger as unexplained state for later scenarios. Discarded
      // directly (not re-swept) since nothing asserts on the sweep's own behavior here.
      fs.unlinkSync(path.join(worktreePath, 'untracked.txt'));
      discard(worktreePath, branch);
    });

    record(
      '13b. bw-ftbk: a local, uncommitted edit confined to .codex/config.toml does not refuse retirement, unlike real dirt',
      () => {
        // .codex/config.toml must already be TRACKED (on master, before the claim) for a local
        // rewrite of it to show up as a plain modification (` M`), the one porcelain shape
        // isWorktreeClean()'s allow-list tolerates -- a brand-new untracked file at the same path
        // would still refuse retirement, same as scenario 13.
        fs.mkdirSync(path.join(sandbox, '.codex'), { recursive: true });
        fs.writeFileSync(path.join(sandbox, '.codex', 'config.toml'), '[features]\nhooks = true\n');
        git(['-C', sandbox, 'add', '.codex/config.toml']);
        git(['-C', sandbox, 'commit', '-q', '-m', 'add .codex/config.toml']);

        const { id, branch, worktreePath } = claimCommitMerge('session-R2b', 'Tool-config drift');
        release(id, 'session-R2b');
        close(id);
        fs.writeFileSync(path.join(worktreePath, '.codex', 'config.toml'), '[features]\nhooks = true\n\n[shell_environment_policy]\ninherit = "core"\n');

        const result = retireWorkspaces(sandbox, { execute: true });
        const retired = result.retired.find((r) => r.beadId === id);
        assert.ok(retired, `expected ${id} to be retired despite the tool-config edit; skipped: ${JSON.stringify(result.skipped)}`);
        assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
        assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
      }
    );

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

      // retireWorkspaces() will never retire this (unmerged forever) -- discard it directly so it
      // doesn't linger as a candidate every later scenario's claim-triggered sweep has to re-walk.
      discard(worktreePath, branch);
    });

    record('15. sabotage: open (unclosed) bead refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R4', 'Still open');
      release(id, 'session-R4');
      // Deliberately not closed.

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the still-open bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('is not closed'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      close(id); // leave it closed for good hygiene; branch is merged so this is a legitimate close
      // Discarded directly -- nothing asserts on the sweep's own behavior here.
      discard(worktreePath, branch);
    });

    record("16. bw-mkhm: a CLOSED bead's stale tag from a DIFFERENT session no longer refuses retirement", () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R5', 'Never released');
      close(id); // closed while session-R5 still "owns" it -- claude_session_id was never cleared
      // Swept by a different session: closed, merged and clean is enough (bw-mkhm reverses the
      // old skip, which kept such worktrees forever).

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
    });

    record("16e. bw-mkhm: an OPEN bead carrying a different session's tag is still skipped", () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R5b', 'Open, still owned');

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the open, tagged bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('is not closed'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      close(id);
      discard(worktreePath, branch);
    });

    record('16f. bw-mkhm: a merged, clean worktree whose bead id does not exist is retired', () => {
      const { beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
      const ghost = 'bd-ghostmerged';
      const branch = `bead/${ghost}`;
      const worktreePath = beadWorktreePath(sandbox, ghost);
      git(['-C', sandbox, 'worktree', 'add', '-q', '-b', branch, worktreePath, 'master']);

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === ghost);
      assert.ok(retired, `expected ${ghost} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
    });

    record('16g. bw-mkhm: a worktree whose bead id does not exist but has unmerged commits is kept', () => {
      const { beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
      const ghost = 'bd-ghostunmerged';
      const branch = `bead/${ghost}`;
      const worktreePath = beadWorktreePath(sandbox, ghost);
      git(['-C', sandbox, 'worktree', 'add', '-q', '-b', branch, worktreePath, 'master']);
      fs.writeFileSync(path.join(worktreePath, 'ghost.txt'), 'unmerged\n');
      git(['-C', worktreePath, 'add', 'ghost.txt']);
      git(['-C', worktreePath, 'commit', '-q', '-m', 'unmerged ghost work']);

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === ghost);
      assert.ok(skipped, `expected ${ghost} to be skipped; retired: ${JSON.stringify(result.retired)}`);
      assert.ok(skipped.reason.includes('not an ancestor'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      discard(worktreePath, branch);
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

    record('16c. squash-merged bead with merged_commit on master is retired (worktree and branch)', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-S1', 'Squashed retire', { skipMerge: true });
      release(id, 'session-S1');
      const sha = squashToMaster(branch);
      H.runBd(['update', id, '--set-metadata', `merged_commit=${sha}`], { cwd: sandbox });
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
      H.runBd(['update', b.id, '--set-metadata', `merged_commit=${branchOnlySha}`], { cwd: sandbox });
      close(b.id);

      const result = retireWorkspaces(sandbox, { execute: true });
      for (const x of [a, b]) {
        const skipped = result.skipped.find((s) => s.beadId === x.id);
        assert.ok(skipped && skipped.reason.includes('not an ancestor'), `${x.id}: ${JSON.stringify(skipped)}`);
        assert.ok(fs.existsSync(x.worktreePath), `${x.id} worktree must survive`);
        assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', x.branch]).trim(), '');
      }

      // Neither is ever retirable (see scenario 14's comment) -- discard both directly.
      for (const x of [a, b]) discard(x.worktreePath, x.branch);
    });

    record("17. the caller's own (current) worktree is never retired", () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R6', 'Current worktree');
      release(id, 'session-R6');
      close(id);

      // Run the sweep as if invoked from inside the very worktree being
      // evaluated -- the real hazard this check exists for.
      const result = retireWorkspaces(worktreePath, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the current worktree to be skipped, not retired');
      assert.ok(skipped.reason.includes('current worktree'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      // Discarded directly -- nothing asserts on the sweep's own behavior from outside it.
      discard(worktreePath, branch);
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
        const { id: bead11, branch: bead11Branch, worktreePath: bead11Wt } = claimWithWorkspace('session-U', 'Bead eleven');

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
      const { beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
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
