#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for retireWorkspaces()'s edge cases (lib/git-workspace): worktrees
 * whose bead id does not exist, a closer retiring its own work, squash merges with and without a
 * recorded merged_commit, the caller's own worktree, and directory junctions. Split out of
 * test-bead-workspace-retire.js (bw-cbqz.1) so the retirement scenarios run as three processes
 * -- and so in parallel under kit/test/run-all.js -- instead of one ~250 s file; every scenario
 * here creates and uses only its own beads, with no dependency on the other files. Builds its own
 * throwaway git+bd sandbox, runs every scenario against the real scripts (not mocks), and tears
 * the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace-retire-edges.js
 *
 * Exits non-zero if any scenario fails.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, git, makeRecorder } = H;
const { retireWorkspaces, beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

let sandbox;
const claimCommitMerge = (sessionId, title, opts) => H.claimCommitMerge(sandbox, sessionId, title, opts);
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
  sandbox = H.setup('bd-ws-retire-edges-test-');
  try {
    record('16f. bw-mkhm: a merged, clean worktree whose bead id does not exist is retired', () => {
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

      // Neither is ever retirable -- discard both directly so they don't linger as candidates
      // every later scenario's sweep has to re-walk.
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
  } finally {
    H.teardown(sandbox);
  }

  process.exit(H.finish(results));
}

main();
